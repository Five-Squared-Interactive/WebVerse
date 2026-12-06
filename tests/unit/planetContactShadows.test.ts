// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Contact shadows on a planet, as numbers (contactShadows.ts): the thin dark
 * line where a block meets the ground, which the sun's shadow map is too
 * coarse to draw. A short march toward the sun over the scene's depth finds
 * what stands in the way; only the sun's direct share of a pixel's light is
 * taken away, never the sky's fill, and nothing where the sun's own shadow
 * map already says shade. The effect fades out with distance.
 *
 * The scene here is drawn by casting rays: an eye 2 m to the side of a 1 m
 * block standing on level ground, the sun low over the block's far side, so
 * its near foot is in the block's contact shadow.
 */
import { describe, expect, it } from 'vitest';
import { CONTACT, cascadeAt, contactOcclusion, contactShade, directShare, distanceFade, upwardWeight, type Vec3 } from '../../src/scene/planet/contactShadows';

// The eye looks along +z (Babylon's view space: x right, y up, z ahead), 1.6 m over the ground.
const EYE: Vec3 = [-2, 1.6, -4];
const BLOCK = { min: [-0.5, 0, 0] as Vec3, max: [0.5, 1, 1] as Vec3 };

/** Where a ray from the eye first meets the ground or the block, as its distance along z from the eye. */
const hitZ = (dir: Vec3): number | null => {
  let best = Infinity;
  // The ground, y = 0.
  if (dir[1] < 0) best = Math.min(best, (0 - EYE[1]) / dir[1]);
  // The block, by slabs.
  let t0 = -Infinity;
  let t1 = Infinity;
  for (let i = 0; i < 3; i++) {
    const a = (BLOCK.min[i]! - EYE[i]!) / dir[i]!;
    const b = (BLOCK.max[i]! - EYE[i]!) / dir[i]!;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
  }
  if (t0 <= t1 && t0 > 0) best = Math.min(best, t0);
  return Number.isFinite(best) ? best * dir[2] : null;
};

/** The view: a point in the eye's space, and the depth (z) of what is drawn through it. */
const view = {
  sceneZAt(p: Vec3): number | null {
    const d: Vec3 = [p[0], p[1], p[2]];
    const len = Math.hypot(...d);
    return hitZ([d[0] / len, d[1] / len, d[2] / len]);
  },
};
const toView = (w: Vec3): Vec3 => [w[0] - EYE[0], w[1] - EYE[1], w[2] - EYE[2]];
const norm = (v: Vec3): Vec3 => {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};
// The sun low over the block's +x side, a little ahead: the block's contact shadow falls on its -x foot.
const TO_SUN = norm([1, 0.5, 0.2]);

describe('the march toward the sun', () => {
  it('finds the block standing in the way at its foot, where the ground meets it on the side away from the sun', () => {
    const foot = toView([-0.55, 0, 0.5]);
    expect(contactOcclusion(foot, TO_SUN, view)).toBeGreaterThan(0.5);
  });

  it('finds nothing on open ground a few metres from the block, nor on the block’s face toward the sun', () => {
    expect(contactOcclusion(toView([-2.5, 0, 2]), TO_SUN, view)).toBe(0);
    expect(contactOcclusion(toView([0.5, 0.5, 0.5]), TO_SUN, view)).toBe(0);
  });

  it('reaches only a short way: a block further off than the march’s length casts nothing here', () => {
    const far = toView([-0.5 - CONTACT.lengthM * 1.5, 0, 0.5]);
    expect(contactOcclusion(far, TO_SUN, view)).toBe(0);
  });
});

describe('the depth’s own steps', () => {
  it('do not shadow the ground by themselves: a sample must lie further behind than the depth steps from one pixel to the next', () => {
    // Ground seen edge-on: every sample reads a surface 5 cm in front of it, as the depth's coarse steps would give.
    const coarse = { sceneZAt: (p: Vec3) => p[2] - 0.05 };
    const start: Vec3 = [0, -1.6, 5];
    expect(contactOcclusion(start, TO_SUN, coarse, 0.5, 0)).toBeGreaterThan(0.8);
    expect(contactOcclusion(start, TO_SUN, coarse, 0.5, 0.06)).toBe(0);
  });
});

describe('what the contact shadow takes away', () => {
  it('is the sun’s direct share of the light, and leaves the sky’s fill as it was', () => {
    // Sun 3, square on; the sky's fill 1: the pixel's light is 4, three of it the sun's.
    const share = directShare(3, 1, 1, 1);
    expect(share).toBeCloseTo(0.75, 6);
    const shade = contactShade(1, share, 5);
    // What is left is the fill's light exactly.
    expect(shade * (3 + 1)).toBeCloseTo(1 * CONTACT.strength + (1 - CONTACT.strength) * 4, 6);
  });

  it('takes nothing where the sun’s shadow map already says shade, nor with the sun down, nor from a face turned from it', () => {
    expect(directShare(3, 1, 0, 1)).toBe(0);
    expect(directShare(0, 1, 1, 1)).toBe(0);
    expect(directShare(3, -0.3, 1, 1)).toBe(0);
    expect(contactShade(1, directShare(3, 1, 0, 1), 5)).toBe(1);
  });

  it('is nothing where nothing stands in the way', () => {
    expect(contactShade(0, directShare(3, 1, 1, 1), 5)).toBe(1);
  });

  it('fades out with distance, and is gone beyond it', () => {
    expect(distanceFade(1)).toBe(1);
    expect(distanceFade(CONTACT.fadeStartM)).toBe(1);
    const mid = distanceFade((CONTACT.fadeStartM + CONTACT.fadeEndM) / 2);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    expect(distanceFade(CONTACT.fadeEndM)).toBe(0);
    expect(contactShade(1, 0.75, CONTACT.fadeEndM + 1)).toBe(1);
    expect(contactShade(1, 0.75, 5)).toBeLessThan(contactShade(1, 0.75, (CONTACT.fadeStartM + CONTACT.fadeEndM) / 2));
  });
});

describe('a soft line, not a copy of what casts it', () => {
  it('is darkest right at the foot and fades within the march’s length', () => {
    const dark = (x: number) => contactOcclusion(toView([x, 0, 0.5]), TO_SUN, view);
    expect(dark(-0.55)).toBeGreaterThan(dark(-0.65));
    expect(dark(-0.65)).toBeGreaterThan(dark(-0.75));
    expect(dark(-0.75)).toBeGreaterThan(0);
    expect(dark(-0.75)).toBeLessThan(0.5);
  });

  it('falls only on what faces up: the ground and the tops of blocks, never a leaf or a wall', () => {
    expect(upwardWeight(1)).toBe(1);
    expect(upwardWeight(0)).toBe(0);
    expect(contactShade(1, 0.75, 5, 0)).toBe(1);
    expect(contactShade(1, 0.75, 5, 1)).toBeLessThan(contactShade(1, 0.75, 5, 0.6));
    expect(contactShade(1, 0.75, 5, 0.6)).toBeLessThan(1);
  });
});

describe('the end to end shade at the block’s foot', () => {
  const at = (w: Vec3, visible: number, sun: number) => {
    const p = toView(w);
    const share = directShare(sun, TO_SUN[1], visible, 1);
    return contactShade(contactOcclusion(p, TO_SUN, view), share, p[2]);
  };
  it('darkens the foot in sun, not in the sun’s shade, and not with only the sky’s fill', () => {
    expect(at([-0.55, 0, 0.5], 1, 3)).toBeLessThan(0.8);
    expect(at([-0.55, 0, 0.5], 0, 3)).toBe(1);
    expect(at([-0.55, 0, 0.5], 1, 0)).toBe(1);
    expect(at([-2.5, 0, 2], 1, 3)).toBe(1);
  });
});

describe('the sun’s cascade a point is in', () => {
  it('is the first whose far end is past the point’s depth, and none beyond the last', () => {
    const splits = [8, 20, 45, 100];
    expect(cascadeAt(0.5, splits)).toBe(0);
    expect(cascadeAt(8, splits)).toBe(0);
    expect(cascadeAt(9, splits)).toBe(1);
    expect(cascadeAt(99, splits)).toBe(3);
    expect(cascadeAt(101, splits)).toBe(-1);
  });
});
