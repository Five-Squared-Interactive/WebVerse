// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * A world's own sun over a flat floor, at each quality tier that draws
 * shadows: the depth bias covers what the floor's depth from the sun changes
 * by across half a texel of the shadow map, in every cascade, so the floor
 * does not shade itself in stripes; and it is no more than keeps a shadow at
 * its caster's foot.
 *
 * The cascades are the engine's own, worked out for the tier's map size,
 * cascade count and reach. The engine without a graphics card says it cannot
 * make cascades, so it is told it can: only their matrices are read here,
 * and nothing is drawn.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { CascadedShadowGenerator } from '@babylonjs/core/Lights/Shadows/cascadedShadowGenerator';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';
import { qualityProfile, type QualityTier } from '../../src/settings/quality';
import { PLAIN_SUN_BIAS, biasFor } from '../../src/scene/shadows';

const rad = (degrees: number): number => (degrees * Math.PI) / 180;
/** The normal bias every generator is given (shadows.ts). */
const NORMAL_BIAS = 0.02;

interface Cascade {
  /** A texel of the map, on the ground, in meters. */
  texel: number;
  /** The depth the bias pushes a surface back by, in meters along the light. */
  bias: number;
  /** What the bias has to cover: the floor's change of depth from the sun across half a texel. */
  needed: number;
  /** How far from a caster's foot its shadow starts. */
  gap: number;
}

/**
 * The cascades of a sun `sunUp` degrees over a 30 m floor, ahead of a visitor standing on it, at a tier. A far
 * thing among the casters (a planet under an orbit's deck) is what such a world has, and stretches the last
 * cascade's depth.
 */
function cascades(tier: QualityTier, sunUp: number, farCaster: boolean): Cascade[] {
  const q = qualityProfile(tier);
  const engine = new NullEngine();
  const e = engine as unknown as { _features: { supportCSM: boolean }; _gl: unknown };
  e._features.supportCSM = true;
  e._gl = new Proxy({}, { get: (_t, k) => (typeof k === 'string' && /^[A-Z0-9_]+$/.test(k) ? 0 : () => null) });
  const scene = new Scene(engine);
  const camera = new FreeCamera('eye', new Vector3(0, 1.8, -10), scene);
  camera.setTarget(new Vector3(0, 1.8, 0));
  camera.minZ = 0.05;
  camera.maxZ = farCaster ? 45_000 : 10_000;
  scene.activeCamera = camera;
  const sun = new DirectionalLight('Sun', new Vector3(0, -Math.sin(rad(sunUp)), -Math.cos(rad(sunUp))), scene);
  const floor = CreateBox('floor', { width: 30, height: 0.4, depth: 30 }, scene);
  floor.position.y = -0.2;
  const casters = [floor];
  if (farCaster) {
    const planet = CreateBox('planet', { size: 100_000 }, scene);
    planet.position.set(0, -56_000, 38_000);
    casters.push(planet);
  }
  // As shadows.ts makes a sun's generator.
  const generator = new CascadedShadowGenerator(q.shadowMapSize, sun);
  generator.numCascades = Math.max(1, q.shadowDetail.cascades);
  generator.lambda = 0.9;
  generator.stabilizeCascades = true;
  generator.shadowMaxZ = q.shadowDetail.distance;
  generator.bias = biasFor(q.shadowMapSize, false);
  generator.normalBias = NORMAL_BIAS;
  generator.getShadowMap()!.renderList = casters;
  scene.render();
  for (const m of casters) m.computeWorldMatrix(true);
  camera.getViewMatrix(true);
  camera.getProjectionMatrix(true);
  const internals = generator as unknown as { _computeShadowCastersBoundingInfo(): void; _splitFrustum(): void; _computeMatrices(): void };
  internals._computeShadowCastersBoundingInfo();
  internals._splitFrustum();
  internals._computeMatrices();
  const out: Cascade[] = [];
  for (let i = 0; i < generator.numCascades; i++) {
    const width = generator.getCascadeMaxExtents(i)!.x - generator.getCascadeMinExtents(i)!.x;
    const depthRange = 1 / Math.abs(generator.getCascadeProjectionMatrix(i)!.m[10]!);
    const texel = width / q.shadowMapSize;
    // The normal bias moves the floor into itself by its size times the cosine of the sun's height; along the light
    // that is the sine of the height again.
    const bias = generator.bias * depthRange + NORMAL_BIAS * Math.cos(rad(sunUp)) * Math.sin(rad(sunUp));
    out.push({ texel, bias, needed: (0.5 * texel) / Math.tan(rad(sunUp)), gap: (generator.bias * depthRange) / Math.tan(rad(sunUp)) });
  }
  engine.dispose();
  return out;
}

describe("a world's own sun over a flat floor, by quality tier", () => {
  const TIERS: QualityTier[] = ['medium', 'high', 'ultra'];

  it('the bias covers the floor in every cascade, at 35 and at 43 degrees, with a far planet among the casters', () => {
    for (const sunUp of [35, 43]) {
      for (const tier of TIERS) {
        cascades(tier, sunUp, true).forEach((c, i) => {
          expect(c.bias / c.needed, `${tier}, sun ${sunUp} degrees up, cascade ${i}: bias ${c.bias.toFixed(3)} m against ${c.needed.toFixed(3)} m`).toBeGreaterThanOrEqual(1.2);
        });
      }
    }
  });

  it('a shadow still starts at its caster: within 3 cm near the visitor, and never farther than the widest tier already puts it', () => {
    const widest = Math.max(...cascades('ultra', 35, true).map((c) => c.gap));
    for (const tier of TIERS) {
      const all = cascades(tier, 35, true);
      expect(all[0]!.gap, `${tier}: the nearest cascade`).toBeLessThan(0.03);
      for (const c of all) expect(c.gap, tier).toBeLessThanOrEqual(widest);
    }
  });

  it('the default map size and larger keep the bias they had', () => {
    expect(biasFor(qualityProfile('high').shadowMapSize, false)).toBe(PLAIN_SUN_BIAS);
    expect(biasFor(qualityProfile('ultra').shadowMapSize, false)).toBe(PLAIN_SUN_BIAS);
  });
});
