// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The shadow rig: one per world, owning which lights cast shadows and which
 * meshes cast and receive them.
 *
 * A light asks to cast shadows (`cast-shadows` on a VEML light) and the rig
 * decides:
 * - a directional light gets the world's one cascaded generator (the plain
 *   generator where the engine has no cascade support); a second directional
 *   light is declined with a diagnostic, since a second full-scene shadow map
 *   would double the cost for a light that rarely reads as the key;
 * - a spot light gets its own generator, bounded by its cone;
 * - a point light is declined: six-face maps cost more than they show.
 *
 * Every mesh the world builds for a `primitive` or an `asset` entity casts
 * into every generator and receives shadows, whether it was built before or
 * after the light; a disposed mesh leaves the render lists. The map size is
 * the client's setting, capped at `SHADOW_MAP_SIZE_MAX`; zero turns shadows
 * off for the visitor.
 *
 * The generators and their shaders live in the code-split shadow chunk,
 * loaded on the first attach, so a world whose lights cast no shadows pays
 * nothing for them.
 */
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Light } from '@babylonjs/core/Lights/light';
import type { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import type { Node } from '@babylonjs/core/node';
import type { IShadowLight } from '@babylonjs/core/Lights/shadowLight';
import type { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import type { Scene } from '@babylonjs/core/scene';
import type { Observer } from '@babylonjs/core/Misc/observable';
import type { ShadowChunkModule } from './shadowChunk';
import { log } from '../logging/runtimeLog';

/** The default shadow-map edge, in texels. */
export const DEFAULT_SHADOW_MAP_SIZE = 1024;
/** The ceiling a setting cannot raise. */
export const SHADOW_MAP_SIZE_MAX = 2048;
/** Beyond this distance from the camera the cascades stop; the budget for a walkable world. */
export const SHADOW_MAX_DISTANCE_M = 150;
const CASCADES = 3;

export type ShadowGeneratorKind = 'cascaded' | 'directional' | 'spot';

export interface ShadowReport {
  mapSize: number;
  generators: Array<{ tag: string; kind: ShadowGeneratorKind; casters: number }>;
  declined: Array<{ tag: string; reason: string }>;
}

export interface ShadowRig {
  /** A light that declared cast-shadows: give it a generator, or decline and say why. */
  attach(light: Light, tag: string): Promise<void>;
  /** Meshes the world built: they cast into every generator and receive shadows. */
  track(meshes: readonly AbstractMesh[]): void;
  /**
   * A new shadow-map size while the world is open: each generator's map is redrawn at it; at 0 the shadows stop,
   * and a light declined while they were off is given its generator once they are on again.
   */
  setMapSize(size: number): Promise<void>;
  /** The most meshes that cast, the largest kept; Infinity for all. */
  setCasterCap(cap: number): void;
  /** How far the sun's shadow reaches, in how many cascades, and the radius under which a mesh casts nothing. */
  setDetail(detail: { distance: number; cascades: number; minCasterRadius: number }): void;
  report(): ShadowReport;
  dispose(): void;
}

/** A setting's value into a usable size: non-finite → the default, below zero → off, above the ceiling → the ceiling. */
export function clampShadowMapSize(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SHADOW_MAP_SIZE;
  if (value <= 0) return 0;
  return Math.min(SHADOW_MAP_SIZE_MAX, Math.floor(value));
}

export const emptyShadowReport = (mapSize = DEFAULT_SHADOW_MAP_SIZE): ShadowReport => ({
  mapSize,
  generators: [],
  declined: [],
});

const defaultLoader = (): Promise<ShadowChunkModule> => import('./shadowChunk');

export function createShadowRig(
  scene: Scene,
  options: { mapSize: number; loader?: () => Promise<ShadowChunkModule>; engineKind?: string },
): ShadowRig {
  let mapSize = clampShadowMapSize(options.mapSize);
  let casterCap = Infinity;
  let detail = { distance: SHADOW_MAX_DISTANCE_M, cascades: CASCADES, minCasterRadius: 0 };
  /** The map is drawn again on the next frame. */
  let dirty = true;
  /** Where the eye and the lights were when the maps were last drawn. */
  let drawnEye: { x: number; y: number; z: number; fx: number; fy: number; fz: number } | undefined;
  const drawnLights = new Map<Light, string>();
  /** Lights declined while shadows were off, to be given a generator once they are on. */
  const waiting: Array<{ light: Light; tag: string }> = [];
  const loader = options.loader ?? defaultLoader;
  let chunk: Promise<ShadowChunkModule> | undefined;
  const generators: Array<{ tag: string; kind: ShadowGeneratorKind; generator: ShadowGenerator }> = [];
  const declined: Array<{ tag: string; reason: string }> = [];
  const casters = new Set<AbstractMesh>();
  const disposeObservers = new Map<AbstractMesh, Observer<Node>>();
  let disposed = false;
  // The directional slot is claimed before the chunk is awaited, not when the
  // generator exists: two glbs loading together, each with a sun, both reach
  // this point before either has a generator, and only one may have it.
  let directionalTag: string | undefined;

  const loadChunk = (): Promise<ShadowChunkModule> => {
    if (!chunk) {
      chunk = loader().then(async (m) => {
        if (options.engineKind === 'webgpu') await m.loadWebGPUShadowShaders();
        return m;
      });
    }
    return chunk;
  };

  const decline = (tag: string, reason: string): void => {
    declined.push({ tag, reason });
    log.warn(`[webverse] light '${tag}': cast-shadows declined — ${reason}`);
  };

  const forget = (mesh: AbstractMesh): void => {
    if (!casters.delete(mesh)) return;
    const observer = disposeObservers.get(mesh);
    if (observer) {
      mesh.onDisposeObservable.remove(observer);
      disposeObservers.delete(mesh);
    }
    for (const { generator } of generators) generator.removeShadowCaster(mesh, false);
  };

  /** The casters each generator draws: those large enough, all of them or the largest up to the cap. */
  const radius = (m: AbstractMesh): number => {
    m.computeWorldMatrix(true);
    return m.getBoundingInfo().boundingSphere.radiusWorld;
  };
  const casting = (): AbstractMesh[] => {
    // Each mesh's size worked out once for the pass, not again for every comparison of the sort.
    const sized = new Map<AbstractMesh, number>();
    const size = (m: AbstractMesh): number => {
      let r = sized.get(m);
      if (r === undefined) {
        r = radius(m);
        sized.set(m, r);
      }
      return r;
    };
    const all = [...casters].filter((m) => !m.isDisposed() && (detail.minCasterRadius <= 0 || size(m) >= detail.minCasterRadius));
    if (casterCap === Infinity || all.length <= casterCap) return all;
    if (casterCap <= 0) return [];
    return all.sort((a, b) => size(b) - size(a)).slice(0, casterCap);
  };
  /** The casters have changed: worked out again before the next frame is drawn, once however many changes came. */
  let castersStale = false;
  const refreshCasters = (): void => {
    castersStale = true;
    dirty = true;
  };
  const applyCasters = (): void => {
    if (!castersStale || generators.length === 0) return;
    castersStale = false;
    const list = casting();
    for (const { generator } of generators) {
      const map = generator.getShadowMap();
      if (map) map.renderList = [...list];
    }
  };

  // A still world is drawn into the shadow map once: it is drawn again only when what it shows can have changed.
  const EYE_MOVE_M = 0.5;
  const EYE_TURN_COS = Math.cos((2 * Math.PI) / 180);
  const lightKey = (l: Light): string => {
    const d = (l as unknown as { direction?: { x: number; y: number; z: number } }).direction;
    const p = (l as unknown as { position?: { x: number; y: number; z: number } }).position;
    return [d?.x, d?.y, d?.z, p?.x, p?.y, p?.z].map((v) => (v ?? 0).toFixed(4)).join(',');
  };
  const frameObserver = scene.onBeforeRenderObservable.add(() => {
    if (disposed || generators.length === 0 || mapSize === 0) return;
    applyCasters();
    const cam = scene.activeCamera;
    if (cam) {
      const p = cam.globalPosition;
      const f = cam.getDirection(new Vector3(0, 0, 1));
      const e = drawnEye;
      const moved = !e || Math.hypot(p.x - e.x, p.y - e.y, p.z - e.z) > EYE_MOVE_M;
      const turned = !e || f.x * e.fx + f.y * e.fy + f.z * e.fz < EYE_TURN_COS;
      if (moved || turned) dirty = true;
    }
    for (const { generator } of generators) {
      const light = generator.getLight() as unknown as Light;
      if (drawnLights.get(light) !== lightKey(light)) dirty = true;
    }
    if (!dirty) return;
    dirty = false;
    if (cam) {
      const p = cam.globalPosition;
      const f = cam.getDirection(new Vector3(0, 0, 1));
      drawnEye = { x: p.x, y: p.y, z: p.z, fx: f.x, fy: f.y, fz: f.z };
    }
    for (const { generator } of generators) {
      drawnLights.set(generator.getLight() as unknown as Light, lightKey(generator.getLight() as unknown as Light));
      generator.getShadowMap()?.resetRefreshCounter();
    }
  });

  return {
    async attach(light, tag) {
      if (disposed) return;
      if (mapSize === 0) {
        decline(tag, 'shadows are off in this client (shadow-map size 0)');
        waiting.push({ light, tag });
        return;
      }
      const className = light.getClassName();
      if (className === 'PointLight') {
        decline(tag, 'point lights cast no shadows (a six-face map costs more than it shows)');
        return;
      }
      if (className !== 'DirectionalLight' && className !== 'SpotLight') {
        decline(tag, `a ${className} cannot cast shadows`);
        return;
      }
      if (className === 'DirectionalLight') {
        if (directionalTag !== undefined) {
          decline(tag, `one cascaded generator per world — shadows come from the directional light '${directionalTag}'`);
          return;
        }
        directionalTag = tag;
      }
      let m: ShadowChunkModule;
      try {
        m = await loadChunk();
      } catch (err) {
        if (directionalTag === tag) directionalTag = undefined;
        log.warn(`[webverse] light '${tag}': the shadow chunk failed to load — no shadows`, err);
        return;
      }
      if (disposed || light.isDisposed()) {
        if (directionalTag === tag) directionalTag = undefined;
        return;
      }
      const shadowLight = light as unknown as IShadowLight;
      let generator: ShadowGenerator;
      let kind: ShadowGeneratorKind;
      if (className === 'DirectionalLight' && m.CascadedShadowGenerator.IsSupported) {
        const cascaded = new m.CascadedShadowGenerator(mapSize, light as DirectionalLight);
        cascaded.numCascades = Math.max(1, detail.cascades);
        cascaded.lambda = 0.9;
        cascaded.stabilizeCascades = true;
        cascaded.shadowMaxZ = detail.distance > 0 ? detail.distance : SHADOW_MAX_DISTANCE_M;
        generator = cascaded;
        kind = 'cascaded';
      } else {
        generator = new m.ShadowGenerator(mapSize, shadowLight);
        kind = className === 'DirectionalLight' ? 'directional' : 'spot';
      }
      generator.usePercentageCloserFiltering = true;
      generator.filteringQuality = m.ShadowGenerator.QUALITY_MEDIUM;
      generator.bias = 0.002;
      generator.normalBias = 0.02;
      const held = { tag, kind, generator };
      generators.push(held);
      const map = generator.getShadowMap();
      if (map) {
        map.renderList = [...casting()];
        // Drawn once, and again only when the frame check above finds it must be.
        map.refreshRate = 0;
      }
      dirty = true;
      // A light that is removed gives its generator up, and a sun the world's
      // one cascaded slot with it, so the light that takes its place can cast.
      light.onDisposeObservable.addOnce(() => {
        const at = generators.indexOf(held);
        if (at < 0) return;
        generators.splice(at, 1);
        generator.dispose();
        if (className === 'DirectionalLight' && directionalTag === tag) directionalTag = undefined;
      });
    },
    track(meshes) {
      if (disposed) return;
      for (const mesh of meshes) {
        if (casters.has(mesh) || mesh.isDisposed()) continue;
        casters.add(mesh);
        mesh.receiveShadows = true;
        const observer = mesh.onDisposeObservable.addOnce(() => forget(mesh));
        if (observer) disposeObservers.set(mesh, observer);
        // A caster that moves is drawn where it is now.
        mesh.onAfterWorldMatrixUpdateObservable.add(() => {
          dirty = true;
        });
      }
      refreshCasters();
    },
    async setMapSize(size) {
      if (disposed) return;
      const next = clampShadowMapSize(size);
      if (next === mapSize) return;
      mapSize = next;
      for (const { generator } of generators) {
        const light = generator.getLight() as unknown as Light;
        if (next === 0) {
          light.shadowEnabled = false;
          continue;
        }
        generator.mapSize = next;
        light.shadowEnabled = true;
      }
      if (next > 0) {
        // Lights declined while shadows were off: they cast now.
        const again = waiting.splice(0);
        for (const w of again) {
          const at = declined.findIndex((d) => d.tag === w.tag);
          if (at >= 0) declined.splice(at, 1);
          if (!w.light.isDisposed()) await this.attach(w.light, w.tag);
        }
      }
    },
    setCasterCap(cap) {
      if (disposed) return;
      casterCap = cap;
      refreshCasters();
    },
    setDetail(next) {
      if (disposed) return;
      detail = { ...next };
      for (const { generator } of generators) {
        const c = generator as unknown as { numCascades?: number; shadowMaxZ?: number };
        if (c.numCascades !== undefined) c.numCascades = Math.max(1, detail.cascades);
        if (c.shadowMaxZ !== undefined && detail.distance > 0) c.shadowMaxZ = detail.distance;
      }
      refreshCasters();
    },
    report() {
      applyCasters();
      return {
        mapSize,
        // What each map draws: the casters after the tier's size floor and cap.
        generators: generators.map((g) => ({ tag: g.tag, kind: g.kind, casters: g.generator.getShadowMap()?.renderList?.length ?? 0 })),
        declined: declined.map((d) => ({ ...d })),
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      scene.onBeforeRenderObservable.remove(frameObserver);
      for (const mesh of [...casters]) forget(mesh);
      for (const { generator } of generators.splice(0)) generator.dispose();
      declined.length = 0;
      directionalTag = undefined;
    },
  };
}
