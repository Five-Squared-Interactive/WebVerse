// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet's fog and haze, summed along the line from the eye to what it
 * sees, so that they belong to the place and not to the eye: fog lies low,
 * in hollows and over water, thickest at dawn and gone by noon, patchy as
 * the world asks; the air's haze thins with height. From orbit the ground
 * shows the same fog it shows from a hill, and the empty air around the eye
 * holds none.
 */
import { describe, expect, it } from 'vitest';
import { atmosphereOf } from '../../src/scene/planet/atmosphere';
import { FOG_DEFAULTS, HAZE_HALF_SHARE, dawnFactor, fogDepth, fogLayerOf, hazeDepth, hazeSeen, humidity } from '../../src/scene/planet/fog';

const R = 25000;
const air = atmosphereOf(R);
const fog = fogLayerOf(air, {});

describe('a planet’s fog', () => {
  it('lies on the ground: a valley seen from orbit wears the fog it wears seen from a hill', () => {
    const fromHill = fogDepth(fog, 2000, 0, 2000);
    const fromOrbit = fogDepth(fog, 100_000, 0, 100_000);
    expect(fromHill).toBeGreaterThan(0);
    expect(Math.abs(fromOrbit - fromHill) / fromHill).toBeLessThan(0.02);
    // And the air around an eye in space holds none: the line between two points high up crosses no fog.
    expect(fogDepth(fog, 100_000, 90_000, 10_000)).toBeLessThan(1e-12);
  });

  it('pools low: a look across a hollow meets far more fog than the same look over a ridge', () => {
    const low = fogDepth(fog, 20, 20, 1000);
    const high = fogDepth(fog, 600, 600, 1000);
    expect(low).toBeGreaterThan(high * 10);
    // Deeper where the world says the fog is deeper.
    const deep = fogLayerOf(air, { height: 600 });
    expect(fogDepth(deep, 600, 600, 1000)).toBeGreaterThan(high * 5);
  });

  it('lies on the floor it is given: a valley high in the hills fills as one at the sea does', () => {
    const valley = fogLayerOf(air, { floor: 130 });
    expect(valley.floor).toBe(130);
    // A look across the valley floor, 10 m over it, meets the fog a look 10 m over the sea meets.
    expect(fogDepth(valley, 140, 140, 1000)).toBeCloseTo(fogDepth(fog, 10, 10, 1000), 9);
    expect(fogDepth(valley, 140, 140, 1000)).toBeGreaterThan(fogDepth(fog, 140, 140, 1000) * 2);
    // Below its floor, the fog is as thick as at it.
    expect(fogDepth(valley, 100, 100, 1000)).toBeCloseTo(fogDepth(valley, 130, 130, 1000), 9);
  });

  it('is thickest about sunrise, thin at night, and burnt off by noon', () => {
    expect(dawnFactor(0.02)).toBeCloseTo(1, 6);
    expect(dawnFactor(-0.8)).toBeLessThan(dawnFactor(0.02));
    expect(dawnFactor(-0.8)).toBeGreaterThan(dawnFactor(0.9));
    expect(dawnFactor(0.9)).toBeLessThan(0.2);
  });

  it('is as thick as the world asks, and none where it asks for none, while the air’s haze stays', () => {
    const none = fogLayerOf(air, { amount: 0 });
    expect(fogDepth(none, 20, 20, 1000)).toBe(0);
    const thick = fogLayerOf(air, { amount: 1 });
    expect(fogDepth(thick, 20, 20, 1000)).toBeGreaterThan(fogDepth(fog, 20, 20, 1000));
    expect(hazeDepth(air, 20, 20, 1000)).toBeGreaterThan(0);
    expect(fog.amount).toBeCloseTo(FOG_DEFAULTS.amount, 9);
  });

  it('comes in patches where the world asks, the same everywhere where it does not', () => {
    const dirs: [number, number, number][] = [];
    for (let i = 0; i < 400; i++) {
      const y = 1 - (2 * (i + 0.5)) / 400, r = Math.sqrt(1 - y * y), a = i * 2.399963;
      dirs.push([Math.cos(a) * r, y, Math.sin(a) * r]);
    }
    const patchy = fogLayerOf(air, { patchiness: 1 });
    const even = fogLayerOf(air, { patchiness: 0 });
    const values = dirs.map((d) => humidity(patchy, d));
    expect(Math.min(...values)).toBeLessThan(0.2);
    expect(Math.max(...values)).toBeGreaterThan(0.8);
    expect(dirs.every((d) => humidity(even, d) === 1)).toBe(true);
  });
});

describe('a planet’s haze', () => {
  it('hides half of what lies a third of the air’s height away at the ground, by default, little of what is near, and as much as the world asks', () => {
    expect(hazeSeen(hazeDepth(air, 0, 0, HAZE_HALF_SHARE * air.top))).toBeCloseTo(0.5, 2);
    // A mountain a few kilometres off wears a good share of it.
    expect(hazeSeen(hazeDepth(air, 100, 300, 3000))).toBeLessThan(0.65);
    // And the ground a few hundred metres off almost none: its grain and colour are as they are.
    expect(hazeSeen(hazeDepth(air, 100, 100, 300))).toBeGreaterThan(0.97);
    expect(hazeSeen(0)).toBe(1);
    expect(hazeDepth(air, 0, 0, 1000, 2)).toBeCloseTo(2 * hazeDepth(air, 0, 0, 1000), 9);
    expect(hazeDepth(air, 0, 0, 1000, 0)).toBe(0);
  });

  it('thins with height, and is little between orbit and the ground below', () => {
    expect(hazeDepth(air, 3000, 3000, 1000)).toBeLessThan(hazeDepth(air, 0, 0, 1000));
    // Straight down from orbit, the haze is the haze straight up from the ground.
    const down = hazeDepth(air, 100_000, 0, 100_000);
    const up = hazeDepth(air, 0, 100_000, 100_000);
    expect(down).toBeCloseTo(up, 9);
    expect(hazeSeen(down)).toBeGreaterThan(0.5);
  });
});
