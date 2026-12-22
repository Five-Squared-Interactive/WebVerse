// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The world's sun and clock as a script sets them (script interface §2.2):
 * a direction kept at length 1, and a time counted on from what was last
 * said, at the rate last said, on a clock that only runs forward.
 */
import { describe, expect, it } from 'vitest';
import { createWorldSky } from '../../src/scene/worldSky';

describe('the world’s sun', () => {
  it('is none until a script sets one', () => {
    expect(createWorldSky(() => 0).sun()).toBeNull();
  });

  it('keeps the direction it is given, at length 1 whatever length it came with', () => {
    const sky = createWorldSky(() => 0);
    expect(sky.setSun({ x: 0, y: 0, z: 150e9 })).toBe(true);
    expect(sky.sun()).toEqual([0, 0, 1]);
    expect(sky.setSun({ x: 3, y: -4, z: 0 })).toBe(true);
    const s = sky.sun()!;
    expect(s[0]).toBeCloseTo(0.6, 12);
    expect(s[1]).toBeCloseTo(-0.8, 12);
    expect(s[2]).toBe(0);
  });

  it('refuses a direction of no length, or one that is not three finite numbers, and keeps the one in force', () => {
    const sky = createWorldSky(() => 0);
    sky.setSun({ x: 1, y: 0, z: 0 });
    for (const bad of [{ x: 0, y: 0, z: 0 }, { x: Number.NaN, y: 1, z: 0 }, { x: 1, y: Infinity, z: 0 }, { x: 1, y: 2 }, 'up', 7, undefined]) {
      expect(sky.setSun(bad as never), JSON.stringify(bad)).toBe(false);
      expect(sky.sun()).toEqual([1, 0, 0]);
    }
  });

  it('has no sun of its own again after null', () => {
    const sky = createWorldSky(() => 0);
    sky.setSun({ x: 1, y: 0, z: 0 });
    expect(sky.setSun(null)).toBe(true);
    expect(sky.sun()).toBeNull();
  });
});

describe('the world’s clock', () => {
  const at = (ms = 0) => {
    const wall = { ms };
    return { wall, sky: createWorldSky(() => wall.ms) };
  };

  it('is none until a script sets one', () => {
    expect(at().sky.clock()).toBeNull();
  });

  it('reads the time it was given at the moment it was given it, and runs at 1 where no rate is said', () => {
    const { wall, sky } = at(5000);
    expect(sky.setClock(1_800_000_000)).toBe(true);
    expect(sky.clock()).toEqual({ timeS: 1_800_000_000, rate: 1 });
    wall.ms += 2500;
    expect(sky.clock()).toEqual({ timeS: 1_800_000_002.5, rate: 1 });
  });

  it('runs a thousand times faster than the visitor’s clock when asked to', () => {
    const { wall, sky } = at();
    sky.setClock(100, 1000);
    wall.ms = 3000;
    expect(sky.clock()).toEqual({ timeS: 3100, rate: 1000 });
  });

  it('stands still at a rate of 0, and runs backward at a negative one', () => {
    const { wall, sky } = at();
    sky.setClock(500, 0);
    wall.ms = 60_000;
    expect(sky.clock()).toEqual({ timeS: 500, rate: 0 });
    sky.setClock(500, -2);
    wall.ms += 10_000;
    expect(sky.clock()).toEqual({ timeS: 480, rate: -2 });
  });

  it('counts on from the new time when it is set again', () => {
    const { wall, sky } = at();
    sky.setClock(0, 10);
    wall.ms = 1000;
    sky.setClock(7, 1);
    wall.ms = 2000;
    expect(sky.clock()).toEqual({ timeS: 8, rate: 1 });
  });

  it('refuses a time or a rate that is not a finite number, and keeps the clock in force', () => {
    const { sky } = at();
    sky.setClock(42, 3);
    for (const [t, r] of [[Number.NaN, 1], [Infinity, 1], [1, Number.NaN], [1, -Infinity], ['now', 1], [1, 'fast']] as [unknown, unknown][]) {
      expect(sky.setClock(t as never, r as never), `${String(t)}, ${String(r)}`).toBe(false);
      expect(sky.clock()).toEqual({ timeS: 42, rate: 3 });
    }
  });

  it('has no clock of its own again after null', () => {
    const { sky } = at();
    sky.setClock(42, 3);
    expect(sky.setClock(null)).toBe(true);
    expect(sky.clock()).toBeNull();
  });
});
