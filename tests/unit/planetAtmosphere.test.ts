// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet's atmosphere: a shell of air that thins with height, and the
 * light it scatters, which gives the sky its colour, a sunset its red, the
 * distance its haze, and space its black. The same scattering, worked out
 * here on the processor, is what the atmosphere's shader draws.
 */
import { describe, expect, it } from 'vitest';
import { SUN_RADIUS_RAD, airDensity, atmosphereOf, hazeDensity, skyColour, sunGlow, sunlight, type Atmosphere } from '../../src/scene/planet/atmosphere';

const R = 25000;
const atm: Atmosphere = atmosphereOf(R);
type V = [number, number, number];
const up: V = [0, 1, 0];
const at = (alt: number): V => [0, R + alt, 0];
const norm = (v: V): V => {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};

describe('a planet’s atmosphere', () => {
  it('reaches a quarter of the radius up by default, and thins with height: thick at the ground, none past its top', () => {
    expect(atm.top).toBeCloseTo(0.24 * R, 6);
    expect(airDensity(atm, 0)).toBeCloseTo(1, 6);
    expect(airDensity(atm, atm.top / 2)).toBeLessThan(airDensity(atm, 0));
    expect(airDensity(atm, atm.top / 2)).toBeGreaterThan(0);
    expect(airDensity(atm, atm.top + 1)).toBe(0);
    // A world can set its own.
    expect(atmosphereOf(R, { top: 9000 }).top).toBe(9000);
  });

  it('makes the day sky blue overhead: more blue than green, more green than red', () => {
    const [r, g, b] = skyColour(atm, at(2), up, norm([0.3, 1, 0.2]));
    expect(b).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(r);
    expect(b).toBeGreaterThan(0.05);
  });

  it('reddens the sky toward a low sun, and darkens it once the sun is set', () => {
    const sunset = norm([1, 0.02, 0]);
    const [r, , b] = skyColour(atm, at(2), norm([1, 0.05, 0]), sunset);
    expect(r).toBeGreaterThan(b);
    const night = skyColour(atm, at(2), up, norm([1, -0.6, 0]));
    const day = skyColour(atm, at(2), up, norm([0.3, 1, 0.2]));
    expect(Math.max(...night)).toBeLessThan(Math.max(...day) * 0.1);
  });

  it('is black looking out from beyond it, and glows along the planet’s edge seen from space', () => {
    const sun = norm([0.3, 1, 0.2]);
    const space = skyColour(atm, at(atm.top * 3), up, sun);
    expect(Math.max(...space)).toBe(0);
    // From well above, the line just grazing the planet's edge passes through the most air.
    const eye = at(4 * R);
    const d = Math.hypot(...eye);
    const graze = Math.asin((R + atm.top * 0.2) / d);
    const limb = skyColour(atm, eye, [Math.sin(graze), -Math.cos(graze), 0], sun);
    expect(Math.max(...limb)).toBeGreaterThan(0.01);
  });

  it('hazes the distance by how much air the eye is in: most at the ground, less higher up, none in space', () => {
    expect(hazeDensity(atm, 0)).toBeGreaterThan(hazeDensity(atm, atm.top / 2));
    expect(hazeDensity(atm, atm.top / 2)).toBeGreaterThan(0);
    expect(hazeDensity(atm, atm.top * 2)).toBe(0);
    // At the ground, the haze hides about half of what lies a top's height away: distant mountains blue, the near ground clear.
    const d = hazeDensity(atm, 0);
    const half = Math.exp(-((d * atm.top) ** 2));
    expect(half).toBeGreaterThan(0.2);
    expect(half).toBeLessThan(0.8);
    expect(Math.exp(-((d * 100) ** 2))).toBeGreaterThan(0.99);
  });

  it('lets the sun’s light through to the ground white at noon, red at sunset, none once it has set, and all of it in space', () => {
    const noon = sunlight(atm, at(2), up);
    expect(Math.min(...noon)).toBeGreaterThan(0.6);
    const sunset = sunlight(atm, at(2), norm([1, 0.03, 0]));
    expect(sunset[0]).toBeGreaterThan(sunset[2] * 2);
    expect(Math.max(...sunset)).toBeLessThan(Math.max(...noon));
    expect(sunlight(atm, at(2), norm([1, -0.3, 0]))).toEqual([0, 0, 0]);
    expect(sunlight(atm, at(atm.top * 3), norm([1, 0.2, 0]))).toEqual([1, 1, 1]);
  });

  it('draws the sun as a soft disc, darker at its rim, in a glow the air scatters about it that fades with distance from it', () => {
    const at = (deg: number) => sunGlow(Math.cos((deg * Math.PI) / 180));
    const r = (SUN_RADIUS_RAD * 180) / Math.PI;
    // Bright at its middle, darker toward its rim, and no hard edge: the light falls away over a band.
    expect(at(0)).toBeGreaterThan(at(r * 0.8));
    expect(at(r * 0.8)).toBeGreaterThan(at(r * 1.1));
    expect(at(r * 1.1)).toBeGreaterThan(at(r * 1.6));
    expect(at(r * 1.1)).toBeGreaterThan(0);
    // The glow: a little a few degrees off, less further, next to none far away.
    expect(at(3)).toBeGreaterThan(at(8));
    expect(at(8)).toBeGreaterThan(at(25));
    expect(at(3)).toBeLessThan(at(0) * 0.05);
    expect(at(60)).toBeLessThan(1e-3);
  });
});
