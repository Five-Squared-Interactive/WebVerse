// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Default lighting profile, unit tier under NullEngine.
// Asserts: the rig creates a hemispheric + directional key (findable by name)
// and disposes cleanly; and the deferred applyEnvironment decision injects it
// ONLY when a color/neutral world declares zero `light` entities, never
// when ≥1 light exists (world lights are authoritative). Churn: apply →
// inject → dispose returns the scene light set to baseline.
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Texture } from '../../src/engine/shaderImports';
import {
  createDefaultLightingProfile,
  DEFAULT_HEMISPHERIC_NAME,
  DEFAULT_KEY_NAME,
} from '../../src/scene/environment/defaultLighting';
import { applyEnvironment } from '../../src/scene/environment/applyEnvironment';
import type { NeutralEnvironmentHandle } from '../../src/scene/environment/neutralEnvironment';
import type { EntityRegistry } from '../../src/scene/entityRegistry';
import type { VemlBackground } from '../../src/veml/documentModel';

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

/** NullEngine cannot build the real RawCubeTexture — a Texture stand-in keeps
 * the neutral-IBL wiring/disposal contract (mirrors applyEnvironment.test.ts). */
/** What each fake neutral environment was asked for: graded or flat, as built and as changed later. */
const gradings: boolean[][] = [];
function fakeNeutralFactory(scene: Scene, graded = false): NeutralEnvironmentHandle {
  const texture = new Texture(null, scene);
  texture.name = 'neutralEnvFake';
  scene.environmentTexture = texture;
  const asked = [graded];
  gradings.push(asked);
  return {
    texture: texture as unknown as NeutralEnvironmentHandle['texture'],
    setGraded(on: boolean): void {
      asked.push(on);
    },
    dispose(): void {
      if (scene.environmentTexture === texture) scene.environmentTexture = null;
      texture.dispose();
    },
  };
}
const NEUTRAL = { neutralEnvironmentFactory: fakeNeutralFactory };

/** A registry whose `all()` reports the given entity types (only `.type` is read). */
function fakeRegistry(types: string[]): EntityRegistry {
  return {
    all: () => types.map((type, i) => ({ id: `e${i}`, tag: `t${i}`, type, status: 'loaded' })),
  } as unknown as EntityRegistry;
}

const COLOR_BG: VemlBackground = { kind: 'color', color: '#202020ff' };

describe('createDefaultLightingProfile — the v4-native rig (Story 3.3 AC2)', () => {
  it('creates a hemispheric + directional key light and disposes both', () => {
    const w = makeScene();
    const before = w.scene.lights.length;

    const handle = createDefaultLightingProfile(w.scene);
    expect(w.scene.lights.length).toBe(before + 2);
    const names = w.scene.lights.map((l) => l.name);
    expect(names).toContain(DEFAULT_HEMISPHERIC_NAME);
    expect(names).toContain(DEFAULT_KEY_NAME);
    const types = w.scene.lights.map((l) => l.getClassName());
    expect(types).toContain('HemisphericLight');
    expect(types).toContain('DirectionalLight');

    handle.dispose();
    expect(w.scene.lights.length).toBe(before);
    w.dispose();
  });
});

describe('applyEnvironment default-lighting decision (AC2/AC3)', () => {
  it('color background + ZERO lights → the default profile is injected (AC2)', async () => {
    const w = makeScene();
    const env = await applyEnvironment(COLOR_BG, w.scene, NEUTRAL);
    const lightsBefore = w.scene.lights.length;

    env.applyDefaultLightingAfterEntities?.(fakeRegistry([]), w.scene);

    expect(w.scene.lights.length).toBe(lightsBefore + 2); // hemi + key
    expect(w.scene.lights.map((l) => l.name)).toEqual(
      expect.arrayContaining([DEFAULT_HEMISPHERIC_NAME, DEFAULT_KEY_NAME]),
    );
    expect(env.info.defaultLightingProfileApplied).toBe(true);
    expect(w.scene.environmentTexture).not.toBeNull(); // 3.1 neutral IBL untouched

    env.dispose();
    expect(w.scene.lights.length).toBe(lightsBefore); // injected lights disposed
    w.dispose();
  });

  it('color background + >=1 declared light → NO injection (AC3, world lights authoritative)', async () => {
    const w = makeScene();
    const env = await applyEnvironment(COLOR_BG, w.scene, NEUTRAL);
    const lightsBefore = w.scene.lights.length;

    env.applyDefaultLightingAfterEntities?.(fakeRegistry(['light', 'cubemesh']), w.scene);

    expect(w.scene.lights.length).toBe(lightsBefore); // nothing injected
    expect(w.scene.lights.map((l) => l.name)).not.toContain(DEFAULT_KEY_NAME);
    expect(env.info.defaultLightingProfileApplied).toBe(false);
    env.dispose();
    w.dispose();
  });

  it('neutral (absent) background + zero lights → the default profile is injected', async () => {
    const w = makeScene();
    const env = await applyEnvironment(undefined, w.scene, NEUTRAL);
    expect(env.info.kind).toBe('neutral');
    const lightsBefore = w.scene.lights.length;

    env.applyDefaultLightingAfterEntities?.(fakeRegistry([]), w.scene);
    expect(w.scene.lights.length).toBe(lightsBefore + 2);
    expect(env.info.defaultLightingProfileApplied).toBe(true);
    env.dispose();
    expect(w.scene.lights.length).toBe(lightsBefore);
    w.dispose();
  });

  it('churn — inject/dispose across cycles returns the scene light set to baseline', async () => {
    const w = makeScene();
    for (let i = 0; i < 3; i++) {
      const env = await applyEnvironment(COLOR_BG, w.scene, NEUTRAL);
      const baseline = w.scene.lights.length;
      env.applyDefaultLightingAfterEntities?.(fakeRegistry([]), w.scene);
      expect(w.scene.lights.length).toBeGreaterThan(baseline); // grew
      env.dispose();
      expect(w.scene.lights.length).toBe(baseline); // returned
      expect(w.scene.environmentTexture).toBeNull();
    }
    w.dispose();
  });
});

describe('the default look: a warm sun over a cool sky fill, for a world that declares no look of its own', () => {
  const sky = { loader: async () => ({ createProceduralSky: () => ({ setPickableFalse() {}, setSunDirection() {}, isReady: () => true, dispose() {} }) }) };
  const light = <T,>(scene: Scene, name: string): T => scene.getLightByName(name) as unknown as T;
  type Rgb = { r: number; g: number; b: number };
  type Hemi = { diffuse: Rgb; groundColor: Rgb; specular: Rgb; intensity: number };
  type Sun = { diffuse: Rgb; direction: { x: number; y: number; z: number }; intensity: number };

  it('the sky fill is cool from above, darker and warm from the ground, and adds no highlight of its own', () => {
    const w = makeScene();
    const handle = createDefaultLightingProfile(w.scene, { style: 'look' });
    const hemi = light<Hemi>(w.scene, DEFAULT_HEMISPHERIC_NAME);
    expect(hemi.diffuse.b).toBeGreaterThan(hemi.diffuse.r);
    expect(hemi.groundColor.r).toBeGreaterThan(hemi.groundColor.b);
    expect(hemi.groundColor.r + hemi.groundColor.g + hemi.groundColor.b).toBeLessThan(hemi.diffuse.r + hemi.diffuse.g + hemi.diffuse.b);
    expect([hemi.specular.r, hemi.specular.g, hemi.specular.b]).toEqual([0, 0, 0]);
    handle.dispose();
    w.dispose();
  });

  it('the sun is warm, carries the shape (brighter than the fill), and shines down from part way up the sky', () => {
    const w = makeScene();
    const handle = createDefaultLightingProfile(w.scene, { style: 'look' });
    const sun = light<Sun>(w.scene, DEFAULT_KEY_NAME);
    const hemi = light<Hemi>(w.scene, DEFAULT_HEMISPHERIC_NAME);
    expect(handle.sun).toBe(w.scene.getLightByName(DEFAULT_KEY_NAME));
    expect(sun.diffuse.r).toBeGreaterThan(sun.diffuse.b);
    expect(sun.intensity).toBeGreaterThan(hemi.intensity);
    const d = sun.direction;
    const len = Math.hypot(d.x, d.y, d.z);
    // Down at 38 degrees: neither overhead (flat) nor grazing (long, thin shadows).
    expect(Math.asin(-d.y / len) * (180 / Math.PI)).toBeCloseTo(38, 0);
    // From behind a visitor who arrives facing -Z, so what they see first is lit: the light travels toward -Z.
    expect(d.z).toBeLessThan(0);
    handle.dispose();
    w.dispose();
  });

  it('a world with a look of its own keeps the rig every world had: white fill 0.7, white key 0.8 on a fixed slant', () => {
    const w = makeScene();
    createDefaultLightingProfile(w.scene);
    const hemi = light<Hemi>(w.scene, DEFAULT_HEMISPHERIC_NAME);
    const sun = light<Sun>(w.scene, DEFAULT_KEY_NAME);
    expect(hemi.intensity).toBe(0.7);
    expect([hemi.diffuse.r, hemi.diffuse.g, hemi.diffuse.b]).toEqual([1, 1, 1]);
    expect([hemi.groundColor.r, hemi.groundColor.g, hemi.groundColor.b]).toEqual([0.3, 0.3, 0.35]);
    expect(sun.intensity).toBe(0.8);
    expect([sun.diffuse.r, sun.diffuse.g, sun.diffuse.b]).toEqual([1, 1, 1]);
    expect([sun.direction.x, sun.direction.y, sun.direction.z]).toEqual([-0.5, -1, -0.6]);
    w.dispose();
  });

  it("a world with a sky keeps that rig whatever its sun does, even below the horizon: the default look's sun never follows a sky", async () => {
    for (const sunElevation of [20, -10]) {
      const w = makeScene();
      const env = await applyEnvironment({ kind: 'lite-procedural-sky', sky: { sunElevation, sunAzimuth: 90 } }, w.scene, { skyChunkLoader: sky.loader as never, ...NEUTRAL });
      env.applyDefaultLightingAfterEntities?.(fakeRegistry([]), w.scene);
      const d = light<Sun>(w.scene, DEFAULT_KEY_NAME).direction;
      expect([d.x, d.y, d.z]).toEqual([-0.5, -1, -0.6]);
      expect(light<Hemi>(w.scene, DEFAULT_HEMISPHERIC_NAME).intensity).toBe(0.7);
      env.dispose();
      w.dispose();
    }
  });

  it('the neutral environment is graded only under the default look; standing down, it goes flat and the plain rig takes over', async () => {
    gradings.length = 0;
    const w = makeScene();
    const plain = await applyEnvironment(COLOR_BG, w.scene, { ...NEUTRAL });
    plain.applyDefaultLightingAfterEntities?.(fakeRegistry([]), w.scene);
    expect(gradings.at(-1)).toEqual([false]);
    plain.dispose();

    const look = await applyEnvironment(COLOR_BG, w.scene, { ...NEUTRAL, defaultLook: true });
    look.applyDefaultLightingAfterEntities?.(fakeRegistry([]), w.scene);
    expect(gradings.at(-1)).toEqual([true]);
    expect(light<Sun>(w.scene, DEFAULT_KEY_NAME).intensity).toBe(1.4);
    // A world's light arrives after entry: the look's rig gives way to the plain one (the world stays lit), and the
    // environment goes flat.
    const lookSun = w.scene.getLightByName(DEFAULT_KEY_NAME)!;
    look.standDownLook?.();
    expect(lookSun.isDisposed()).toBe(true);
    expect(light<Sun>(w.scene, DEFAULT_KEY_NAME).intensity).toBe(0.8);
    expect(light<Hemi>(w.scene, DEFAULT_HEMISPHERIC_NAME).intensity).toBe(0.7);
    expect(w.scene.lights.filter((l) => l.name === DEFAULT_KEY_NAME || l.name === DEFAULT_HEMISPHERIC_NAME)).toHaveLength(2);
    expect(look.info.defaultLightingProfileApplied).toBe(true);
    expect(gradings.at(-1)).toEqual([true, false]);
    // A background swapped in later is not graded again.
    await look.setBackground?.({ kind: 'color', color: '#303030ff' });
    expect(gradings.at(-1)).toEqual([false]);
    look.dispose();
    w.dispose();
  });

  it('a look stood down before the rig is decided means the plain rig', async () => {
    const w = makeScene();
    const env = await applyEnvironment(COLOR_BG, w.scene, { ...NEUTRAL, defaultLook: true });
    env.standDownLook?.();
    env.applyDefaultLightingAfterEntities?.(fakeRegistry([]), w.scene);
    expect(light<Sun>(w.scene, DEFAULT_KEY_NAME).intensity).toBe(0.8);
    expect(env.info.defaultLightingProfileApplied).toBe(true);
    env.dispose();
    w.dispose();
  });
});
