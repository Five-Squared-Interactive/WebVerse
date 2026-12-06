// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet's water moves: a swell of waves the world sets, travelling on its
 * bearing; a fine ripple, many small waves crossing every way, so its glitter
 * breaks up rather than lying in lines; a tide that falls and rises again;
 * water deep enough to hide its bed; and a sun's glint that spreads with
 * distance, so water still shines seen from high up. The same sums, worked
 * out here on the processor, are what the water's shader draws, and what the
 * swimmer floats on.
 */
import { describe, expect, it } from 'vitest';
import {
  RIPPLE,
  WATER_MOTION_DEFAULTS,
  glintSharpness,
  rangeSheen,
  rippleSlope,
  swellCrest,
  swellHeight,
  swellShare,
  tideHeight,
  waterOpacity,
  waterRaise,
  waveFrameAt,
  type WaterMotion,
} from '../../src/scene/planet/waterMotion';
import { geoPoint } from '../../src/scene/planet/planetFrame';

type V = [number, number, number];
const R = 25000;
const motion: WaterMotion = { ...WATER_MOTION_DEFAULTS, tidePeriod: 600 };
const at = (lat: number, lon: number): V => geoPoint(R, lat, lon, 0);
const here = at(10, 20);
/** The waves laid out about this place. */
const frame = waveFrameAt(here);
/** A metre's step east of a point, at latitude 10 and longitude 20. */
const east = (p: V, m: number): V => {
  const lo = (20 * Math.PI) / 180;
  return [p[0] - Math.sin(lo) * m, p[1], p[2] + Math.cos(lo) * m];
};

describe('a planet’s swell', () => {
  it('rises and falls about the still level, as high as the world asks, and not at all where it asks for none', () => {
    const hs: number[] = [];
    for (let t = 0; t < 120; t += 0.25) hs.push(swellHeight(here, motion, t, frame));
    const mean = hs.reduce((a, b) => a + b, 0) / hs.length;
    expect(Math.abs(mean)).toBeLessThan(0.1);
    const range = Math.max(...hs) - Math.min(...hs);
    expect(range).toBeGreaterThan(0.3);
    expect(range).toBeLessThan(2);
    expect(swellHeight(here, { ...motion, waves: 2 }, 7, frame)).toBeCloseTo(2 * swellHeight(here, motion, 7, frame), 9);
    expect(swellHeight(here, { ...motion, waves: 0 }, 7, frame)).toBe(0);
  });

  it('travels on the world’s bearing: a crest moves on toward it', () => {
    // Over a strip of water running east, the swell's pattern moves east with time when its bearing is east, and west when it is west.
    const shiftOf = (bearing: number) => {
      const m = { ...motion, waveBearing: bearing };
      const strip = (t: number) => Array.from({ length: 400 }, (_, i) => swellHeight(east(here, i * 0.25), m, t, frame));
      const a = strip(0), b = strip(0.5);
      let best = 0, bestShift = 0;
      for (let s = -40; s <= 40; s++) {
        let sum = 0;
        for (let i = 60; i < 340; i++) sum += a[i]! * b[i + s]!;
        if (sum > best) {
          best = sum;
          bestShift = s;
        }
      }
      return bestShift;
    };
    expect(shiftOf(90)).toBeGreaterThan(0);
    expect(shiftOf(270)).toBeLessThan(0);
  });
});

describe('a planet’s ripple', () => {
  it('is many small waves crossing every way, not a few in lines', () => {
    expect(RIPPLE.length).toBeGreaterThanOrEqual(8);
    const bearings = RIPPLE.map(([, b]) => ((b % 360) + 360) % 360).sort((x, y) => x - y);
    let widestGap = 0;
    for (let i = 0; i + 1 < bearings.length; i++) widestGap = Math.max(widestGap, bearings[i + 1]! - bearings[i]!);
    widestGap = Math.max(widestGap, bearings[0]! + 360 - bearings[bearings.length - 1]!);
    expect(widestGap).toBeLessThan(90);
    const lengths = RIPPLE.map(([l]) => l);
    expect(Math.max(...lengths) / Math.min(...lengths)).toBeGreaterThan(5);
    // Over a patch of water, the surface leans every way, not back and forth along one line.
    const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const bins = [0, 0, 0, 0];
    for (let i = 0; i < 40; i++)
      for (let j = 0; j < 40; j++) {
        const p: V = [0, 1, 2].map((c) => here[c]! + frame.east[c]! * i * 0.37 + frame.north[c]! * j * 0.41) as V;
        const s = rippleSlope(p, motion, 3, 10, frame);
        const a = ((Math.atan2(dot(s, frame.north), dot(s, frame.east)) % Math.PI) + Math.PI) % Math.PI;
        bins[Math.min(3, Math.floor(a / (Math.PI / 4)))]!++;
      }
    for (const b of bins) expect(b / 1600).toBeGreaterThan(0.1);
  });

  it('leans the surface, moving with time, and fades with distance without ending at a line', () => {
    const near = rippleSlope(here, motion, 3, 10, frame);
    expect(Math.hypot(...near)).toBeGreaterThan(0);
    const later = rippleSlope(here, motion, 3.5, 10, frame);
    expect(Math.hypot(near[0] - later[0], near[1] - later[1], near[2] - later[2])).toBeGreaterThan(1e-4);
    // On average over many places: a third of the lean left at 300 m, nearly none at 20 km.
    const lean = (d: number) => {
      let s = 0;
      for (let i = 0; i < 200; i++) s += Math.hypot(...rippleSlope(east(here, i * 1.7), motion, 3, d, frame));
      return s;
    };
    expect(lean(300) / lean(10)).toBeGreaterThan(0.33);
    expect(lean(20_000) / lean(10)).toBeLessThan(0.05);
    expect(Math.hypot(...rippleSlope(here, motion, 3, 10, frame, 0))).toBe(0);
  });
});

describe('a planet’s tide', () => {
  it('falls from high water, the drawn level, to the world’s range under it and back, once a period', () => {
    expect(tideHeight(motion, 0)).toBeCloseTo(0, 9);
    expect(tideHeight(motion, motion.tidePeriod / 2)).toBeCloseTo(-motion.tide, 9);
    expect(tideHeight(motion, 123)).toBeCloseTo(tideHeight(motion, 123 + motion.tidePeriod), 9);
    for (let t = 0; t < motion.tidePeriod; t += 13) {
      expect(tideHeight(motion, t)).toBeLessThanOrEqual(1e-12);
      expect(tideHeight(motion, t)).toBeGreaterThanOrEqual(-motion.tide - 1e-12);
    }
    expect(tideHeight({ ...motion, tide: 0 }, 200)).toBe(0);
  });

  it('moves the water by the tide and the swell near the eye, and leaves far water at its drawn level', () => {
    const t = 150;
    const tide = tideHeight(motion, t);
    expect(waterRaise(here, motion, t, 5, frame)).toBeCloseTo(tide + (swellHeight(here, motion, t, frame) - swellCrest(motion)) * swellShare(motion, tide), 1);
    // Far water is drawn coarse over beds drawn coarse: a lower tide there would sink it under them.
    expect(Math.abs(waterRaise(here, motion, t, 3000, frame))).toBeLessThan(0.05);
  });

  it('never sinks shallow water under its bed: it falls at most the world’s share of its depth, its waves keeping their shape, and deep water as before', () => {
    // Fallen further, shallow water would show only at the crests of its waves, its bed bare between.
    const lowest = (m: WaterMotion, bed: number) => {
      let low = 0;
      for (let t = 0; t < m.tidePeriod; t += 3.7) low = Math.min(low, waterRaise(here, m, t, 5, frame, undefined, bed));
      return low;
    };
    // The shell's share, and one a world sets.
    for (const m of [motion, { ...motion, shallowFall: 0.4 }])
      for (const bed of [0, 0.25, 0.6, 1, 1.5]) {
        expect(lowest(m, bed), `${m.shallowFall} bed ${bed}`).toBeGreaterThanOrEqual(-m.shallowFall * bed - 1e-9);
        expect(lowest(m, bed), `${m.shallowFall} bed ${bed}`).toBeLessThan(bed > 0 ? -0.5 * m.shallowFall * bed : 1e-9);
      }
    expect(WATER_MOTION_DEFAULTS.shallowFall).toBe(0.75);
    // Deep enough for the whole fall: just as without a depth.
    for (let t = 0; t < 120; t += 7) expect(waterRaise(here, motion, t, 5, frame, undefined, 50)).toBeCloseTo(waterRaise(here, motion, t, 5, frame), 9);
    // Scaled, not cut off: the trough's shape stays, each point a fixed share of its fall without a depth.
    const k = waterRaise(here, motion, 300, 5, frame, undefined, 0.4) / waterRaise(here, motion, 300, 5, frame);
    for (let t = 290; t < 310; t += 1.3) expect(waterRaise(here, motion, t, 5, frame, undefined, 0.4)).toBeCloseTo(k * waterRaise(here, motion, t, 5, frame), 9);
  });

  it('moves the surface itself only within the world’s wave reach: past it a beach at the waterline is never uncovered by a passing trough', () => {
    // A trough's lowering, however small, uncovers ground drawn at the water's own level, in strips that flicker as the swell passes.
    const still = { ...motion, tide: 0 };
    expect(motion.waveReach).toBe(WATER_MOTION_DEFAULTS.waveReach);
    for (const d of [WATER_MOTION_DEFAULTS.waveReach, 80, 400, 5000]) for (let t = 0; t < 30; t += 0.7) for (let i = 0; i < 6; i++) expect(Math.abs(waterRaise(east(here, i * 7.3), still, t, d, frame))).toBe(0);
    // Close to, the swell still moves the water as it did.
    const near: number[] = [];
    for (let t = 0; t < 30; t += 0.7) near.push(waterRaise(here, still, t, 10, frame));
    expect(Math.max(...near) - Math.min(...near)).toBeGreaterThan(0.2);
    // A world that wants a longer reach has it.
    const far: number[] = [];
    for (let t = 0; t < 30; t += 0.7) far.push(waterRaise(here, { ...still, waveReach: 500 }, t, 80, frame));
    expect(Math.max(...far) - Math.min(...far)).toBeGreaterThan(0.2);
  });

  it('never stands over its drawn level, so a crest cannot spill over the bank; its crests reach it', () => {
    // The drawn surface runs on under the ground at a bank: water raised over that level shows there as tongues over the shore.
    const raises: number[] = [];
    for (let t = 0; t < 60; t += 0.5) for (let i = 0; i < 8; i++) raises.push(waterRaise(east(here, i * 3.1), { ...motion, tide: 0 }, t, 5, frame));
    expect(Math.max(...raises)).toBeLessThanOrEqual(1e-9);
    expect(Math.max(...raises)).toBeGreaterThan(-0.15);
    expect(Math.max(...raises) - Math.min(...raises)).toBeGreaterThan(0.3);
    expect(swellCrest({ ...motion, waves: 2 })).toBeCloseTo(2 * swellCrest(motion), 9);
    expect(swellCrest({ ...motion, waves: 0 })).toBe(0);
  });

  it('sinks no further than the deeper of its tide and its swell alone: a trough at low tide never bares the bed of a lake a block deep', () => {
    // The swell's troughs and the tide's fall added up to more than a metre, so a lake one block deep showed patches of its
    // bed, moving with the waves, in the middle of the water at low tide. The swell shrinks as the tide falls instead.
    const deepest = Math.max(motion.tide, 2 * swellCrest(motion));
    expect(deepest).toBeLessThan(1);
    const lows: number[] = [];
    for (let t = 0; t < motion.tidePeriod; t += 3.7) for (let i = 0; i < 6; i++) lows.push(waterRaise(east(here, i * 4.3), motion, t, 5, frame));
    expect(Math.min(...lows)).toBeGreaterThanOrEqual(-deepest - 1e-9);
    // A tide deeper than the swell's troughs still falls its whole way, the water lying flat at the lowest.
    const deepTide = { ...motion, tide: 1.5 };
    const low = deepTide.tidePeriod / 2;
    for (let i = 0; i < 6; i++) expect(waterRaise(east(here, i * 4.3), deepTide, low, 5, frame)).toBeCloseTo(-1.5, 9);
    // At high water the swell is all there; half-way down it still moves the water.
    const high: number[] = [];
    const half: number[] = [];
    for (let t = 0; t < 30; t += 0.7) {
      high.push(waterRaise(here, motion, t, 5, frame, 0));
      half.push(waterRaise(here, motion, t, 5, frame, -motion.tide / 2));
    }
    for (let k = 0; k < high.length; k++) expect(high[k]).toBeCloseTo(swellHeight(here, motion, k * 0.7, frame) - swellCrest(motion), 9);
    expect(Math.max(...half) - Math.min(...half)).toBeGreaterThan(0.1);
  });
});

describe('a planet’s water, deep and far', () => {
  it('hides its bed as it deepens: clear over a little, the bed gone under several times the world’s clarity', () => {
    expect(waterOpacity(0, 3)).toBe(0);
    expect(waterOpacity(3, 3)).toBeCloseTo(1 - Math.exp(-1), 9);
    expect(waterOpacity(15, 3)).toBeGreaterThan(0.99);
    expect(waterOpacity(2, 6)).toBeLessThan(waterOpacity(2, 3));
  });

  it('spreads the sun’s glint with distance, and keeps a sheen of sky seen from high up', () => {
    expect(glintSharpness(3000)).toBeLessThan(glintSharpness(10) / 5);
    expect(rangeSheen(10)).toBe(0);
    expect(rangeSheen(3000)).toBeGreaterThanOrEqual(0.12);
  });
});
