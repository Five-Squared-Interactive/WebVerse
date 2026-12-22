// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The world's sun and clock, as its scripts set them (script interface §2.2).
 *
 * This only keeps what it was told. It works out no sun and no date: the
 * direction is the one last given, and the time is counted on from the one
 * last given, at the rate last given. A world that sets neither has neither,
 * and its planets keep their own day.
 */

/** A direction of length 1 toward the sun, in the world's coordinates. */
export type SunDirection = readonly [number, number, number];

/** The world's time now, in seconds, and how many of its seconds pass in one of the visitor's. */
export interface WorldClockNow {
  timeS: number;
  rate: number;
}

export interface WorldSky {
  /** Sets the sun's direction, of any length; null for none. False, changing nothing, for what is no direction. */
  setSun(direction: { x: number; y: number; z: number } | null): boolean;
  sun(): SunDirection | null;
  /** Sets the time now and its rate (1 if left out); null for none. False, changing nothing, unless both are finite. */
  setClock(timeS: number | null, rate?: number): boolean;
  clock(): WorldClockNow | null;
}

/**
 * `nowMs` is what the passing of the visitor's time is counted on: a clock
 * that runs evenly and is never set back, so a correction to the system's
 * clock does not jump the world's.
 */
export function createWorldSky(nowMs: () => number = () => performance.now()): WorldSky {
  let sun: SunDirection | null = null;
  let clock: { timeS: number; rate: number; atMs: number } | null = null;
  return {
    setSun(d) {
      if (d === null) {
        sun = null;
        return true;
      }
      const length = typeof d === 'object' ? Math.hypot(d.x, d.y, d.z) : NaN;
      if (!(length > 0) || !Number.isFinite(length)) return false;
      sun = [d.x / length, d.y / length, d.z / length];
      return true;
    },
    sun: () => sun,
    setClock(timeS, rate = 1) {
      if (timeS === null) {
        clock = null;
        return true;
      }
      if (!Number.isFinite(timeS) || !Number.isFinite(rate)) return false;
      clock = { timeS, rate, atMs: nowMs() };
      return true;
    },
    clock: () => (clock ? { timeS: clock.timeS + (clock.rate * (nowMs() - clock.atMs)) / 1000, rate: clock.rate } : null),
  };
}
