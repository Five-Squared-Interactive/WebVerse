// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Quality tiers: what each sets, and the tier a device starts on from what the
 * browser says about it, so the same world runs on a phone and looks its best
 * on a strong desktop.
 */
import { describe, expect, it } from 'vitest';
import { QUALITY_TIERS, autoTier, qualityProfile, readDeviceFacts, resolveTier } from '../../src/settings/quality';
import { DEFAULT_CHUNK_RADIUS } from '../../src/scene/planet/areaChunks';

describe('quality tiers', () => {
  it('go up in everything from low to ultra: blocks reach further, the far terrain asks for more detail, more tiles are kept, sharper shadows', () => {
    const p = QUALITY_TIERS.map(qualityProfile);
    for (let i = 1; i < p.length; i++) {
      expect(p[i]!.planet.chunkRadius).toBeGreaterThanOrEqual(p[i - 1]!.planet.chunkRadius);
      expect(p[i]!.planet.maxScreenError).toBeLessThanOrEqual(p[i - 1]!.planet.maxScreenError);
      expect(p[i]!.planet.farScreenError).toBeLessThanOrEqual(p[i - 1]!.planet.farScreenError);
      expect(p[i]!.planet.keepTiles).toBeGreaterThanOrEqual(p[i - 1]!.planet.keepTiles);
      expect(p[i]!.planet.sky.steps).toBeGreaterThanOrEqual(p[i - 1]!.planet.sky.steps);
      expect(p[i]!.planet.sky.cloudOctaves).toBeGreaterThanOrEqual(p[i - 1]!.planet.sky.cloudOctaves);
      expect(p[i]!.planet.sky.cloudSteps).toBeGreaterThanOrEqual(p[i - 1]!.planet.sky.cloudSteps);
      // Water that measures its depth costs a depth map of the scene: only where the tier can afford it, and never less on a higher one.
      if (p[i - 1]!.planet.waterDepth) expect(p[i]!.planet.waterDepth).toBe(true);
      // Foam on the shores and caustics on the beds read the water's measured depth: only where it is measured, and never less on a higher tier.
      if (p[i]!.planet.waterFoam || p[i]!.planet.caustics || p[i]!.planet.waterMirror > 0) expect(p[i]!.planet.waterDepth).toBe(true);
      expect(p[i]!.planet.waterMirror).toBeGreaterThanOrEqual(p[i - 1]!.planet.waterMirror);
      if (p[i - 1]!.planet.waterFoam) expect(p[i]!.planet.waterFoam).toBe(true);
      if (p[i - 1]!.planet.caustics) expect(p[i]!.planet.caustics).toBe(true);
      // Plants that sway cost every leaf and plant vertex a little more: never less on a higher tier.
      if (p[i - 1]!.planet.sway) expect(p[i]!.planet.sway).toBe(true);
      // The eye adapting costs a pass over the view, the sun's beams three: never less on a higher tier.
      if (p[i - 1]!.planet.eyeAdaptation) expect(p[i]!.planet.eyeAdaptation).toBe(true);
      if (p[i - 1]!.planet.sunbeams) expect(p[i]!.planet.sunbeams).toBe(true);
      // The blocks' baked corner shade and glow cost a vertex attribute and a few sums a pixel: never less on a higher tier.
      if (p[i - 1]!.planet.blockLight) expect(p[i]!.planet.blockLight).toBe(true);
      expect(p[i]!.shadowMapSize).toBeGreaterThanOrEqual(p[i - 1]!.shadowMapSize);
      expect(p[i]!.renderScale).toBeGreaterThanOrEqual(p[i - 1]!.renderScale);
    }
    // Low draws no shadows and fewer pixels; high is what a planet draws without a tier.
    expect(qualityProfile('low').shadowMapSize).toBe(0);
    expect(qualityProfile('low').renderScale).toBeLessThan(1);
    // The sun's beams are ultra's alone.
    expect(QUALITY_TIERS.filter((t) => qualityProfile(t).planet.sunbeams)).toEqual(['ultra']);
    expect(qualityProfile('high').planet.chunkRadius).toBe(DEFAULT_CHUNK_RADIUS);
    // Far tiles held at all, drawn or not, as a budget of the GPU's bytes: never less on a higher tier. Measured on
    // high at a forest 300 m up, with nothing let go, a full turn held 351 MB; high keeps that with room, so a turn
    // in place reads nothing again.
    const MB = 1024 * 1024;
    expect(QUALITY_TIERS.map((t) => qualityProfile(t).planet.heldBytes)).toEqual([100 * MB, 200 * MB, 450 * MB, 800 * MB]);
    expect(qualityProfile('high').planet.heldBytes).toBeGreaterThan(351 * MB * 1.2);
    expect(qualityProfile('high').planet).toEqual({ chunkRadius: 8, maxScreenError: 12, farScreenError: 2, keepTiles: 96, heldBytes: 450 * MB, textures: true, sky: { steps: 16, lightSteps: 4, cloudOctaves: 5, bloom: true, cloudVolume: true, cloudSteps: 32, cloudLightSteps: 4, cloudScale: 0.5 }, waterReflections: true, waterDepth: true, waterFoam: true, caustics: true, waterMirror: 0.5, sway: true, blockLight: true, eyeAdaptation: true, sunbeams: false, contactShadows: true });
  });

  it('keep low really low, for a small phone: blocks only close by, coarse far terrain in colours with no textures', () => {
    const low = qualityProfile('low');
    expect(low.planet).toEqual({ chunkRadius: 2, maxScreenError: 32, farScreenError: 32, keepTiles: 16, heldBytes: 100 * 1024 * 1024, textures: false, sky: { steps: 6, lightSteps: 2, cloudOctaves: 2, bloom: false, cloudVolume: false, cloudSteps: 0, cloudLightSteps: 0, cloudScale: 1 }, waterReflections: false, waterDepth: false, waterFoam: false, caustics: false, waterMirror: 0, sway: false, blockLight: false, eyeAdaptation: false, sunbeams: false });
    expect(low.renderScale).toBeLessThanOrEqual(0.6);
    expect(QUALITY_TIERS.filter((t) => t !== 'low').every((t) => qualityProfile(t).planet.textures)).toBe(true);
  });
});

describe('the tier a device starts on', () => {
  const desktop = { memoryGB: 8, cores: 16, renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0, D3D11)', touch: false };
  it('is ultra on a strong desktop with a discrete graphics card, and medium at most where the card is not known to be its own', () => {
    expect(autoTier(desktop)).toBe('ultra');
    // An integrated card shares the computer's memory: an integrated Radeon under WebGPU names only its architecture, rdna-3, as a discrete one does.
    expect(autoTier({ ...desktop, renderer: 'ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11)' })).toBe('medium');
    expect(autoTier({ ...desktop, renderer: 'rdna-3' })).toBe('medium');
    // WebGPU names an NVIDIA card by its architecture, and every one is a card of its own.
    expect(autoTier({ ...desktop, renderer: 'ampere' })).toBe('ultra');
    expect(autoTier({ ...desktop, renderer: 'ada' })).toBe('ultra');
  });
  it('is medium on a small machine or a phone, and low on a small phone or a software renderer', () => {
    expect(autoTier({ memoryGB: 4, cores: 4, renderer: 'Intel', touch: false })).toBe('medium');
    expect(autoTier({ memoryGB: 6, cores: 8, renderer: 'Adreno (TM) 740', touch: true })).toBe('medium');
    expect(autoTier({ memoryGB: 2, cores: 8, renderer: 'Mali-G52', touch: true })).toBe('low');
    expect(autoTier({ ...desktop, renderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))' })).toBe('low');
  });
  it('is medium when the browser says nothing about the device', () => {
    expect(autoTier({ touch: false })).toBe('medium');
  });
  it('is low on an old phone: little memory, or few cores', () => {
    expect(autoTier({ memoryGB: 2, touch: true })).toBe('low');
    expect(autoTier({ cores: 4, touch: true })).toBe('low');
    expect(autoTier({ memoryGB: 3, cores: 8, renderer: 'Adreno (TM) 506', touch: true })).toBe('low');
  });
  it('is the visitor’s own choice over the device’s', () => {
    expect(resolveTier('low', desktop)).toBe('low');
    expect(resolveTier('auto', desktop)).toBe('ultra');
  });
  it('reads the facts a browser gives: memory, cores, the graphics card, touch', () => {
    const facts = readDeviceFacts({ navigator: { deviceMemory: 4, hardwareConcurrency: 8, maxTouchPoints: 5 } }, 'Mali-G78');
    expect(facts).toEqual({ memoryGB: 4, cores: 8, renderer: 'Mali-G78', touch: true, mobile: false });
    expect(readDeviceFacts({ navigator: {} })).toEqual({ touch: false, mobile: false });
  });
});

describe('every world follows the tier', () => {
  it('low is a real floor: no shadows, no post effects, few fog volumes, fewer pixels', () => {
    const low = qualityProfile('low');
    expect(low.shadowMapSize).toBe(0);
    expect(low.shadowCasters).toBe(0);
    expect(low.effects).toEqual({ bloom: false, sunbeams: false, eyeAdaptation: false, ambientOcclusion: false });
    // A world's fog volumes are its own content: a phone draws the nearest few.
    expect(low.fogVolumes).toBeLessThanOrEqual(8);
    expect(low.temporal.antialias).toBe(false);
    expect(low.renderScale).toBeGreaterThanOrEqual(0.5);
    expect(low.renderScale).toBeLessThanOrEqual(0.6);
  });

  it('the effects every world draws are one setting, which the planet’s own fields follow', () => {
    for (const t of QUALITY_TIERS) {
      const q = qualityProfile(t);
      expect(q.planet.sky.bloom, t).toBe(q.effects.bloom);
      expect(q.planet.sunbeams, t).toBe(q.effects.sunbeams);
      expect(q.planet.eyeAdaptation, t).toBe(q.effects.eyeAdaptation);
    }
  });

  it('the sun’s shadow takes fewer casters on a lower tier, the largest kept', () => {
    expect(QUALITY_TIERS.map((t) => qualityProfile(t).shadowCasters)).toEqual([0, 64, 256, Infinity]);
  });
});

describe('the sun’s shadow by tier', () => {
  it('reaches less far, in fewer cascades, from fewer and larger casters on a lower tier', () => {
    expect(QUALITY_TIERS.map((t) => qualityProfile(t).shadowDetail)).toEqual([
      { distance: 0, cascades: 0, minCasterRadius: 0 },
      { distance: 60, cascades: 2, minCasterRadius: 0.5 },
      { distance: 100, cascades: 3, minCasterRadius: 0.25 },
      { distance: 150, cascades: 4, minCasterRadius: 0 },
    ]);
  });
});
