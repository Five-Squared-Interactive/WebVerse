// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Procedural-sky disposal churn, unit tier. The
// deterministic guard for the SKY environment path (environmentChurn covers
// the panorama path; the memory-churn harness uses a color background). Build
// the sky environment + bind the sun into ONE reused NullEngine scene, assert scene
// resource counts return EXACTLY to baseline on dispose, and plateau across
// cycles. The sun binds ONCE at load (no per-frame observer — there is no
// runtime sun movement), so the observer count never grows. Uses a fake
// chunk (ShaderMaterial cannot compile headless; the e2e drives the real one).
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial, Texture } from '../../src/engine/shaderImports';
import { applyEnvironment } from '../../src/scene/environment/applyEnvironment';
import type { ProceduralSkyModule, ProceduralSkyHandle } from '../../src/scene/environment/skyChunk';
import type { NeutralEnvironmentHandle } from '../../src/scene/environment/neutralEnvironment';
import type { EntityRegistry } from '../../src/scene/entityRegistry';
import type { VemlBackground } from '../../src/veml/documentModel';

const SKY_BG: VemlBackground = { kind: 'lite-procedural-sky', sky: { sunEntityTag: 'sun' } };

function fakeNeutral(scene: Scene): NeutralEnvironmentHandle {
  const t = new Texture(null, scene);
  scene.environmentTexture = t;
  return {
    texture: t as unknown as NeutralEnvironmentHandle['texture'],
    dispose() {
      if (scene.environmentTexture === t) scene.environmentTexture = null;
      t.dispose();
    },
  };
}

// Fake chunk that fabricates the real sky footprint (dome mesh + material) and
// honors the dispose contract.
function fakeSkyLoader(): () => Promise<ProceduralSkyModule> {
  return async (): Promise<ProceduralSkyModule> => ({
    createProceduralSky(_config, scene): ProceduralSkyHandle {
      const mesh = CreateBox('proceduralSkyDome', { size: 2000 }, scene);
      const mat = new StandardMaterial('proceduralSkyMaterial', scene);
      mesh.material = mat;
      return {
        setPickableFalse() {
          mesh.isPickable = false;
        },
        setSunDirection() {
          /* uniform push — no resource */
        },
        isReady() {
          return true;
        },
        dispose() {
          mat.dispose();
          mesh.dispose();
        },
      };
    },
  });
}

const registry = {
  findByTag: (tag: string) => (tag === 'sun' ? ({ tag, type: 'light' } as never) : undefined),
} as unknown as EntityRegistry;

interface Counts {
  meshes: number;
  materials: number;
  textures: number;
  observers: number;
}
function snapshot(scene: Scene): Counts {
  return {
    meshes: scene.meshes.length,
    materials: scene.materials.length,
    textures: scene.textures.length,
    observers: scene.onBeforeRenderObservable.observers.length,
  };
}

// Babylon defers observer removal (Observable.remove → setTimeout(0) → splice;
// flushed every frame in the real render loop). Await the macrotask so the
// churn assertion sees the actual removal, not the marked-but-present observer.
const flushDeferredRemovals = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('procedural-sky environment churn — unit tier (Story 3.2 AC1, NFR4)', () => {
  it('a sky environment applied + bound + disposed returns scene counts (incl. observer) to baseline', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const loader = fakeSkyLoader();
    // The sun light is a persistent scene resource (built by buildWorld, not the
    // environment) — create it before the baseline so it is not counted as churn.
    new DirectionalLight('light:sun', new Vector3(0, -1, 0), scene);

    // Warmup (prime any one-time Scene singletons).
    const warm = await applyEnvironment(SKY_BG, scene, {
      skyChunkLoader: loader,
      neutralEnvironmentFactory: fakeNeutral,
    });
    warm.bindSunAfterEntities!(registry, scene);
    warm.dispose();
    await flushDeferredRemovals();

    const baseline = snapshot(scene);

    const env = await applyEnvironment(SKY_BG, scene, {
      skyChunkLoader: loader,
      neutralEnvironmentFactory: fakeNeutral,
    });
    env.bindSunAfterEntities!(registry, scene);

    const built = snapshot(scene);
    expect(built.meshes).toBeGreaterThan(baseline.meshes); // dome
    expect(built.materials).toBeGreaterThan(baseline.materials); // sky material
    expect(built.textures).toBeGreaterThan(baseline.textures); // neutral IBL
    expect(built.observers).toBe(baseline.observers); // bound once — no per-frame observer
    expect(scene.environmentTexture).not.toBeNull();

    env.dispose();
    await flushDeferredRemovals();

    expect(snapshot(scene)).toEqual(baseline); // meshes/materials/textures/observers
    expect(scene.environmentTexture).toBeNull();

    engine.dispose();
  });

  it('plateaus under repetition — N apply/bind/dispose cycles show no growth', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const loader = fakeSkyLoader();
    new DirectionalLight('light:sun', new Vector3(0, -1, 0), scene);

    const warm = await applyEnvironment(SKY_BG, scene, {
      skyChunkLoader: loader,
      neutralEnvironmentFactory: fakeNeutral,
    });
    warm.bindSunAfterEntities!(registry, scene);
    warm.dispose();
    await flushDeferredRemovals();
    const baseline = snapshot(scene);

    for (let i = 0; i < 3; i++) {
      const env = await applyEnvironment(SKY_BG, scene, {
        skyChunkLoader: loader,
        neutralEnvironmentFactory: fakeNeutral,
      });
      env.bindSunAfterEntities!(registry, scene);
      expect(snapshot(scene).meshes).toBeGreaterThan(baseline.meshes);
      env.dispose();
      await flushDeferredRemovals();
      expect(snapshot(scene)).toEqual(baseline);
    }

    engine.dispose();
  });
});
