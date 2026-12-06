// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The planet view's temporal anti-aliasing, as numbers (temporal.ts): each
 * frame is drawn a fraction of a pixel off, in a sequence that covers the
 * pixel evenly; the frame before is found again where the camera has moved
 * it; and a pixel that moves by itself (a swaying leaf, the water) leans on
 * the frame it is in rather than on the past, so it does not smear.
 */
import { describe, expect, it } from 'vitest';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import {
  TEMPORAL,
  continuous,
  currentShare,
  halton,
  isMarked,
  jitterAt,
  jitterNdc,
  jitterPhases,
  reprojection,
  sampleWeight,
  type CameraPose,
} from '../../src/scene/planet/temporal';

describe('the jitter', () => {
  it('is the Halton sequence in bases 2 and 3', () => {
    expect([1, 2, 3, 4, 5].map((i) => halton(i, 2))).toEqual([0.5, 0.25, 0.75, 0.125, 0.625]);
    expect([1, 2, 3, 4].map((i) => halton(i, 3)).map((x) => +x.toFixed(6))).toEqual([0.333333, 0.666667, 0.111111, 0.444444]);
  });

  it('offsets each frame within half a pixel either way, never twice the same within a round, and repeats after it', () => {
    const phases = 8;
    const round = Array.from({ length: phases }, (_, i) => jitterAt(i, phases));
    for (const [x, y] of round) {
      expect(Math.abs(x)).toBeLessThan(0.5);
      expect(Math.abs(y)).toBeLessThan(0.5);
    }
    expect(new Set(round.map(([x, y]) => `${x},${y}`)).size).toBe(phases);
    expect(jitterAt(phases, phases)).toEqual(jitterAt(0, phases));
    // Across in base 2, up in base 3: the first frame is drawn on the middle across and a sixth of a pixel down.
    expect(jitterAt(0, phases)[0]).toBeCloseTo(0, 12);
    expect(jitterAt(0, phases)[1]).toBeCloseTo(-1 / 6, 12);
    expect(jitterAt(phases + 3, phases)).toEqual(jitterAt(3, phases));
    // Over a round the offsets centre on the pixel: the picture does not drift.
    const mean = round.reduce((s, [x, y]) => [s[0] + x / phases, s[1] + y / phases], [0, 0]);
    expect(Math.abs(mean[0])).toBeLessThan(0.07);
    expect(Math.abs(mean[1])).toBeLessThan(0.07);
  });

  it('takes more frames to cover a pixel the fewer pixels are drawn: eight at the screen’s own size, as many again for each pixel drawn fewer', () => {
    expect(jitterPhases(1)).toBe(8);
    expect(jitterPhases(0.67)).toBe(18);
    expect(jitterPhases(0.5)).toBe(32);
    // Nonsense shares are held to the screen's own.
    expect(jitterPhases(0)).toBe(8);
    expect(jitterPhases(2)).toBe(8);
  });

  it('moves the picture by that share of a drawn pixel, in the projection’s own units', () => {
    // A pixel is 2 / width of the projection's -1..1 across.
    expect(jitterNdc([0.25, -0.5], 800, 400)).toEqual([0.25 * 2 / 800, -0.5 * 2 / 400]);
  });
});

/** A pose as a Babylon free camera has it: at `position`, turned by yaw and pitch. */
const pose = (position: [number, number, number], yaw: number, pitch: number, fov = 0.8, aspect = 16 / 9): CameraPose => {
  const rotation = Quaternion.RotationYawPitchRoll(yaw, pitch, 0);
  const world = Matrix.Compose(Vector3.One(), rotation, Vector3.Zero());
  const view = world.clone().invert().m;
  const projection = Matrix.PerspectiveFovLH(fov, aspect, 0.05, 5000, true).m;
  return { position, rotation: [view[0]!, view[1]!, view[2]!, view[4]!, view[5]!, view[6]!, view[8]!, view[9]!, view[10]!], projection: [...projection] };
};

/** Where a world point is drawn under a pose and a jitter: its x, y and depth on the screen, -1 to 1 (depth 0 to 1). */
const project = (p: CameraPose, point: [number, number, number], jitter: [number, number] = [0, 0]): [number, number, number] => {
  const r = [point[0] - p.position[0], point[1] - p.position[1], point[2] - p.position[2]];
  const v = [0, 1, 2].map((c) => r[0]! * p.rotation[c]! + r[1]! * p.rotation[3 + c]! + r[2]! * p.rotation[6 + c]!);
  const m = [...p.projection];
  m[8] = jitter[0];
  m[9] = jitter[1];
  const clip = [0, 1, 2, 3].map((c) => v[0]! * m[c]! + v[1]! * m[4 + c]! + v[2]! * m[8 + c]! + m[12 + c]!);
  return [clip[0]! / clip[3]!, clip[1]! / clip[3]!, clip[2]! / clip[3]!];
};

/** The matrix applied as the resolve's shader does: a row vector times it. */
const apply = (m: number[], v: [number, number, number, number]) => {
  const out = [0, 1, 2, 3].map((c) => v[0] * m[c]! + v[1] * m[4 + c]! + v[2] * m[8 + c]! + v[3] * m[12 + c]!);
  return [out[0]! / out[3]!, out[1]! / out[3]!];
};

describe('finding the frame before', () => {
  it('takes a point where it is drawn now, jitter and all, to where it was drawn the frame before, without its jitter', () => {
    // Far out on a planet: the camera's numbers are millions of metres, as a world's are.
    const before = pose([6_371_000.25, 1204.5, -3.75], 0.3, 0.1);
    // The field of view changing too, as it does when the visitor zooms.
    const now = pose([6_371_000.25 + 0.4, 1204.5 + 0.05, -3.75 - 0.2], 0.33, 0.08, 0.75);
    const jitter = jitterNdc(jitterAt(5, 8), 1280, 720);
    const m = reprojection(now, jitter, before);
    for (const offset of [[3, 1, 40], [-20, -2, 15], [500, 80, 3000], [0.5, -0.4, 2]] as const) {
      const point: [number, number, number] = [now.position[0] + offset[0], now.position[1] + offset[1], now.position[2] + offset[2]];
      const drawn = project(now, point, jitter);
      const was = project(before, point);
      const found = apply(m, [drawn[0], drawn[1], drawn[2], 1]);
      expect(found[0]).toBeCloseTo(was[0], 6);
      expect(found[1]).toBeCloseTo(was[1], 6);
    }
  });

  it('finds a still camera’s picture where it is, less the jitter alone', () => {
    const still = pose([10, 20, 30], 1, -0.2);
    const jitter = jitterNdc([0.3, -0.2], 1000, 500);
    const m = reprojection(still, jitter, still);
    const found = apply(m, [0.1 + jitter[0], -0.4 + jitter[1], 0.97, 1]);
    expect(found[0]).toBeCloseTo(0.1, 9);
    expect(found[1]).toBeCloseTo(-0.4, 9);
  });

  it('holds while the camera moves as a visitor does, and starts again after a jump', () => {
    expect(continuous([0, 0, 0], [3, 0, 4])).toBe(true);
    expect(continuous([0, 0, 0], [TEMPORAL.jumpM + 1, 0, 0])).toBe(false);
  });
});

describe('how much of each frame is kept', () => {
  it('weighs a drawn sample by how near it fell to the pixel’s middle, in the screen’s pixels', () => {
    expect(sampleWeight(0, 0, 1)).toBe(1);
    expect(sampleWeight(0.5, 0, 1)).toBeLessThan(sampleWeight(0.25, 0, 1));
    // Drawn at two thirds of the size, the same offset in a drawn pixel is further in the screen's.
    expect(sampleWeight(0.3, 0.3, 0.67)).toBeLessThan(sampleWeight(0.3, 0.3, 1));
  });

  it('keeps mostly the past for a still pixel, all of the present when there is no past, and the present for one that moves by itself', () => {
    expect(currentShare(1, false, true)).toBeCloseTo(TEMPORAL.feedback, 9);
    expect(currentShare(0.5, false, true)).toBeCloseTo(TEMPORAL.feedback * 0.5, 9);
    expect(currentShare(1, false, false)).toBe(1);
    expect(currentShare(0.1, true, true)).toBeGreaterThanOrEqual(TEMPORAL.animatedShare);
    expect(TEMPORAL.animatedShare).toBeGreaterThanOrEqual(0.5);
  });

  it('knows a pixel that moves by itself by its mark: alpha over 1, which the water’s blend and the swaying leaves leave, and nothing else in the scene does', () => {
    expect(isMarked(1)).toBe(false);
    expect(isMarked(0.4)).toBe(false);
    expect(isMarked(0)).toBe(false);
    // The water blends its alpha onto the bed's 1.
    expect(isMarked(1 + 0.05)).toBe(true);
    expect(isMarked(TEMPORAL.mark)).toBe(true);
  });
});
