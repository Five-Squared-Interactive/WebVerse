// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Requirements tier — world-owned environment (conformance §E:
// E.1 background color grammar, E.2 solid-color sky → clear color + neutral
// IBL, E.3 panorama → equirect PhotoDome + skybox IBL, non-pickable /
// non-walkable). Clause-keyed. `//` line comments ONLY (the Vite `/** */`
// block-comment trap). jsdom supplies DOMParser for parseVeml.
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { StandardMaterial, Texture } from '../../src/engine/shaderImports';
import { parseVeml } from '../../src/veml/parser';
import { parseVemlColorValue } from '../../src/scene/environment/vemlColorValue';
import { applyEnvironment } from '../../src/scene/environment/applyEnvironment';
import { resolveSkyConfig } from '../../src/scene/environment/skyConfig';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import type {
  PanoramaDomeModule,
  PanoramaDomeHandle,
} from '../../src/scene/environment/photoDomeChunk';
import type {
  ProceduralSkyModule,
  ProceduralSkyHandle,
} from '../../src/scene/environment/skyChunk';
import type { NeutralEnvironmentHandle } from '../../src/scene/environment/neutralEnvironment';
import type { EntityRegistry } from '../../src/scene/entityRegistry';
import type { VemlBackground, VemlLiteProceduralSky } from '../../src/veml/documentModel';

const BASE = 'https://worlds.example.com/demo/index.veml';

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

// NullEngine cannot create the real RawCubeTexture — inject a Texture stand-in.
function fakeNeutral(scene: Scene): NeutralEnvironmentHandle {
  const texture = new Texture(null, scene);
  scene.environmentTexture = texture;
  return {
    texture: texture as unknown as NeutralEnvironmentHandle['texture'],
    dispose() {
      if (scene.environmentTexture === texture) scene.environmentTexture = null;
      texture.dispose();
    },
  };
}

// Fake panorama chunk exposing the dome mesh so E.3 can assert pickability.
function fakePanorama(): {
  loader: () => Promise<PanoramaDomeModule>;
  domeMesh: () => { isPickable: boolean; uniqueId: number } | null;
} {
  let mesh: ReturnType<typeof CreateBox> | null = null;
  const loader = async (): Promise<PanoramaDomeModule> => ({
    async createPanoramaDome(_url, scene): Promise<PanoramaDomeHandle> {
      const m = CreateBox('panoramaDome', { size: 1000 }, scene);
      const mat = new StandardMaterial('panoramaDomeMat', scene);
      m.material = mat;
      mesh = m;
      const ibl = new Texture(null, scene);
      scene.environmentTexture = ibl;
      return {
        iblApplied: true,
        setPickableFalse() {
          m.isPickable = false;
        },
        dispose() {
          if (scene.environmentTexture === ibl) scene.environmentTexture = null;
          ibl.dispose();
          mat.dispose();
          m.dispose();
        },
      };
    },
  });
  return { loader, domeMesh: () => mesh };
}

function bgOf(colorOrPanorama: string, isColor: boolean) {
  const inner = isColor
    ? `<color>${colorOrPanorama}</color>`
    : `<panorama>${colorOrPanorama}</panorama>`;
  const doc = parseVeml(
    `<?xml version="1.0"?><veml><metadata><title>t</title></metadata>` +
      `<environment><background>${inner}</background></environment></veml>`,
    BASE,
  );
  if (!doc.ok) throw new Error('parse failed');
  return doc.document.environment.background;
}

describe('E.1 — background color grammar (ProcessColor)', () => {
  it('E.1: hex #rrggbb / #rrggbbaa parse per FromHex (6/8 digits, /255)', () => {
    expect(parseVemlColorValue('#ff0000')).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    expect(parseVemlColorValue('#00000080').a).toBeCloseTo(128 / 255, 6);
  });

  it('E.1: color(r g b a) / color(r,g,b,a) — 1==FF, >1==HDR (preserved)', () => {
    expect(parseVemlColorValue('color(1 1 1 1)')).toEqual({ r: 1, g: 1, b: 1, a: 1 });
    expect(parseVemlColorValue('color(1,0,0,1)')).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    expect(parseVemlColorValue('color(2 0 0 1)').r).toBe(2); // HDR preserved
  });

  it('E.1: the 9 Unity named colors are case-insensitive with Unity constants', () => {
    expect(parseVemlColorValue('WHITE')).toEqual({ r: 1, g: 1, b: 1, a: 1 });
    expect(parseVemlColorValue('green')).toEqual({ r: 0, g: 1, b: 0, a: 1 }); // VEML's pure green, not HTML's
  });

  it('E.1: malformed / unknown → the Unity gray fallback, never throws', () => {
    expect(() => parseVemlColorValue('notacolor')).not.toThrow();
    expect(parseVemlColorValue('notacolor')).toEqual({ r: 0.5, g: 0.5, b: 0.5, a: 0.5 });
  });
});

describe('E.2 — solid-color sky → clear color + neutral IBL', () => {
  it('E.2: a color-background world sets scene.clearColor to the parsed color (alpha 1) + an environmentTexture (IBL)', async () => {
    const w = makeScene();
    const bg = bgOf('color(1 0 0 1)', true);
    const env = await applyEnvironment(bg, w.scene, { neutralEnvironmentFactory: fakeNeutral });

    expect(w.scene.clearColor.r).toBe(1);
    expect(w.scene.clearColor.g).toBe(0);
    expect(w.scene.clearColor.b).toBe(0);
    expect(w.scene.clearColor.a).toBe(1); // opaque sky
    expect(w.scene.environmentTexture).not.toBeNull(); // neutral IBL

    env.dispose();
    w.dispose();
  });
});

describe('E.3 — panorama → equirect PhotoDome + skybox IBL, non-pickable / non-walkable', () => {
  it('E.3: a panorama-background world builds the (code-split) dome, sets IBL, and the dome is non-pickable AND not registry-walkable', async () => {
    const w = makeScene();
    const registry = createEntityRegistry(); // the walkable source (registry-owned only)
    const pano = fakePanorama();
    const bg = bgOf('sky.jpg', false);

    const env = await applyEnvironment(bg, w.scene, { panoramaChunkLoader: pano.loader });

    const dome = pano.domeMesh()!;
    expect(dome).not.toBeNull();
    expect(dome.isPickable).toBe(false); // never pickable
    expect(w.scene.environmentTexture).not.toBeNull(); // skybox-derived IBL

    // Never walkable — the dome is NOT a registry entity, so it can never
    // appear in the registry-backed walkable set (the grounding source).
    const walkableIds = registry.walkableMeshes().map((m) => m.uniqueId);
    expect(walkableIds).not.toContain(dome.uniqueId);
    expect(registry.walkableMeshes().length).toBe(0);

    env.dispose();
    w.dispose();
  });
});

// ---- lite-procedural-sky (E.4 construction, E.5 sun binding) ----

// A fake sky chunk exposing the dome mesh so E.4 can assert pickability, plus
// the last sun direction so E.5 can assert the bind.
function fakeSky(): {
  loader: () => Promise<ProceduralSkyModule>;
  dome: () => { isPickable: boolean; uniqueId: number } | null;
  lastSunDir: () => Vector3 | null;
} {
  let mesh: ReturnType<typeof CreateBox> | null = null;
  let lastSunDir: Vector3 | null = null;
  const loader = async (): Promise<ProceduralSkyModule> => ({
    createProceduralSky(_config, scene): ProceduralSkyHandle {
      const m = CreateBox('proceduralSkyDome', { size: 2000 }, scene);
      const mat = new StandardMaterial('proceduralSkyMaterial', scene);
      m.material = mat;
      mesh = m;
      return {
        setPickableFalse() {
          m.isPickable = false;
        },
        setSunDirection(d) {
          lastSunDir = d.clone();
        },
        isReady() {
          return true;
        },
        dispose() {
          mat.dispose();
          m.dispose();
        },
      };
    },
  });
  return { loader, dome: () => mesh, lastSunDir: () => lastSunDir };
}

function fakeRegistry(tagToType: Record<string, string>): EntityRegistry {
  return {
    findByTag(tag: string) {
      const t = Object.prototype.hasOwnProperty.call(tagToType, tag) ? tagToType[tag] : undefined;
      return t === undefined ? undefined : ({ tag, type: t } as never);
    },
  } as unknown as EntityRegistry;
}

const skyBg = (sky: VemlLiteProceduralSky): VemlBackground => ({
  kind: 'lite-procedural-sky',
  sky,
});

describe('E.4 — lite-procedural-sky construction (XSD defaults; non-pickable/non-walkable)', () => {
  it('E.4: a defaults-only sky renders a non-pickable, non-walkable dome from the XSD defaults', async () => {
    const w = makeScene();
    const registry = createEntityRegistry(); // the walkable source
    const sky = fakeSky();
    const env = await applyEnvironment(skyBg({}), w.scene, {
      skyChunkLoader: sky.loader,
      neutralEnvironmentFactory: fakeNeutral,
    });

    expect(env.info.kind).toBe('lite-procedural-sky');
    const dome = sky.dome()!;
    expect(dome.isPickable).toBe(false); // never pickable
    expect(w.scene.environmentTexture).not.toBeNull(); // neutral IBL for PBR
    // never walkable — the dome is not a registry entity.
    expect(registry.walkableMeshes().map((m) => m.uniqueId)).not.toContain(dome.uniqueId);

    // The config resolved from the XSD defaults (VEML.xsd:72–130).
    const cfg = resolveSkyConfig({});
    expect(cfg.groundEnabled).toBe(true);
    expect(cfg.sunEnabled).toBe(true);
    expect(cfg.horizonSkyBlend).toBe(0.579);

    env.dispose();
    w.dispose();
  });

  it('E.4: an OUT-OF-RANGE attribute falls back to the default with a warning, never failing the load (AC3)', async () => {
    const warn = vi.fn();
    // A range violation substitutes the default and keeps rendering, rather
    // than leaving the world with no sky.
    const cfg = resolveSkyConfig({ horizonSkyBlend: 9, groundHeight: 3 }, warn);
    expect(cfg.horizonSkyBlend).toBe(0.579); // default
    expect(cfg.groundHeight).toBe(-0.02); // default
    expect(warn).toHaveBeenCalled();

    // And the load still produces a sky (does not fail).
    const w = makeScene();
    const sky = fakeSky();
    const env = await applyEnvironment(skyBg({ horizonSkyBlend: 9 }), w.scene, {
      skyChunkLoader: sky.loader,
      neutralEnvironmentFactory: fakeNeutral,
    });
    expect(env.info.kind).toBe('lite-procedural-sky');
    expect(sky.dome()).not.toBeNull();
    env.dispose();
    w.dispose();
  });
});

describe('E.5 — sun binding deferred until after entities; missing-sun fallback', () => {
  it('E.5: sun-entity-tag binds to the named light AFTER build and drives the sun direction', async () => {
    const w = makeScene();
    const sky = fakeSky();
    new DirectionalLight('light:sun', new Vector3(0, -1, 0), w.scene); // the built sun
    const env = await applyEnvironment(skyBg({ sunEntityTag: 'sun' }), w.scene, {
      skyChunkLoader: sky.loader,
      neutralEnvironmentFactory: fakeNeutral,
    });

    expect(env.info.sky?.sunBound).toBe(false); // deferred — not yet bound
    env.bindSunAfterEntities!(fakeRegistry({ sun: 'light' }), w.scene);
    expect(env.info.sky?.sunBound).toBe(true);
    // Sky-space sun direction = −light.direction = (0,1,0).
    expect(sky.lastSunDir()!.y).toBeCloseTo(1, 6);

    env.dispose();
    w.dispose();
  });

  it('E.5: missing / non-light sun-entity-tag → default sun direction fallback + warn, never fails', async () => {
    const w = makeScene();
    const sky = fakeSky();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const env = await applyEnvironment(skyBg({ sunEntityTag: 'ghost' }), w.scene, {
      skyChunkLoader: sky.loader,
      neutralEnvironmentFactory: fakeNeutral,
    });
    expect(() => env.bindSunAfterEntities!(fakeRegistry({}), w.scene)).not.toThrow();
    expect(env.info.sky?.sunBound).toBe(false); // fell back
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    env.dispose();
    w.dispose();
  });
});

// ---- fog (E.6) + the default lighting profile (E.7) ----
// Lite fog is exponential with a density in [0,1], applied only when lite-fog
// is present and fog-enabled is true.

const colorBg = (color: string): VemlBackground => ({ kind: 'color', color });

// A registry whose all() reports the given entity types (only .type is read).
function fakeRegistryAll(types: string[]): EntityRegistry {
  return {
    all: () => types.map((type, i) => ({ id: `e${i}`, tag: `t${i}`, type, status: 'loaded' })),
  } as unknown as EntityRegistry;
}

describe('E.6 — lite fog → exponential scene fog (Unity FogMode.Exponential)', () => {
  it('E.6: fog-enabled → FOGMODE_EXP with the parsed color + density; absent/disabled → none', async () => {
    const w = makeScene();
    const env = await applyEnvironment(colorBg('#101010ff'), w.scene, {
      neutralEnvironmentFactory: fakeNeutral,
      liteFog: { fogEnabled: true, color: '#808080ff', density: 0.03 },
    });
    // Lite fog is plain exponential: Babylon FOGMODE_EXP, NOT EXP2.
    expect(w.scene.fogMode).toBe(Scene.FOGMODE_EXP);
    expect(env.info.fog.mode).toBe('exp');
    expect(env.info.fog.density).toBe(0.03);
    expect(w.scene.fogColor.r).toBeCloseTo(0x80 / 255, 4); // color via parseVemlColorValue
    env.dispose();
    expect(w.scene.fogMode).toBe(Scene.FOGMODE_NONE); // reset on dispose (baseline)
    w.dispose();

    const w2 = makeScene();
    const env2 = await applyEnvironment(colorBg('#101010ff'), w2.scene, {
      neutralEnvironmentFactory: fakeNeutral,
    });
    expect(env2.info.fog.mode).toBe('none'); // absent lite-fog → no fog
    env2.dispose();
    w2.dispose();
  });

  it('E.6: out-of-range density → clamp + warn + still EXP (Unity returns false / no fog — registered deviation)', async () => {
    const w = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const env = await applyEnvironment(colorBg('#101010ff'), w.scene, {
      neutralEnvironmentFactory: fakeNeutral,
      liteFog: { fogEnabled: true, color: 'gray', density: 5 },
    });
    expect(w.scene.fogMode).toBe(Scene.FOGMODE_EXP); // still renders (never-fail)
    expect(w.scene.fogDensity).toBe(1); // clamped
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    env.dispose();
    w.dispose();
  });
});

describe('E.7 — default lighting profile (v4-native; Unity injects no auto-lighting)', () => {
  it('E.7: color background + ZERO declared lights → hemispheric + directional key injected (+ the 3.1 neutral IBL)', async () => {
    const w = makeScene();
    const env = await applyEnvironment(colorBg('#202020ff'), w.scene, {
      neutralEnvironmentFactory: fakeNeutral,
    });
    const before = w.scene.lights.length;

    env.applyDefaultLightingAfterEntities!(fakeRegistryAll([]), w.scene);

    expect(env.info.defaultLightingProfileApplied).toBe(true);
    expect(w.scene.lights.length).toBe(before + 2);
    const types = w.scene.lights.map((l) => l.getClassName());
    expect(types).toContain('HemisphericLight');
    expect(types).toContain('DirectionalLight');
    expect(w.scene.environmentTexture).not.toBeNull(); // neutral IBL reused, untouched

    env.dispose();
    expect(w.scene.lights.length).toBe(before); // profile disposed on unload
    w.dispose();
  });

  it('E.7: same world WITH a declared light → NO default profile; the world lights are authoritative (AC3)', async () => {
    const w = makeScene();
    const env = await applyEnvironment(colorBg('#202020ff'), w.scene, {
      neutralEnvironmentFactory: fakeNeutral,
    });
    const before = w.scene.lights.length;

    env.applyDefaultLightingAfterEntities!(fakeRegistryAll(['light']), w.scene);

    expect(env.info.defaultLightingProfileApplied).toBe(false);
    expect(w.scene.lights.length).toBe(before); // nothing injected
    env.dispose();
    w.dispose();
  });

  it('E.7: panorama + ZERO lights → the rig is ALSO injected (superset; primitives not black)', async () => {
    // A StandardMaterial primitive gets no diffuse light from a skybox IBL, so
    // without the rig a zero-`light` panorama world would render its
    // primitives BLACK. The count-gated rig
    // applies to EVERY background kind on top of the branch's own IBL/sun.
    const w = makeScene();
    const pano = fakePanorama();
    const env = await applyEnvironment(bgOf('sky.jpg', false), w.scene, {
      neutralEnvironmentFactory: fakeNeutral,
      panoramaChunkLoader: pano.loader,
    });
    const before = w.scene.lights.length;
    env.applyDefaultLightingAfterEntities!(fakeRegistryAll([]), w.scene);
    expect(env.info.defaultLightingProfileApplied).toBe(true);
    expect(w.scene.lights.length).toBe(before + 2); // hemi + key
    env.dispose();
    w.dispose();
  });

  it('E.7: panorama + >=1 declared light → NO injection (world lights authoritative, AC3)', async () => {
    const w = makeScene();
    const pano = fakePanorama();
    const env = await applyEnvironment(bgOf('sky.jpg', false), w.scene, {
      neutralEnvironmentFactory: fakeNeutral,
      panoramaChunkLoader: pano.loader,
    });
    const before = w.scene.lights.length;
    env.applyDefaultLightingAfterEntities!(fakeRegistryAll(['light']), w.scene);
    expect(env.info.defaultLightingProfileApplied).toBe(false);
    expect(w.scene.lights.length).toBe(before);
    env.dispose();
    w.dispose();
  });
});

// ---- PBR material fidelity (E.8) + embedded-light/IBL rejection (E.9) ----
// Babylon's PBRMaterial consumes the glTF-2.0 material model, so the channel
// semantics asserted here are the glTF spec's. FR6's embedded-light rejection
// (KHR_lights_punctual lights are not imported as scene lights) is a v4-native
// policy (registered deviation E.9). Fidelity is verified by property
// assertions + a live reviewed capture, NOT headless pixels, which a headless
// renderer cannot produce faithfully — the golden world's LIVE render is in
// tests/e2e/golden-materials.spec.ts.
const importGltfChunk = () => import('../../src/engine/gltfChunk');
function readGlb(name: string): ArrayBuffer {
  const b = readFileSync(join(process.cwd(), 'tests', 'fixtures', 'assets', name));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}

describe('E.8 — PBR channel fidelity (glb → PBRMaterial; glTFast parity)', () => {
  it('E.8: the golden glb maps base-color / metal-rough / normal / emissive / alpha / double-sided onto PBRMaterial channels', async () => {
    const { loadGlbContainer } = await importGltfChunk();
    const w = makeScene();
    const container = await loadGlbContainer(readGlb('golden-materials.glb'), w.scene, 'golden');
    const byName = new Map(
      container.materials
        .filter((m) => m.getClassName() === 'PBRMaterial')
        .map((m) => [m.name, m as unknown as { albedoColor: { r: number }; metallic: number | null; roughness: number | null; bumpTexture: unknown; emissiveColor: { g: number }; emissiveTexture: unknown; transparencyMode: number | null; backFaceCulling: boolean }]),
    );
    // base color + metal/rough
    expect(byName.get('base-color')!.albedoColor.r).toBeCloseTo(0.8, 2);
    expect(byName.get('metal-rough-metallic')!.metallic).toBeCloseTo(1, 3);
    expect(byName.get('metal-rough-dielectric')!.roughness).toBeCloseTo(0.9, 3);
    // normal + emissive
    expect(byName.get('normal-mapped')!.bumpTexture).not.toBeNull();
    expect(byName.get('emissive')!.emissiveColor.g).toBeCloseTo(0.9, 2);
    expect(byName.get('emissive')!.emissiveTexture).not.toBeNull();
    // alpha modes (Babylon: OPAQUE=null|0, ALPHATEST=1, ALPHABLEND=2)
    const opaque = byName.get('alpha-opaque')!.transparencyMode;
    expect(opaque === null || opaque === 0).toBe(true);
    expect(byName.get('alpha-mask')!.transparencyMode).toBe(1);
    expect(byName.get('alpha-blend')!.transparencyMode).toBe(2);
    // double-sided → backFaceCulling false
    expect(byName.get('double-sided')!.backFaceCulling).toBe(false);
    w.dispose();
  });
});

describe('E.9 — embedded glb lights / environment(IBL) ignored (FR6; v4-native, deviates from Unity)', () => {
  it('E.9: a glb-embedded KHR_lights_punctual light is stripped on import — the world environment is the only light source', async () => {
    const { loadGlbContainer } = await importGltfChunk();
    const w = makeScene();
    const before = w.scene.lights.length;
    const container = await loadGlbContainer(readGlb('embedded-light.glb'), w.scene, 'lit-glb');
    expect(container.lights.length).toBe(0); // stripped (a plain glTF import would add it)
    container.addAllToScene();
    expect(w.scene.lights.length).toBe(before); // no glb light entered the scene
    w.dispose();
  });

  it('E.9: a glb cannot replace the world scene.environmentTexture (an embedded IBL is rejected)', async () => {
    const { loadGlbContainer } = await importGltfChunk();
    const w = makeScene();
    const sentinel = {} as unknown as NonNullable<Scene['environmentTexture']>;
    w.scene.environmentTexture = sentinel;
    await loadGlbContainer(readGlb('embedded-light.glb'), w.scene, 'lit-glb');
    expect(w.scene.environmentTexture).toBe(sentinel); // world IBL preserved
    w.dispose();
  });
});
