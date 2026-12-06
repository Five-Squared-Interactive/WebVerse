// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What a planet's cloud volumes cost the graphics card, and how they are kept
 * cheap while they look the same: the noise stops summing once the cover at a
 * point is settled, clear or full; the volume is marched at a fraction of the
 * screen's pixels into a target of its own and laid over the scene on the
 * layer's own sphere, so the scene's depth still cuts it at full resolution;
 * and the tier sets that fraction, which a world may change.
 */
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { cutout, depthDefines } from './cutoutDepthFixture';
import { meshReadyInEveryPass } from '../../src/scene/planet/meshReadiness';
import { atmosphereOf } from '../../src/scene/planet/atmosphere';
import { cloudCoverNoise, cloudHiddenByGround, cloudLayerOf, cloudNoise, cloudScaleOf, cloudTargetSize } from '../../src/scene/planet/clouds';
import { QUALITY_TIERS, qualityProfile } from '../../src/settings/quality';

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

describe('the clouds’ noise, summed only as far as it matters', () => {
  const points: [number, number, number][] = [];
  for (let i = 0; i < 4000; i++) points.push([Math.sin(i * 12.9898) * 40 + i * 0.013, Math.cos(i * 78.233) * 40, Math.sin(i * 0.37) * 40 + i * 0.007]);

  it('gives exactly the cover the whole sum gives, wherever the edge between clear and cloud lies', () => {
    for (const octaves of [3, 4, 5, 6]) {
      for (const [lo, hi] of [[0.36, 0.48], [0.474, 0.594], [0.6, 0.72], [0.1, 0.22], [0.8, 0.92]] as const) {
        for (const [x, y, z] of points.slice(0, 1500)) {
          const whole = smoothstep(lo, hi, cloudNoise(x, y, z, octaves));
          expect(cloudCoverNoise(x, y, z, octaves, lo, hi).cover, `${octaves} octaves, ${lo}..${hi} at ${x},${y},${z}`).toBeCloseTo(whole, 12);
        }
      }
    }
  });

  it('stops before its last octave where the cover is settled: clear air and the thick of a cloud cost less', () => {
    // The default low layer's edge, about 0.47 to 0.59 of the noise, over the volume's four octaves.
    const runs = points.map(([x, y, z]) => cloudCoverNoise(x, y, z, 4, 0.474, 0.594));
    const used = runs.map((r) => r.octaves);
    const mean = used.reduce((s, n) => s + n, 0) / used.length;
    expect(Math.max(...used)).toBe(4);
    expect(mean).toBeLessThan(3.6);
    // Each side on its own: clear air, and the thick of a cloud, stop early somewhere.
    expect(runs.some((r) => r.cover === 0 && r.octaves < 4)).toBe(true);
    // Under a low edge most points are full cloud: they stop early too.
    const thick = points.map(([x, y, z]) => cloudCoverNoise(x, y, z, 4, 0.1, 0.22)).filter((r) => r.cover === 1);
    expect(thick.length).toBeGreaterThan(100);
    expect(thick.some((r) => r.octaves < 4)).toBe(true);
  });

  it('is the sum both shaders take: each stops once what is left could not move the cover off clear or full', async () => {
    const { NOISE_GLSL, NOISE_WGSL } = await import('../../src/scene/planet/cloudNoiseSource');
    expect(NOISE_GLSL).toContain('if (sum + rest < lo * total) return 0.0;');
    expect(NOISE_GLSL).toContain('if (sum > hi * total) return 1.0;');
    expect(NOISE_WGSL).toContain('if (sum + rest < lo * total) { return 0.0; }');
    expect(NOISE_WGSL).toContain('if (sum > hi * total) { return 1.0; }');
    for (const [kind, s] of [['glsl', NOISE_GLSL], ['wgsl', NOISE_WGSL]] as const) {
      expect(s, kind).toContain('total = 2.0 - 2.0 * exp2(-ceil(octaves));');
    }
  });
});

describe('the clouds’ volume, marched at a fraction of the screen', () => {
  it('is set by the tier: the tiers that march clouds do so at half the screen’s width and height or less', () => {
    for (const tier of QUALITY_TIERS) {
      const sky = qualityProfile(tier).planet.sky;
      expect(sky.cloudScale, tier).toBeGreaterThan(0);
      expect(sky.cloudScale, tier).toBeLessThanOrEqual(1);
      if (sky.cloudVolume) expect(sky.cloudScale, tier).toBeLessThanOrEqual(0.5);
    }
  });

  it('may be changed by the world: full, half or a quarter of the screen, and the tier’s own for anything else', () => {
    expect(cloudScaleOf(0.5, 'full')).toBe(1);
    expect(cloudScaleOf(0.5, 'half')).toBe(0.5);
    expect(cloudScaleOf(0.5, 'quarter')).toBe(0.25);
    expect(cloudScaleOf(0.5, 'auto')).toBe(0.5);
    expect(cloudScaleOf(0.25, undefined)).toBe(0.25);
    expect(cloudScaleOf(0.5, 'huge')).toBe(0.5);
    expect(cloudScaleOf(0.5, 3)).toBe(0.5);
  });

  it('is marched into a target the screen’s size times the fraction, rounded up, never less than a pixel', () => {
    expect(cloudTargetSize(1280, 720, 0.5)).toEqual({ width: 640, height: 360 });
    expect(cloudTargetSize(1281, 721, 0.5)).toEqual({ width: 641, height: 361 });
    expect(cloudTargetSize(1280, 720, 0.25)).toEqual({ width: 320, height: 180 });
    expect(cloudTargetSize(3, 1, 0.25)).toEqual({ width: 1, height: 1 });
    expect(cloudTargetSize(0, 0, 0.5)).toEqual({ width: 1, height: 1 });
  });

  const scene = (width = 1280, height = 720) => {
    const engine = new NullEngine({ renderWidth: width, renderHeight: height, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1 });
    return { engine, scene: new Scene(engine) };
  };
  const layer = cloudLayerOf(atmosphereOf(25000), { cover: 0.5 });

  it('marches into its own target at the fraction, drawn before the scene, and lays it over the scene on the layer’s own sphere', async () => {
    const { createClouds } = await import('../../src/scene/planet/cloudChunk');
    const { engine, scene: s } = scene();
    const clouds = createClouds(s, layer, { octaves: 5, volume: { steps: 32, lightSteps: 4, scale: 0.5 } });
    const targets = s.customRenderTargets;
    const target = targets.find((t) => t.name === 'clouds-target')!;
    expect(target).toBeDefined();
    expect(target.getSize()).toEqual({ width: 640, height: 360 });
    // The ground's depth at the same share of the screen, drawn first, so the march can pass over pixels the ground hides.
    const depth = targets.find((t) => t.name === 'clouds-depth')!;
    expect(depth).toBeDefined();
    expect(depth.getSize()).toEqual({ width: 640, height: 360 });
    expect(targets.indexOf(depth)).toBeLessThan(targets.indexOf(target));
    const mesh = s.getMeshByName('clouds')!;
    expect(target.renderList).toContain(mesh);
    // The scene draws the cheap lay-over on the sphere, depth-tested against the ground at full resolution; the target, the march.
    const march = mesh.getMaterialForRenderPass(target.renderPassId);
    expect(march).toBeDefined();
    expect(march).not.toBe(mesh.material);
    expect(mesh.material!.needAlphaBlending()).toBe(true);
    clouds.dispose();
    expect(s.customRenderTargets.length).toBe(0);
    engine.dispose();
  });

  it('says a mesh is not ready until the ground’s depth can draw it, building that ahead: a tile it skipped read as open sky, drawn black', async () => {
    const { createClouds } = await import('../../src/scene/planet/cloudChunk');
    const { engine, scene: s } = scene();
    new FreeCamera('c', new Vector3(0, 2, 0), s);
    const tile = cutout(s, 'ground', 0);
    tile.setEnabled(false);
    expect(meshReadyInEveryPass(s, tile)).toBe(true);
    const clouds = createClouds(s, layer, { octaves: 5, volume: { steps: 32, lightSteps: 4, scale: 0.5 } });
    const depth = s.customRenderTargets.find((t) => t.name === 'clouds-depth')!;
    expect(meshReadyInEveryPass(s, tile)).toBe(false);
    let ready = false;
    for (let i = 0; i < 100 && !ready; i++) {
      await new Promise((r) => setTimeout(r, 5));
      ready = meshReadyInEveryPass(s, tile);
    }
    expect(ready).toBe(true);
    // Built without the tile ever drawn.
    expect(typeof tile.subMeshes[0]!._getDrawWrapper(depth.renderPassId)?.defines).toBe('string');
    clouds.dispose();
    expect(meshReadyInEveryPass(s, cutout(s, 'other', 0))).toBe(true);
    engine.dispose();
  });

  it('draws a cut-out into the ground’s depth through its picture’s own UV set, so the clouds show through a plant’s clear texels', async () => {
    const { createClouds } = await import('../../src/scene/planet/cloudChunk');
    const { engine, scene: s } = scene();
    new FreeCamera('c', new Vector3(0, 2, 0), s);
    const plant = cutout(s, 'plants', 0);
    const clouds = createClouds(s, layer, { octaves: 5, volume: { steps: 32, lightSteps: 4, scale: 0.5 } });
    const depth = s.customRenderTargets.find((t) => t.name === 'clouds-depth')!;
    const defines = await depthDefines(depth, plant);
    expect(defines).toContain('#define ALPHATEST');
    expect(defines).not.toContain('#define UV2');
    clouds.dispose();
    engine.dispose();
  });

  it('follows the screen when it is resized', async () => {
    const { createClouds } = await import('../../src/scene/planet/cloudChunk');
    const { engine, scene: s } = scene();
    const clouds = createClouds(s, layer, { octaves: 5, volume: { steps: 32, lightSteps: 4, scale: 0.5 } });
    vi.spyOn(engine, 'getRenderWidth').mockReturnValue(1000);
    vi.spyOn(engine, 'getRenderHeight').mockReturnValue(500);
    clouds.update(new Vector3(0, 25000, 0), Vector3.Zero(), Matrix.Identity(), new Vector3(0, 1, 0), 0, { beta: 0, height: 1, planetRadius: 25000 });
    for (const t of s.customRenderTargets) expect(t.getSize(), t.name).toEqual({ width: 500, height: 250 });
    clouds.dispose();
    engine.dispose();
  });

  it('draws the ground’s depth once for every layer, and stops drawing it when the last layer goes', async () => {
    const { createClouds } = await import('../../src/scene/planet/cloudChunk');
    const { engine, scene: s } = scene();
    const opts = { octaves: 5, volume: { steps: 32, lightSteps: 4, scale: 0.5 } };
    const low = createClouds(s, layer, opts);
    const high = createClouds(s, layer, opts);
    const named = (n: string) => s.customRenderTargets.filter((t) => t.name === n).length;
    expect(named('clouds-depth')).toBe(1);
    expect(named('clouds-target')).toBe(2);
    low.dispose();
    expect(named('clouds-depth')).toBe(1);
    high.dispose();
    expect(s.customRenderTargets.length).toBe(0);
    engine.dispose();
  });

  it('marches straight onto the screen, as before, at the whole of it', async () => {
    const { createClouds } = await import('../../src/scene/planet/cloudChunk');
    const { engine, scene: s } = scene();
    const clouds = createClouds(s, layer, { octaves: 5, volume: { steps: 32, lightSteps: 4, scale: 1 } });
    expect(s.customRenderTargets.length).toBe(0);
    clouds.dispose();
    engine.dispose();
  });

  it('is laid over in both languages from the target, by the screen position of each pixel', async () => {
    const { selectCloudCompositeSources } = await import('../../src/scene/planet/cloudChunk');
    const wgsl = selectCloudCompositeSources('webgpu');
    const glsl = selectCloudCompositeSources('webgl2');
    expect(wgsl.vertexSource).toMatch(/@vertex/);
    expect(glsl.vertexSource).not.toMatch(/@vertex/);
    for (const [kind, s] of [['wgsl', wgsl.fragmentSource], ['glsl', glsl.fragmentSource]] as const) {
      expect(s, kind).toContain('cloudTarget');
      expect(s, kind).toContain('screenSize');
    }
  });
});

describe('the clouds’ volume, passed over where the ground hides it', () => {
  // Camera-space depths of the ground at a pixel of the target and the eight around it; 0 where nothing was drawn (the sky).
  const all = (z: number) => Array.from({ length: 9 }, () => z);

  it('is passed over only where the ground stands in front of the shell at the pixel and at every pixel around it', () => {
    // A mountain 2 km off, the shell entered 5 km along: hidden.
    expect(cloudHiddenByGround(all(2000), 5000)).toBe(true);
    // The same, with sky at any one of the nine: the lay-over may read this pixel for a pixel of sky, so it is marched.
    for (let i = 0; i < 9; i++) {
      const z = all(2000);
      z[i] = 0;
      expect(cloudHiddenByGround(z, 5000), `sky at ${i}`).toBe(false);
    }
    // Ground behind where the shell begins, at any one of them: the cloud is in front of it, so it is marched.
    const behind = all(2000);
    behind[4] = 6000;
    expect(cloudHiddenByGround(behind, 5000)).toBe(false);
    expect(cloudHiddenByGround(all(5000), 5000)).toBe(false);
  });

  it('is the same test in both shaders: the nine depths around the pixel, sky where nothing was drawn', async () => {
    const { selectCloudShaderSources } = await import('../../src/scene/planet/cloudChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const s = selectCloudShaderSources(kind, true).fragmentSource;
      expect(s, kind).toContain('#ifdef CLOUD_DEPTH_CULL');
      expect(s, kind).toContain('cloudDepth');
      expect(s, kind).toContain('if (z <= 0.0 || z >= shellZ || z >= 60000.0)');
      expect(s, kind).toMatch(/for \(var y: i32 = -1; y <= 1; y\+\+\)|for \(int y = -1; y <= 1; y\+\+\)/);
    }
  });
});
