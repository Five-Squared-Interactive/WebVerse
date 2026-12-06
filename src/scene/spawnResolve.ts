// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Spawn resolution + auto-frame.
 *
 * Runs ONCE per world entry, AFTER buildWorld (registry populated, mesh world
 * matrices exist) and BEFORE the first-person controller is constructed. It
 * READS the scene/registry/world-URL and returns a plain result; it never
 * mutates the scene. worldSession then constructs the controller AT the
 * resolved pose (`spawnFeet` + `options.initialYawRad`) — a fresh controller
 * starts un-latched, so hold-until-first-grounded applies while a
 * floor streams, then grounding owns the vertical settle (spawn sets the
 * initial pose; grounding does not fight it).
 *
 * Resolution order, FIRST match wins (this order is normative):
 *   1. VEML 3.1 `environment/spawn`  — feet = position, yaw = rotation's YAW
 *      (pitch/roll discarded: a spawn must not tilt the horizon).
 *   2. `tag="spawn"` entity           — feet = entity world position, yaw 0.
 *   3. the `spawn` override           — feet = (x,y,z), yaw 0. This
 *      is the `spawn` reserved param read from the APP/loader URL. It
 *      arrives pre-parsed as
 *      `spawnOverride` — resolveSpawn reads no URL. A `spawn` INSIDE a
 *      `world-url` value is the WORLD's own param (passed through), NOT this
 *      override (the reserved-param placement boundary; src/navigation/
 *      reservedParams.ts).
 *   4. origin (0,0,0)                  — the ONLY branch that then considers
 *      auto-frame (below).
 *
 * Auto-frame: when the chain fell through to origin AND entity meshes
 * exist AND origin sees no geometry (it lies OUTSIDE the entity-mesh world
 * extents), relocate the player so the content is framed — the "world authored
 * far from origin with no spawn" rescue (some worlds sit ~1500 units
 * off-origin and read as blank without it). Auto-frame relocates the
 * PLAYER (the FreeCamera is the player's eye) — it is NOT a per-frame
 * follower. It NEVER overrides an authored spawn (it is not a spawn
 * validator).
 *
 * The entity-mesh set is `registry.walkableMeshes()` — the SAME entity-only
 * filter grounding uses (registry-owned, loaded, non-disposed; sky/backdrop and
 * non-mesh UI planes excluded). All Babylon APIs here are
 * core (getWorldExtends/isInFrustum are Scene/Camera methods; Quaternion +
 * Vector3 share math.vector; BoundingInfo is a tiny Culling class) — no
 * materials, so no shaderImports.ts dependency.
 */
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { BoundingInfo } from '@babylonjs/core/Culling/boundingInfo';
import type { Scene } from '@babylonjs/core/scene';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { VemlSpawn, VemlQuaternion } from '../veml/documentModel';
import type { EntityRegistry } from './entityRegistry';
import { EYE_HEIGHT_M } from '../controller/firstPersonController';

/** Minimum auto-frame stand-back so tiny content is not nose-to-glass. */
export const AUTO_FRAME_MIN_DISTANCE_M = 3;
/**
 * The content AABB is expanded by this margin for the "does origin see it?"
 * test, so a floor whose top edge just grazes the origin still counts as
 * in-view (no spurious auto-frame on a normal floor-spanning-origin world).
 */
export const AUTO_FRAME_AABB_MARGIN_M = 0.5;
/** Fallback vertical FOV (rad) if the camera's is unavailable — Babylon default. */
export const DEFAULT_CAMERA_FOV_RAD = 0.8;

export type SpawnSource = 'spawn' | 'tag' | 'spawn-param' | 'origin' | 'auto-frame';

export interface ResolvedSpawn {
  /** Feet/standing position; the controller adds EYE_HEIGHT_M for the camera. */
  feet: Vector3;
  /** Camera yaw (rad); 0 = level, facing +Z. Yaw-only (pitch/roll never set). */
  yawRad: number;
  source: SpawnSource;
  /** Entity-mesh extents center (null when the world has no entity meshes). */
  contentCenter: Vector3 | null;
  /** Half the entity-mesh extents diagonal (null when no entity meshes). */
  contentRadius: number | null;
  /** Entity-mesh extents as an ICullable for a live camera.isInFrustum check. */
  contentBounds: BoundingInfo | null;
}

/**
 * Extract the YAW (heading about Y) from a VEML quaternion, in the controller's
 * (pitch=x, yaw=y, roll=z) Euler convention (`camera.rotation.set(pitch, yaw,
 * 0)`; Babylon LH Y-up, yaw 0 faces +Z). Pitch/roll are intentionally dropped.
 */
export function spawnYawFromQuaternion(q: VemlQuaternion): number {
  const yaw = new Quaternion(q.x, q.y, q.z, q.w).toEulerAngles().y;
  return Number.isFinite(yaw) ? yaw : 0;
}

/**
 * Parse the raw `spawn` reserved-param value (`"x,y,z"`) into a Vector3. Three
 * comma-separated finite floats → a Vector3; anything else (incl. null) → null.
 * Never throws (a malformed value falls through to the next resolution step).
 *
 * The value is READ from the APP/loader URL by the page consumer
 * (src/main.ts via src/navigation/reservedParams.ts) and passed here already
 * extracted — this function never touches a URL. The reserved `spawn` name
 * is app-url-owned; a world's own params (which ride inside the encoded
 * `world-url` value) are untouched.
 */
export function parseSpawnVector(raw: string | null): Vector3 | null {
  if (raw === null) return null;
  const parts = raw.split(',');
  if (parts.length !== 3) return null;
  const nums = parts.map((p) => Number(p.trim()));
  if (nums.some((n) => !Number.isFinite(n)) || parts.some((p) => p.trim() === '')) return null;
  return new Vector3(nums[0], nums[1], nums[2]);
}

/**
 * The registry-owned entity meshes with fresh world matrices — the entity-only
 * filter grounding uses (sky/backdrop excluded; UI planes register with no
 * meshes so they are already out).
 */
function entityMeshes(registry: EntityRegistry): AbstractMesh[] {
  const meshes: AbstractMesh[] = [];
  for (const mesh of registry.walkableMeshes()) {
    if (mesh.isDisposed()) continue;
    // Our code runs before scene.render(); NullEngine never refreshes matrices
    // on its own — force it so getWorldExtends/AABB are correct.
    mesh.computeWorldMatrix(true);
    meshes.push(mesh);
  }
  return meshes;
}

/** Extents of the entity-mesh set, or null when the set is empty. */
function entityExtents(
  scene: Scene,
  meshes: AbstractMesh[],
): { min: Vector3; max: Vector3; center: Vector3; radius: number; bounds: BoundingInfo } | null {
  if (meshes.length === 0) return null;
  const set = new Set<AbstractMesh>(meshes);
  const { min, max } = scene.getWorldExtends((m) => set.has(m));
  const center = min.add(max).scale(0.5);
  const radius = max.subtract(min).length() * 0.5;
  return { min, max, center, radius, bounds: new BoundingInfo(min, max) };
}

/** Is a point inside the AABB expanded by `margin`? */
function pointInAabb(p: Vector3, min: Vector3, max: Vector3, margin: number): boolean {
  return (
    p.x >= min.x - margin &&
    p.x <= max.x + margin &&
    p.y >= min.y - margin &&
    p.y <= max.y + margin &&
    p.z >= min.z - margin &&
    p.z <= max.z + margin
  );
}

export interface ResolveSpawnArgs {
  spawn?: VemlSpawn;
  registry: EntityRegistry;
  /**
   * The `spawn` reserved-param override, pre-parsed from the
   * APP/loader URL (src/navigation/reservedParams.ts → parseSpawnVector). Step
   * 3 of the chain. Absent → the chain falls through to origin/auto-frame. A
   * `spawn` inside a `world-url` value is the WORLD's own param and never
   * reaches here.
   */
  spawnOverride?: Vector3;
  scene: Scene;
  /** Camera vertical FOV in radians (for the auto-frame stand-back). */
  cameraFovRad?: number;
  /**
   * The implicit model world — a bare `.glb` URL with no document.
   * Auto-frame UNCONDITIONALLY for these, skipping the origin-in-AABB test
   * below.
   *
   * That test asks "would standing at the origin already see the content",
   * and it is right for an authored world: a floor spans the origin, you
   * stand on it, framing would be spurious. A synthesized model world is
   * the opposite case by construction — the synthesizer puts the model AT
   * the origin, so the origin is inside its box every time, the test says
   * "already in view", and the camera spawns INSIDE the model. The result
   * is a blank screen for any model authored at the origin, which is most
   * of them.
   *
   * There is no authored floor to protect here and no author intent to
   * respect: the world does not exist as a document. Framing is the only
   * sensible entry pose.
   */
  alwaysFrame?: boolean;
  /**
   * The union of the world's declared boxes (VEML 4.0 §4.8), in world space,
   * when any entity declared one. Stands in for the mesh extents while
   * content is still deferred: the spawn frames what the author promised
   * before any of it has loaded (§5: "derives one from declared bounds").
   */
  declaredExtents?: { min: Vector3; max: Vector3 } | null;
}

/** The same shape as mesh extents, from what the author declared, when nothing has loaded yet. */
function declaredExtentsOf(
  declared: { min: Vector3; max: Vector3 } | null | undefined,
): { min: Vector3; max: Vector3; center: Vector3; radius: number; bounds: BoundingInfo } | null {
  if (!declared) return null;
  const min = declared.min.clone();
  const max = declared.max.clone();
  const center = min.add(max).scale(0.5);
  const radius = max.subtract(min).length() * 0.5;
  return { min, max, center, radius, bounds: new BoundingInfo(min, max) };
}

/**
 * Resolve the entry pose for a freshly-built world. See the module header for
 * the order + auto-frame rules.
 */
export function resolveSpawn(args: ResolveSpawnArgs): ResolvedSpawn {
  const { spawn, registry, spawnOverride, scene } = args;
  const fov = args.cameraFovRad ?? DEFAULT_CAMERA_FOV_RAD;

  const meshes = entityMeshes(registry);
  // §5: declared bounds, where present, are what the author promised the
  // world's extent to be — they frame the spawn ahead of whatever happens to
  // have loaded; the loaded meshes stand in when nothing was declared.
  const extents = declaredExtentsOf(args.declaredExtents) ?? entityExtents(scene, meshes);
  const contentCenter = extents ? extents.center.clone() : null;
  const contentRadius = extents ? extents.radius : null;
  const contentBounds = extents ? extents.bounds : null;

  const base = (feet: Vector3, yawRad: number, source: SpawnSource): ResolvedSpawn => ({
    feet,
    yawRad,
    source,
    contentCenter,
    contentRadius,
    contentBounds,
  });

  // 1. VEML 3.1 environment/spawn — position (feet) + rotation's yaw.
  if (spawn) {
    const p = spawn.position;
    return base(new Vector3(p.x, p.y, p.z), spawnYawFromQuaternion(spawn.rotation), 'spawn');
  }

  // 2. tag="spawn" entity — its world position, yaw 0.
  const tagged = registry.findByTag('spawn');
  if (tagged?.rootNode) {
    tagged.rootNode.computeWorldMatrix(true);
    const pos = tagged.rootNode.getAbsolutePosition();
    return base(new Vector3(pos.x, pos.y, pos.z), 0, 'tag');
  }

  // 3. the `spawn` override (app/loader URL, pre-parsed) — feet, yaw 0.
  if (spawnOverride) return base(spawnOverride, 0, 'spawn-param');

  // 4. origin — then consider auto-frame.
  const originSeesContent =
    !args.alwaysFrame &&
    !!extents &&
    pointInAabb(Vector3.Zero(), extents.min, extents.max, AUTO_FRAME_AABB_MARGIN_M);
  if (extents && !originSeesContent) {
    // Off-origin content with no authored spawn: frame it. Camera at content-
    // center height, backed off along +Z far enough to fit the bounding sphere
    // in the vertical FOV, facing the center (yaw = π). feet = camera − eye.
    const frameDistance = Math.max(
      extents.radius / Math.tan(fov / 2),
      AUTO_FRAME_MIN_DISTANCE_M,
    );
    const cameraPos = new Vector3(
      extents.center.x,
      extents.center.y,
      extents.center.z + frameDistance,
    );
    const feet = new Vector3(cameraPos.x, cameraPos.y - EYE_HEIGHT_M, cameraPos.z);
    return base(feet, Math.PI, 'auto-frame');
  }

  return base(Vector3.Zero(), 0, 'origin');
}
