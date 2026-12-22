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
 * after the light; a disposed mesh leaves the render lists. Under the shell's
 * default look (defaultLook.ts) a mesh drawn unlit does neither: its light is
 * painted into its picture (a template's walls, a sky drawn on a mesh), and the
 * default sun's live shadow over painted light reads as a stain. A world with a
 * look of its own keeps its unlit meshes casting, as they always have. The map
 * size is the client's setting, capped at `SHADOW_MAP_SIZE_MAX`; zero turns
 * shadows off for the visitor.
 *
 * Depth bias: a directional light's map is orthographic, and a smaller map's
 * texels are larger, so its bias grows as the map shrinks below the default
 * size, for the default sun and for a sun a world brings alike (`biasFor`).
 * A spot light's map
 * is a perspective one, where a fixed bias pushes the shadow back by a
 * distance that grows with the square of the distance from the lamp, and
 * shrinks as the near plane moves out. So a spot light's depth runs from just
 * in front of its lamp to its reach (its range, or the sun's shadow distance
 * where it states none), and its bias is worked out from those to hold the
 * shadow within two centimeters of its caster out to ten meters
 * (`fitSpotShadow`, in the shadow chunk).
 *
 * Lights a model brings (the lighting profile) are offered as the session
 * finds them: its sun, and its first spot light. glTF has no flag to ask for a
 * shadow with, so the rig keeps the cost bounded by itself: one spot light
 * from models per world casts, and the rest are declined quietly, since their
 * author cannot act on a warning.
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
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { Observer } from '@babylonjs/core/Misc/observable';
import type { ShadowChunkModule } from './shadowChunk';
import { log } from '../logging/runtimeLog';
import { isUnlit } from './environment/toneCurve';

/** The default shadow-map edge, in texels. */
export const DEFAULT_SHADOW_MAP_SIZE = 1024;
/** The ceiling a setting cannot raise. */
export const SHADOW_MAP_SIZE_MAX = 2048;
/** Beyond this distance from the camera the cascades stop; the budget for a walkable world. */
export const SHADOW_MAX_DISTANCE_M = 150;
const CASCADES = 3;
/**
 * A directional light's depth bias: 0.005 at the default map size under the default look, and 0.002 for a sun a
 * world brings. A cascade's depth is about half its width, so a bias is a fixed share of a cascade's width, and a
 * map of half the size has texels twice as wide: the same bias is then half as many texels, and a surface the sun
 * meets at a slant shades itself in stripes. So below the default size either bias is scaled by how much larger the
 * texels are, which keeps it the same number of texels; at the default size and above it is as it was.
 */
const BIAS_AT_DEFAULT = 0.005;
export const PLAIN_SUN_BIAS = 0.002;
export const biasFor = (mapSize: number, defaultLook = true): number =>
  (defaultLook ? BIAS_AT_DEFAULT : PLAIN_SUN_BIAS) * Math.max(1, DEFAULT_SHADOW_MAP_SIZE / Math.max(1, mapSize));

export type ShadowGeneratorKind = 'cascaded' | 'directional' | 'spot';

export interface ShadowReport {
  mapSize: number;
  generators: Array<{ tag: string; kind: ShadowGeneratorKind; casters: number }>;
  declined: Array<{ tag: string; reason: string }>;
  /** How far from the eye the shadows reach, while any light casts them. */
  reach?: number;
}

/** How a light was offered. */
export interface AttachOptions {
  /** Not the author's ask (the shell's default sun, a model's light): a decline is reported, not warned. */
  quiet?: boolean;
  /** A model brought the light: of its spot lights, one per world casts. */
  fromAsset?: boolean;
}

export interface ShadowRig {
  /** A light that declared cast-shadows: give it a generator, or decline and say why. */
  attach(light: Light, tag: string, options?: AttachOptions): Promise<void>;
  /** The light no longer casts: its generator, or its place in the queue, is given up. */
  detach(light: Light): void;
  /** Meshes the world built: they cast into every generator and receive shadows. */
  track(meshes: readonly AbstractMesh[]): void;
  /**
   * Whether the world has the default look (off unless told): then meshes drawn unlit neither cast nor receive, and
   * a directional light's bias follows the map size. Off again, both are as every world had them.
   */
  setDefaultLook(on: boolean): void;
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

/**
 * The camera the visitor sees through. With more than one camera drawing, the first in the scene's list is the
 * visitor's view and the rest are the world's own; the active camera may be whichever drew last.
 */
export function visitorEye(scene: Pick<Scene, 'activeCamera' | 'activeCameras'>): Camera | null {
  const list = scene.activeCameras;
  return list && list.length > 0 ? list[0]! : scene.activeCamera;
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
  options: {
    mapSize: number;
    loader?: () => Promise<ShadowChunkModule>;
    engineKind?: string;
    /** Told of every light offered, before the rig decides: the session stands its default look down for a world's own. */
    offered?: (light: Light) => void;
  },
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
  const waiting: Array<{ light: Light; tag: string; options: AttachOptions }> = [];
  const loader = options.loader ?? defaultLoader;
  const offered = options.offered;
  let chunk: Promise<ShadowChunkModule> | undefined;
  const generators: Array<{ tag: string; kind: ShadowGeneratorKind; generator: ShadowGenerator; light: Light }> = [];
  const declined: Array<{ tag: string; reason: string }> = [];
  const casters = new Set<AbstractMesh>();
  const disposeObservers = new Map<AbstractMesh, Observer<Node>>();
  /** Meshes drawn unlit, held back while the default look is on. */
  const unlitHeld = new Set<AbstractMesh>();
  let look = false;
  let disposed = false;
  // The directional slot is claimed before the chunk is awaited, not when the
  // generator exists: two glbs loading together, each with a sun, both reach
  // this point before either has a generator, and only one may have it. A
  // holder removed before its generator exists gives the slot up at once.
  let directionalTag: string | undefined;
  let directionalHolder: Light | undefined;
  /** Each light's latest attach still waiting for the chunk; a detach or a newer attach supersedes it. */
  const pending = new Map<Light, number>();
  let attachSeq = 0;
  /** The one spot light from a model that casts, claimed the same way. */
  let assetSpotTag: string | undefined;

  const loadChunk = (): Promise<ShadowChunkModule> => {
    if (!chunk) {
      chunk = loader().then(async (m) => {
        if (options.engineKind === 'webgpu') await m.loadWebGPUShadowShaders();
        return m;
      });
    }
    return chunk;
  };

  const decline = (tag: string, reason: string, quiet = false): void => {
    declined.push({ tag, reason });
    if (quiet) log.debug(`[webverse] light '${tag}': no shadow — ${reason}`);
    else log.warn(`[webverse] light '${tag}': cast-shadows declined — ${reason}`);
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
    const cam = visitorEye(scene);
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
    async attach(light, tag, options = {}) {
      if (disposed) return;
      offered?.(light);
      const quiet = options.quiet === true;
      if (mapSize === 0) {
        decline(tag, 'shadows are off in this client (shadow-map size 0)', quiet);
        waiting.push({ light, tag, options });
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
        if (directionalHolder !== undefined && directionalHolder.isDisposed()) {
          directionalTag = undefined;
          directionalHolder = undefined;
        }
        if (directionalTag !== undefined) {
          decline(tag, `one cascaded generator per world — shadows come from the directional light '${directionalTag}'`, quiet);
          return;
        }
        directionalTag = tag;
        directionalHolder = light;
      }
      const assetSpot = className === 'SpotLight' && options.fromAsset === true;
      if (assetSpot) {
        if (assetSpotTag !== undefined) {
          decline(tag, `one spot light from a model casts per world — the spot light '${assetSpotTag}' does`, true);
          return;
        }
        assetSpotTag = tag;
      }
      const ticket = ++attachSeq;
      pending.set(light, ticket);
      const release = (): void => {
        if (directionalHolder === light) {
          directionalTag = undefined;
          directionalHolder = undefined;
        }
        if (assetSpot && assetSpotTag === tag) assetSpotTag = undefined;
      };
      let m: ShadowChunkModule;
      try {
        m = await loadChunk();
      } catch (err) {
        if (pending.get(light) === ticket) pending.delete(light);
        release();
        log.warn(`[webverse] light '${tag}': the shadow chunk failed to load — no shadows`, err);
        return;
      }
      const current = pending.get(light) === ticket;
      if (current) pending.delete(light);
      if (disposed || light.isDisposed() || !current) {
        if (!current && pending.has(light)) return; // a newer attach of the same light holds the slot
        release();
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
      if (kind === 'spot') m.fitSpotShadow(light as unknown as { range: number; shadowMinZ: number; shadowMaxZ: number }, generator, SHADOW_MAX_DISTANCE_M);
      else generator.bias = biasFor(mapSize, look);
      generator.normalBias = 0.02;
      const held = { tag, kind, generator, light };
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
        release();
      });
    },
    detach(light) {
      if (disposed) return;
      const queued = waiting.findIndex((w) => w.light === light);
      if (queued >= 0) waiting.splice(queued, 1);
      const at = generators.findIndex((g) => g.light === light);
      if (at < 0) {
        // Still coming: it is given up when the chunk arrives, and its slot now.
        pending.delete(light);
        if (directionalHolder === light) {
          directionalTag = undefined;
          directionalHolder = undefined;
        }
        return;
      }
      const [held] = generators.splice(at, 1);
      held!.generator.dispose();
      if (directionalHolder === light) {
        directionalTag = undefined;
        directionalHolder = undefined;
      }
      if (assetSpotTag === held!.tag) assetSpotTag = undefined;
      dirty = true;
    },
    track(meshes) {
      if (disposed) return;
      for (const mesh of meshes) {
        if (casters.has(mesh) || mesh.isDisposed()) continue;
        if (look && isUnlit(mesh.material)) {
          unlitHeld.add(mesh);
          continue;
        }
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
    setDefaultLook(on) {
      if (disposed || on === look) return;
      look = on;
      for (const { generator } of generators) {
        if ((generator.getLight() as unknown as Light).getClassName() === 'DirectionalLight') generator.bias = biasFor(mapSize, look);
      }
      dirty = true;
      if (!on) {
        const held = [...unlitHeld].filter((m) => !m.isDisposed());
        unlitHeld.clear();
        this.track(held);
        return;
      }
      for (const mesh of [...casters]) {
        if (!isUnlit(mesh.material)) continue;
        forget(mesh);
        mesh.receiveShadows = false;
        unlitHeld.add(mesh);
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
        if (light.getClassName() === 'DirectionalLight') generator.bias = biasFor(next, look);
        light.shadowEnabled = true;
      }
      if (next > 0) {
        // Lights declined while shadows were off: they cast now.
        const again = waiting.splice(0);
        for (const w of again) {
          const at = declined.findIndex((d) => d.tag === w.tag);
          if (at >= 0) declined.splice(at, 1);
          if (!w.light.isDisposed()) await this.attach(w.light, w.tag, w.options);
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
        const c = generator as unknown as { numCascades?: number; shadowMaxZ?: number; splitFrustum?: () => void };
        if (c.numCascades !== undefined) c.numCascades = Math.max(1, detail.cascades);
        if (c.shadowMaxZ !== undefined && detail.distance > 0) c.shadowMaxZ = detail.distance;
        // The cascades are cut from the camera's planes too, which a world may have changed since.
        c.splitFrustum?.();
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
        ...(generators.length > 0 ? { reach: detail.distance } : {}),
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      scene.onBeforeRenderObservable.remove(frameObserver);
      for (const mesh of [...casters]) forget(mesh);
      for (const { generator } of generators.splice(0)) generator.dispose();
      declined.length = 0;
      unlitHeld.clear();
      directionalTag = undefined;
      directionalHolder = undefined;
      assetSpotTag = undefined;
    },
  };
}
