// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The temporal anti-aliasing's passes (temporalChunk.ts): the scene is drawn,
 * a fraction of a pixel off each frame and at the share of the screen the
 * visitor's tier asks, into the first pass, which blends it with the frames
 * before and writes the screen-sized picture every later pass reads. Swaying
 * leaves and plants are marked, so the blend leans on their present.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { ShaderStore } from '@babylonjs/core/Engines/shaderStore';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { TEMPORAL, jitterAt, jitterNdc, jitterPhases } from '../../src/scene/planet/temporal';

const setUp = async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
  scene.activeCamera = camera;
  const { createTemporal } = await import('../../src/scene/planet/temporalChunk');
  const names = () => camera._postProcesses.filter((p) => p).map((p) => p!.name);
  return { engine, scene, camera, createTemporal, names };
};

describe('the temporal passes', () => {
  it('come first on the camera, before any pass there already and any made after, and go with the handle', async () => {
    const { engine, scene, camera, createTemporal, names } = await setUp();
    const { createEye } = await import('../../src/scene/planet/eyeChunk');
    const eye = createEye(scene, camera, { sunbeams: false });
    eye.update({ dtS: 1 / 60, exposure: { mode: 'fixed', value: 1.5 }, sunbeams: 0, sunHeight: 0.5, sun: new Vector3(0, 1, 0) });
    expect(names()).toEqual(['planetEye']);
    const taa = createTemporal(scene, camera, { upscale: 1 });
    expect(names()).toEqual(['planetTemporal', 'planetTemporalCopy', 'planetEye']);
    // A pass put in front of them later is put behind them again by the next frame.
    const { PostProcess } = await import('@babylonjs/core/PostProcesses/postProcess');
    const pushy = new PostProcess('pushy', 'planetTemporalCopy', { engine, size: 1 });
    camera.attachPostProcess(pushy, 0);
    scene.render();
    expect(names()).toEqual(['planetTemporal', 'planetTemporalCopy', 'pushy', 'planetEye']);
    pushy.dispose(camera);
    taa.dispose();
    expect(names().filter((n) => n !== 'pushy')).toEqual(['planetEye']);
    eye.dispose();
    engine.dispose();
  });

  it('draw the scene at the share of the screen asked, and the picture after them at the screen’s own size', async () => {
    const { engine, scene, camera, createTemporal } = await setUp();
    const taa = createTemporal(scene, camera, { upscale: 0.67 });
    scene.render();
    const [resolve, copy] = camera._postProcesses;
    expect(resolve!.width).toBe(Math.floor(engine.getRenderWidth(true) * 0.67));
    expect(resolve!.height).toBe(Math.floor(engine.getRenderHeight(true) * 0.67));
    expect(copy!.width).toBe(engine.getRenderWidth(true));
    // An upscaled picture is sharpened on its way out; one drawn whole is copied as it is.
    const defines = (p: unknown) => String((p as { _effectWrapper: { options: { defines?: string } } })._effectWrapper.options.defines ?? '');
    expect(defines(copy)).toContain('SHARPEN');
    taa.dispose();
    const whole = createTemporal(scene, camera, { upscale: 1 });
    expect(defines(camera._postProcesses[1])).not.toContain('SHARPEN');
    whole.dispose();
    // Nothing below half the screen: upscaling rebuilds only so much.
    const low = createTemporal(scene, camera, { upscale: 0.1 });
    scene.render();
    expect(camera._postProcesses[0]!.width).toBe(Math.floor(engine.getRenderWidth(true) * 0.5));
    low.dispose();
    engine.dispose();
  });

  it('move each frame’s projection by the jitter, a fraction of a drawn pixel, and put it back when they go', async () => {
    const { engine, scene, camera, createTemporal } = await setUp();
    const share = 0.67;
    const taa = createTemporal(scene, camera, { upscale: share });
    const w = Math.floor(engine.getRenderWidth(true) * share);
    const h = Math.floor(engine.getRenderHeight(true) * share);
    const phases = jitterPhases(share);
    const seen: [number, number][] = [];
    for (let i = 0; i < 3; i++) {
      scene.render();
      const m = camera.getProjectionMatrix().m;
      seen.push([m[8]!, m[9]!]);
      // The scene's own transform is the jittered one: what the meshes were drawn with.
      expect(scene.getProjectionMatrix().m[8]).toBe(m[8]);
    }
    const expected = [1, 2, 3].map((f) => jitterNdc(jitterAt(f, phases), w, h));
    for (let i = 0; i < 3; i++) {
      expect(seen[i]![0]).toBeCloseTo(expected[i]![0], 6);
      expect(seen[i]![1]).toBeCloseTo(expected[i]![1], 6);
    }
    expect(seen[0]).not.toEqual(seen[1]);
    taa.dispose();
    // At once, not only once the camera next makes its projection.
    expect(camera.getProjectionMatrix().m[8]).toBe(0);
    expect(camera.getProjectionMatrix().m[9]).toBe(0);
    scene.render();
    expect(camera.getProjectionMatrix().m[8]).toBe(0);
    expect(camera.getProjectionMatrix().m[9]).toBe(0);
    engine.dispose();
  });

  it('jitter only the camera they were made for', async () => {
    const { engine, scene, camera, createTemporal } = await setUp();
    const other = new FreeCamera('other', new Vector3(0, 2, 0), scene);
    const taa = createTemporal(scene, camera, { upscale: 1 });
    scene.activeCamera = other;
    scene.render();
    expect(other.getProjectionMatrix().m[8]).toBe(0);
    // Nor is their own camera's projection touched for another camera's frame.
    expect(camera.getProjectionMatrix().m[8]).toBe(0);
    taa.dispose();
    engine.dispose();
  });
});

describe('the marks on what moves by itself', () => {
  it('go on the swaying leaves and plants, only while they sway, and nowhere else; and come off with the handle', async () => {
    const { engine, scene, camera, createTemporal } = await setUp();
    const leaves = new StandardMaterial('leaves', scene);
    const plants = new StandardMaterial('plants', scene);
    const stone = new StandardMaterial('stone', scene);
    const still = new StandardMaterial('leaves', scene);
    for (const m of [leaves, plants, stone, still]) CreateBox(`box-${m.uniqueId}`, {}, scene).material = m;
    const { createSwayOn } = await import('../../src/scene/planet/swayChunk');
    // The sway on all but the last leaves, which a world might hold still: take its sway back.
    const sway = createSwayOn(scene, {});
    const stillSway = still.pluginManager!.getPlugin('Sway') as unknown as { isEnabled: boolean };
    stillSway.isEnabled = false;
    const taa = createTemporal(scene, camera, { upscale: 1 });
    scene.render();
    const marks = (m: StandardMaterial) => {
      const plugin = m.pluginManager?.getPlugin('TemporalMark') as unknown as { prepareDefines(d: Record<string, boolean>, s: Scene, mesh: unknown): void } | null;
      if (!plugin) return false;
      const defines: Record<string, boolean> = {};
      plugin.prepareDefines(defines, scene, scene.meshes[0]);
      return defines['TEMPORALMARK'] === true;
    };
    expect(marks(leaves)).toBe(true);
    expect(marks(plants)).toBe(true);
    expect(marks(stone)).toBe(false);
    expect(marks(still)).toBe(false);
    // The mark is the alpha the resolve reads as moving by itself, written last, where the material is not blended.
    const code = (leaves.pluginManager!.getPlugin('TemporalMark') as unknown as { getCustomCode(t: string): Record<string, string> | null }).getCustomCode('fragment')!;
    const written = Object.values(code).join('\n');
    expect(written).toContain(`color.a = ${TEMPORAL.mark.toFixed(1)}`);
    expect(written).toContain('ALPHABLEND');
    taa.dispose();
    expect(marks(leaves)).toBe(false);
    sway.dispose();
    engine.dispose();
  });
});

describe('the resolve’s shaders', () => {
  it('are written for both languages: WGSL reads the scene’s depth as a depth texture on WebGPU', async () => {
    const { engine, scene, camera, createTemporal } = await setUp();
    createTemporal(scene, camera, { upscale: 1 }).dispose();
    expect(ShaderStore.ShadersStore['planetTemporalPixelShader']).toContain('texelFetch(depthSampler');
    createTemporal(scene, camera, { upscale: 1, engineKind: 'webgpu' }).dispose();
    const wgsl = ShaderStore.ShadersStoreWGSL['planetTemporalPixelShader']!;
    expect(wgsl).toContain('texture_depth_2d');
    expect(ShaderStore.ShadersStoreWGSL['planetTemporalCopyPixelShader']).toBeDefined();
    engine.dispose();
  });
});

describe('what is drawn with the scene, upscaled', () => {
  it('marches the clouds at their share of the scene as drawn, not of the screen, so upscaling spends less on them too', async () => {
    const { atmosphereOf } = await import('../../src/scene/planet/atmosphere');
    const { cloudLayerOf, cloudTargetSize } = await import('../../src/scene/planet/clouds');
    const { createClouds } = await import('../../src/scene/planet/cloudChunk');
    const { Matrix } = await import('@babylonjs/core/Maths/math.vector');
    const { engine, scene, camera, createTemporal } = await setUp();
    const clouds = createClouds(scene, cloudLayerOf(atmosphereOf(25000), { cover: 0.5 }), { octaves: 5, volume: { steps: 32, lightSteps: 4, scale: 0.5 } });
    const target = () => scene.customRenderTargets.find((t) => t.name === 'clouds-target')!;
    const update = () => clouds.update(new Vector3(0, 25000, 0), Vector3.Zero(), Matrix.Identity(), new Vector3(0, 1, 0), 0, { beta: 0, height: 1, planetRadius: 25000 });
    const w = engine.getRenderWidth(true);
    const h = engine.getRenderHeight(true);
    expect(target().getSize()).toEqual(cloudTargetSize(w, h, 0.5));
    const taa = createTemporal(scene, camera, { upscale: 0.67 });
    scene.render();
    update();
    expect(target().getSize()).toEqual(cloudTargetSize(Math.floor(w * 0.67), Math.floor(h * 0.67), 0.5));
    taa.dispose();
    update();
    expect(target().getSize()).toEqual(cloudTargetSize(w, h, 0.5));
    clouds.dispose();
    engine.dispose();
  });
});
