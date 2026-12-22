// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The way a head faces in a headset, worked out in a world of plain shapes: a scene that has loaded nothing but
// what such a world loads. There the engine's own "forward ray" is not to be had, and asking for it throws; the
// headset's frame asked for it on every frame, and one throw inside a frame stops the frames for good.
//
// This file imports no model reader and nothing of Babylon's ray module, on purpose: it is the world with no
// models.
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { headFacing } from '../../src/xr/xrPose';

function cameraLooking(at: Vector3): FreeCamera {
  const scene = new Scene(new NullEngine());
  const camera = new FreeCamera('head', new Vector3(1, 1.6, -2), scene);
  camera.setTarget(camera.position.add(at));
  // A camera's world matrix is brought up to date when its view is, as each drawn frame does.
  camera.getViewMatrix(true);
  return camera;
}

describe('the way a head faces, in a world with no models', () => {
  it('the harness is that world: the engine’s own forward ray is not to be had here', () => {
    // If this ever stops throwing, this file no longer stands for a world of plain shapes and proves nothing.
    expect(() => cameraLooking(new Vector3(0, 0, 1)).getForwardRay(1)).toThrow(/Ray/);
  });

  it('is worked out from the camera’s own matrix, frame after frame, without a throw', () => {
    const camera = cameraLooking(new Vector3(0, 0, 1));
    let frames = 0;
    for (let i = 0; i < 120; i++) {
      const f = headFacing(camera.getWorldMatrix().m);
      expect(Number.isFinite(f.x + f.y + f.z)).toBe(true);
      frames++;
    }
    expect(frames).toBe(120);
  });

  it('is the way the camera looks: ahead, to the right, up, and anywhere between', () => {
    for (const at of [new Vector3(0, 0, 1), new Vector3(1, 0, 0), new Vector3(-1, 0, 0), new Vector3(0, 0, -1), new Vector3(0.3, 0.5, 0.8), new Vector3(-0.6, -0.4, 0.2)]) {
      const want = at.normalizeToNew();
      const got = headFacing(cameraLooking(at).getWorldMatrix().m);
      // To a few thousandths: aiming a camera at a point nudges it off an exact axis.
      expect(got.x).toBeCloseTo(want.x, 2);
      expect(got.y).toBeCloseTo(want.y, 2);
      expect(got.z).toBeCloseTo(want.z, 2);
      expect(Math.hypot(got.x, got.y, got.z)).toBeCloseTo(1, 6);
    }
  });

  it('a matrix that is not one faces ahead, and still does not throw', () => {
    expect(headFacing([])).toEqual({ x: 0, y: 0, z: 1 });
    expect(headFacing(new Array(16).fill(Number.NaN))).toEqual({ x: 0, y: 0, z: 1 });
    expect(headFacing(new Array(16).fill(0))).toEqual({ x: 0, y: 0, z: 1 });
  });
});
