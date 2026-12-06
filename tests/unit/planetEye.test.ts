// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What the eye does with a planet's light: it adapts, brightening in a cave,
 * a forest's shade or at night and darkening again in the sun, faster from
 * dark to bright than back, within limits that keep night a night; and it
 * sees the sun's beams through clouds and trees when the sun is low and in
 * view. The arithmetic here is what the GPU passes (eyeChunk.ts) do.
 */
import { describe, expect, it } from 'vitest';
import { EYE, adaptStep, exposed, exposureFor, exposureOf, sunbeamsByHeight, sunbeamsOf, sunOnScreen } from '../../src/scene/planet/eye';

const hints = (set: Record<string, string>) => (name: string) => set[name] ?? 'auto';

describe('the world’s exposure', () => {
  it('adapts by default, where the visitor’s tier allows it, with the shell’s speed and limits', () => {
    expect(exposureOf(hints({}), true)).toEqual({ mode: 'auto', speed: 1, min: EYE.min, max: EYE.max });
    // A hint the shell does not know reads as nothing at all: the default still holds.
    expect(exposureOf(() => null, true)).toEqual({ mode: 'auto', speed: 1, min: EYE.min, max: EYE.max });
    expect(exposureOf(hints({}), false)).toBeNull();
  });

  it('holds a number as a fixed exposure, and reads the speed and the limits', () => {
    expect(exposureOf(hints({ 'planet.exposure': '1.5' }), true)).toEqual({ mode: 'fixed', value: 1.5 });
    expect(exposureOf(hints({ 'planet.adaptation-speed': '2', 'planet.exposure-min': '0.5', 'planet.exposure-max': '3' }), true)).toEqual({ mode: 'auto', speed: 2, min: 0.5, max: 3 });
    // Nonsense falls back to the shell's; limits given the wrong way round are put the right way.
    expect(exposureOf(hints({ 'planet.exposure': 'bright', 'planet.adaptation-speed': '-1' }), true)).toEqual({ mode: 'auto', speed: 1, min: EYE.min, max: EYE.max });
    expect(exposureOf(hints({ 'planet.exposure-min': '3', 'planet.exposure-max': '0.5' }), true)).toEqual({ mode: 'auto', speed: 1, min: 0.5, max: 3 });
  });
});

describe('the eye adapting', () => {
  /** Seconds of frames until the adapted brightness is within 5% (in its logarithm) of the change. */
  const settle = (from: number, to: number, speed = 1) => {
    let a = from;
    let t = 0;
    const gap = Math.abs(Math.log(to) - Math.log(from));
    while (Math.abs(Math.log(a) - Math.log(to)) > 0.05 * gap) {
      a = adaptStep(a, to, 1 / 60, speed);
      t += 1 / 60;
      if (t > 30) break;
    }
    return t;
  };

  it('eases toward what the eye sees over a second or two, faster from dark to bright than from bright to dark', () => {
    const intoSun = settle(0.02, 0.4);
    const intoShade = settle(0.4, 0.02);
    expect(intoSun).toBeGreaterThan(0.3);
    expect(intoSun).toBeLessThan(intoShade);
    expect(intoShade).toBeLessThan(4);
    expect(intoShade).toBeGreaterThan(1);
  });

  it('is as fast as the world asks', () => {
    expect(settle(0.4, 0.02, 2)).toBeCloseTo(settle(0.4, 0.02) / 2, 1);
  });

  it('does not move in no time, and does not overshoot in a long frame', () => {
    expect(adaptStep(0.3, 0.05, 0, 1)).toBe(0.3);
    const long = adaptStep(0.3, 0.05, 30, 1);
    expect(long).toBeCloseTo(0.05, 6);
    expect(long).toBeGreaterThanOrEqual(0.05);
  });
});

describe('the exposure the eye settles on', () => {
  const limits = { min: EYE.min, max: EYE.max };

  it('leaves daylight as it is drawn', () => {
    expect(exposureFor(EYE.key, limits)).toBeCloseTo(1, 9);
  });

  it('brightens shade and darkens glare, only so far: night stays night', () => {
    const shade = exposureFor(EYE.key / 3, limits);
    expect(shade).toBeGreaterThan(1.2);
    expect(shade).toBeLessThan(3);
    expect(exposureFor(EYE.key * 2, limits)).toBeLessThan(1);
    expect(exposureFor(0.001, limits)).toBe(EYE.max);
    expect(exposureFor(1, limits)).toBeGreaterThanOrEqual(EYE.min);
    expect(exposureFor(0.001, { min: 0.5, max: 1.2 })).toBe(1.2);
    // A night scene brightened as far as it goes is still dark.
    expect(exposed(0.03, exposureFor(0.03, limits))).toBeLessThan(0.1);
  });

  it('brightens dark colours about in proportion and keeps white white', () => {
    expect(exposed(0.5, 1)).toBeCloseTo(0.5, 9);
    expect(exposed(0.05, 2)).toBeCloseTo(0.1, 2);
    expect(exposed(1, 2)).toBeCloseTo(1, 3);
    expect(exposed(0.9, 0.7)).toBeLessThan(0.9);
    for (const e of [0.7, 1, 2]) for (let x = 0; x < 0.85; x += 0.1) expect(exposed(x + 0.1, e)).toBeGreaterThan(exposed(x, e));
  });
});

describe('the sun’s beams', () => {
  it('show on the tier that allows them, as strongly as the world asks', () => {
    expect(sunbeamsOf(hints({}), true)).toBe(1);
    expect(sunbeamsOf(() => null, true)).toBe(1);
    expect(sunbeamsOf(hints({ 'planet.sunbeams': '0.4' }), true)).toBeCloseTo(0.4, 9);
    expect(sunbeamsOf(hints({ 'planet.sunbeams': 'none' }), true)).toBe(0);
    expect(sunbeamsOf(hints({ 'planet.sunbeams': '7' }), true)).toBe(1);
    expect(sunbeamsOf(hints({ 'planet.sunbeams': '1' }), false)).toBe(0);
  });

  it('are gone with the sun below the horizon, and strongest with it low', () => {
    expect(sunbeamsByHeight(-0.1)).toBe(0);
    expect(sunbeamsByHeight(-0.03)).toBe(0);
    const low = sunbeamsByHeight(0.1);
    expect(low).toBeGreaterThan(0.9);
    expect(sunbeamsByHeight(0.9)).toBeLessThan(low);
    expect(sunbeamsByHeight(0.9)).toBeGreaterThan(0);
  });

  it('fade as the sun leaves the view, and are gone with it behind the eye', () => {
    expect(sunOnScreen(0, 0, true)).toBe(1);
    expect(sunOnScreen(0.9, -0.5, true)).toBe(1);
    const leaving = sunOnScreen(1.3, 0, true);
    expect(leaving).toBeGreaterThan(0);
    expect(leaving).toBeLessThan(1);
    expect(sunOnScreen(0, 2.5, true)).toBe(0);
    expect(sunOnScreen(0, 0, false)).toBe(0);
  });
});
