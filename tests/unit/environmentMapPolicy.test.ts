// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Environment-map behavior is WORLD-DECLARED DATA, not shell policy.
//
// Authorial decisions must not be baked into WebVerse as universal constants
// and heuristics: no disabling lights the `lighting` profile declares
// authoritative, no tuned magic numbers applied to every world, no glazing
// coating fired on a material-shape guess, no hemisphere fill colors taken
// from ONE world's sky and compiled into the browser. These tests pin the
// contract:
//
// - environment-map ATTRIBUTES carry the look (intensity/diffuse/specular/
//   glazing-boost/glazing-f0/punctual-lights); absent attributes mean
//   NEUTRAL shell defaults — a declaring world without them renders like any
//   other world, and a world that wants the tuned look says so in its markup.
// - punctual lights are disabled ONLY when the world declares
//   `punctual-lights="exclude"`, and VEML-declared `light` entities
//   (`light:` name prefix) are NEVER disabled — the lighting profile's
//   "world's declared lights are authoritative" holds.
// - glazing coating applies ONLY under declared glazing attributes.
// - the irradiance fill takes its colors from the LOADED equirect's
//   hemisphere means (returned by the cube chunk), never from constants.
// - the glTF default-material remap (Blender-default surface for unassigned
//   meshes) applies to EVERY world, not only environment-map worlds.
import { describe, expect, it, vi } from 'vitest';
import { log } from '../../src/logging/runtimeLog';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { Texture } from '../../src/engine/shaderImports';
import { applyEnvironment } from '../../src/scene/environment/applyEnvironment';
import type { NeutralEnvironmentHandle } from '../../src/scene/environment/neutralEnvironment';
import type { VemlBackground } from '../../src/veml/documentModel';
import type { EntityRegistry } from '../../src/scene/entityRegistry';
import { parseWorld40Xml } from '../../src/veml/parse40';

const URL40 = 'https://worlds.example/lr/index.veml';

function doc40(environmentExtra: string, profiles = '<profile>environment</profile>'): string {
  return `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata><title>t</title>${profiles}</metadata>
  <environment>
    <background color="#404040ff"/>
    ${environmentExtra}
  </environment>
</veml>`;
}

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

function fakeNeutralFactory(scene: Scene): NeutralEnvironmentHandle {
  const texture = new Texture(null, scene);
  texture.name = 'neutralEnvFake';
  scene.environmentTexture = texture;
  return {
    texture: texture as unknown as NeutralEnvironmentHandle['texture'],
    dispose(): void {
      if (scene.environmentTexture === texture) scene.environmentTexture = null;
      texture.dispose();
    },
  };
}

const emptyRegistry = { all: () => [] } as unknown as EntityRegistry;

/** Fake equirect chunk: resolves a stand-in cube + KNOWN hemisphere means. */
function fakeCubeLoader(scene: Scene): {
  loader: () => Promise<never>;
} {
  const loader = async (): Promise<never> =>
    ({
      createEquirectCubeTexture: async () => ({
        cube: new Texture(null, scene),
        skyAverage: [0.5, 0.6, 0.4] as [number, number, number],
        groundAverage: [0.2, 0.1, 0.1] as [number, number, number],
      }),
    }) as never;
  return { loader };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}

function envMapBackground(extra: Record<string, unknown> = {}): VemlBackground {
  return {
    kind: 'color',
    color: '#404040ff',
    environmentMap: { raw: 'sky.png', resolved: `${URL40}/../sky.png`, ...extra },
  } as VemlBackground;
}

describe('#76 environment-map attributes are parsed as data', () => {
  it('parses the CANONICAL ingest wire line verbatim (cross-package pin, R7)', () => {
    // MUST stay byte-equal to the line pinned in
    // packages/ingest/tests/unit/environmentMap.test.ts — the two packages
    // hand-maintain this vocabulary, and this
    // twin pin is what makes silent drift break a test on BOTH sides.
    const wire =
      '<environment-map src="assets/sky.abc123.png" intensity="3" diffuse="1.5" ' +
      'specular="0.15" glazing-boost="6.7" glazing-f0="0.6" punctual-lights="exclude"/>';
    const r = parseWorld40Xml(doc40(wire), URL40);
    const bg = r.ok ? r.document.environment.background : undefined;
    const em = bg?.kind === 'color' ? bg.environmentMap : undefined;
    expect(em?.intensity).toBe(3);
    expect(em?.diffuse).toBe(1.5);
    expect(em?.specular).toBe(0.15);
    expect(em?.glazingBoost).toBe(6.7);
    expect(em?.glazingF0).toBe(0.6);
    expect(em?.punctualLights).toBe('exclude');
  });

  it('declared attributes land typed on background.environmentMap', () => {
    const r = parseWorld40Xml(
      doc40(
        '<environment-map src="assets/sky.png" intensity="3" diffuse="1.5" specular="0.15" ' +
          'glazing-boost="6.7" glazing-f0="0.6" punctual-lights="exclude"/>',
      ),
      URL40,
    );
    const bg = r.ok ? r.document.environment.background : undefined;
    expect(bg?.kind).toBe('color');
    const em = bg?.kind === 'color' ? bg.environmentMap : undefined;
    expect(em?.intensity).toBe(3);
    expect(em?.diffuse).toBe(1.5);
    expect(em?.specular).toBe(0.15);
    expect(em?.glazingBoost).toBe(6.7);
    expect(em?.glazingF0).toBe(0.6);
    expect(em?.punctualLights).toBe('exclude');
  });

  it('absent attributes stay absent (neutral shell defaults)', () => {
    const r = parseWorld40Xml(doc40('<environment-map src="assets/sky.png"/>'), URL40);
    const bg = r.ok ? r.document.environment.background : undefined;
    const em = bg?.kind === 'color' ? bg.environmentMap : undefined;
    expect(em).toBeDefined();
    expect(em?.intensity).toBeUndefined();
    expect(em?.punctualLights).toBeUndefined();
  });

  it('invalid numeric attributes are ignored, never fatal (§2 tolerance)', () => {
    const r = parseWorld40Xml(
      doc40('<environment-map src="assets/sky.png" intensity="banana" specular="-2"/>'),
      URL40,
    );
    const bg = r.ok ? r.document.environment.background : undefined;
    const em = bg?.kind === 'color' ? bg.environmentMap : undefined;
    expect(em).toBeDefined();
    expect(em?.intensity).toBeUndefined();
    expect(em?.specular).toBeUndefined();
  });
});

describe('F1: the shell does not warn about vocabulary it implements', () => {
  it('a declaring world´s parse report carries NO false diagnostics', () => {
    const r = parseWorld40Xml(doc40('<environment-map src="assets/sky.png" intensity="3"/>'), URL40);
    expect(r.ok).toBe(true);
    const warnings = r.ok ? r.report.warnings : [];
    // The element is READ AND HONORED here — it is not unknown to this shell.
    expect(warnings.some((w) => w.path === '<environment-map>')).toBe(false);
    // The environment profile IS implemented — "core behavior applies" would
    // be false reporting, and diagnostics must be honest.
    expect(warnings.some((w) => w.path.includes("'environment' not implemented"))).toBe(false);
  });

  it('WITHOUT the profile the unknown-element warning honestly remains (§2)', () => {
    const r = parseWorld40Xml(
      doc40('<environment-map src="assets/sky.png"/>', '<profile>lighting</profile>'),
      URL40,
    );
    expect(r.ok).toBe(true);
    const warnings = r.ok ? r.report.warnings : [];
    expect(warnings.some((w) => w.path === '<environment-map>')).toBe(true);
  });
});

describe('F2: a declared environment map stands the default rig down', () => {
  it('a light-less declaring world gets NO default lighting rig', async () => {
    const w = makeScene();
    const env = await applyEnvironment(envMapBackground(), w.scene, {
      neutralEnvironmentFactory: fakeNeutralFactory,
      equirectCubeLoader: fakeCubeLoader(w.scene).loader,
    });
    env.applyDefaultLightingAfterEntities?.(emptyRegistry, w.scene, 0);
    // The environment IS the world-declared lighting — the default rig
    // stacking on top of fill + specular would double-light (the lighting
    // profile's stand-down rule, applied to the environment declaration).
    expect(env.info.defaultLightingProfileApplied).toBe(false);
    expect(w.scene.lights.length).toBe(0);
    env.dispose();
    w.dispose();
  });

  it('a light-less NON-declaring world still gets the default rig (AC2 unchanged)', async () => {
    const w = makeScene();
    const env = await applyEnvironment({ kind: 'color', color: '#404040ff' }, w.scene, {
      neutralEnvironmentFactory: fakeNeutralFactory,
    });
    env.applyDefaultLightingAfterEntities?.(emptyRegistry, w.scene, 0);
    expect(env.info.defaultLightingProfileApplied).toBe(true);
    env.dispose();
    w.dispose();
  });
});

describe('G1: the default-rig decision follows background swaps', () => {
  it('swapping a rig-lit world TO an environment map disposes the rig (no double-light)', async () => {
    const w = makeScene();
    const env = await applyEnvironment({ kind: 'color', color: '#404040ff' }, w.scene, {
      neutralEnvironmentFactory: fakeNeutralFactory,
      equirectCubeLoader: fakeCubeLoader(w.scene).loader,
    });
    env.applyDefaultLightingAfterEntities?.(emptyRegistry, w.scene, 0);
    expect(env.info.defaultLightingProfileApplied).toBe(true);
    const rigLights = w.scene.lights.length;
    expect(rigLights).toBeGreaterThan(0);
    await env.setBackground?.(envMapBackground());
    // The environment terms are the world's lighting now — the rig must go.
    expect(env.info.defaultLightingProfileApplied).toBe(false);
    expect(w.scene.lights.length).toBeLessThan(rigLights);
    env.dispose();
    w.dispose();
  });

  it('swapping a light-less environment world TO a plain color injects the rig (never dim)', async () => {
    const w = makeScene();
    const env = await applyEnvironment(envMapBackground(), w.scene, {
      neutralEnvironmentFactory: fakeNeutralFactory,
      equirectCubeLoader: fakeCubeLoader(w.scene).loader,
    });
    env.applyDefaultLightingAfterEntities?.(emptyRegistry, w.scene, 0);
    expect(env.info.defaultLightingProfileApplied).toBe(false);
    await env.setBackground?.({ kind: 'color', color: '#ffffffff' });
    expect(env.info.defaultLightingProfileApplied).toBe(true);
    expect(w.scene.lights.length).toBeGreaterThan(0);
    env.dispose();
    w.dispose();
  });
});

describe('G2: a FAILED environment map falls back to the default rig', () => {
  it('a light-less declaring world whose image cannot be read gets the rig, not a dim world', async () => {
    const w = makeScene();
    const failingLoader = async (): Promise<never> =>
      ({ createEquirectCubeTexture: async () => null }) as never;
    const env = await applyEnvironment(envMapBackground(), w.scene, {
      neutralEnvironmentFactory: fakeNeutralFactory,
      equirectCubeLoader: failingLoader,
    });
    env.applyDefaultLightingAfterEntities?.(emptyRegistry, w.scene, 0);
    expect(env.info.defaultLightingProfileApplied).toBe(false); // stood down, pending install
    await flush();
    // The environment terms provably never arrived — the stand-down
    // justification is gone; degrade to the rig, never to dim.
    expect(env.info.defaultLightingProfileApplied).toBe(true);
    expect(w.scene.lights.length).toBeGreaterThan(0);
    env.dispose();
    w.dispose();
  });
});

describe('H1: an in-flight environment load cannot outlive its layer (swap race)', () => {
  /** A loader whose result is released manually — models the seconds-wide
   * load window of a real corpus glb during which a script can swap. */
  function deferredCubeLoader(scene: Scene): {
    loader: () => Promise<never>;
    resolve: (call?: number) => void;
    fail: (call?: number) => void;
  } {
    const gates: Array<{ release: (v: unknown) => void; reject: (e: unknown) => void }> = [];
    const loader = async (): Promise<never> =>
      ({
        createEquirectCubeTexture: async () => {
          await new Promise((release, reject) => {
            gates.push({ release, reject });
          });
          return {
            cube: new Texture(null, scene),
            skyAverage: [0.5, 0.5, 0.5] as [number, number, number],
            groundAverage: [0.2, 0.2, 0.2] as [number, number, number],
          };
        },
      }) as never;
    return {
      loader,
      resolve: (call = 0) => gates[call]?.release(undefined),
      fail: (call = 0) => gates[call]?.reject(new Error('dead')),
    };
  }

  it('a stale SUCCESS neither clobbers the new layer nor leaks a fill light', async () => {
    const w = makeScene();
    const gate = deferredCubeLoader(w.scene);
    const env = await applyEnvironment(envMapBackground(), w.scene, {
      neutralEnvironmentFactory: fakeNeutralFactory,
      equirectCubeLoader: gate.loader,
    });
    env.applyDefaultLightingAfterEntities?.(emptyRegistry, w.scene, 0);
    await env.setBackground?.({ kind: 'color', color: '#ffffffff' });
    const liveTexture = w.scene.environmentTexture;
    gate.resolve(0); // the DEAD layer's load completes now
    await flush();
    expect(w.scene.environmentTexture).toBe(liveTexture); // not clobbered
    expect(w.scene.lights.find((l) => l.name === 'environmentIrradianceFill')).toBeUndefined();
    env.dispose();
    w.dispose();
  });

  it('a stale FAILURE does not poison the new background´s rig decision', async () => {
    const w = makeScene();
    const gate = deferredCubeLoader(w.scene);
    const env = await applyEnvironment(envMapBackground(), w.scene, {
      neutralEnvironmentFactory: fakeNeutralFactory,
      equirectCubeLoader: gate.loader,
    });
    env.applyDefaultLightingAfterEntities?.(emptyRegistry, w.scene, 0);
    // Swap to a SECOND environment background whose declaration is healthy.
    // NOTE: options (and thus the loader) are per-applyEnvironment, so the
    // new layer shares the deferred loader — but its own gate never fires in
    // this test; only the OLD layer's failure does.
    await env.setBackground?.(envMapBackground({ diffuse: 2 }));
    expect(env.info.defaultLightingProfileApplied).toBe(false);
    gate.fail(0); // ONLY the DEAD layer's load fails; the live one stays pending
    await flush();
    // The live background still declares a (pending) environment — a dead
    // layer's failure is not its news; no rig may appear.
    expect(env.info.defaultLightingProfileApplied).toBe(false);
    env.dispose();
    w.dispose();
  });
});

describe('I1: scene.environmentIntensity is layer-owned state, restored on swap', () => {
  it('leaving an intensity-3 environment background restores the multiplier', async () => {
    const w = makeScene();
    const before = w.scene.environmentIntensity;
    const env = await applyEnvironment(envMapBackground({ intensity: 3 }), w.scene, {
      neutralEnvironmentFactory: fakeNeutralFactory,
      equirectCubeLoader: fakeCubeLoader(w.scene).loader,
    });
    env.applyDefaultLightingAfterEntities?.(emptyRegistry, w.scene, 0);
    await flush();
    expect(w.scene.environmentIntensity).toBe(3);
    await env.setBackground?.({ kind: 'color', color: '#ffffffff' });
    // Scene-GLOBAL state the layer mutated must return with the layer —
    // otherwise the next background's neutral IBL renders 3x hot.
    expect(w.scene.environmentIntensity).toBe(before);
    env.dispose();
    w.dispose();
  });
});

describe('F4: the after-entities hook is idempotent', () => {
  it('a second invocation does not double-apply the glazing boost', async () => {
    const w = makeScene();
    const env = await applyEnvironment(
      envMapBackground({ glazingBoost: 2, glazingF0: 0.5 }),
      w.scene,
      {
        neutralEnvironmentFactory: fakeNeutralFactory,
        equirectCubeLoader: fakeCubeLoader(w.scene).loader,
      },
    );
    const glazing = makeGlazingMaterial(w.scene);
    env.applyDefaultLightingAfterEntities?.(emptyRegistry, w.scene, 0);
    env.applyDefaultLightingAfterEntities?.(emptyRegistry, w.scene, 0);
    // A double-run would multiply the boost twice (2 -> 4) and corrupt the
    // dispose-time restore.
    expect(glazing.environmentIntensity).toBe(2);
    env.dispose();
    expect(glazing.environmentIntensity).toBe(1);
    expect(glazing.metallic).toBe(0);
    w.dispose();
  });
});

describe('#76 punctual lights are the world´s call (lighting-profile authority)', () => {
  it('WITHOUT punctual-lights="exclude", asset lights stay enabled', async () => {
    const w = makeScene();
    const env = await applyEnvironment(envMapBackground(), w.scene, {
      neutralEnvironmentFactory: fakeNeutralFactory,
      equirectCubeLoader: fakeCubeLoader(w.scene).loader,
    });
    const assetLight = new PointLight('gltfLight', new Vector3(0, 2, 0), w.scene);
    env.applyDefaultLightingAfterEntities?.(emptyRegistry, w.scene, 1);
    expect(assetLight.isEnabled()).toBe(true);
    env.dispose();
    w.dispose();
  });

  it('WITH punctual-lights="exclude", asset lights disable but REGISTERED light entities stay', async () => {
    const w = makeScene();
    const env = await applyEnvironment(envMapBackground({ punctualLights: 'exclude' }), w.scene, {
      neutralEnvironmentFactory: fakeNeutralFactory,
      equirectCubeLoader: fakeCubeLoader(w.scene).loader,
    });
    const assetLight = new PointLight('gltfLight', new Vector3(0, 2, 0), w.scene);
    const vemlLight = new PointLight('light:desk', new Vector3(1, 2, 0), w.scene);
    // A glb light that happens to collide with the naming convention is NOT
    // spared — sparing derives from the REGISTRY, not from a string match.
    const rogue = new PointLight('light:rogue', new Vector3(2, 2, 0), w.scene);
    const registry = {
      all: () => [{ type: 'light', tag: 'desk' }],
    } as unknown as EntityRegistry;
    env.applyDefaultLightingAfterEntities?.(registry, w.scene, 1);
    expect(assetLight.isEnabled()).toBe(false);
    expect(vemlLight.isEnabled()).toBe(true);
    expect(rogue.isEnabled()).toBe(false);
    env.dispose();
    expect(assetLight.isEnabled()).toBe(true); // re-enabled on dispose
    expect(rogue.isEnabled()).toBe(true);
    w.dispose();
  });

  it('R4: environment-map WITHOUT exclude + several asset lights warns about the starved diffuse term', async () => {
    const warned: string[] = [];
    const spy = vi.spyOn(log, 'warn').mockImplementation((...args: unknown[]) => {
      warned.push(args.map(String).join(' '));
    });
    const w = makeScene();
    const env = await applyEnvironment(envMapBackground(), w.scene, {
      neutralEnvironmentFactory: fakeNeutralFactory,
      equirectCubeLoader: fakeCubeLoader(w.scene).loader,
    });
    for (let i = 0; i < 5; i++) new PointLight('glb' + i, new Vector3(i, 2, 0), w.scene);
    env.applyDefaultLightingAfterEntities?.(emptyRegistry, w.scene, 5);
    expect(warned.some((m) => m.includes('diffuse') && m.includes('punctual'))).toBe(true);
    spy.mockRestore();
    env.dispose();
    w.dispose();
  });
});

interface GlazedShape {
  getClassName(): string;
  alpha: number;
  metallic?: number | null;
  roughness?: number | null;
  environmentIntensity?: number;
}

/**
 * A glass material as the exporter emits it. `marked` carries the glazing
 * key the exporter writes for a window pane (`extras.veml_glazing`, which the
 * loader hands over as `metadata.gltf.extras`); unmarked is the same glass
 * on anything else (a table top, a bottle), which the client must leave alone
 * however it is shaped.
 */
function makeGlazingMaterial(scene: Scene, marked = true, name = 'Glass'): GlazedShape {
  const m = {
    name,
    alpha: 0.25,
    metallic: 0,
    roughness: 0.05,
    environmentIntensity: 1,
    ...(marked ? { metadata: { gltf: { extras: { veml_glazing: 1 } } } } : {}),
    getClassName: () => 'PBRMaterial',
    markAsDirty: () => undefined,
    dispose: () => undefined,
  };
  (scene.materials as unknown as unknown[]).push(m);
  // Shape no longer decides anything: a vertical pane-shaped box either way.
  const pane = CreateBox('pane' + scene.materials.length, { width: 0.02, height: 1, depth: 1 }, scene);
  pane.computeWorldMatrix(true);
  (pane as unknown as { material: unknown }).material = m;
  return m as unknown as GlazedShape;
}

function pushDefaultMaterial(scene: Scene): { metallic: number | null; roughness: number | null } {
  const m = {
    name: '__GLTFLoader._default',
    alpha: 1,
    metallic: 1 as number | null,
    roughness: 1 as number | null,
    getClassName: () => 'PBRMaterial',
    markAsDirty: () => undefined,
    dispose: () => undefined,
  };
  (scene.materials as unknown as unknown[]).push(m);
  return m;
}

describe('#76 glazing coating fires only under declared attributes', () => {
  const fakeGlazingMaterial = (scene: Scene): GlazedShape => makeGlazingMaterial(scene);

  it('no glazing attributes → the author´s dielectric is untouched', async () => {
    const w = makeScene();
    const env = await applyEnvironment(envMapBackground(), w.scene, {
      neutralEnvironmentFactory: fakeNeutralFactory,
      equirectCubeLoader: fakeCubeLoader(w.scene).loader,
    });
    const m = fakeGlazingMaterial(w.scene);
    env.applyDefaultLightingAfterEntities?.(emptyRegistry, w.scene, 0);
    expect(m.metallic).toBe(0);
    expect(m.environmentIntensity).toBe(1);
    env.dispose();
    w.dispose();
  });

  it('declared glazing-boost/glazing-f0 apply and restore on dispose', async () => {
    const w = makeScene();
    const env = await applyEnvironment(
      envMapBackground({ glazingBoost: 2, glazingF0: 0.5 }),
      w.scene,
      {
        neutralEnvironmentFactory: fakeNeutralFactory,
        equirectCubeLoader: fakeCubeLoader(w.scene).loader,
      },
    );
    const m = fakeGlazingMaterial(w.scene);
    env.applyDefaultLightingAfterEntities?.(emptyRegistry, w.scene, 0);
    expect(m.metallic).toBe(0.5);
    expect(m.environmentIntensity).toBe(2);
    env.dispose();
    expect(m.metallic).toBe(0);
    expect(m.environmentIntensity).toBe(1);
    w.dispose();
  });
});

describe('the world says which glass is glazing; the client coats the marked materials only', () => {
  const declared = () => envMapBackground({ glazingBoost: 2, glazingF0: 0.5 });

  it('a marked material is coated; an identical unmarked one on an identical pane-shaped mesh is untouched', async () => {
    const w = makeScene();
    const env = await applyEnvironment(declared(), w.scene, {
      neutralEnvironmentFactory: fakeNeutralFactory,
      equirectCubeLoader: fakeCubeLoader(w.scene).loader,
    });
    const marked = makeGlazingMaterial(w.scene, true, 'Glass__glazing');
    const plain = makeGlazingMaterial(w.scene, false, 'Glass');
    env.applyDefaultLightingAfterEntities?.(emptyRegistry, w.scene, 0);
    expect(marked.environmentIntensity).toBe(2);
    expect(marked.metallic).toBe(0.5);
    expect(plain.environmentIntensity).toBe(1);
    expect(plain.metallic).toBe(0);
    env.dispose();
    expect(marked.environmentIntensity).toBe(1);
    expect(marked.metallic).toBe(0);
    w.dispose();
  });

  it('declared attributes and no marked material is a no-op, and dispose is symmetric', async () => {
    const w = makeScene();
    const env = await applyEnvironment(declared(), w.scene, {
      neutralEnvironmentFactory: fakeNeutralFactory,
      equirectCubeLoader: fakeCubeLoader(w.scene).loader,
    });
    const slab = makeGlazingMaterial(w.scene, false, 'Material.060');
    const bottle = makeGlazingMaterial(w.scene, false, 'BottleGlass');
    const before = w.scene.materials.length;
    env.applyDefaultLightingAfterEntities?.(emptyRegistry, w.scene, 0);
    expect(slab.environmentIntensity).toBe(1);
    expect(bottle.environmentIntensity).toBe(1);
    expect(w.scene.materials.length).toBe(before); // nothing cloned
    env.dispose();
    expect(slab.environmentIntensity).toBe(1);
    expect(bottle.metallic).toBe(0);
    w.dispose();
  });

  it('a marked material is coated whatever its mesh is shaped like, and a mark alone does nothing without the declared attributes', async () => {
    const w = makeScene();
    const env = await applyEnvironment(declared(), w.scene, {
      neutralEnvironmentFactory: fakeNeutralFactory,
      equirectCubeLoader: fakeCubeLoader(w.scene).loader,
    });
    const m = makeGlazingMaterial(w.scene, true, 'Skylight');
    // A horizontal slab shape: the old per-mesh rule would have excluded it.
    const slab = CreateBox('skylight', { width: 2, height: 0.01, depth: 2 }, w.scene);
    slab.computeWorldMatrix(true);
    (slab as unknown as { material: unknown }).material = m;
    env.applyDefaultLightingAfterEntities?.(emptyRegistry, w.scene, 0);
    expect(m.environmentIntensity).toBe(2);
    env.dispose();
    w.dispose();

    const w2 = makeScene();
    const env2 = await applyEnvironment(envMapBackground(), w2.scene, {
      neutralEnvironmentFactory: fakeNeutralFactory,
      equirectCubeLoader: fakeCubeLoader(w2.scene).loader,
    });
    const m2 = makeGlazingMaterial(w2.scene, true, 'Glass__glazing');
    env2.applyDefaultLightingAfterEntities?.(emptyRegistry, w2.scene, 0);
    expect(m2.environmentIntensity).toBe(1);
    expect(m2.metallic).toBe(0);
    env2.dispose();
    w2.dispose();
  });
});

describe('#76 irradiance fill colors come from the loaded equirect', () => {
  it('fill light diffuse/ground match the chunk-returned hemisphere means', async () => {
    const w = makeScene();
    const env = await applyEnvironment(envMapBackground({ diffuse: 1.5 }), w.scene, {
      neutralEnvironmentFactory: fakeNeutralFactory,
      equirectCubeLoader: fakeCubeLoader(w.scene).loader,
    });
    env.applyDefaultLightingAfterEntities?.(emptyRegistry, w.scene, 0);
    await flush();
    const fill = w.scene.lights.find((l) => l.name === 'environmentIrradianceFill') as
      | (typeof w.scene.lights)[number] & {
          diffuse: { r: number; g: number; b: number };
          groundColor: { r: number; g: number; b: number };
          intensity: number;
        }
      | undefined;
    expect(fill).toBeDefined();
    expect(fill?.diffuse.r).toBeCloseTo(0.5);
    expect(fill?.diffuse.g).toBeCloseTo(0.6);
    expect(fill?.diffuse.b).toBeCloseTo(0.4);
    expect(fill?.groundColor.r).toBeCloseTo(0.2);
    expect(fill?.intensity).toBeCloseTo(1.5);
    env.dispose();
    expect(w.scene.lights.find((l) => l.name === 'environmentIrradianceFill')).toBeUndefined();
    w.dispose();
  });
});

describe('R1: a runtime background swap restores and re-evaluates the policy', () => {
  it('swapping an environment-map world to a plain color restores glazing, lights, and keeps the remap', async () => {
    const w = makeScene();
    const env = await applyEnvironment(
      envMapBackground({ glazingBoost: 2, glazingF0: 0.5, punctualLights: 'exclude' }),
      w.scene,
      {
        neutralEnvironmentFactory: fakeNeutralFactory,
        equirectCubeLoader: fakeCubeLoader(w.scene).loader,
      },
    );
    const glazing = makeGlazingMaterial(w.scene);
    const assetLight = new PointLight('gltfLight', new Vector3(0, 2, 0), w.scene);
    const dflt = pushDefaultMaterial(w.scene);
    env.applyDefaultLightingAfterEntities?.(emptyRegistry, w.scene, 1);
    expect(glazing.metallic).toBe(0.5);
    expect(assetLight.isEnabled()).toBe(false);
    expect(dflt.metallic).toBe(1); // glTF spec default, never rewritten
    await env.setBackground?.({ kind: 'color', color: '#ffffffff' });
    expect(glazing.metallic).toBe(0);
    expect(glazing.environmentIntensity).toBe(1);
    expect(assetLight.isEnabled()).toBe(true);
    expect(dflt.metallic).toBe(1);
    env.dispose();
    expect(dflt.metallic).toBe(1);
    w.dispose();
  });

  it('swapping to ANOTHER environment-map background re-applies its declared policy', async () => {
    const w = makeScene();
    const env = await applyEnvironment(envMapBackground(), w.scene, {
      neutralEnvironmentFactory: fakeNeutralFactory,
      equirectCubeLoader: fakeCubeLoader(w.scene).loader,
    });
    const glazing = makeGlazingMaterial(w.scene);
    const assetLight = new PointLight('gltfLight', new Vector3(0, 2, 0), w.scene);
    env.applyDefaultLightingAfterEntities?.(emptyRegistry, w.scene, 1);
    expect(glazing.metallic).toBe(0); // neutral declaration: untouched
    expect(assetLight.isEnabled()).toBe(true);
    await env.setBackground?.(
      envMapBackground({ glazingBoost: 3, glazingF0: 0.4, punctualLights: 'exclude' }),
    );
    expect(glazing.metallic).toBe(0.4);
    expect(glazing.environmentIntensity).toBe(3);
    expect(assetLight.isEnabled()).toBe(false);
    env.dispose();
    expect(glazing.metallic).toBe(0);
    expect(assetLight.isEnabled()).toBe(true);
    w.dispose();
  });
});

describe('the shell renders glTF per the glTF spec — no authoring-tool remaps', () => {
  // Nothing Blender-specific is hardcoded in
  // WebVerse. A primitive without a material renders with the glTF SPEC
  // default (metallic 1, roughness 1) — the shell never rewrites it. The
  // fidelity fix lives at EXPORT: the ingest .blend path assigns explicit
  // materials, so the FILE carries the authored look into every viewer.
  it('the loader default material is untouched by the after-entities hook', async () => {
    const w = makeScene();
    const env = await applyEnvironment({ kind: 'color', color: '#ff0000ff' }, w.scene, {
      neutralEnvironmentFactory: fakeNeutralFactory,
    });
    const m = pushDefaultMaterial(w.scene);
    env.applyDefaultLightingAfterEntities?.(emptyRegistry, w.scene, 0);
    expect(m.metallic).toBe(1);
    expect(m.roughness).toBe(1);
    env.dispose();
    expect(m.metallic).toBe(1);
    w.dispose();
  });
});

// specs/veml/profiles/environment.md: the element lives in the
// profile's own namespace, and the shell applies the page's diagnostics. The
// un-namespaced form above stays readable (the page's "Earlier exports").
const ENV_NS = 'http://www.fivesqd.com/schemas/veml/4.0/profiles/environment';
function nsDoc(inner: string, profiles = '<profile>environment</profile>'): string {
  return `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" xmlns:env="${ENV_NS}" version="4.0">
  <metadata><title>t</title>${profiles}</metadata>
  <environment>
    <background color="#404040ff"/>
    ${inner}
  </environment>
</veml>`;
}
const envMapOf = (xml: string) => {
  const r = parseWorld40Xml(xml, URL40);
  const bg = r.ok ? r.document.environment.background : undefined;
  return { r, em: bg?.kind === 'color' ? bg.environmentMap : undefined, warnings: r.ok ? r.report.warnings : [] };
};

describe('#76 the namespaced env:environment-map (profiles/environment.md)', () => {
  it('is read exactly like the earlier form', () => {
    const { em } = envMapOf(nsDoc('<env:environment-map src="assets/sky.png" intensity="3" glazing-f0="0.6" punctual-lights="exclude"/>'));
    expect(em?.raw).toBe('assets/sky.png');
    expect(em?.intensity).toBe(3);
    expect(em?.glazingF0).toBe(0.6);
    expect(em?.punctualLights).toBe('exclude');
  });

  it('draws no unknown-element warning in a shell that implements it', () => {
    const { warnings } = envMapOf(nsDoc('<env:environment-map src="assets/sky.png"/>'));
    expect(warnings.some((w) => w.name === 'veml:2:unknown-element' && /environment-map/.test(w.path))).toBe(false);
  });

  it('a second one is ignored with veml:environment:duplicate', () => {
    const { em, warnings } = envMapOf(
      nsDoc('<env:environment-map src="assets/a.png"/><env:environment-map src="assets/b.png"/>'),
    );
    expect(em?.raw).toBe('assets/a.png');
    expect(warnings.some((w) => w.name === 'veml:environment:duplicate')).toBe(true);
  });

  it('a bad number is ignored with veml:environment:out-of-range; glazing-f0 above 1 clamps to 1', () => {
    const { em, warnings } = envMapOf(nsDoc('<env:environment-map src="assets/sky.png" intensity="-2" glazing-f0="4"/>'));
    expect(em?.intensity).toBeUndefined();
    expect(em?.glazingF0).toBe(1);
    expect(warnings.filter((w) => w.name === 'veml:environment:out-of-range').length).toBe(2);
  });

  it('no src: ignored with veml:environment:missing-src, and the world still renders its background', () => {
    const { r, em, warnings } = envMapOf(nsDoc('<env:environment-map intensity="3"/>'));
    expect(r.ok).toBe(true);
    expect(em).toBeUndefined();
    expect(warnings.some((w) => w.name === 'veml:environment:missing-src')).toBe(true);
  });
});
