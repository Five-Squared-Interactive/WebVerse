// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Panorama disposal churn, unit tier. The deterministic
// guard for the PANORAMA environment path (the memory-churn fixture uses a
// COLOR background, so it never exercises PhotoDome + IBL disposal). Build the
// panorama environment into ONE reused NullEngine scene, assert scene resource
// counts return EXACTLY to baseline on dispose, and plateau across cycles — the
// panorama analogue of the memory-churn harness. Uses a fake chunk (PhotoDome/texture
// decode cannot run headless; the e2e drives the real chunk in a browser).
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial, Texture } from '../../src/engine/shaderImports';
import { applyEnvironment } from '../../src/scene/environment/applyEnvironment';
import type { PanoramaDomeModule, PanoramaDomeHandle } from '../../src/scene/environment/photoDomeChunk';
import type { VemlBackground } from '../../src/veml/documentModel';

const PANORAMA_BG: VemlBackground = {
  kind: 'panorama',
  panorama: { raw: 'sky.jpg', resolved: 'https://worlds.example.com/demo/sky.jpg' },
};

/** Fake chunk that fabricates the real panorama footprint (dome mesh + material
 * + IBL texture) and honors the dispose contract (release all + null the scene
 * env binding). */
function fakePanoramaLoader(): () => Promise<PanoramaDomeModule> {
  return async (): Promise<PanoramaDomeModule> => ({
    async createPanoramaDome(_url, scene): Promise<PanoramaDomeHandle> {
      const mesh = CreateBox('panoramaDome', { size: 1000 }, scene);
      const backdrop = CreateBox('', { size: 999 }, scene); // the unnamed backdrop
      backdrop.parent = mesh;
      const mat = new StandardMaterial('panoramaDomeMat', scene);
      mesh.material = mat;
      const ibl = new Texture(null, scene);
      const domeTex = new Texture(null, scene); // the dome's own equirect texture
      mat.diffuseTexture = domeTex;
      scene.environmentTexture = ibl;
      return {
        iblApplied: true,
        setPickableFalse() {
          for (const m of [mesh, ...mesh.getChildMeshes(false)]) m.isPickable = false;
        },
        dispose() {
          if (scene.environmentTexture === ibl) scene.environmentTexture = null;
          ibl.dispose();
          domeTex.dispose();
          mat.dispose();
          backdrop.dispose();
          mesh.dispose();
        },
      };
    },
  });
}

interface Counts {
  meshes: number;
  materials: number;
  textures: number;
}
function snapshot(scene: Scene): Counts {
  return {
    meshes: scene.meshes.length,
    materials: scene.materials.length,
    textures: scene.textures.length,
  };
}

describe('panorama environment churn — unit tier (Story 3.1 AC2, NFR4)', () => {
  it('a panorama environment applied + disposed returns scene resource counts to baseline', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const loader = fakePanoramaLoader();

    // Warmup: prime the one-time Babylon `Scene.defaultMaterial` singleton (the
    // unnamed backdrop mesh has no material → lazily creates it, reused forever
    // — a scene-level resource, not per-world content; mirrors the 2.8 harness).
    (await applyEnvironment(PANORAMA_BG, scene, { panoramaChunkLoader: loader })).dispose();

    const baseline = snapshot(scene);

    const env = await applyEnvironment(PANORAMA_BG, scene, { panoramaChunkLoader: loader });

    // Anti-tautology: assert GROWTH across every panorama-owned resource type.
    const built = snapshot(scene);
    expect(built.meshes).toBeGreaterThan(baseline.meshes); // dome + backdrop
    expect(built.materials).toBeGreaterThan(baseline.materials); // BackgroundMaterial stand-in
    expect(built.textures).toBeGreaterThan(baseline.textures); // IBL + dome texture
    expect(scene.environmentTexture).not.toBeNull();

    env.dispose();

    const after = snapshot(scene);
    expect(after.meshes).toBe(baseline.meshes);
    expect(after.materials).toBe(baseline.materials);
    expect(after.textures).toBe(baseline.textures);
    expect(scene.environmentTexture).toBeNull(); // IBL binding cleared

    engine.dispose();
  });

  it('plateaus under repetition — N apply/dispose cycles show no monotonic growth', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const loader = fakePanoramaLoader();

    // Warmup (prime the one-time Scene.defaultMaterial singleton — see above).
    (await applyEnvironment(PANORAMA_BG, scene, { panoramaChunkLoader: loader })).dispose();
    const baseline = snapshot(scene);

    for (let i = 0; i < 3; i++) {
      const env = await applyEnvironment(PANORAMA_BG, scene, { panoramaChunkLoader: loader });
      expect(snapshot(scene).meshes).toBeGreaterThan(baseline.meshes);
      env.dispose();
      expect(snapshot(scene)).toEqual(baseline);
      expect(scene.environmentTexture).toBeNull();
    }

    engine.dispose();
  });
});
