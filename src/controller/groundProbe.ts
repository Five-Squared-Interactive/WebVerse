// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Ground probe (conformance C.2/C.3/C.4).
 *
 * Casts from HIGH ABOVE the world ceiling (`maxHeight + 100`) straight down
 * the FULL vertical span, testing ONLY meshes explicitly designated walkable.
 * Both halves of this rule matter:
 * - a short probe range (e.g. 1000) misses ground at real world offsets and
 *   right after a ±8192 relocate — the range must cover the whole column;
 * - filtering by designation (never `isPickable` alone) is what keeps the
 *   player from standing on the sky — backdrop/sky meshes are real, pickable
 *   Babylon meshes (a PhotoDome would otherwise hold the player at its top).
 *
 * BUNDLE INVARIANT: `Ray` comes from `@babylonjs/core/Culling/ray.core` (the
 * class-only module, measured at zero gzip delta). The scene-augmentation
 * module `@babylonjs/core/Culling/ray` (`scene.pickWithRay`/`scene.pick`) is
 * BANNED — measured at +3.3 KB gzip, it blows the 260 KB budget.
 * Scene-level picking is also unnecessary: the walkable set is explicit and
 * small, so a per-mesh `ray.intersectsMesh` loop is the whole job.
 */
import { Ray } from '@babylonjs/core/Culling/ray.core';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';

/**
 * Minimum world height (conformance C.2).
 * Falling below relocates to MAX_HEIGHT_Y − 1 (top re-entry).
 */
export const MIN_HEIGHT_Y = -8192;
/**
 * Maximum world height (conformance C.3).
 * Rising above relocates to MIN_HEIGHT_Y + 1 (bottom re-entry).
 */
export const MAX_HEIGHT_Y = 8192;
/** The probe starts this far above MAX_HEIGHT_Y (maxHeight + 100). */
export const PROBE_START_MARGIN_M = 100;
/** Probe ray origin height. */
export const PROBE_TOP_Y = MAX_HEIGHT_Y + PROBE_START_MARGIN_M;
/** Probe ray length: the full vertical span, PROBE_TOP_Y down to MIN_HEIGHT_Y. */
export const PROBE_SPAN_M = PROBE_TOP_Y - MIN_HEIGHT_Y;

/**
 * The walkable-designation seam (an EntityRegistry-backed provider plugs in
 * through this same type without touching the controller). Walkability is EXPLICIT designation — never
 * inferred from `isPickable`, mesh names, or `checkCollisions`.
 *
 * CONTRACT: a designated-walkable mesh is expected to ALSO be collidable
 * (`checkCollisions = true`). Walkable-but-non-collidable geometry cannot
 * hold the capsule at rest — the player sinks until the un-bury snap fires
 * (a slow ~epsilon sawtooth). Providers own keeping the two in agreement.
 *
 * The probes here cast only straight up or down, and tell the source the
 * column, (x, z): a source may leave out any mesh whose world box does not
 * reach the vertical line through it.
 */
export type WalkableSource = (x?: number, z?: number) => readonly AbstractMesh[];

const DOWN = new Vector3(0, -1, 0);

/** How far past a mesh's world box a ray still counts as crossing it: rounding, never geometry. */
export const BOX_SLACK_M = 1e-3;

// The stretch of the ray inside the box so far, narrowed axis by axis.
let near = 0;
let far = Infinity;
const crosses = (o: number, d: number, lo: number, hi: number): boolean => {
  const a = lo - BOX_SLACK_M, b = hi + BOX_SLACK_M;
  if (d === 0) return o >= a && o <= b;
  const t0 = (a - o) / d, t1 = (b - o) / d;
  near = Math.max(near, Math.min(t0, t1));
  far = Math.min(far, Math.max(t0, t1));
  return near <= far;
};

/**
 * Whether `ray` can meet `mesh` at all: whether it crosses the mesh's box in
 * the world, anywhere ahead of its origin (past its length too, as Babylon's
 * own box test does, which a mesh that is only a box answers by). Babylon
 * tests the same box before any triangle, but in the mesh's own space, after
 * inverting its world matrix and moving the ray into it: across the thousands
 * of meshes a planet walks on, that costs more than the triangles do. The
 * world box holds the mesh's own, so a ray that misses it misses the mesh.
 * Read once the mesh's world matrix is up to date, which updates the box.
 */
export function rayMayMeet(ray: Ray, mesh: AbstractMesh): boolean {
  if (boxSaysNothing(mesh)) return true;
  const box = mesh.getBoundingInfo().boundingBox;
  const lo = box.minimumWorld, hi = box.maximumWorld;
  return rayCrossesBox(ray, lo.x, lo.y, lo.z, hi.x, hi.y, hi.z);
}

/** Whether a mesh's box cannot rule a ray out: one Babylon does not keep in step with the mesh, or a line's, met within a threshold of its own. */
export const boxSaysNothing = (mesh: AbstractMesh): boolean => mesh.doNotSyncBoundingInfo || mesh.getClassName().includes('Line');

/** Whether `ray` crosses the world box from (x0, y0, z0) to (x1, y1, z1), as {@link rayMayMeet} tests a mesh's. */
export function rayCrossesBox(ray: Ray, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
  const o = ray.origin, d = ray.direction;
  near = 0;
  far = Infinity;
  return crosses(o.x, d.x, x0, x1) && crosses(o.y, d.y, y0, y1) && crosses(o.z, d.z, z0, z1);
}

/** One ray for every cast down a column and one up from a point, moved for each: a probe runs many times a frame. */
const columnRay = new Ray(new Vector3(), DOWN, 1);
const overRay = new Ray(new Vector3(), new Vector3(0, 1, 0), 1);

/**
 * The up component of the hit triangle's unit normal in world space, signed
 * by which way it faces: 1 for level ground, smaller on a slope, negative for
 * an underside. A down-facing surface (a box's underside, a ceiling) is never
 * standable ground — Babylon's intersector returns BOTH faces of a mesh in
 * the column (verified against 9.x under NullEngine: a straddling box yields
 * its bottom face too), so the walk below must discard the undersides or C.3
 * breaks (a box whose top is out of bounds would offer its belly as ground).
 * Conservative: missing geometry data reads as level ground.
 */
function faceUp(mesh: AbstractMesh, faceId: number): number {
  const indices = mesh.getIndices();
  const positions = mesh.getVerticesData('position');
  if (!indices || !positions || faceId < 0 || faceId * 3 + 2 >= indices.length) return 1;
  const i0 = indices[faceId * 3]! * 3;
  const i1 = indices[faceId * 3 + 1]! * 3;
  const i2 = indices[faceId * 3 + 2]! * 3;
  const e1 = new Vector3(
    positions[i1]! - positions[i0]!,
    positions[i1 + 1]! - positions[i0 + 1]!,
    positions[i1 + 2]! - positions[i0 + 2]!,
  );
  const e2 = new Vector3(
    positions[i2]! - positions[i0]!,
    positions[i2 + 1]! - positions[i0 + 1]!,
    positions[i2 + 2]! - positions[i0 + 2]!,
  );
  const normal = Vector3.Cross(e1, e2);
  // Babylon is LEFT-handed: front-face winding makes the geometric cross
  // product point INTO the surface — an up-facing triangle has NEGATIVE y
  // here (verified against CreateGround/CreateBox under NullEngine).
  // A mirrored world matrix (negative determinant, as every glTF asset's
  // loader root has) reverses the winding the cross product sees, and Babylon
  // flips culling to keep drawing the same front: so the test flips with it.
  const world = mesh.getWorldMatrix();
  const n = Vector3.TransformNormal(normal, world);
  const len = n.length();
  if (len === 0) return 1;
  return (world.determinant() < 0 ? n.y : -n.y) / len;
}

/**
 * Feet-relative ground selection (the indoor fix): a surface counts as ground when it lies at or
 * below the feet plus this step allowance. Above that it is an overhang
 * (roof, bridge) and NEVER ground — unless the player is genuinely buried
 * beneath every surface in the column, where the NEAREST surface above is
 * the emergence target (so un-bury restores to the floor, not the roof).
 */
export const STEP_UP_ALLOWANCE_M = 0.5;
/** Max surfaces collected per mesh in one column (merged floor+roof meshes
 *  yield several; runaway geometry must not loop forever). */
const MAX_HITS_PER_MESH = 16;

/**
 * Probe the world column at (x, z): returns the y of the TOPMOST walkable
 * surface, or null when no walkable geometry is in the column.
 *
 * `null` is meaningful, not an error: before first grounding it means "the
 * floor is still streaming" (hold), after it means "a real ledge / empty
 * column" (fall, bounded by the ±8192 wrap).
 *
 * SELECTION (the indoor fix — real worlds have overhangs):
 * - With `feetY` provided, selection is FEET-RELATIVE: the highest UP-FACING
 *   surface within STEP_UP_ALLOWANCE_M above the feet or below them wins;
 *   a roof/bridge overhead is never ground. When nothing standable lies
 *   below at all, the LOWEST surface in the column is the emergence target
 *   (fell-through-the-floor recovery — never a roof). Without `feetY`, the
 *   legacy TOPMOST semantics apply (the ±8192 relocate landing contract).
 * - Down-facing triangles (undersides, ceilings) are never surfaces.
 * KNOWN LIMITS:
 * - Surfaces above MAX_HEIGHT_Y are never ground (filtered below): the
 *   character may never REST above the world ceiling (C.3). Rather than
 *   churn between relocate and raise on such geometry, the column reads as
 *   empty — bounded wrap, calmer, same "never rests out of bounds"
 *   terminal invariant.
 */
export function probeWalkableSurfaceY(
  walkables: WalkableSource,
  x: number,
  z: number,
  feetY?: number,
  /** Brings a mesh's world matrix up to date before it is probed; by default, forced each time. */
  freshen?: (mesh: AbstractMesh) => void,
): number | null {
  return probeWalkableSurface(walkables, x, z, feetY, freshen)?.y ?? null;
}

/** A surface the probe found: its height, the up component of its unit normal (1 when level), and, from the column probe, the mesh it belongs to. */
export interface WalkableSurface {
  y: number;
  up: number;
  mesh?: AbstractMesh;
}

/**
 * {@link probeWalkableSurfaceY}, and the slope of the surface it chose: the
 * same selection, with the up component of the chosen triangle's normal (1
 * for a bounding-box hit).
 */
export function probeWalkableSurface(
  walkables: WalkableSource,
  x: number,
  z: number,
  /**
   * The prober's FEET height. When provided, selection is feet-relative
   * (indoor-correct): the HIGHEST surface at or below `feetY +
   * STEP_UP_ALLOWANCE_M` wins; if every surface lies above that (buried),
   * the LOWEST surface above wins (emergence to the floor, never the
   * roof). When omitted, the legacy TOPMOST semantics apply — the ±8192
   * relocate landing and the grounding fixtures rely on it.
   */
  feetY?: number,
  /**
   * Brings a mesh's world matrix up to date before it is probed. By default
   * it is forced each time; a caller that probes a large set many times a
   * frame passes one that does it once a frame.
   */
  freshen: (mesh: AbstractMesh) => void = (mesh) => void mesh.computeWorldMatrix(true),
): WalkableSurface | null {
  const surfaces: WalkableSurface[] = [];
  for (const mesh of walkables(x, z)) {
    if (mesh.isDisposed()) continue;
    // A mesh added THIS tick (streamed-in floor) has a stale world matrix —
    // our tick runs before scene.render(), and NullEngine never refreshes it
    // at all — so it is brought up to date first.
    freshen(mesh);
    // A mesh the column never crosses is passed over before Babylon's costlier look at it.
    columnRay.origin.set(x, PROBE_TOP_Y, z);
    if (!rayMayMeet(columnRay, mesh)) continue;
    // Collect EVERY surface of this mesh in the column, not just the top:
    // a merged indoor mesh carries floor AND roof in one geometry, and the
    // roof must not shadow the floor. Successive shortened casts from just
    // below each hit walk the column downward (bounded).
    let originY = PROBE_TOP_Y;
    for (let i = 0; i < MAX_HITS_PER_MESH; i++) {
      const span = originY - MIN_HEIGHT_Y;
      if (span <= 0) break;
      columnRay.origin.set(x, originY, z);
      columnRay.length = span;
      const hit = columnRay.intersectsMesh(mesh);
      if (!hit.hit) break;
      let surfaceY: number;
      if (hit.subMeshId === -1) {
        // Babylon degrades to a bounding-info-only hit when NO submesh has an
        // intersection-capable fillMode (abstractMesh.pure.js: triangle/strip/
        // wireframe/point/line-list pass; PointListDrawMode et al. do not).
        // NOTE a MATERIAL-LESS mesh does NOT land here — `subMesh.getMaterial()`
        // falls back to scene.defaultMaterial (triangles), taking the precise
        // branch. On this degraded path `distance` targets the bounding-sphere
        // CENTER — a trap: the mesh's middle, not its top — so use the world
        // bounding-box ceiling instead (exact for flat/axis-aligned meshes;
        // conservative-high otherwise) and stop: bounding hits cannot walk
        // the column. Pinned by the fillMode unit test.
        surfaceY = mesh.getBoundingInfo().boundingBox.maximumWorld.y;
        if (surfaceY <= MAX_HEIGHT_Y) {
          surfaces.push({ y: surfaceY, up: 1, mesh });
        }
        break;
      }
      // Precise triangle hit. Derive the surface height from the hit
      // DISTANCE along the straight-down ray (origin.y − distance) —
      // ray.core's lean picking path fills `distance` but not
      // `pickedPoint` (verified against 9.15.0 under NullEngine), and for
      // a vertical ray the distance is exact anyway.
      surfaceY = originY - hit.distance;
      // A surface above the world ceiling is never ground (C.3: the character
      // may never rest above maxHeight — geometry authored out of bounds
      // reads as an empty column, bounded wrap; see header note). A
      // DOWN-facing triangle (underside/ceiling) is never ground either.
      const up = faceUp(mesh, hit.faceId);
      if (surfaceY <= MAX_HEIGHT_Y && up > 0) {
        surfaces.push({ y: surfaceY, up, mesh });
      }
      // Continue just below this hit; guard against zero progress.
      const nextOrigin = surfaceY - 1e-3;
      if (nextOrigin >= originY) break;
      originY = nextOrigin;
    }
  }
  if (surfaces.length === 0) return null;

  if (feetY === undefined) {
    // Legacy TOPMOST semantics — the ±8192 relocate landing's contract.
    return highest(surfaces);
  }

  // Standing/falling: the HIGHEST surface within reach below the feet.
  // Everything overhead is a roof/bridge — never ground (the indoor fix:
  // with a floor beneath you, an overhead surface can never win).
  const reachable = surfaces.filter((s) => s.y <= feetY + STEP_UP_ALLOWANCE_M);
  if (reachable.length > 0) return highest(reachable);
  // Nothing standable below at all: the player fell through (or spawned
  // under) every surface in the column — emerge onto the LOWEST one (the
  // floor), never a roof above it. This preserves the classic un-bury
  // (inside or beneath a slab, its top is the column's only/lowest
  // surface — Babylon's backface culling returns top faces only) while an
  // indoor player is unaffected (their floor is always reachable).
  return surfaces.reduce((a, b) => (b.y < a.y ? b : a));
}

const highest = (surfaces: WalkableSurface[]): WalkableSurface => surfaces.reduce((a, b) => (b.y > a.y ? b : a));

/** Surfaces this close in height count as one, where a top and an underside meet. */
const SAME_HEIGHT_M = 1e-3;

/**
 * The nearest walkable surface straight over the point (x, y, z), and which
 * way it faces: or null with nothing over it below the world ceiling. A
 * point in the air under a roof finds the roof's underside (`up` negative);
 * a point inside the ground finds the top of what it is in (`up` positive),
 * since the ray meets that face from behind. Where a top and an underside lie
 * at the same height (two pieces of ground meeting), the point is inside, and
 * the top is returned.
 */
export function probeWalkableSurfaceOver(
  walkables: WalkableSource,
  x: number,
  y: number,
  z: number,
  freshen: (mesh: AbstractMesh) => void = (mesh) => void mesh.computeWorldMatrix(true),
): WalkableSurface | null {
  const span = MAX_HEIGHT_Y - y;
  if (span <= 0) return null;
  const ray = overRay;
  ray.origin.set(x, y, z);
  ray.length = span;
  let best: WalkableSurface | null = null;
  for (const mesh of walkables(x, z)) {
    if (mesh.isDisposed()) continue;
    freshen(mesh);
    if (!rayMayMeet(ray, mesh)) continue;
    const hit = ray.intersectsMesh(mesh);
    if (!hit.hit) continue;
    // A bounding-info-only hit cannot say which way it faces: as the ground probe does, its top counts as ground.
    const surface =
      hit.subMeshId === -1
        ? { y: mesh.getBoundingInfo().boundingBox.maximumWorld.y, up: 1 }
        : { y: y + hit.distance, up: faceUp(mesh, hit.faceId) };
    if (!best || surface.y < best.y - SAME_HEIGHT_M || (surface.y <= best.y + SAME_HEIGHT_M && surface.up > best.up)) best = surface;
  }
  return best;
}
