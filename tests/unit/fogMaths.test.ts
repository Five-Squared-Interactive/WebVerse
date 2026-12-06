// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The fog profile's arithmetic (specs/veml/profiles/fog.md), which the fog
// shaders follow: thickness per metre, the height fog's thickness along a
// line, a volume's thickness along a ray, and which volumes are drawn.
import { describe, expect, it } from 'vitest';
import {
  evenFogPerMetre,
  heightFogThickness,
  hidden,
  nearestFirst,
  volumeThickness,
  type FogVec3,
} from '../../src/scene/fog/fogMaths';

const v = (x: number, y: number, z: number): FogVec3 => ({ x, y, z });
const FOG = { amount: 1, height: null, floor: 0, patchiness: 0, haze: 0 };

describe('the world\'s fog, per metre and along a line', () => {
  it('amount 1 hides half of what lies 35 m away; a clear day\'s haze half of what is 10 km away', () => {
    expect(hidden(evenFogPerMetre(FOG) * 34.66)).toBeCloseTo(0.5, 3);
    expect(hidden(evenFogPerMetre({ ...FOG, amount: 0, haze: 1 }) * 10_000)).toBeCloseTo(0.5, 3);
    expect(evenFogPerMetre({ ...FOG, amount: 0 })).toBe(0);
  });

  it('even fog is the same along any line of the same length, whatever its height', () => {
    const low = heightFogThickness(FOG, v(0, 0, 0), v(30, 0, 0));
    const high = heightFogThickness(FOG, v(0, 200, 0), v(30, 230, 0));
    expect(low).toBeCloseTo(30 * 0.02, 6);
    expect(high).toBeCloseTo(Math.hypot(30, 30) * 0.02, 6);
  });

  it('height fog thins by e for every height metres above its floor, and is whole below it', () => {
    const fog = { ...FOG, height: 3, floor: 0 };
    const atFloor = heightFogThickness(fog, v(0, 0, 0), v(10, 0, 0));
    const threeUp = heightFogThickness(fog, v(0, 3, 0), v(10, 3, 0));
    const below = heightFogThickness(fog, v(0, -5, 0), v(10, -5, 0));
    expect(threeUp / atFloor).toBeCloseTo(Math.exp(-1), 4);
    expect(below).toBeCloseTo(atFloor, 6);
  });

  it('a line that climbs through it collects what its exact integral says', () => {
    const fog = { ...FOG, height: 3, floor: 0 };
    // Straight up from the floor 30 m: 0.02 × 3 × (1 − e^−10).
    expect(heightFogThickness(fog, v(0, 0, 0), v(0, 30, 0))).toBeCloseTo(0.02 * 3 * (1 - Math.exp(-10)), 6);
    // Crossing the floor: 2 m below at full thickness, then the climb.
    expect(heightFogThickness(fog, v(0, -2, 0), v(0, 3, 0))).toBeCloseTo(0.02 * 2 + 0.02 * 3 * (1 - Math.exp(-1)), 6);
    // The same either way along it.
    expect(heightFogThickness(fog, v(0, 30, 0), v(0, 0, 0))).toBeCloseTo(heightFogThickness(fog, v(0, 0, 0), v(0, 30, 0)), 9);
  });
});

describe('a volume along a ray', () => {
  const ray = { origin: v(0, 0, -5), dir: v(0, 0, 1) };

  it('density 1 with no falloff hides half of what lies 1 m into a box', () => {
    const t = volumeThickness('box', 1, 0, ray.origin, ray.dir, 4.5, 5.5, 64);
    expect(hidden(t)).toBeCloseTo(0.5, 2);
  });

  it('an eye inside still sees through it: the thickness counts from the eye', () => {
    const inside = volumeThickness('sphere', 1, 0, v(0, 0, 0), ray.dir, 0, 0.5, 64);
    expect(inside).toBeGreaterThan(0.3);
  });

  it('a wall inside thins it evenly to nothing where it meets the wall: no hard edge', () => {
    // The surface met at the ray's end, closing on the volume's near side.
    const at = (wall: number) => volumeThickness('box', 1, 0.3, ray.origin, ray.dir, 4.5, wall, 64);
    expect(at(4.5)).toBe(0);
    expect(at(4.51)).toBeLessThan(0.002);
    expect(at(4.7)).toBeLessThan(at(5));
    expect(at(5)).toBeLessThan(at(5.5));
  });

  it('falloff gives it no hard rim: a ray grazing its edge collects little', () => {
    const graze = volumeThickness('box', 1, 0.5, v(0.49, 0, -5), ray.dir, 4.5, 5.5, 64);
    const middle = volumeThickness('box', 1, 0.5, v(0, 0, -5), ray.dir, 4.5, 5.5, 64);
    expect(graze).toBeLessThan(middle * 0.1);
  });

  it('a cone is thick near its base and empty at its point', () => {
    const nearBase = volumeThickness('cone', 1, 0, v(-5, -0.4, 0), v(1, 0, 0), 4.5, 5.5, 64);
    const nearPoint = volumeThickness('cone', 1, 0, v(-5, 0.45, 0), v(1, 0, 0), 4.5, 5.5, 64);
    expect(nearBase).toBeGreaterThan(nearPoint * 5);
  });

  it('volumes add: two of them hide what their thicknesses summed hide, in either order', () => {
    const a = volumeThickness('box', 0.3, 0.2, ray.origin, ray.dir, 4.5, 5.5, 64);
    const b = volumeThickness('sphere', 0.6, 0.2, ray.origin, ray.dir, 4.5, 5.5, 64);
    const throughBoth = 1 - (1 - hidden(a)) * (1 - hidden(b));
    expect(throughBoth).toBeCloseTo(hidden(a + b), 9);
  });
});

describe('which volumes are drawn', () => {
  it('the nearest to the eye first, as many as the cap allows', () => {
    const centres = [v(50, 0, 0), v(2, 0, 0), v(10, 0, 0), v(1, 0, 0)];
    expect(nearestFirst(centres, v(0, 0, 0), 2)).toEqual([3, 1]);
    expect(nearestFirst(centres, v(0, 0, 0), 0)).toEqual([]);
    expect(nearestFirst(centres, v(0, 0, 0), 10)).toEqual([3, 1, 2, 0]);
  });
});
