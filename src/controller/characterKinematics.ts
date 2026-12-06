// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Character kinematics (character physics and motion, KINEMATIC degrade).
 *
 * The SHARED grounded-kinematic-step helper a script `CharacterEntity` uses for
 * `Move`/`Jump`/the per-frame gravity arc when the character has no rigid body
 * (the physics engine is a code-split chunk a script loads by making an entity
 * `Physical`; see scene/physics). Without one, a script character's motion is
 * deterministic KINEMATIC motion — and it reuses
 * the SAME two collision/grounding PRIMITIVES the player's `firstPersonController`
 * uses, so a script-moved character walks on ground + is blocked by walls under
 * the SAME rules:
 *   - `groundProbe.probeWalkableSurfaceY` — the SINGLE-SOURCE ray-grounding (the
 *     SAME module `firstPersonController` imports; here the walkable source is
 *     FILTERED to exclude the character's OWN meshes — a character must not
 *     self-ground on its own capsule);
 *   - Babylon `mesh.moveWithCollisions` — the SAME collision engine (Babylon
 *     self-excludes the moving mesh and collides only against `checkCollisions=true`
 *     geometry: world walls/floor block it; the player collider is
 *     `checkCollisions=false` so a moving character never fights the player rig —
 *     the avatar-vs-player collision policy).
 * The gravity constant is the SAME `GRAVITY_MPS2 = −9.81` the player uses
 * (re-exported from `firstPersonController`) — literally the same gravity math.
 *
 * This does NOT modify the player's `applyMotion` closure (the player
 * motion/grounding path stays byte-identical): the player's `applyMotion` carries
 * player-only streaming-hold + ±8192 bounds-relocate + un-bury logic that would be
 * wrong for a scripted avatar. The SHARED math is at the PRIMITIVE level
 * (`probeWalkableSurfaceY` + `moveWithCollisions` + the gravity constants), which
 * is what "the SAME collision as the player" means (conformance §B.25).
 *
 * The script API semantics: `Move(amount)` is a raw world displacement,
 * collision-resolved; `Jump(amount)` is a grounded-gated `vy += amount`; each
 * fixed step, grounded+descending zeroes vy, `useGravity` adds `−9.81·dt` to vy,
 * and the character moves by its velocity.
 *
 * Copyright (c) 2019-2026 Five Squared Interactive. All rights reserved.
 */
// Tree-shaken ES6 requirement: the collision coordinator side-effect (same family
// the firstPersonController installs) — without it `moveWithCollisions` silently
// no-ops. Legal outside shaderImports.ts (the lint invariant polices Materials/
// Shaders specifiers only; Collisions is not one).
import '@babylonjs/core/Collisions/collisionCoordinator';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import {
  GRAVITY_MPS2,
  TERMINAL_FALL_SPEED_MPS,
  clampDt,
} from './firstPersonController';
import { probeWalkableSurfaceY, type WalkableSource } from './groundProbe';

/**
 * IsOnSurface probe reach below the feet: a 0.25 m downward ray from the
 * character's bottom. A character is grounded when its bottom is within this
 * distance of the probed surface.
 */
export const SURFACE_PROBE_M = 0.25;

/** Vertical mutable state a character carries between frames (the FixedUpdate vy). */
export interface CharacterKinematicState {
  /** The current vertical velocity (m/s). Jump adds to it; gravity integrates it. */
  verticalVelocityMps: number;
  /** True while the character's bottom rests on (or within SURFACE_PROBE_M of) ground. */
  grounded: boolean;
}

/** Re-exported for consumers/tests (one import surface with the step). */
export { GRAVITY_MPS2, TERMINAL_FALL_SPEED_MPS } from './firstPersonController';

/**
 * The character's motion collider — the rootNode when it is an AbstractMesh (the
 * corpus's no-mesh CharacterEntity → default capsule; full `moveWithCollisions`
 * wall+floor collision), else `null` (a glb CharacterEntity whose root is a plain
 * TransformNode — degrade to a position-move + ground-probe; no wall collision, a
 * documented deviation). `node` is always the position source of truth.
 */
export function characterCollider(node: TransformNode): AbstractMesh | null {
  return node instanceof AbstractMesh ? node : null;
}

/**
 * The world-space Y of the collider's BOTTOM (the "feet"). Uses the ELLIPSOID
 * (bottom = centre + ellipsoidOffset − ellipsoid) — the SAME volume
 * `moveWithCollisions` rests, so grounding stays consistent with the collision
 * (a capsule's mesh bounding box may differ from its ellipsoid). A collider-less
 * glb character degrades to the root's absolute Y.
 */
function bottomWorldY(collider: AbstractMesh | null, node: TransformNode): number {
  if (collider) {
    collider.computeWorldMatrix(true);
    const c = collider.getAbsolutePosition();
    return c.y + collider.ellipsoidOffset.y - collider.ellipsoid.y;
  }
  node.computeWorldMatrix(true);
  return node.getAbsolutePosition().y;
}

/**
 * Probe the topmost walkable surface directly under the character (own meshes
 * already excluded by the caller's filtered `walkables`). `null` = no ground.
 */
function probeUnder(collider: AbstractMesh | null, node: TransformNode, walkables: WalkableSource): number | null {
  const p = collider ? (collider.computeWorldMatrix(true), collider.getAbsolutePosition()) : node.getAbsolutePosition();
  // Feet-relative (indoor fix): a scripted character under a roof grounds
  // on the floor, same rule as the player.
  return probeWalkableSurfaceY(walkables, p.x, p.z, bottomWorldY(collider, node));
}

/** Is the character resting on (within SURFACE_PROBE_M of) walkable ground? */
export function isOnSurface(
  collider: AbstractMesh | null,
  node: TransformNode,
  walkables: WalkableSource,
): boolean {
  const groundY = probeUnder(collider, node, walkables);
  if (groundY === null) return false;
  const bottom = bottomWorldY(collider, node);
  return bottom <= groundY + SURFACE_PROBE_M && bottom >= groundY - SURFACE_PROBE_M;
}

/**
 * Apply a WORLD-space displacement to the character with collision (the `Move`
 * path — a raw displacement). Uses
 * `moveWithCollisions` (blocked by walls, self-excluded) when the collider is a
 * mesh; else a direct position add (glb degrade). When `snapToGround` (SURFACE
 * mode) AND ground is under the character, GLUE the bottom to the surface so a
 * horizontal walk stays on the floor and cannot fall through it. Non-finite
 * displacement is a no-op. Updates `state.grounded`.
 */
export function moveCharacter(
  node: TransformNode,
  collider: AbstractMesh | null,
  walkables: WalkableSource,
  dx: number,
  dy: number,
  dz: number,
  snapToGround: boolean,
  state: CharacterKinematicState,
): void {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dz)) return;
  if (collider) {
    collider.computeWorldMatrix(true);
    collider.moveWithCollisions(new Vector3(dx, dy, dz));
  } else {
    node.computeWorldMatrix(true);
    node.position.addInPlaceFromFloats(dx, dy, dz);
    node.computeWorldMatrix(true);
  }
  const groundY = probeUnder(collider, node, walkables);
  if (groundY === null) {
    state.grounded = false;
    return;
  }
  const bottom = bottomWorldY(collider, node);
  const grounded = bottom <= groundY + SURFACE_PROBE_M;
  state.grounded = grounded && bottom >= groundY - SURFACE_PROBE_M;
  // SURFACE mode: glue the bottom to the walkable surface (the character
  // rests ON the floor; a small step up/down stays glued).
  //
  // CRITICAL: a character with UPWARD velocity is mid-Jump. The corpus calls
  // `Move(new Vector3(0,0,0))` on EVERY CharacterUpdate tick while in physical mode
  // (thirdpersoncharacter.js), so if the snap pulled the character down / zeroed its
  // vertical velocity whenever it sat within SURFACE_PROBE_M of the ground, that
  // per-frame Move would cancel the Jump before it ever cleared the snap band (the
  // jump would rise ~0). So while RISING (verticalVelocityMps > 0) never pull the
  // character DOWN and never cancel its velocity — only un-bury it (lift > 0) if it
  // clipped below the surface. Not rising → snap to the surface (up or down) + rest.
  if (snapToGround && bottom <= groundY + SURFACE_PROBE_M) {
    const lift = groundY - bottom; // >0 raise onto surface; <0 lower onto surface
    if (state.verticalVelocityMps > 0) {
      if (lift > 0) {
        node.position.y += lift; // un-bury only (cannot fall through), keep rising
        node.computeWorldMatrix(true);
      }
      state.grounded = false; // airborne above the surface — the Jump arc proceeds
    } else {
      if (lift !== 0) {
        node.position.y += lift;
        node.computeWorldMatrix(true);
      }
      state.verticalVelocityMps = 0;
      state.grounded = true;
    }
  }
}

/**
 * The per-frame vertical integrator (SURFACE mode) — the fixed-step
 * rule: grounded+descending → zero vy; else `vy += GRAVITY_MPS2·dt` (clamped
 * to terminal); apply the vertical displacement via `moveWithCollisions` (the
 * floor slab stops it — cannot fall through); land on the ground probe. A
 * deterministic kinematic arc, for a character without a body. Returns whether the character
 * moved this frame (false = grounded+idle → the caller can skip further work).
 */
export function stepCharacterGravity(
  node: TransformNode,
  collider: AbstractMesh | null,
  walkables: WalkableSource,
  dtS: number,
  state: CharacterKinematicState,
): boolean {
  const dt = clampDt(dtS);
  if (dt === 0) return false;

  // Allocation-free steady state: a grounded, non-moving character with no upward
  // velocity does nothing (the corpus's resting avatar).
  const bottomBefore = bottomWorldY(collider, node);
  const groundBefore = probeUnder(collider, node, walkables);
  const restingOnGround =
    groundBefore !== null &&
    bottomBefore <= groundBefore + SURFACE_PROBE_M &&
    bottomBefore >= groundBefore - SURFACE_PROBE_M;
  if (restingOnGround && state.verticalVelocityMps <= 0) {
    state.grounded = true;
    state.verticalVelocityMps = 0;
    return false;
  }

  // Integrate gravity (grounded+descending zeroes it first — the FixedUpdate rule).
  if (restingOnGround && state.verticalVelocityMps < 0) {
    state.verticalVelocityMps = 0;
  }
  state.verticalVelocityMps = Math.max(
    state.verticalVelocityMps + GRAVITY_MPS2 * dt,
    -TERMINAL_FALL_SPEED_MPS,
  );
  const expectedDy = state.verticalVelocityMps * dt;

  const prevY = node.position.y;
  if (collider) {
    collider.computeWorldMatrix(true);
    collider.moveWithCollisions(new Vector3(0, expectedDy, 0));
  } else {
    node.position.y += expectedDy;
    node.computeWorldMatrix(true);
  }
  const actualDy = node.position.y - prevY;

  // Blocked-descent grounding (the SAME idiom the player's applyMotion uses): a
  // downward move substantially absorbed by geometry → at rest on the floor.
  if (state.verticalVelocityMps < 0) {
    const blockedBy = actualDy - expectedDy; // >= 0 when ground absorbed the fall
    if (blockedBy > Math.max(1e-4, -0.25 * expectedDy)) {
      state.verticalVelocityMps = 0;
      state.grounded = true;
    }
  }

  // Belt-and-suspenders "cannot fall through the floor": if the bottom ended
  // below the probed surface, snap up onto it (the un-bury idiom).
  const groundY = probeUnder(collider, node, walkables);
  if (groundY !== null) {
    const bottom = bottomWorldY(collider, node);
    if (bottom < groundY - 1e-3) {
      node.position.y += groundY - bottom;
      node.computeWorldMatrix(true);
      state.verticalVelocityMps = 0;
      state.grounded = true;
    } else {
      state.grounded = bottom <= groundY + SURFACE_PROBE_M;
    }
  } else {
    state.grounded = false;
  }
  return true;
}
