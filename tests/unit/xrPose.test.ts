// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A controller's pose, from the headset's coordinates to the scene's. WebXR
 * measures with forward along minus z; the scene measures with forward
 * along plus z. A pose taken across without that is mirrored front to back
 * through the world's origin: a hand held out in front is drawn behind, and
 * further off the further the visitor stands from the origin, with its ray
 * pointing the wrong way.
 */
import { describe, expect, it } from 'vitest';
import { poseInScene } from '../../src/xr/xrPose';

const near = (v: { x: number; y: number; z: number }): number[] => [v.x, v.y, v.z].map((n) => Math.round(n * 1000) / 1000 + 0);
const S = Math.SQRT1_2;

describe('a controller pose in the scene', () => {
  it('a hand held out in front of the headset is in front in the scene, pointing ahead', () => {
    // In the headset's coordinates: 20 cm right, 1.1 m up, 30 cm in front (minus z), not turned.
    const p = poseInScene({ x: 0.2, y: 1.1, z: -0.3 }, { x: 0, y: 0, z: 0, w: 1 })!;
    expect(near(p.origin)).toEqual([0.2, 1.1, 0.3]);
    expect(near(p.direction)).toEqual([0, 0, 1]);
  });

  it('standing well away from the origin, the hand stays by the visitor and does not land across the world', () => {
    const p = poseInScene({ x: 0, y: 1.1, z: -6.5 }, { x: 0, y: 0, z: 0, w: 1 })!;
    expect(near(p.origin)).toEqual([0, 1.1, 6.5]);
  });

  it('a hand turned to point left points left, and one tipped up points up', () => {
    // A quarter turn about up, the headset's way round: its forward goes to its left (minus x).
    expect(near(poseInScene({ x: 0, y: 1, z: 0 }, { x: 0, y: S, z: 0, w: S })!.direction)).toEqual([-1, 0, 0]);
    // A quarter turn about its right-hand axis: forward goes up.
    expect(near(poseInScene({ x: 0, y: 1, z: 0 }, { x: S, y: 0, z: 0, w: S })!.direction)).toEqual([0, 1, 0]);
  });

  it('a pose that is not numbers is no pose', () => {
    expect(poseInScene({ x: NaN, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 })).toBeNull();
    expect(poseInScene({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 0 })).toBeNull();
    expect(poseInScene(undefined, undefined)).toBeNull();
  });
});

describe('a controller stays at the hand wherever the visitor has gone', () => {
  it('ten metres from where the session began, a hand 30 cm ahead of the visitor is 30 cm ahead of them in the scene', () => {
    // The engine moves the reference space as the visitor walks, turns and teleports, so a pose asked in it is
    // already their place in the world, in the headset's handedness. The visitor stands at scene (4, 0, 10).
    const head = poseInScene({ x: 4, y: 1.6, z: -10 }, { x: 0, y: 0, z: 0, w: 1 })!;
    const hand = poseInScene({ x: 4.2, y: 1.1, z: -10.3 }, { x: 0, y: 0, z: 0, w: 1 })!;
    expect(near(head.origin)).toEqual([4, 1.6, 10]);
    expect(near(hand.origin)).toEqual([4.2, 1.1, 10.3]);
    expect(near({ x: hand.origin.x - head.origin.x, y: hand.origin.y - head.origin.y, z: hand.origin.z - head.origin.z })).toEqual([0.2, -0.5, 0.3]);
  });

  it('each frame the pose is asked in the reference space as it is then, never one kept from when the session began', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const chunk = readFileSync(join(__dirname, '../../src/xr/xrChunk.ts'), 'utf8');
    const reader = chunk.slice(chunk.indexOf('function readXrPointerHands'), chunk.indexOf('function readXrInputFrame'));
    expect(reader).toContain('const refSpace = mgr.referenceSpace;');
    expect(reader).toContain('frame.getPose(src.targetRaySpace, refSpace)');
    // And it is read off the session manager each frame it is called, which is handed in, not closed over.
    expect(chunk).toMatch(/readXrPointerHands\(\s*helper\.sessionManager as XrSessionManagerLike \| undefined,\s*\)/);
  });
});
