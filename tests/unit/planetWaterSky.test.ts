// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet's water reflects its sky: little of it looking straight down,
 * nearly all of it at a grazing angle, the sky's colour where the reflected
 * view points, and the sun as a sharp glint, gone once it has set. The same
 * sums, worked out here on the processor, are what the water's shader draws.
 */
import { describe, expect, it } from 'vitest';
import { atmosphereOf } from '../../src/scene/planet/atmosphere';
import { WATER_F0, fresnel, waterNormal, waterReflected, waterSkyOf, type WaterSky } from '../../src/scene/planet/waterSky';
import { WATER_MOTION_DEFAULTS } from '../../src/scene/planet/waterMotion';

type V = [number, number, number];
const unit = (v: V): V => {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const R = 25000;
const air = atmosphereOf(R);
/** A calm sky: blue overhead, paler at the horizon, warmer toward the sun, and the sun itself white. */
const sky: WaterSky = { zenith: [0.1, 0.3, 0.8], towardSun: [0.9, 0.7, 0.5], awaySun: [0.5, 0.6, 0.8], glint: [1, 1, 1] };
// A scene with the planet's centre far under the origin, so the water's up is +y.
const centre: V = [0, -R, 0];
const at: V = [0, 0, 0];
const base: V = [0.05, 0.2, 0.3];
const opts = { strength: 1, ripple: 0, timeS: 0 };

describe('a planet’s water and its sky', () => {
  it('reflects little looking straight down and nearly all at a grazing angle, as water does', () => {
    expect(fresnel(1)).toBeCloseTo(WATER_F0, 9);
    expect(fresnel(0)).toBeCloseTo(1, 9);
    expect(fresnel(0.5)).toBeGreaterThan(WATER_F0);
    expect(fresnel(0.5)).toBeLessThan(0.1);
    const down = waterReflected(base, at, { eye: [0, 50, 0], centre, sun: unit([1, 1, 0]), sky, ...opts });
    const grazing = waterReflected(base, at, { eye: [-500, 2, 0], centre, sun: unit([1, 1, 0]), sky, ...opts });
    // Straight down: the water's own colour, hardly changed.
    expect(Math.abs(down.color[2] - base[2])).toBeLessThan(0.05);
    // At a grazing angle: the sky at its horizon.
    expect(grazing.color[0]).toBeGreaterThan(0.4);
    expect(grazing.alpha).toBeGreaterThan(0.8);
  });

  it('shows the sun as a sharp glint where its mirror image lies, and none once it has set', () => {
    const sun = unit([1, 0.4, 0]);
    // The eye where the sun's light leaves the water toward it: the mirror of the sun about +y.
    const mirror: V = [-sun[0] * 100, sun[1] * 100, 0];
    const aside: V = [0, sun[1] * 100, -sun[0] * 100];
    const hit = waterReflected(base, at, { eye: mirror, centre, sun, sky, ...opts });
    const miss = waterReflected(base, at, { eye: aside, centre, sun, sky, ...opts });
    expect(hit.color[0]).toBeGreaterThan(1);
    expect(miss.color[0]).toBeLessThan(1);
    const night = waterReflected(base, at, { eye: mirror, centre, sun, sky: { ...sky, glint: [0, 0, 0] }, ...opts });
    expect(night.color[0]).toBeLessThan(1);
  });

  it('reflects nothing when the world turns reflections down to none', () => {
    const none = waterReflected(base, at, { eye: [-500, 2, 0], centre, sun: unit([1, 1, 0]), sky, ...opts, strength: 0 });
    expect(none.color).toEqual(base);
  });

  it('ripples: the surface leans a little, moving with time, and lies flat when the world stills it', () => {
    // Still water, with no ripple and no swell, lies as the sphere does: up from the planet's centre.
    const flat = waterNormal([30, 0, 12], centre, { ripple: 0, timeS: 3, distance: 10, motion: { ...WATER_MOTION_DEFAULTS, tidePeriod: 600, waves: 0 } });
    const sphereUp = unit([30, R, 12]);
    for (let k = 0; k < 3; k++) expect(flat[k]).toBeCloseTo(sphereUp[k]!, 9);
    const a = waterNormal([30, 0, 12], centre, { ripple: 1, timeS: 3, distance: 10 });
    const b = waterNormal([30, 0, 12], centre, { ripple: 1, timeS: 4, distance: 10 });
    expect(a[1]).toBeLessThan(1);
    expect(a[1]).toBeGreaterThan(0.95);
    expect(Math.abs(a[0] - b[0]) + Math.abs(a[2] - b[2])).toBeGreaterThan(1e-4);
    // Far off, the ripple fades, so distant water does not shimmer.
    const far = waterNormal([30, 0, 12], centre, { ripple: 1, timeS: 3, distance: 20_000 });
    expect(far[1]).toBeGreaterThan(a[1]);
  });

  it('keeps the sun’s glint and a sheen of sky seen from high up', () => {
    const sun = unit([1, 0.6, 0]);
    // From 3 km up, a little aside from the sun's mirror point: the far water's glint has spread to reach it.
    const off = (h: number): V => unit([-sun[0] + 0.03, sun[1], 0.03]).map((c) => c * h) as V;
    const high = waterReflected(base, at, { eye: off(3000), centre, sun, sky, ...opts });
    const low = waterReflected(base, at, { eye: off(50), centre, sun, sky, ...opts });
    expect(high.color[0] - base[0]).toBeGreaterThan(0.2);
    expect(low.color[0]).toBeLessThan(high.color[0]);
    // Straight down from 3 km, away from the sun: the water still mirrors some of the sky.
    const down = waterReflected(base, at, { eye: [0, 3000, 0], centre, sun: unit([1, 0.2, 0]), sky, ...opts });
    expect(down.color[2] - base[2]).toBeGreaterThan(0.12 * (sky.zenith[2] - base[2]) - 1e-6);
  });

  it('hides its bed under deep water, and more of it the more water the eye looks through', () => {
    const shallow = waterReflected(base, at, { eye: [0, 50, 0], centre, sun: unit([1, 1, 0]), sky, ...opts, thickness: 0.3, clarity: 3 }, 0.3);
    const deep = waterReflected(base, at, { eye: [0, 50, 0], centre, sun: unit([1, 1, 0]), sky, ...opts, thickness: 20, clarity: 3 }, 0.3);
    expect(shallow.alpha).toBeLessThan(0.5);
    expect(deep.alpha).toBeGreaterThan(0.99);
    // Without a measure of its depth, the water takes it to be a few metres deep, and the eye's slant through it.
    const straight = waterReflected(base, at, { eye: [0, 50, 0], centre, sun: unit([1, 1, 0]), sky, ...opts, clarity: 3 }, 0.3);
    const slant = waterReflected(base, at, { eye: [-40, 10, 0], centre, sun: unit([1, 1, 0]), sky, ...opts, clarity: 3 }, 0.3);
    expect(straight.alpha).toBeGreaterThan(0.5);
    expect(slant.alpha).toBeGreaterThan(straight.alpha);
  });

  it('takes its sky from the air: blue overhead by day, and dark with no glint once the sun has set', () => {
    const eye: V = [0, R + 2, 0];
    const day = waterSkyOf(air, eye, unit([0.3, 1, 0.2]));
    expect(day.zenith[2]).toBeGreaterThan(day.zenith[0]);
    expect(Math.max(...day.glint)).toBeGreaterThan(0.5);
    const night = waterSkyOf(air, eye, unit([0.3, -1, 0.2]));
    expect(Math.max(...night.zenith)).toBeLessThan(0.05);
    expect(night.glint).toEqual([0, 0, 0]);
  });

  it('mirrors the sky over the water, not over the eye: from over the air, the sea is still blue by day', () => {
    const sun = unit([0.3, 1, 0.2]);
    const atWater = waterSkyOf(air, [0, R + 2, 0], sun);
    const fromSpace = waterSkyOf(air, [0, R + air.top + 50000, 0], sun);
    expect(fromSpace.zenith[2]).toBeGreaterThan(fromSpace.zenith[0]);
    for (const k of [0, 1, 2]) {
      expect(fromSpace.zenith[k]).toBeCloseTo(atWater.zenith[k]!, 2);
      expect(fromSpace.glint[k]).toBeCloseTo(atWater.glint[k]!, 2);
    }
  });
});
