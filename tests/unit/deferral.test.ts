// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Deferral by declared bounds (VEML 4.0 §4.8), as pure logic over a camera.
 * A declared box is a promise about extent, consumed before content exists:
 * content loads once the visitor is near it and looking at it, measured to
 * the box's nearest point, never its centre. The box is in the entity's
 * local space; what the camera is compared with is that box under the
 * entity's transform and its parents'.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3, Matrix } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import {
  DEFER_DISTANCE_M,
  declaredWorldBox,
  frustumPlanesOf,
  nearestDistance,
  shouldLoad,
} from '../../src/scene/deferral';

const bounds = (size: number, center = { x: 0, y: 0, z: 0 }) => ({ center, size: { x: size, y: size, z: size } });
const identityQ = { x: 0, y: 0, z: 0, w: 1 };

describe('the declared box in world space', () => {
  it('a box with no transform is itself', () => {
    const box = declaredWorldBox(bounds(2), undefined, Matrix.Identity());
    expect(box.min.asArray()).toEqual([-1, -1, -1]);
    expect(box.max.asArray()).toEqual([1, 1, 1]);
  });

  it('a scale transform moves and scales it; a parent matrix moves it again', () => {
    const box = declaredWorldBox(
      bounds(2, { x: 0, y: 1, z: 0 }),
      { kind: 'scaletransform', position: { x: 10, y: 0, z: 0 }, rotation: identityQ, scale: { x: 2, y: 2, z: 2 } },
      Matrix.Translation(0, 0, 5),
    );
    expect(box.min.asArray()).toEqual([8, 0, 3]);
    expect(box.max.asArray()).toEqual([12, 4, 7]);
  });

  it('a size transform fits the declared size to the target without loading anything', () => {
    const box = declaredWorldBox(
      bounds(4),
      { kind: 'sizetransform', position: { x: 0, y: 0, z: 0 }, rotation: identityQ, size: { x: 1, y: 1, z: 1 } },
      Matrix.Identity(),
    );
    expect(box.min.asArray()).toEqual([-0.5, -0.5, -0.5]);
    expect(box.max.asArray()).toEqual([0.5, 0.5, 0.5]);
  });

  it('a rotation keeps the box axis-aligned around the rotated corners', () => {
    const box = declaredWorldBox(
      { center: { x: 0, y: 0, z: 0 }, size: { x: 4, y: 1, z: 1 } },
      { kind: 'scaletransform', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 }, scale: { x: 1, y: 1, z: 1 } },
      Matrix.Identity(),
    );
    expect(box.max.z).toBeCloseTo(2, 5);
    expect(box.max.x).toBeCloseTo(0.5, 5);
  });
});

describe('distance to the box', () => {
  const box = { min: new Vector3(-1, -1, -1), max: new Vector3(1, 1, 1) };
  it('is zero inside, and the edge distance beside it — never the centre distance', () => {
    expect(nearestDistance(box, new Vector3(0.5, 0, 0))).toBe(0);
    expect(nearestDistance(box, new Vector3(4, 0, 0))).toBe(3);
    expect(nearestDistance(box, new Vector3(4, 5, 0))).toBeCloseTo(5, 5);
  });
});

describe('should the content load now', () => {
  function cameraAt(z: number, yawRad = 0): { camera: FreeCamera; dispose: () => void } {
    const engine = new NullEngine({ renderWidth: 640, renderHeight: 480, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1 });
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 1.6, z), scene);
    camera.rotation.set(0, yawRad, 0);
    camera.minZ = 0.1;
    camera.maxZ = 10_000;
    return { camera, dispose: () => engine.dispose() };
  }
  const near = { min: new Vector3(-1, 0, 18), max: new Vector3(1, 2, 20) }; // 18 m ahead of z=0, facing +z
  it('near and in view: load', () => {
    const { camera, dispose } = cameraAt(0);
    expect(shouldLoad(near, camera.globalPosition, frustumPlanesOf(camera))).toBe(true);
    dispose();
  });
  it('near but behind the camera: wait', () => {
    const { camera, dispose } = cameraAt(0, Math.PI);
    expect(shouldLoad(near, camera.globalPosition, frustumPlanesOf(camera))).toBe(false);
    dispose();
  });
  it('in view but far: wait; a big box whose edge is near loads even when its centre is far', () => {
    const { camera, dispose } = cameraAt(0);
    const far = { min: new Vector3(-1, 0, DEFER_DISTANCE_M + 10), max: new Vector3(1, 2, DEFER_DISTANCE_M + 12) };
    expect(shouldLoad(far, camera.globalPosition, frustumPlanesOf(camera))).toBe(false);
    const huge = { min: new Vector3(-1, 0, 20), max: new Vector3(1, 2, 2000) };
    expect(shouldLoad(huge, camera.globalPosition, frustumPlanesOf(camera))).toBe(true);
    dispose();
  });
  it('the visitor standing inside the box loads it whichever way they face', () => {
    const { camera, dispose } = cameraAt(0, Math.PI);
    const around = { min: new Vector3(-5, -1, -5), max: new Vector3(5, 5, 5) };
    expect(shouldLoad(around, camera.globalPosition, frustumPlanesOf(camera))).toBe(true);
    dispose();
  });
});
