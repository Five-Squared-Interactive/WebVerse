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
