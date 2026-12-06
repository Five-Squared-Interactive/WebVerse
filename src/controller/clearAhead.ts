// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Whether something solid stands in a mover's way: an ellipsoid swept along a
 * direction through the same collision primitive the visitor walks by
 * (`moveWithCollisions`), for anything else that moves over the ground and
 * must stop at walls, a car's nose among them. It reuses the controller tier's
 * primitive rather than a second collision path.
 */
import '@babylonjs/core/Collisions/collisionCoordinator';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';

/** The shortest look ahead: the collision system makes no move below its epsilon, so a shorter one says nothing. */
const LOOK_MIN_M = 0.05;

export interface Sweeper {
  /**
   * True when the ellipsoid can go most of `distance` along `ahead` (a unit vector) from `from` (its base): less
   * than half way means something solid is in the way. `exclude`'s meshes are out of the test meanwhile.
   */
  clear(from: Vector3, ahead: Vector3, distance: number, exclude: readonly AbstractMesh[]): boolean;
  dispose(): void;
}

/** An invisible ellipsoid of radii `radius` across and `halfHeight` up, its base `lift` above `from`. */
export function createSweeper(scene: Scene, name: string, radius: number, halfHeight: number, lift: number): Sweeper {
  const body = new Mesh(name, scene);
  body.isPickable = false;
  body.checkCollisions = false;
  body.ellipsoid = new Vector3(radius, halfHeight, radius);
  body.ellipsoidOffset = new Vector3(0, lift + halfHeight, 0);
  return {
    clear(from, ahead, distance, exclude) {
      body.position.copyFrom(from);
      body.computeWorldMatrix(true);
      const look = Math.max(distance, LOOK_MIN_M);
      const off = exclude.filter((m) => m.checkCollisions);
      for (const m of off) m.checkCollisions = false;
      const before = body.position.clone();
      try {
        body.moveWithCollisions(ahead.scale(look));
      } finally {
        for (const m of off) m.checkCollisions = true;
      }
      return Vector3.Dot(body.position.subtract(before), ahead) >= look * 0.5;
    },
    dispose() {
      body.dispose();
    },
  };
}
