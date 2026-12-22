// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A pose from the headset's coordinates to the scene's.
 *
 * WebXR measures right-handed, with forward along minus z. The scene is
 * left-handed, with forward along plus z. The two differ by a mirror in z:
 * a position's z changes sign, and a rotation's z and w do, which is the
 * conversion the engine itself applies to the headset's own pose. A pose
 * taken across without it is mirrored front to back through the world's
 * origin, and its forward points the wrong way.
 *
 * The reference space the pose is asked in is already the visitor's place
 * in the world (the engine moves it as they walk, turn and teleport), so
 * nothing else is added here. Zero imports.
 */

export interface PoseVec {
  x: number;
  y: number;
  z: number;
}
export interface PoseQuat extends PoseVec {
  w: number;
}

/** Where a pose is in the scene, the way it points, and how it is turned (which says its roll as well). */
export interface ScenePose {
  origin: PoseVec;
  direction: PoseVec;
  rotation: PoseQuat;
}

const finite = (...n: number[]): boolean => n.every((v) => Number.isFinite(v));

/**
 * `position` and `orientation` as WebXR gives them, in the scene: the place, the unit vector the pose's own
 * forward points along, and its whole rotation as a unit quaternion. Null when either is missing or is not
 * numbers.
 */
export function poseInScene(position: PoseVec | undefined | null, orientation: PoseQuat | undefined | null): ScenePose | null {
  if (!position || !orientation) return null;
  if (!finite(position.x, position.y, position.z, orientation.x, orientation.y, orientation.z, orientation.w)) return null;
  // The mirror in z, as a rotation: z and w change sign.
  const qx = orientation.x;
  const qy = orientation.y;
  const qz = -orientation.z;
  const qw = -orientation.w;
  const n = qx * qx + qy * qy + qz * qz + qw * qw;
  if (!(n > 0)) return null;
  // The scene's forward (0, 0, 1) turned by that rotation: the third column of its matrix.
  const dx = (2 * (qx * qz + qw * qy)) / n;
  const dy = (2 * (qy * qz - qw * qx)) / n;
  const dz = 1 - (2 * (qx * qx + qy * qy)) / n;
  const len = Math.hypot(dx, dy, dz);
  if (!finite(dx, dy, dz) || !(len > 0)) return null;
  const q = Math.sqrt(n);
  return {
    origin: { x: position.x, y: position.y, z: -position.z },
    direction: { x: dx / len, y: dy / len, z: dz / len },
    rotation: { x: qx / q, y: qy / q, z: qz / q, w: qw / q },
  };
}

/**
 * The way a camera faces, from its own world matrix: the scene's forward as that matrix carries it, as a unit
 * vector. Worked out here and not asked of the engine, whose "forward ray" comes from a part of it that only
 * some worlds load; in a world without it that call throws, and a throw inside a frame stops the frames. A
 * matrix that is not one faces ahead.
 */
export function headFacing(m: ArrayLike<number>): PoseVec {
  const x = m[8];
  const y = m[9];
  const z = m[10];
  const len = Math.hypot(x ?? Number.NaN, y ?? Number.NaN, z ?? Number.NaN);
  if (x === undefined || y === undefined || z === undefined || !Number.isFinite(len) || !(len > 0)) return { x: 0, y: 0, z: 1 };
  return { x: x / len, y: y / len, z: z / len };
}
