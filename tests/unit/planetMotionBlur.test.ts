// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Motion blur on a planet, as numbers (motionBlur.ts): a little, from the
 * camera's own motion and the depth, only while the view turns or flies
 * fast. It is the visitor's comfort choice, off unless they turn it on, and
 * never drawn in VR.
 */
import { describe, expect, it } from 'vitest';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { MOTION_BLUR, blurWeight, motionAt, motionBlurWanted, streakPx } from '../../src/scene/planet/motionBlur';
import { reprojection, type CameraPose } from '../../src/scene/planet/temporal';

const H = 1080;
const DT = 1 / 60;

describe('when the picture blurs', () => {
  it('not at all while the camera is still, walks or turns slowly', () => {
    expect(blurWeight(0, DT, H)).toBe(0);
    // Half a percent of the screen's height a sixtieth of a second: an easy turn.
    expect(blurWeight(0.005 * H, DT, H)).toBe(0);
    expect(blurWeight(MOTION_BLUR.startShare * H, DT, H)).toBe(0);
  });

  it('in full on a fast turn or fast flight, and part way between', () => {
    expect(blurWeight(MOTION_BLUR.fullShare * H, DT, H)).toBe(1);
    expect(blurWeight(0.2 * H, DT, H)).toBe(1);
    const mid = blurWeight(((MOTION_BLUR.startShare + MOTION_BLUR.fullShare) / 2) * H, DT, H);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
  });

  it('by how fast the picture moves, not how far in one frame: a slow frame of the same turn is no blurrier to start', () => {
    const turnPerS = 0.6 * H;
    expect(blurWeight(turnPerS / 60, 1 / 60, H)).toBeCloseTo(blurWeight(turnPerS / 30, 1 / 30, H), 9);
  });

  it('nothing with no time between frames to tell a speed from', () => {
    expect(blurWeight(100, 0, H)).toBe(0);
  });
});

describe('how long a streak is', () => {
  it('is the shutter’s share of the frame’s motion, held to a short most', () => {
    expect(streakPx(20, H)).toBeCloseTo(20 * MOTION_BLUR.shutter, 9);
    expect(streakPx(10_000, H)).toBeCloseTo(MOTION_BLUR.maxShare * H, 9);
  });
});

describe('whether it is drawn at all', () => {
  it('only where the visitor turned it on, and never in VR', () => {
    expect(motionBlurWanted(undefined, false)).toBe(false);
    expect(motionBlurWanted('off', false)).toBe(false);
    expect(motionBlurWanted('on', false)).toBe(true);
    expect(motionBlurWanted('on', true)).toBe(false);
    expect(motionBlurWanted('sometimes' as never, false)).toBe(false);
  });
});

describe('how fast the picture moves under a moving camera', () => {
  const W = 1920;
  const pose = (yaw: number, z = 0): CameraPose => {
    const eye = new Vector3(0, 1.6, z);
    const view = Matrix.LookAtLH(eye, eye.add(new Vector3(Math.sin(yaw), 0, Math.cos(yaw))), Vector3.Up()).m;
    return {
      position: [eye.x, eye.y, eye.z],
      rotation: [view[0]!, view[1]!, view[2]!, view[4]!, view[5]!, view[6]!, view[8]!, view[9]!, view[10]!],
      projection: [...Matrix.PerspectiveFovLH(0.8, W / H, 0.05, 1000, true).m],
    };
  };
  // A point a little below the middle of the screen, on the ground some metres ahead, as the depth 0 to 1 gives it.
  const centre: [number, number, number] = [0, -0.2, 0.999];
  const weightAt = (before: CameraPose, now: CameraPose, dtS: number) => {
    const [dx, dy] = motionAt(reprojection(now, [0, 0], before), centre);
    return blurWeight(Math.hypot((dx * W) / 2, (dy * H) / 2), dtS, H);
  };

  it('is nothing for a camera held still', () => {
    expect(weightAt(pose(0), pose(0), DT)).toBe(0);
  });

  it('blurs nothing on a slow look about, and in full on a fast turn', () => {
    // A tenth of a radian a second, then three.
    expect(weightAt(pose(0), pose(0.1 * DT), DT)).toBe(0);
    expect(weightAt(pose(0), pose(3 * DT), DT)).toBe(1);
  });

  it('blurs nothing walking, and the near ground on fast flight', () => {
    expect(weightAt(pose(0, 0), pose(0, 3 * DT), DT)).toBe(0);
    const near: [number, number, number] = [0, -0.9, 0.99];
    const [dx, dy] = motionAt(reprojection(pose(0, 80 * DT), [0, 0], pose(0, 0)), near);
    expect(blurWeight(Math.hypot((dx * W) / 2, (dy * H) / 2), DT, H)).toBeGreaterThan(0);
  });
});
