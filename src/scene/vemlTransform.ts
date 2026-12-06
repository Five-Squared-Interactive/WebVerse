// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * VEML transform application + THE single documented RH→LH conversion.
 *
 * ============================ THE CONVERSION ============================
 * The handedness rule is written ONCE, here, and property-tested. Do not
 * improvise handedness anywhere else:
 *
 * 1. VEML TRANSFORM VALUES MAP VERBATIM into Babylon's default left-handed
 *    Y-up scene — the conversion for VEML positions/quaternions/scales is
 *    the IDENTITY mapping. VEML documents are authored in a left-handed Y-up
 *    coordinate convention, and Babylon's default scene uses the same one
 *    (`scene.useRightHandedSystem` stays false, untouched), so "RH→LH" for
 *    transforms is already done by the spec.
 *
 * 2. glb/glTF ASSETS are right-handed per the glTF spec; BABYLON'S glTF
 *    LOADER OWNS that conversion (its `__root__` wrapper node). The shell
 *    adds NO flips and NO loader coordinate overrides — entity transforms
 *    apply to the ENTITY root node ABOVE the loader's `__root__`, so rules 1
 *    and 2 compose without ever touching the same axis twice.
 * =======================================================================
 *
 * Transform semantics:
 * - scaletransform → position, rotation and scale with verbatim values.
 * - sizetransform → position, rotation and size; size computes PER-AXIS
 *   scale factors size/originalMeshSize and multiplies them into the
 *   scaling, where originalMeshSize is the ENCAPSULATED bounds of the
 *   entity's meshes at load. The shell measures entity-local
 *   hierarchy-aware bounds (for a multi-node glb these are the bounds of the
 *   whole hierarchy). A ~zero original axis (e.g. a flat plane's y) takes
 *   factor 1 instead of dividing by zero — a numeric guard.
 * - Per-type validity: containers accept scaletransform ONLY; mesh +
 *   primitives accept scale and size, never canvas.
 * - An entity with NO transform builds with identity defaults rather than
 *   being skipped (lenient: a missing transform is not an error).
 */
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Quaternion } from '@babylonjs/core/Maths/math.vector';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type {
  VemlQuaternion,
  VemlTransform,
  VemlVec3,
} from '../veml/documentModel';

/** Rule 1: VEML position → Babylon position (verbatim — identity). */
export function vemlPositionToBabylon(v: VemlVec3): Vector3 {
  return new Vector3(v.x, v.y, v.z);
}

/** Rule 1: VEML quaternion → Babylon quaternion (verbatim — identity). */
export function vemlRotationToBabylon(q: VemlQuaternion): Quaternion {
  return new Quaternion(q.x, q.y, q.z, q.w);
}

/** Rule 1: VEML scale → Babylon scaling (verbatim — identity). */
export function vemlScaleToBabylon(v: VemlVec3): Vector3 {
  return new Vector3(v.x, v.y, v.z);
}

/** An axis of original bounds smaller than this is treated as degenerate. */
export const SIZE_EPSILON_M = 1e-6;

/**
 * sizetransform scale factors: per-axis size / originalMeshSize
 * factor 1 on a degenerate axis (numeric guard).
 */
export function computeSizeScale(size: VemlVec3, originalSize: Vector3): Vector3 {
  const factor = (target: number, original: number): number =>
    Math.abs(original) < SIZE_EPSILON_M ? 1 : target / original;
  return new Vector3(
    factor(size.x, originalSize.x),
    factor(size.y, originalSize.y),
    factor(size.z, originalSize.z),
  );
}

export interface ApplyTransformOptions {
  /** May this entity type take a scaletransform? */
  allowScale: boolean;
  /**
   * May this entity type take a sizetransform? When true, `originalSize`
   * must supply the entity's encapsulated local bounds size.
   */
  allowSize: boolean;
  originalSize?: () => Vector3;
}

export type ApplyTransformResult =
  | { ok: true }
  | { ok: false; reason: string };

/**
 * Apply a parsed VEML transform to an entity root node per the rules above.
 * On `ok: false` the caller skips the entity (with a warning).
 */
export function applyVemlTransform(
  node: TransformNode,
  transform: VemlTransform | undefined,
  options: ApplyTransformOptions,
): ApplyTransformResult {
  if (transform === undefined) {
    // Lenient: identity defaults rather than a skip (see header).
    node.position.setAll(0);
    node.rotationQuaternion = Quaternion.Identity();
    node.scaling.setAll(1);
    return { ok: true };
  }
  switch (transform.kind) {
    case 'scaletransform': {
      if (!options.allowScale) {
        return { ok: false, reason: 'Scale Transform not allowed.' };
      }
      node.position = vemlPositionToBabylon(transform.position);
      node.rotationQuaternion = vemlRotationToBabylon(transform.rotation);
      node.scaling = vemlScaleToBabylon(transform.scale);
      return { ok: true };
    }
    case 'sizetransform': {
      if (!options.allowSize || !options.originalSize) {
        return { ok: false, reason: 'Size Transform not allowed.' };
      }
      node.position = vemlPositionToBabylon(transform.position);
      node.rotationQuaternion = vemlRotationToBabylon(transform.rotation);
      node.scaling = computeSizeScale(transform.size, options.originalSize());
      return { ok: true };
    }
    case 'canvastransform':
      // Never valid here; UI elements take canvas transforms in uiEntity.ts.
      return { ok: false, reason: 'Canvas Transform not allowed.' };
  }
}
