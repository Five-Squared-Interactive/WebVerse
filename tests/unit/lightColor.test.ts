// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Colour temperature for lights: the Kelvin→RGB mapping and how it composes
 * with an authored colour.
 *
 *  1  2700 K is warm: red well above blue, by the ratio the formula gives.
 *  2  6500 K is neutral: the tint is exactly white, so an authored colour
 *     passes through unchanged.
 *  3  Composition is per channel: colour × tint; with no temperature the
 *     colour alone.
 *  4  Out-of-range and non-finite temperatures clamp or fall back; nothing
 *     throws and nothing goes dark.
 */
import { describe, expect, it } from 'vitest';
import { composeLightColor, kelvinToRgb, KELVIN_MAX, KELVIN_MIN, NEUTRAL_KELVIN } from '../../src/scene/lightColor';

describe('kelvinToRgb', () => {
  it('2700 K is warm: red above blue by the formula ratio (about 2.9)', () => {
    const warm = kelvinToRgb(2700);
    expect(warm.r).toBeGreaterThan(warm.b);
    expect(warm.r / warm.b).toBeGreaterThan(2.5);
    expect(warm.r / warm.b).toBeLessThan(3.3);
    // Green sits between: an incandescent orange, not a pure red.
    expect(warm.g).toBeGreaterThan(warm.b);
    expect(warm.g).toBeLessThan(warm.r);
  });

  it('6500 K is neutral white, and cooler temperatures tint blue', () => {
    expect(NEUTRAL_KELVIN).toBe(6500);
    const neutral = kelvinToRgb(6500);
    expect(neutral.r).toBeCloseTo(1, 6);
    expect(neutral.g).toBeCloseTo(1, 6);
    expect(neutral.b).toBeCloseTo(1, 6);
    const cool = kelvinToRgb(12000);
    expect(cool.b).toBeGreaterThan(cool.r);
  });

  it('clamps to the formula range and returns neutral for a non-finite value', () => {
    expect(KELVIN_MIN).toBe(1000);
    expect(KELVIN_MAX).toBe(40000);
    expect(kelvinToRgb(10)).toEqual(kelvinToRgb(KELVIN_MIN));
    expect(kelvinToRgb(1e9)).toEqual(kelvinToRgb(KELVIN_MAX));
    expect(kelvinToRgb(Number.NaN)).toEqual({ r: 1, g: 1, b: 1 });
    for (const k of [1000, 2700, 4000, 6500, 10000, 40000]) {
      const c = kelvinToRgb(k);
      expect(c.r).toBeGreaterThan(0); // red never goes out, whatever the temperature
      for (const v of [c.r, c.g, c.b]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1.0000001);
      }
    }
  });
});

describe('composeLightColor', () => {
  it('multiplies the authored colour by the temperature tint, per channel', () => {
    const tint = kelvinToRgb(2700);
    const out = composeLightColor({ r: 0.5, g: 1, b: 0.25 }, 2700);
    expect(out.r).toBeCloseTo(0.5 * tint.r, 6);
    expect(out.g).toBeCloseTo(1 * tint.g, 6);
    expect(out.b).toBeCloseTo(0.25 * tint.b, 6);
  });

  it('leaves the colour alone with no temperature or the neutral one', () => {
    expect(composeLightColor({ r: 0.2, g: 0.4, b: 0.6 })).toEqual({ r: 0.2, g: 0.4, b: 0.6 });
    const neutral = composeLightColor({ r: 0.2, g: 0.4, b: 0.6 }, 6500);
    expect(neutral.r).toBeCloseTo(0.2, 6);
    expect(neutral.g).toBeCloseTo(0.4, 6);
    expect(neutral.b).toBeCloseTo(0.6, 6);
  });
});
