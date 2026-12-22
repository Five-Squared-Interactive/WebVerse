// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * In a headset, the rig goes where the feet go.
 *
 * The visitor's view is carried by a rig; where the visitor stands is their
 * feet, which are what walks, falls, collides and is carried. The feet are
 * moved by more than walking: a world's script sets a rider down on a
 * vehicle and carries them along, a car's seat takes them with it, a
 * teleport lands them. The rig follows all of it by one rule: each time it
 * is asked, it is told how far the feet have moved since it last asked,
 * whatever moved them.
 *
 * Following only the walking step's own movement left a rider's view behind
 * and sinking: what lifted the feet onto the vehicle went unseen, and the
 * step's small fall each frame was all the rig was ever told of.
 *
 * Zero imports.
 */

export interface RigVec {
  x: number;
  y: number;
  z: number;
}

export interface RigFollow {
  /** How far the feet have moved since this was last asked. Nothing the first time, and nothing while they are nowhere. */
  moved(): RigVec;
  /** A session begins: the rig is where the visitor stands, and follows from there. */
  reset(): void;
}

const finite = (v: RigVec): boolean => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);

/** `feet`: where the visitor's feet are now. */
export function createRigFollow(feet: () => RigVec): RigFollow {
  let last: RigVec | null = null;
  return {
    moved(): RigVec {
      const now = feet();
      // Feet that are not numbers move the rig nowhere, and are not kept: a rig moved by one would be lost.
      if (!finite(now)) return { x: 0, y: 0, z: 0 };
      const from = last ?? now;
      last = { x: now.x, y: now.y, z: now.z };
      return { x: now.x - from.x, y: now.y - from.y, z: now.z - from.z };
    },
    reset(): void {
      last = null;
    },
  };
}
