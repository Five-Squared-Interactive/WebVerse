// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet's day: the sun fixed in the planet's own frame while the planet
 * turns under it, so it rises in the east and sets in the west, and the far
 * side has night. The world sets the time, the length of a day and the
 * latitude the sun stands over; the shell's defaults are for the rest.
 */
import { describe, expect, it } from 'vitest';
import { DAY_DEFAULTS, dayOf, hourAt, localHour, planetDay, planetTide, sunDirection } from '../../src/scene/planet/sun';
import { WATER_MOTION_DEFAULTS, tideHeight } from '../../src/scene/planet/waterMotion';
import { geoPoint, localFrame } from '../../src/scene/planet/planetFrame';

type V = [number, number, number];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const close = (a: number[], b: number[], tol = 1e-9) => {
  for (let i = 0; i < 3; i++) expect(Math.abs(a[i]! - b[i]!), `component ${i}`).toBeLessThan(tol);
};

describe('a planet’s day', () => {
  it('puts the sun overhead at noon, where the world says it stands, and at the horizon at six', () => {
    const still = dayOf({ time: 12, dayLength: 0, sunLatitude: 0 }, 0);
    close(sunDirection(still, 0), geoPoint(1, 0, 0, 0));
    // Twelve noon at longitude 0 is six in the morning a quarter of the way west, and six in the evening a quarter east.
    expect(localHour(12, -90)).toBeCloseTo(6, 9);
    expect(localHour(12, 90)).toBeCloseTo(18, 9);
    // In summer, the sun stands over the world's latitude at noon.
    close(sunDirection(dayOf({ time: 12, dayLength: 0, sunLatitude: 20 }, 0), 0), geoPoint(1, 20, 0, 0));
    // At six in the morning at a place, the sun is on its horizon, in the east.
    const morning = dayOf({ time: 6, dayLength: 0, sunLatitude: 0 }, 0);
    const s = sunDirection(morning, 0);
    const f = localFrame(0, 0);
    expect(dot(s, f.up)).toBeCloseTo(0, 9);
    expect(dot(s, f.east)).toBeCloseTo(1, 9);
  });

  it('turns once a day: a quarter of a day after noon it is six in the evening, and a world can stop it', () => {
    const day = dayOf({ time: 12, dayLength: 1200, sunLatitude: 0 }, 0);
    expect(hourAt(day, 300)).toBeCloseTo(18, 9);
    expect(hourAt(day, 1200)).toBeCloseTo(12, 9);
    const evening = sunDirection(day, 300);
    const f = localFrame(0, 0);
    expect(dot(evening, f.up)).toBeCloseTo(0, 9);
    // Setting: in the west.
    expect(dot(evening, f.east)).toBeCloseTo(-1, 9);
    // Midnight: the sun under the place.
    expect(dot(sunDirection(day, 600), f.up)).toBeCloseTo(-1, 9);
    const still = dayOf({ time: 9, dayLength: 0, sunLatitude: 0 }, 0);
    expect(hourAt(still, 1e6)).toBe(9);
  });

  it('starts a visitor at mid-morning where they arrive, a day of twenty minutes, by default', () => {
    const d = dayOf({}, 75);
    expect(localHour(hourAt(d, 0), 75)).toBeCloseTo(DAY_DEFAULTS.arrivalHour, 9);
    expect(d.dayLength).toBe(DAY_DEFAULTS.dayLength);
    expect(d.sunLatitude).toBe(DAY_DEFAULTS.sunLatitude);
    // The sun is up where they stand.
    const at = geoPoint(1, 0, 75, 0);
    expect(dot(sunDirection(d, 0), at)).toBeGreaterThan(0.3);
  });
});

describe('the day a planet declares, on the visitor’s own clock', () => {
  const at = (iso: string) => Date.parse(iso) / 1000;

  it('gives the hour at longitude 0 as the time at the epoch plus a day’s 24 hours per day-length, an hour later each 15° east', () => {
    const { day, shared } = planetDay({ dayLength: 86400, time: 12 }, 0);
    expect(shared).toBe(true);
    // An Earth day from noon at the epoch: it is noon at longitude 0 at every UTC midnight, and six hours later six in the evening.
    expect(hourAt(day, 0)).toBeCloseTo(12, 9);
    expect(hourAt(day, at('2026-10-14T00:00:00Z'))).toBeCloseTo(12, 6);
    expect(hourAt(day, at('2026-10-14T06:00:00Z'))).toBeCloseTo(18, 6);
    expect(localHour(hourAt(day, at('2026-10-14T06:00:00Z')), 45)).toBeCloseTo(21, 6);
    expect(localHour(hourAt(day, at('2026-10-14T06:00:00Z')), -90)).toBeCloseTo(12, 6);
    // A twenty-minute day from midnight: five minutes past an instant that is a whole number of days since the epoch, it is six.
    const short = planetDay({ dayLength: 1200, time: 0 }, 0).day;
    expect(hourAt(short, 1200 * 1_475_000 + 300)).toBeCloseTo(6, 6);
    // And the sun over noon's longitude: at six at longitude 0, noon is 90° east.
    close(sunDirection(short, 1200 * 1_475_000 + 300), geoPoint(1, 0, 90, 0), 1e-6);
  });

  it('holds the sun at the declared hour on a still day, at any instant', () => {
    const { day } = planetDay({ dayLength: 0, time: 7.5 }, 0);
    for (const t of [0, 1, at('2026-10-14T06:00:00Z')]) expect(hourAt(day, t)).toBe(7.5);
  });

  it('takes noon at the epoch and the sun over the equator where the planet says neither', () => {
    const { day } = planetDay({ dayLength: 600 }, 75);
    expect(hourAt(day, 0)).toBe(12);
    expect(day.sunLatitude).toBe(0);
    expect(planetDay({ dayLength: 600, sunLatitude: 23 }, 0).day.sunLatitude).toBe(23);
  });

  it('leaves the hour to the shell where the planet declares no day: mid-morning where the visitor arrives, on the view’s own clock', () => {
    const { day, shared } = planetDay({ time: 3, sunLatitude: 15 }, 75);
    expect(shared).toBe(false);
    expect(localHour(hourAt(day, 0), 75)).toBeCloseTo(DAY_DEFAULTS.arrivalHour, 9);
    expect(day.dayLength).toBe(DAY_DEFAULTS.dayLength);
    // The season is still the planet's.
    expect(day.sunLatitude).toBe(15);
  });

  it('times the tide by the planet’s clock: as declared, else half the declared day', () => {
    expect(planetTide({ dayLength: 86400, tidePeriod: 44700 })).toEqual({ period: 44700, shared: true });
    expect(planetTide({ dayLength: 1000 })).toEqual({ period: 500, shared: true });
    expect(planetTide({ tidePeriod: 300 })).toEqual({ period: 300, shared: true });
    // A still day with no period: a still sea, no tide at all.
    expect(planetTide({ dayLength: 0 })).toEqual({ period: 0, shared: true });
    // No day and no period: the shell's tide, twice its day, on the view's own clock.
    expect(planetTide({})).toEqual({ period: DAY_DEFAULTS.dayLength / 2, shared: false });
  });

  it('stands the water highest at each whole tide period since the epoch and lowest half a period after', () => {
    const m = { ...WATER_MOTION_DEFAULTS, tide: 2, tidePeriod: planetTide({ tidePeriod: 600 }).period };
    const k = 2_950_000;
    expect(tideHeight(m, k * 600)).toBeCloseTo(0, 6);
    expect(tideHeight(m, k * 600 + 300)).toBeCloseTo(-2, 6);
    expect(tideHeight(m, k * 600 + 150)).toBeCloseTo(-1, 6);
  });
});
