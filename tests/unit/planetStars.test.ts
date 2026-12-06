// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet's night sky: stars made from a seed, as many as the world asks,
 * most faint and a few bright, white, blue and orange, each a soft point
 * rather than a square, fixed in the sky while the planet turns under them.
 */
import { describe, expect, it } from 'vitest';
import { STAR_DEFAULTS, starLight, starsTurn } from '../../src/scene/planet/stars';

type V = [number, number, number];
/** Directions on a fine grid over a patch of sky, the same every run. */
const patch = (n: number, half = 0.3): V[] => {
  const out: V[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const a = (i / n) * 2 * half - half, b = (j / n) * 2 * half - half;
    const l = Math.hypot(a, 1, b);
    out.push([a / l, 1 / l, b / l]);
  }
  return out;
};
const sky = patch(400);
const lit = (density: number, seed: number) => sky.map((d) => starLight(d, density, seed));
const brightness = (c: V) => c[0] + c[1] + c[2];

describe('a planet’s stars', () => {
  it('are as many as the world asks, and none where it asks for none', () => {
    const few = lit(0.2, 1).filter((c) => brightness(c) > 0.05).length;
    const many = lit(1, 1).filter((c) => brightness(c) > 0.05).length;
    expect(many).toBeGreaterThan(few * 2);
    expect(lit(0, 1).every((c) => brightness(c) === 0)).toBe(true);
    // The shell's sky is a rich one: hundreds of points over this patch.
    expect(lit(STAR_DEFAULTS.density, 1).filter((c) => brightness(c) > 0.05).length).toBeGreaterThan(300);
  });

  it('come from the world’s seed: the same seed the same sky, another seed another', () => {
    const a = lit(0.6, 7), b = lit(0.6, 7), c = lit(0.6, 8);
    expect(a).toEqual(b);
    let differ = 0;
    for (let i = 0; i < a.length; i++) if (Math.abs(brightness(a[i]!) - brightness(c[i]!)) > 0.05) differ++;
    expect(differ).toBeGreaterThan(100);
  });

  it('are mostly faint, a few bright, and of more than one colour', () => {
    const stars = lit(1, 3).filter((c) => brightness(c) > 0.05);
    const bright = stars.filter((c) => brightness(c) > 1.5).length;
    expect(bright).toBeGreaterThan(0);
    expect(bright).toBeLessThan(stars.length * 0.2);
    expect(stars.some((c) => c[2] > c[0] * 1.08)).toBe(true);
    expect(stars.some((c) => c[0] > c[2] * 1.08)).toBe(true);
  });

  it('are soft points: a star’s light falls off from its middle rather than filling a square', () => {
    // Within a star, neighbouring lit samples differ a little, its light falling away; a star with a hard edge is one flat brightness throughout.
    // A small patch, finely sampled: a star many samples across.
    const c = patch(400, 0.03).map((d) => brightness(starLight(d, 1, 5)));
    let falling = 0;
    for (let i = 1; i < c.length; i++) {
      const a = c[i - 1]!, b = c[i]!;
      if (a > 0.05 && b > 0.05 && Math.max(a, b) / Math.min(a, b) > 1.02 && Math.max(a, b) / Math.min(a, b) < 1.8) falling++;
    }
    expect(falling).toBeGreaterThan(10);
  });

  it('turn with the day: the sky the stars hang in turns about the planet’s axis as the planet does', () => {
    expect(starsTurn(12)).toBeCloseTo(0, 9);
    expect(starsTurn(18)).toBeCloseTo(Math.PI / 2, 9);
    expect(starsTurn(0)).toBeCloseTo(Math.PI, 9);
  });
});
