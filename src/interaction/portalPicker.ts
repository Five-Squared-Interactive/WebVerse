// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Portal picker.
 *
 * A PURE raycast: given an aim `Ray` and the world's portal candidates
 * (link-carrying entities with pickable meshes, from `EntityRegistry.portals()`),
 * return the NEAREST hit portal within reach, or null. This is the geometric
 * core shared by every aiming modality:
 * - DESKTOP pointer-locked → a camera-CENTER ray (the crosshair; pointer lock
 *   has no OS cursor, so it is raycast, not hover);
 * - DESKTOP unlocked → a ray unprojected through the cursor;
 * - TOUCH → a ray unprojected through the tapped point;
 * - WebXR → a controller-space ray.
 *
 * The picker takes ONLY a ray + candidates — no camera, no input, no DOM. The
 * ray SOURCE is the seam each modality supplies (`PortalRaySource` in
 * portalInteraction.ts; a controller ray in VR). That keeps this function
 * reusable across flat-screen and VR without change.
 *
 * Raycast idiom mirrors src/controller/groundProbe.ts: `Ray` from the class-only
 * `@babylonjs/core/Culling/ray.core` (the scene-augmentation `Culling/ray` is
 * BANNED, +3.3 KB); force `computeWorldMatrix(true)` per mesh
 * (our update runs before scene.render(), and NullEngine never refreshes it);
 * a per-mesh `ray.intersectsMesh` loop (candidate sets are small).
 *
 * Zero DOM; main-bundle (portals are common).
 */
import type { Ray } from '@babylonjs/core/Culling/ray.core';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { VemlLink } from '../veml/documentModel';

/**
 * Max aim reach in metres — a portal beyond this along the ray is NOT focused
 * ("walk up and look" semantics). Generous; documented, not a free literal.
 */
export const PORTAL_MAX_REACH_M = 50;

/**
 * Max VR teleport reach in metres — a ground point beyond this along the
 * controller ray is NOT a valid teleport target. Generous;
 * documented, not a free literal. The caller sets `ray.length` to this.
 */
export const TELEPORT_MAX_REACH_M = 50;

/**
 * A portal candidate: its `link` payload + its pickable meshes. Structurally the
 * `PortalEntry` from EntityRegistry.portals() (which also carries the entity),
 * accepted here as the minimal shape the picker needs.
 */
export interface PortalCandidate {
  readonly link: VemlLink;
  readonly meshes: readonly AbstractMesh[];
}

/** A resolved pick: the winning candidate, the exact mesh hit, and its distance. */
export interface PortalPick<T extends PortalCandidate = PortalCandidate> {
  readonly candidate: T;
  readonly mesh: AbstractMesh;
  readonly distance: number;
}

/** The aim-ray supplier a modality provides (null when there is no aim). */
export type PortalRaySource = () => Ray | null;

/**
 * The nearest link-carrying mesh the ray hits within its length, or null.
 *
 * Distance ties and reach: the ray's own `length` bounds the reach
 * (`intersectsMesh` respects it), so PORTAL_MAX_REACH_M is applied by the caller
 * when it constructs the ray; the nearest hit across all candidate meshes wins.
 */
export function pickPortal<T extends PortalCandidate>(
  ray: Ray,
  candidates: readonly T[],
): PortalPick<T> | null {
  let best: PortalPick<T> | null = null;
  for (const candidate of candidates) {
    for (const mesh of candidate.meshes) {
      if (mesh.isDisposed()) continue;
      // Stale world matrix guard (see header): our update tick runs before the
      // render, and NullEngine never refreshes it.
      mesh.computeWorldMatrix(true);
      const hit = ray.intersectsMesh(mesh);
      if (!hit.hit) continue;
      const distance = hit.distance;
      // Enforce reach ourselves: `intersectsMesh` does not clamp by `ray.length`
      // (that is picking-predicate territory), so a portal beyond reach would
      // otherwise focus. `ray.length` is PORTAL_MAX_REACH_M (set by the caller).
      if (distance > ray.length) continue;
      if (best === null || distance < best.distance) {
        best = { candidate, mesh, distance };
      }
    }
  }
  return best;
}

/**
 * A GENERAL entity-hit candidate for the script click-dispatch
 * entity-hit: an entity's registry id + its pickable meshes. Structurally what
 * `EntityRegistry` yields (id → meshes); the SAME shape family as
 * `PortalCandidate`, so the SAME raycast reaches both (no second raycaster).
 */
export interface EntityCandidate {
  readonly id: string;
  readonly meshes: readonly AbstractMesh[];
}

/** A resolved entity pick: the winning entity id, the exact mesh hit, its distance. */
export interface EntityPick {
  readonly id: string;
  readonly mesh: AbstractMesh;
  readonly distance: number;
}

/**
 * The nearest entity the ray hits (any distance along the ray; the
 * caller sets `ray.length` to bound reach), or null. Reuses the EXACT same
 * `Ray`/`intersectsMesh` intersection as `pickPortal` — the ONLY difference is
 * the candidate set is generalized from link-carrying portals to ALL registry
 * entities with pickable meshes. Returns the entity's registry ID STRING (the
 * handle-as-id invariant — the hit crosses to script as an id, never a live
 * node).
 */
export function pickEntity(
  ray: Ray,
  candidates: readonly EntityCandidate[],
): EntityPick | null {
  let best: EntityPick | null = null;
  for (const candidate of candidates) {
    for (const mesh of candidate.meshes) {
      if (mesh.isDisposed()) continue;
      mesh.computeWorldMatrix(true);
      const hit = ray.intersectsMesh(mesh);
      if (!hit.hit) continue;
      const distance = hit.distance;
      if (distance > ray.length) continue;
      if (best === null || distance < best.distance) {
        best = { id: candidate.id, mesh, distance };
      }
    }
  }
  return best;
}

/** A resolved ground pick: the world-space hit POINT, the mesh, its distance. */
export interface GroundPick {
  readonly point: Vector3;
  readonly mesh: AbstractMesh;
  readonly distance: number;
}

/**
 * The nearest GROUND point the ray hits, or null. The VR
 * `teleport` pointer feeds a controller ray + the WALKABLE-GROUND mesh set
 * (`EntityRegistry.walkableMeshes()`); the hit `point` is the teleport target.
 *
 * Reuses the EXACT same `Ray`/`intersectsMesh` intersection as `pickPortal`/
 * `pickEntity` (per-mesh `computeWorldMatrix(true)`, nearest-hit, `ray.length`
 * reach clamp) — the ONLY differences are the candidate set (walkable ground
 * meshes ONLY — sky/backdrop/photodome/UI are never in this set: they are
 * `isPickable=false` and never registered) and the return value (the hit
 * POINT, not an id/link). So "teleport targets ground meshes only, never
 * sky/backdrop" holds BY CONSTRUCTION of the candidate set — a
 * sky-pointing ray simply hits nothing and returns null. NO second raycaster.
 */
export function pickGroundPoint(
  ray: Ray,
  meshes: readonly AbstractMesh[],
): GroundPick | null {
  let best: GroundPick | null = null;
  for (const mesh of meshes) {
    if (mesh.isDisposed()) continue;
    mesh.computeWorldMatrix(true);
    const hit = ray.intersectsMesh(mesh);
    if (!hit.hit) continue;
    const distance = hit.distance;
    // Reject a non-finite distance (`NaN`/`Infinity` — a degenerate/corrupt ray,
    // e.g. a malformed controller pose) BEFORE the reach test: `NaN > length` is
    // false, so an unclamped `NaN` would otherwise slip through and yield a
    // `NaN` teleport target that poisons the XR reference space (never
    // teleport into the void).
    if (!Number.isFinite(distance) || distance > ray.length) continue;
    if (best === null || distance < best.distance) {
      // `Ray.intersectsMesh` populates `distance` but not always `pickedPoint`
      // (that is `scene.pickWithRay` territory) — compute the world hit point
      // from the ray: origin + normalized-direction · distance.
      const dir = ray.direction.clone().normalize();
      const point = ray.origin.add(dir.scaleInPlace(distance));
      // Guard the computed POINT too: a `NaN` ray DIRECTION can produce a finite
      // `distance` but a `NaN` point (repro: dir=NaN, dist≈10, point=NaN). A
      // non-finite target is never a valid teleport — treat it as no hit.
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) {
        continue;
      }
      best = { point, mesh, distance };
    }
  }
  return best;
}
