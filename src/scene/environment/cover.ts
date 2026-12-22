// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Whether a point is under cover: a roof or a ceiling over it.
 *
 * The default look's sun casts shadows (profiles/lighting.md), which is right outdoors and wrong in a room: a world
 * built as a hall with a ceiling and no lights of its own would have its whole inside shadowed by the roof, and a
 * visitor would arrive in the dark. So before the default sun is given a shadow, and again as the world's content
 * arrives just after entry, the session asks whether the visitor's arrival point is under cover.
 *
 * Five rays go up from the eye: one straight up and four tipped 35 degrees toward each side. A point is under cover
 * when the straight one meets something and at least three of the others do: a ceiling stops them all, a tree's
 * crown or an awning over the arrival point stops one or two. Only what is seen counts: a hidden or disabled mesh
 * (an invisible collider), one drawn see-through (glass, a canopy's lattice), and one drawn unlit (its light is
 * painted in, and it casts no live shadow either; shadows.ts) are not cover. Each ray stops at the first triangle
 * it meets.
 *
 * `Ray` comes from `ray.core`, as the ground probe's does, so no picking side effect enters the main bundle.
 */
import { Ray } from '@babylonjs/core/Culling/ray.core';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { rayMayMeet } from '../../controller/groundProbe';
import { isUnlit } from './toneCurve';

/** How far up a roof may be and still be cover, in meters. */
export const COVER_REACH_M = 100;
/** How far the four side rays tip from straight up. */
export const COVER_TILT_DEG = 35;
/** Of the four side rays, how many must meet something. */
export const COVER_SIDES_NEEDED = 3;

/** Whether a mesh is seen as solid: shown, enabled, opaque and lit. */
function seenSolid(m: AbstractMesh): boolean {
  if (m.isDisposed() || !m.isEnabled() || !m.isVisible || m.visibility < 1) return false;
  const material = m.material as { alpha?: number; needAlphaBlending?: () => boolean } | null;
  if (material && ((material.alpha ?? 1) < 1 || material.needAlphaBlending?.() === true)) return false;
  return !isUnlit(material);
}

export function underCover(eye: { x: number; y: number; z: number }, meshes: readonly AbstractMesh[]): boolean {
  const solid = meshes.filter(seenSolid);
  if (solid.length === 0) return false;
  // Content that has just arrived may not have been placed by a frame yet.
  for (const m of solid) m.computeWorldMatrix();
  const origin = new Vector3(eye.x, eye.y, eye.z);
  const meets = (direction: Vector3): boolean => {
    const ray = new Ray(origin, direction, COVER_REACH_M);
    return solid.some((m) => rayMayMeet(ray, m) && ray.intersectsMesh(m, true).hit);
  };
  if (!meets(new Vector3(0, 1, 0))) return false;
  const tilt = (COVER_TILT_DEG * Math.PI) / 180;
  const s = Math.sin(tilt);
  const c = Math.cos(tilt);
  const sides = [new Vector3(s, c, 0), new Vector3(-s, c, 0), new Vector3(0, c, s), new Vector3(0, c, -s)];
  let met = 0;
  for (let i = 0; i < sides.length; i++) {
    if (meets(sides[i]!)) met++;
    if (met >= COVER_SIDES_NEEDED) return true;
    if (met + (sides.length - 1 - i) < COVER_SIDES_NEEDED) return false;
  }
  return false;
}
