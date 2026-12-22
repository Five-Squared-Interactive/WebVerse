// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The arithmetic of the marks profile (specs/veml/profiles/marks.md):
 *
 *  - a point 7,000 km from its origin, and one at the Moon's distance, is
 *    placed from the eye to well under a millimetre when worked out as the
 *    shader does, in single precision, and does not move as the eye moves;
 *  - a line's buffers hold a quad for each straight piece, closed or not;
 *  - a dash pattern holds still on the line, runs on through the line's
 *    points, and is never more than half as long again or a third shorter
 *    than asked;
 *  - points at infinity keep their direction only;
 *  - a label is drawn nearer than its point by its own text's height.
 */
import { describe, expect, it } from 'vitest';
import {
  dashPhase,
  dashStretch,
  fromEye32,
  labelLayout,
  labelOffset,
  labelPull,
  LABEL_GAP_PX,
  lineBuffers,
  pointBuffers,
  splitDouble,
  splitDoubles,
} from '../../src/scene/marks/marksMaths';

const f = Math.fround;
const ORBIT_M = 7_000_000;
const MOON_M = 384_400_000;

describe('a point far from its origin, as the shader places it from the eye', () => {
  /** The largest error, over points near the eye, between the shader's sum and the true distance. */
  const worst = (far: number, place: (v: number, eye: number) => number): number => {
    let most = 0;
    for (let i = 0; i < 200; i++) {
      const eye = far + i * 0.37 + 0.123456789;
      const point = eye + 12.3456789 + i * 0.011;
      most = Math.max(most, Math.abs(place(point, eye) - (point - eye)));
    }
    return most;
  };
  const split = (point: number, eye: number): number => {
    const [h, l] = splitDouble(point);
    const [eh, el] = splitDouble(eye);
    return fromEye32(h, l, eh, el);
  };
  const single = (point: number, eye: number): number => f(f(point) - f(eye));

  it('is within a tenth of a millimetre at 7,000 km, where single precision is half a metre out', () => {
    expect(worst(ORBIT_M, split)).toBeLessThan(1e-4);
    expect(worst(ORBIT_M, single)).toBeGreaterThan(0.1);
  });

  it('is within a millimetre at the distance of the Moon, where single precision is metres out', () => {
    expect(worst(MOON_M, split)).toBeLessThan(1e-3);
    expect(worst(MOON_M, single)).toBeGreaterThan(5);
  });

  it('does not move against a fixed point as the eye creeps past it', () => {
    const point = ORBIT_M + 3.25;
    let last = Infinity;
    for (let step = 0; step < 500; step++) {
      const eye = ORBIT_M + step * 0.001;
      const now = split(point, eye);
      // A millimetre of travel changes the answer by a millimetre: no jump to the next half metre.
      if (last !== Infinity) expect(Math.abs(last - now - 0.001)).toBeLessThan(1e-5);
      last = now;
    }
  });

  it('splits a list as it splits one number, and the two parts make the whole', () => {
    const values = [ORBIT_M + 0.1234567, -MOON_M - 0.7654321, 0, 1.5];
    const { high, low } = splitDoubles(values);
    values.forEach((v, i) => {
      expect(high[i]).toBe(f(v));
      expect(high[i]! + low[i]!).toBeCloseTo(v, 6);
    });
  });
});

describe("a line's buffers", () => {
  const square = [0, 0, 0, 10, 0, 0, 10, 0, 10, 0, 0, 10];

  it('hold four corners and two triangles for each straight piece', () => {
    const b = lineBuffers(square, false, 0);
    expect(b.pieces).toBe(3);
    expect(b.position).toHaveLength(3 * 4 * 3);
    expect(b.along).toHaveLength(3 * 4 * 4);
    expect([...b.indices.slice(0, 6)]).toEqual([0, 1, 2, 2, 1, 3]);
    expect(Math.max(...b.indices)).toBe(11);
  });

  it('run from the last point back to the first when closed', () => {
    const b = lineBuffers(square, true, 0);
    expect(b.pieces).toBe(4);
    // The fourth piece starts at the last point and its other end is the first.
    expect([...b.position.slice(3 * 12, 3 * 12 + 3)]).toEqual([0, 0, 10]);
    expect([...b.other.slice(3 * 12, 3 * 12 + 3)]).toEqual([0, 0, 0]);
  });

  it('draw nothing for fewer than two points', () => {
    expect(lineBuffers([1, 2, 3], false, 0).pieces).toBe(0);
    expect(lineBuffers([], true, 0).pieces).toBe(0);
  });

  it('give each corner this end and the other, a side, and the two ends on the same edges', () => {
    const b = lineBuffers([0, 0, 0, 10, 0, 0], false, 0);
    expect([...b.position]).toEqual([0, 0, 0, 0, 0, 0, 10, 0, 0, 10, 0, 0]);
    expect([...b.other]).toEqual([10, 0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0]);
    // Sides at the near end are 1 and -1; the far end sees the piece reversed, so they swap.
    expect([b.along[0], b.along[4], b.along[8], b.along[12]]).toEqual([1, -1, -1, 1]);
  });

  it('keep a point 7,000 km out as a single and its remainder', () => {
    const x = ORBIT_M + 0.123456;
    const b = lineBuffers([x, 0, 0, x + 5, 0, 0], false, 0);
    expect(b.position[0]).toBe(f(x));
    expect(b.position[0]! + b.positionLow[0]!).toBeCloseTo(x, 6);
    expect(b.positionLow[0]).not.toBe(0);
  });
});

describe('dashes', () => {
  const PERIOD = 12;

  it('count on through the points of a line without starting again', () => {
    const points: number[] = [];
    for (let i = 0; i <= 50; i++) points.push(i * 3.7, 0, 0);
    const b = lineBuffers(points, false, PERIOD);
    const perPixel = 0.5;
    for (let p = 0; p < b.pieces - 1; p++) {
      // The far end of one piece and the near end of the next are the same place on the line.
      const end = dashPhase(b.along[(p * 4 + 2) * 4 + 1]!, b.along[(p * 4 + 2) * 4 + 2]!, perPixel, PERIOD, b.unit);
      const start = dashPhase(b.along[((p + 1) * 4) * 4 + 1]!, b.along[((p + 1) * 4) * 4 + 2]!, perPixel, PERIOD, b.unit);
      const apart = Math.abs(end - start);
      expect(Math.min(apart, 1 - apart)).toBeLessThan(1e-3);
    }
  });

  it('start at the line\'s first point', () => {
    const b = lineBuffers([0, 0, 0, 100, 0, 0], false, PERIOD);
    expect(dashPhase(b.along[1]!, b.along[2]!, 1, PERIOD, b.unit)).toBe(0);
  });

  it('are never more than half as long again or a third shorter than asked, at any distance', () => {
    for (let e = -8; e < 12; e += 0.137) {
      const stretch = dashStretch(2 ** e);
      expect(stretch).toBeLessThanOrEqual(1.5);
      expect(stretch).toBeGreaterThanOrEqual(2 / 3);
    }
  });

  it('hold still on the line while the view moves a little: the same place has the same phase', () => {
    const b = lineBuffers([0, 0, 0, 1000, 0, 0], false, PERIOD);
    // 0.9 and 1.1 of the line's length under a pixel round to the same scale.
    const near = dashPhase(b.along[1]!, 137.5, 0.9, PERIOD, b.unit);
    const far = dashPhase(b.along[1]!, 137.5, 1.1, PERIOD, b.unit);
    expect(near).toBeCloseTo(far, 9);
    expect(near).toBeCloseTo((137.5 / PERIOD) % 1, 6);
  });

  it('keep their edges on a line 40,000 km long, seen from a few metres', () => {
    const points: number[] = [];
    const n = 720;
    for (let i = 0; i <= n; i++) points.push(ORBIT_M * Math.cos((i / n) * 2 * Math.PI), 0, ORBIT_M * Math.sin((i / n) * 2 * Math.PI));
    const b = lineBuffers(points, false, PERIOD);
    const piece = 500;
    const steps = b.along[piece * 16 + 1]!;
    const past = b.along[piece * 16 + 2]!;
    // What reaches the card is single precision: whole steps exactly, and a remainder small enough to keep millimetres.
    expect(Number.isInteger(steps)).toBe(true);
    expect(steps).toBeLessThan(2 ** 24);
    expect(Math.abs(f(past + 0.001) - f(past) - 0.001)).toBeLessThan(1e-4);
    // A centimetre along the line moves the phase by a centimetre's worth, at a centimetre a pixel.
    const perPixel = 0.01;
    const a = dashPhase(steps, f(past), perPixel, PERIOD, b.unit);
    const c = dashPhase(steps, f(past + 0.01), perPixel, PERIOD, b.unit);
    const length = PERIOD * 2 ** Math.floor(Math.log2(perPixel) + 0.5);
    expect((c - a + 1) % 1).toBeCloseTo(0.01 / length, 3);
  });

  it('lay nothing out for a solid line', () => {
    const b = lineBuffers([0, 0, 0, 5, 0, 0, 9, 0, 0], false, 0);
    expect(b.unit).toBe(0);
    expect(b.along[1]).toBe(0);
    expect(b.along[2]).toBe(0);
  });
});

describe("a set of points' buffers", () => {
  const RANGE = { min: 1, max: 64 };

  it('hold four corners for each point, each with its own colour and size', () => {
    const b = pointBuffers([1, 2, 3, 4, 5, 6], [1, 0, 0, 1, 0, 1, 0, 0.5], [3, 200], false, RANGE);
    expect(b.drawn).toBe(2);
    expect(b.position).toHaveLength(2 * 4 * 3);
    expect([...b.color.slice(0, 4)]).toEqual([1, 0, 0, 1]);
    expect([...b.color.slice(16, 20)]).toEqual([0, 1, 0, 0.5]);
    // The corner, then the point's own size, clamped to the range.
    expect([...b.corner.slice(0, 3)]).toEqual([-1, -1, 3]);
    expect(b.corner[12 + 2]).toBe(64);
    expect(Math.max(...b.indices)).toBe(7);
  });

  it('mark a point with no colour or size of its own, so the set\'s are used', () => {
    const b = pointBuffers([1, 2, 3, 4, 5, 6], [1, 0, 0, 1], [3], false, RANGE);
    expect(b.color[16 + 3]).toBe(-1);
    expect(b.corner[12 + 2]).toBe(0);
    const bare = pointBuffers([1, 2, 3], null, null, false, RANGE);
    expect(bare.color[3]).toBe(-1);
    expect(bare.corner[2]).toBe(0);
  });

  it('at infinity keep each point\'s direction only, and leave out a point with none', () => {
    const b = pointBuffers([0, 0, 5000, 0, 0, 0, 3, 4, 0], null, null, true, RANGE);
    expect(b.drawn).toBe(2);
    expect([...b.position.slice(0, 3)]).toEqual([0, 0, 1]);
    expect(b.position[12]).toBeCloseTo(0.6, 6);
    expect(b.position[13]).toBeCloseTo(0.8, 6);
    expect(Math.max(...b.positionLow.map(Math.abs))).toBe(0);
    expect(b.indices).toHaveLength(12);
  });

  it('away from infinity keep a far point exactly', () => {
    const x = MOON_M + 0.4321;
    const b = pointBuffers([x, 0, 0], null, null, false, RANGE);
    expect(b.position[0]! + b.positionLow[0]!).toBeCloseTo(x, 5);
  });

  it('take sixty thousand points', () => {
    const points = new Float64Array(61_701 * 3).map((_, i) => Math.sin(i) + 2);
    const b = pointBuffers(points, null, null, true, RANGE);
    expect(b.drawn).toBe(61_701);
    expect(b.indices).toHaveLength(61_701 * 6);
    expect(b.indices[b.indices.length - 1]).toBe(61_701 * 4 - 1);
  });
});

describe('a label', () => {
  it('is drawn nearer than its point by one and a half times its text height, and never by more than a quarter', () => {
    // A view 1000 pixels tall with a projection scale of 2: a pixel is 0.001 of the half-height.
    expect(labelPull(14, 2 / 1000, 2)).toBeCloseTo(1.5 * 14 * 0.001, 12);
    expect(labelPull(96, 2 / 100, 0.5)).toBe(0.25);
    expect(labelPull(0, 2 / 1000, 2)).toBe(0);
  });

  it('sits on the side of its point its anchor names, a gap away', () => {
    expect(labelOffset('above', 100, 20)).toEqual([0, 10 + LABEL_GAP_PX]);
    expect(labelOffset('below', 100, 20)).toEqual([0, -10 - LABEL_GAP_PX]);
    expect(labelOffset('left', 100, 20)).toEqual([-50 - LABEL_GAP_PX, 0]);
    expect(labelOffset('right', 100, 20)).toEqual([50 + LABEL_GAP_PX, 0]);
    expect(labelOffset('center', 100, 20)).toEqual([0, 0]);
  });

  it('is laid out from its text and its height in pixels, twice as many texels as pixels', () => {
    const small = labelLayout('Station', 14, 50);
    const large = labelLayout('Station', 28, 100);
    expect(small.heightPx).toBeGreaterThanOrEqual(14);
    expect(small.widthPx).toBeGreaterThanOrEqual(50);
    expect(small.texW).toBe(small.widthPx * 2);
    expect(small.texH).toBe(small.heightPx * 2);
    expect(large.heightPx).toBeGreaterThan(small.heightPx * 1.7);
    expect(small.font).toContain('28px');
    // With nothing to measure the text with, a longer text is a wider label.
    expect(labelLayout('A much longer name', 14).widthPx).toBeGreaterThan(labelLayout('A', 14).widthPx);
  });
});
