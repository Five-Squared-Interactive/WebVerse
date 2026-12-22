// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * First-person walking controller core.
 *
 * Capsule + `moveWithCollisions` against scene geometry — no physics engine
 * in the visitor's locomotion, in any world: no `scene.gravity`/
 * `camera.applyGravity` (that is the camera-collision system; gravity is owned
 * here). The physics engine, when a script asks for one, sees this capsule as
 * a kinematic body that follows the feet (scene/physics). Input arrives through the device-agnostic
 * `LocomotionInputSource` so the mobile sticks drive this same core.
 *
 * Grounding that never falls forever (conformance C.1–C.5, with the
 * deviations noted below):
 * - HOLD-UNTIL-FIRST-GROUNDED: before the first genuine ground contact,
 *   "no walkable ground in the column" means the floor is still streaming —
 *   hold height (skip gravity) instead of falling. After first contact,
 *   "nothing below" is a real ledge → fall (C.4 deviation: calmer than a
 *   repeated doubling raise during the load window). A world with NO
 *   floor (the synthesized model world) opts into `holdWhenNoGround:
 *   'always'` instead, where the hold is a live condition — otherwise the
 *   first step onto the model would disarm the rescue permanently and the
 *   first step off would be a fall forever.
 * - GROUND PROBE from maxHeight+100 down the full span, walkable-designated
 *   meshes only (groundProbe.ts) — backdrop/sky is never ground.
 * - ±8192 BOUNDS RELOCATE (C.2/C.3): below minHeight re-enters at
 *   maxHeight−1, above maxHeight re-enters at minHeight+1, x/z preserved,
 *   then lands on the column's topmost walkable surface on the relocate tick
 *   (C.2 deviation: no multi-minute free fall). An empty column keeps
 *   falling and wraps again — bounded forever, falling to infinity is
 *   impossible.
 */
// Tree-shaken ES6 requirement: without this side-effect import the scene has
// no collision coordinator and `moveWithCollisions` silently no-ops. Same
// side-effect family as the shader manifest, but a
// Collisions path — legal outside src/engine/shaderImports.ts (the lint
// invariant polices Materials/Shaders specifiers only).
import '@babylonjs/core/Collisions/collisionCoordinator';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Quaternion } from '@babylonjs/core/Maths/math.vector';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Scene } from '@babylonjs/core/scene';
import type { TargetCamera } from '@babylonjs/core/Cameras/targetCamera';
import type { LocomotionInputSource, MoveAxes } from '../input/desktopInput';
import {
  MAX_HEIGHT_Y,
  MIN_HEIGHT_Y,
  probeWalkableSurface,
  probeWalkableSurfaceY,
  STEP_UP_ALLOWANCE_M,
  type WalkableSource,
} from './groundProbe';

// Re-exported so consumers/tests have one import surface for the grounding
// contract (the values live beside the probe that uses them).
export {
  MAX_HEIGHT_Y,
  MIN_HEIGHT_Y,
  PROBE_SPAN_M,
  PROBE_START_MARGIN_M,
  PROBE_TOP_Y,
  type WalkableSource,
} from './groundProbe';

/** Default walk speed (3 m/s, configurable via options). */
export const DEFAULT_WALK_SPEED_MPS = 3;
/** How much faster than walking a visitor runs while the run key is held (shell policy; a world sets the pace through §5.1 `speed`, which scales both). */
export const RUN_SPEED_MULTIPLIER = 2;
/** Fly-mode speed — §5.1's fly baseline (5 m/s). */
export const FLY_SPEED_MPS = 5;
/**
 * §5.1's WALK baseline (1.4 m/s) that a declared `<navigation speed>`
 * multiplies — DELIBERATELY distinct from `DEFAULT_WALK_SPEED_MPS` (the v4
 * no-`<navigation>` browser policy): a world opts into the spec
 * baseline only by declaring `<navigation>` at all, so every world that
 * doesn't keeps the existing behavior byte-identical.
 */
export const NAV_WALK_BASELINE_MPS = 1.4;
/** §5.1 `speed` comfort clamp (shell latitude, mirrors the §5.2 hint clamps below). */
export const NAV_SPEED_MULTIPLIER_MIN = 0.1;
export const NAV_SPEED_MULTIPLIER_MAX = 5;

/**
 * Resolve the walk speed from a declared `<navigation speed>`.
 * SHOULD honor, MAY clamp (§5.1's own latitude, matching the §5.2 hint
 * clamp below). `hasNavigation=false` (no `<navigation>` element at all)
 * keeps `DEFAULT_WALK_SPEED_MPS` untouched — the byte-identical default
 * path. A declared `<navigation>` with no `speed` attribute uses multiplier
 * 1 (the XSD default).
 */
export function resolveWalkSpeedMps(navSpeed: number | undefined, hasNavigation: boolean): number {
  if (!hasNavigation) return DEFAULT_WALK_SPEED_MPS;
  const multiplier =
    navSpeed !== undefined && Number.isFinite(navSpeed)
      ? Math.min(Math.max(navSpeed, NAV_SPEED_MULTIPLIER_MIN), NAV_SPEED_MULTIPLIER_MAX)
      : 1;
  return NAV_WALK_BASELINE_MPS * multiplier;
}
/** Eye height above the feet (1.75 m — v4 browser convention). */
export const EYE_HEIGHT_M = 1.75;
/** Gravity (−9.81, the same value script characters use). */
export const GRAVITY_MPS2 = -9.81;
/** Falling speed clamp so a long fall stays numerically tame. */
export const TERMINAL_FALL_SPEED_MPS = 50;
/** dt clamp: a backgrounded tab must not teleport the player on resume. */
export const MAX_TICK_DT_S = 0.1;
/** Pitch clamp (~±89°) — never flip over the vertical. */
export const MAX_PITCH_RAD = (89 * Math.PI) / 180;
/** Mouse-look sensitivity, radians per pixel of pointer-lock movement. */
export const LOOK_SENSITIVITY_RAD_PER_PX = 0.002;
/**
 * Capsule dimensions: radius 0.3 m, total height = EYE_HEIGHT_M (1.75 m).
 * DERIVED, not a free literal: the convention is camera at the exact
 * capsule top (feet + 1.75), so changing either constant cannot silently
 * desynchronize the other. Eye-at-top means a ceiling contact could
 * near-plane clip; an eye offset below the capsule top is the fix if that
 * becomes visible.
 */
export const CAPSULE_RADIUS_M = 0.3;
export const CAPSULE_HALF_HEIGHT_M = EYE_HEIGHT_M / 2;
/**
 * Grounded-state grace window (FLAG ONLY — gravity and collision response are
 * never gated on it; a walk-off-a-ledge fall starts on the very next tick,
 * pinned by the "walking off a ledge" unit test). At rest, Babylon's collision
 * epsilon lets sub-millimeter descents succeed in a ~3-frame micro-cycle
 * before pushing back, so raw per-frame "was my descent blocked" flickers.
 * 0.15 s is DELIBERATELY 3× the 60 fps cycle (~0.05 s): it still covers the
 * 3-frame cycle down to 20 fps. The probe-based grounding (everGrounded,
 * the un-bury snap, the ground stick) never reads this flag.
 */
export const GROUNDED_GRACE_S = 0.15;
/**
 * Default jump apex (m) when the world declares no hint — the classic
 * "clear a knee-high obstacle" first-person jump. Take-off speed is always
 * DERIVED as √(2·g·h) (≈4.65 m/s under default gravity), so the apex is a
 * world-feel invariant: a low-gravity world jumps to the SAME height,
 * slower. Grounded-gated on the SAME GROUNDED_GRACE_S window isGrounded()
 * reports (which doubles as coyote time: a jump pressed within 0.15 s of
 * walking off a ledge still fires).
 */
export const DEFAULT_JUMP_APEX_M = 1.1;
/**
 * Clamp bounds for the VEML §5.2 locomotion hints (the spec's MAY-clamp
 * latitude — shell comfort policy). Gravity below 0.5 m/s² makes grounding
 * pathological (near-endless floats); above 40 is a slam. A jump-height
 * hint of 0 is LEGITIMATE (a no-jump world); above 5 m is a launch.
 */
export const GRAVITY_HINT_MIN_MPS2 = 0.5;
export const GRAVITY_HINT_MAX_MPS2 = 40;
export const JUMP_APEX_HINT_MAX_M = 5;
/**
 * Ground-stick band (jitter fix): a player who had ground contact within the
 * grace window, is NOT rising, and whose feet ended the tick within this
 * height ABOVE the probed walkable surface is pinned exactly ONTO it. Kills
 * the resting-state camera jitter at the source: per-frame gravity re-accrual
 * plus Babylon's collision epsilon lets sub-millimeter descents succeed in a
 * ~3-frame micro-cycle before pushing back (the sawtooth GROUNDED_GRACE_S
 * documents) — the stick makes the END-OF-TICK height the camera reads exactly
 * `groundY` every grounded frame. Sized to also glue small step-DOWNS
 * (stairs); anything deeper is a real ledge and gravity owns it. The
 * recent-contact gate keeps a genuine fall from snap-landing early, and the
 * rising guard (vy > 0) keeps it from cancelling a jump — the same guard
 * characterKinematics' glue uses.
 */
export const GROUND_STICK_M = 0.3;
/**
 * A floor that carries its rider (a tram, a lift, a turntable) moving faster
 * than this between two frames, by the frames' real time, has been put
 * somewhere rather than moved there: the rider is left where they stand.
 */
export const CARRY_MAX_SPEED_MPS = 60;
/** How far past the lift a step-up settles back down, so it lands on ground a little lower than it rose. */
export const STEP_SETTLE_M = 0.05;

/**
 * How far over a slope the feet rest. The capsule is an ellipsoid standing on
 * its lowest point: on level ground that point is all that touches, but on a
 * slope its rounded bottom dips into the ground uphill of it, and a capsule
 * starting a move inside geometry is held fast (it could not walk down a
 * Luanti ramp). Resting it this much higher keeps it just clear: the distance
 * from the ellipsoid's centre to its support plane along the slope's normal,
 * less the centre's height over the plane, measured upright. `up` is the
 * up component of the surface's unit normal; level ground needs nothing.
 */
export function slopeClearanceM(up: number): number {
  if (!(up > 0) || up >= 1 - 1e-9) return 0;
  const r = CAPSULE_RADIUS_M, h = CAPSULE_HALF_HEIGHT_M;
  const support = Math.sqrt(r * r * (1 - up * up) + h * h * up * up);
  return Math.min(MAX_SLOPE_CLEARANCE_M, (support - h * up) / up);
}
/** The most a slope lifts the feet: past it, the ground is too steep to stand on anyway. */
const MAX_SLOPE_CLEARANCE_M = 0.15;
/**
 * Un-bury snap tolerance: feet must be buried MORE than this
 * below the topmost walkable surface before the snap fires. Babylon's
 * collision epsilon lets a resting capsule sit within ~a millimeter of the
 * surface either side (the same micro-cycle GROUNDED_GRACE_S documents);
 * 0.05 m keeps the snap from ever fighting that jitter while still catching
 * any real burial (relocate re-entry at minHeight+1 is ~8 km under ground).
 */
export const BURY_SNAP_EPSILON_M = 0.05;

/**
 * Swimming (the `water` profile, What water does). The water is a question
 * the controller is handed, not geometry it knows: `waterQuery(feet)` says
 * whether these feet are in water and where its surface and bed are.
 */
export type WaterQuery = (feet: Vector3) => { surfaceY: number; bedY: number | null } | null;
/** Swim speed, on every axis; the profile says SHOULD be slower than walking. */
export const SWIM_SPEED_MPS = 1.5;
/** How fast an idle swimmer drifts toward the float depth. */
export const SWIM_RISE_MPS = 0.6;
/**
 * Where idle feet settle below the surface: the eyes ride 0.55 m above the
 * water (EYE_HEIGHT_M − this), treading water rather than periscoping.
 */
export const SWIM_FLOAT_DEPTH_M = 1.2;
/** How far the view rises and falls, each way, while the swimmer floats still: the water's swell. The body stays put. */
export const SWIM_BOB_M = 0.06;
/** One rise and fall of the floating view, in seconds. */
const SWIM_BOB_PERIOD_S = 2.6;
/** How fast the bob fades in on floating still, and out on swimming off, per second. */
const SWIM_BOB_FADE_PER_S = 1.5;
/**
 * How far the view ducks below its standing height while the swimmer dives (descend held), and how much of the duck it
 * takes, or gives back, each second. A body diving lies along the water, so its view goes under even where the water is
 * barely deeper than the body is tall, instead of hovering at the surface the swell carries back and forth across it.
 */
export const SWIM_DIVE_DROP_M = 1.2;
const SWIM_DIVE_RATE_PER_S = 0.8;
/** Feet within this of the float depth are floating. */
const SWIM_FLOAT_BAND_M = 0.05;
/**
 * A stroke upward stops this far below the surface, so the feet never
 * cross it under their own power: leaving the water is stepping onto ground
 * within STEP_UP_ALLOWANCE_M above the surface, never a launch out of it.
 */
export const SWIM_SURFACE_SLACK_M = 0.05;
/** How far past the capsule's edge the swimmer looks for ground to climb onto. */
const SWIM_CLIMB_LOOKAHEAD_M = 0.15;
/** The lift over a climbable edge, so the capsule clears it rather than resting on it. */
const SWIM_CLIMB_CLEARANCE_M = 0.02;

/** Clamp a tick delta to [0, MAX_TICK_DT_S]. */
export function clampDt(dtS: number): number {
  if (!Number.isFinite(dtS) || dtS <= 0) return 0;
  return Math.min(dtS, MAX_TICK_DT_S);
}

/** Clamp pitch to ±MAX_PITCH_RAD. */
export function clampPitch(pitchRad: number): number {
  return Math.min(Math.max(pitchRad, -MAX_PITCH_RAD), MAX_PITCH_RAD);
}

/**
 * Camera-relative horizontal displacement for one tick.
 *
 * The intent vector is normalized when its length exceeds 1 (keyboard
 * diagonals must not walk at 1.41× speed; analog sticks below full deflection
 * keep their partial magnitude). Babylon is left-handed Y-up:
 * yaw 0 faces +Z, forward = (sin yaw, 0, cos yaw), right = (cos yaw, 0, -sin yaw).
 */
export function computeHorizontalMove(
  forward: number,
  strafe: number,
  yawRad: number,
  speedMps: number,
  dtS: number,
): { x: number; z: number } {
  let f = forward;
  let s = strafe;
  const len = Math.hypot(f, s);
  if (len < 1e-6) return { x: 0, z: 0 };
  if (len > 1) {
    f /= len;
    s /= len;
  }
  const sinY = Math.sin(yawRad);
  const cosY = Math.cos(yawRad);
  const step = speedMps * dtS;
  return {
    x: (sinY * f + cosY * s) * step,
    z: (cosY * f - sinY * s) * step,
  };
}

export interface FirstPersonControllerOptions {
  /** Walk speed in m/s. Default: DEFAULT_WALK_SPEED_MPS (3). */
  walkSpeedMps?: number;
  /** Initial yaw in radians (0 = facing +Z). */
  initialYawRad?: number;
  /** Initial pitch in radians, positive looking down, held to the look's limits. Default level. */
  initialPitchRad?: number;
  /**
   * HOLDING the jump control re-jumps on every landing (bunny hop). A tap
   * still jumps exactly once either way (the edge-triggered queue). Default:
   * true. Requires the input source to implement `jumpHeld` (the desktop
   * source does; a source without it simply never auto-jumps).
   */
  autoJumpOnHold?: boolean;
  /**
   * The visitor's look speed (their menu's slider): a multiplier on
   * LOOK_SENSITIVITY_RAD_PER_PX, read every frame so a change needs no
   * reload. Absent → 1.
   */
  lookSpeed?: () => number;
  /** How fast fly mode flies, m/s, read every frame (a planet world scales it with height). Absent or not a number → FLY_SPEED_MPS. */
  flySpeedMps?: () => number | undefined;
  /** True while the world keeps no height bounds (a world with planets), read every frame: no ±8192 relocate. */
  unbounded?: () => boolean;
  /**
   * VEML §5.2 `gravity` hint: POSITIVE magnitude (m/s², downward), clamped
   * to [GRAVITY_HINT_MIN_MPS2, GRAVITY_HINT_MAX_MPS2]. Absent/non-finite →
   * the default 9.81 (−GRAVITY_MPS2).
   */
  gravityMps2?: number;
  /**
   * The gravity now, m/s² downward, read every frame: a world whose planets
   * each pull at their own strength says which one holds the visitor. 0 is
   * none at all (space between planets); any other value is clamped as
   * `gravityMps2` is. Absent, or returning undefined → `gravityMps2`.
   */
  gravityNowMps2?: () => number | undefined;
  /**
   * VEML §5.2 `jump-height` hint: jump apex in meters, clamped to
   * [0, JUMP_APEX_HINT_MAX_M] (0 = a no-jump world). Absent/non-finite →
   * DEFAULT_JUMP_APEX_M. Take-off speed is derived: √(2·g·h).
   */
  jumpHeightM?: number;
  /**
   * When "no walkable ground in the column" suppresses gravity.
   *
   * - `'until-first-contact'` (default): the first-contact latch. Before the
   *   first genuine ground contact an empty column means the floor is still
   *   streaming — hold height. After first contact an empty column is a real
   *   ledge — fall, bounded by the ±8192 wrap. Right for an AUTHORED world,
   *   which has a floor.
   * - `'always'`: the hold is a live condition, re-evaluated every tick. For
   *   a world that has NO floor — the synthesized model world, where the
   *   only walkable geometry is the model — the latch would be a trap: the
   *   first step onto the model would disarm the rescue for good, and the
   *   first step off it would be a fall to the wrap and back, forever. Here, stepping
   *   off hovers; stepping back over the model falls onto it.
   *
   * The policy is the WORLD's to choose (it knows whether it has a floor),
   * which is why it is an option and not an inference from the geometry.
   */
  holdWhenNoGround?: 'until-first-contact' | 'always';
  /**
   * The world's water (the `water` profile): feet below a surface and outside
   * every blocker swim instead of walking. Absent, or null for these feet:
   * the walking rules apply unchanged.
   */
  waterQuery?: WaterQuery;
}

export interface FirstPersonController {
  /** Advance the simulation by dtS seconds (called from the render loop). */
  tick(dtS: number): void;
  readonly yaw: number;
  readonly pitch: number;
  /** The view's turn about the way it faces, in radians; 0 unless a script set one. */
  readonly roll: number;
  /** Feet position (the collider mesh position) — cloned, safe to mutate. */
  feetPosition(): Vector3;
  /**
   * The RAW look delta (pixels) the controller CONSUMED + applied on
   * the most recent `tick` (`{x: yawPx, y: pitchPx}`). The non-destructive read
   * for BOTH the continuous `look` inputevent AND `Input.GetLookValue()`: the
   * controller already owns the DESTRUCTIVE `input.consumeLookDelta()` each tick,
   * so a second consume would steal the delta. `{0,0}` before the first tick / on
   * an idle (no-mouse-move) frame. In a suspended-desktop VR frame this holds the
   * last desktop value (the VR session's look rides the XR gamepad route, not
   * this polling API). A fresh object each call (safe to mutate).
   */
  lastLookDelta(): { x: number; y: number };
  /** True while ground contact occurred within GROUNDED_GRACE_S. */
  isGrounded(): boolean;
  /**
   * True once the player has EVER genuinely contacted ground (blocked-descent
   * rest or a probe snap/landing). Latched from real contact — deliberately
   * independent of the reporting-only isGrounded()/GROUNDED_GRACE_S flag,
   * which can outlive contact by a grace window. Until this latches, "no walkable ground in
   * the column" holds height instead of falling (streaming floor).
   */
  hasEverGrounded(): boolean;
  /**
   * True while the hold suppressed gravity last tick — hold-until-first-
   * grounded under the default policy, or "nothing walkable below" under a
   * floorless world's `'always'` policy.
   */
  isHolding(): boolean;
  /** True while the last tick swam: feet below a water surface, outside every blocker. */
  isSwimming(): boolean;
  /**
   * How far, in radians of yaw, the floor under the feet turned the visitor
   * on the last step: 0 on still ground. The VR rig turns by it, since the
   * headset, not this controller, holds the view there.
   */
  carriedTurnRad(): number;
  /**
   * Follows the floor stood on once more, for how it has moved since the tick. A frame ticks the controller first
   * and moves its floors after (scripts, things other visitors move), so the frame's caller calls this once they
   * have: what is drawn then has the rider where the floor is, not a frame of its travel behind.
   */
  followFloor(realDt: number): void;
  /**
   * Place the feet at an absolute position, resetting vertical velocity and
   * syncing the camera. The seam spawn resolution uses; also the e2e's way
   * to reach the ±8192 bounds without a terminal-velocity fall measured in
   * minutes.
   *
   * Deliberately does NOT reset the `everGrounded` latch: a teleport within
   * a live world is not a respawn (a post-teleport empty column is a real
   * ledge → bounded fall, per the after-first-contact rule — under the
   * default policy; a floorless world's `'always'` policy holds instead).
   * A re-boot (fresh controller) already starts un-latched.
   * Non-finite coordinates are rejected (no-op): NaN would otherwise defeat
   * every bounds/probe comparison permanently.
   */
  teleportFeet(position: Vector3): void;
  /**
   * Apply a WORLD-space horizontal move (already speed·dt-scaled)
   * through the SAME `moveWithCollisions` + ray-grounding path as `tick`, and
   * return the collision-resolved feet. The VR-locomotion seam (VR
   * movement obeys the SAME collision/gravity/ledge rules as desktop — one
   * physics path, `tick` and this both call the internal `applyMotion`). No
   * mouse-look/camera-relative axes: the caller supplies the world direction
   * (head-relative in VR). Non-finite deltas are a no-op.
   */
  moveFeetWithCollisions(worldDx: number, worldDz: number, dtS: number, stick?: MoveAxes): Vector3;
  /**
   * Set the camera heading (the `Camera.SetRotation` seam). The
   * controller drives `camera.rotation` from `yaw`/`pitch` every tick, so a
   * direct `camera.rotation` write is reverted — feeding yaw/pitch back here is
   * the correct seam. `pitch` is clamped to ±MAX_PITCH_RAD. LH Y-up convention
   * (yaw 0 faces +Z; do NOT improvise handedness). `rollRad` turns the view
   * about the way it faces and stays until set again; left out, the roll is
   * kept.
   */
  setOrientation(yawRad: number, pitchRad: number, rollRad?: number): void;
  /**
   * Seats the visitor (a vehicle's driver): while `seat` is set, each tick (given its seconds) puts the feet where it says and turns
   * the view by its `turnRad`, with no walking, jumping or falling; looking about stays free. `null` gets up again,
   * from where the seat last put them. A seat that answers null leaves them where they are for that tick.
   */
  setSeat(seat: ((dtS: number, axes?: MoveAxes) => { feet: Vector3; turnRad: number } | null) | null): void;
  /**
   * External-position-control: while active, `tick()` suppresses its
   * OWN motion (WASD/gravity/mouse-look-driven camera sync) so an EXTERNAL owner
   * can drive the camera/feet each frame (the camera-follows-entity path:
   * `Camera.AttachToEntity`/`CharacterEntity.PlaceCameraOn`). The same KIND of
   * "someone else owns the camera position" concept as the VR-presenting
   * suspend (which the render loop does by skipping `controller.tick`), now also
   * reachable on desktop. `teleportFeet`/`moveFeetWithCollisions`/`setOrientation`
   * still work (explicit teleports + the VR path are not blocked). Toggling OFF
   * restores free-look. Default `false`.
   */
  setExternalPositionControl(active: boolean): void;
  /** True while external-position-control is active. */
  isExternalPositionControl(): boolean;
  /**
   * §5.1 `fly` (noclip inspection): while ON, `tick` moves the feet freely
   * along the LOOK direction (yaw + pitch) at FLY_SPEED_MPS with Space
   * ascending and Shift descending — no gravity, no collision (through
   * walls). Toggling OFF zeroes vertical velocity and resumes normal
   * walking physics (the player falls to ground). A jump edge-press queued
   * while flying is consumed and discarded, never banked.
   */
  setFlyMode(enabled: boolean): void;
  /** True while fly mode is active. */
  isFlyMode(): boolean;
  /**
   * The camera-follows-entity seam: place the camera at an absolute
   * WORLD position (and optional world rotation) THROUGH the controller (never
   * by writing `camera.position` directly — the follow loop calls this, the
   * CONTROLLER writes the camera). Finite-guarded (a NaN pose is a
   * no-op). Intended to be called each frame by the follow loop while
   * `externalPositionControl` is active; a defensive no-op otherwise.
   */
  applyExternalCamera(worldPos: Vector3, rotation?: Quaternion): void;
  dispose(): void;
}

export function createFirstPersonController(
  scene: Scene,
  camera: TargetCamera,
  input: LocomotionInputSource,
  spawnFeet: Vector3,
  walkables: WalkableSource,
  options: FirstPersonControllerOptions = {},
): FirstPersonController {
  const walkSpeedMps = options.walkSpeedMps ?? DEFAULT_WALK_SPEED_MPS;
  const autoJumpOnHold = options.autoJumpOnHold ?? true;
  // VEML §5.2 locomotion hints — SHOULD honor, MAY clamp (comfort policy above).
  const clampHint = (v: number | undefined, min: number, max: number, dflt: number): number =>
    v !== undefined && Number.isFinite(v) ? Math.min(Math.max(v, min), max) : dflt;
  const worldGravityMps2 = clampHint(
    options.gravityMps2,
    GRAVITY_HINT_MIN_MPS2,
    GRAVITY_HINT_MAX_MPS2,
    -GRAVITY_MPS2,
  );
  const jumpApexM = clampHint(options.jumpHeightM, 0, JUMP_APEX_HINT_MAX_M, DEFAULT_JUMP_APEX_M);
  /** The pull this frame: what `gravityNowMps2` says, or the world's own. */
  const gravityNow = (): number => {
    const g = options.gravityNowMps2?.();
    if (g === undefined || !Number.isFinite(g)) return worldGravityMps2;
    return g === 0 ? 0 : clampHint(g, GRAVITY_HINT_MIN_MPS2, GRAVITY_HINT_MAX_MPS2, worldGravityMps2);
  };

  // The controller owns the camera: Babylon's built-in camera inputs are
  // never attached, and a camera that came with default bindings has them
  // dropped so nothing else can move it. The shell's own cameras have none.
  camera.inputs?.clear();

  // The capsule: a bare Mesh (no geometry needed — `moveWithCollisions`
  // collides the ELLIPSOID against meshes with checkCollisions=true). With
  // ellipsoidOffset = half height, the mesh position is the FEET.
  const collider = new Mesh('playerCollider', scene);
  collider.isPickable = false;
  collider.ellipsoid = new Vector3(CAPSULE_RADIUS_M, CAPSULE_HALF_HEIGHT_M, CAPSULE_RADIUS_M);
  collider.ellipsoidOffset = new Vector3(0, CAPSULE_HALF_HEIGHT_M, 0);
  collider.position.copyFrom(spawnFeet);
  collider.computeWorldMatrix(true);

  let yaw = options.initialYawRad ?? 0;
  let pitch = Number.isFinite(options.initialPitchRad) ? clampPitch(options.initialPitchRad!) : 0;
  // The view's turn about the way it faces, which a script sets; looking about leaves it alone.
  let roll = 0;
  let verticalVelocityMps = 0;
  // The raw look delta (px) consumed+applied on the most recent tick;
  // the non-destructive source for the `look` inputevent + `Input.GetLookValue`.
  let lastLookX = 0;
  let lastLookY = 0;
  let sinceGroundContactS = Number.POSITIVE_INFINITY;
  let everGrounded = false;
  let holding = false;
  // The world's hold policy — see FirstPersonControllerOptions.
  const holdAlways = options.holdWhenNoGround === 'always';
  let disposed = false;
  // External-position-control: while true, `tick()` suppresses its
  // own motion so a follow loop (camera-follows-entity) owns the camera/feet.
  let externalPositionControl = false;
  /** The camera's up vector when an external owner took the camera, given back with it. */
  let upBeforeExternal: Vector3 | null = null;
  // §5.1 fly (noclip inspection) — see the interface doc.
  let flyMode = false;
  let seat: ((dtS: number, axes?: MoveAxes) => { feet: Vector3; turnRad: number } | null) | null = null;
  // The water profile's swim mode: set by the tick that swam, cleared by one that did not.
  let swimming = false;
  // The floating view's swell: its clock, and how much of it shows (0 to 1).
  let bobClockS = 0;
  let bobShown = 0;
  // How much of the dive's duck the view shows (0 to 1).
  let diveShown = 0;

  const syncCamera = (): void => {
    const bob = bobShown > 0 ? bobShown * SWIM_BOB_M * Math.sin((2 * Math.PI * bobClockS) / SWIM_BOB_PERIOD_S) : 0;
    camera.position.set(
      collider.position.x,
      collider.position.y + EYE_HEIGHT_M - diveShown * SWIM_DIVE_DROP_M + bob,
      collider.position.z,
    );
    camera.rotation.set(pitch, yaw, roll);
    // The engine turns the up vector with a roll only when the roll changes, so with one held the view's top is
    // worked out from the whole rotation each frame; without one, the up vector is world up, as it always was.
    const rolled = roll !== 0;
    if (camera.updateUpVectorFromRotation !== rolled) {
      camera.updateUpVectorFromRotation = rolled;
      if (!rolled && !camera.rotationQuaternion) camera.upVector.copyFrom(Vector3.Up());
    }
  };
  syncCamera();

  // A genuine ground contact: rest the vertical axis, refresh the reporting
  // flag, and latch everGrounded (the hold-until-first-grounded gate). The
  // latch NEVER reads isGrounded()/GROUNDED_GRACE_S — that flag is
  // reporting-only and can outlive contact by a grace window.
  const groundContact = (): void => {
    verticalVelocityMps = 0;
    sinceGroundContactS = 0;
    everGrounded = true;
  };

  // The floor that carries the visitor, and where it was when last looked at.
  let carrier: AbstractMesh | null = null;
  const carrierWas = new Matrix();
  const carryStep = new Matrix();
  let carriedTurn = 0;
  const keepCarrier = (mesh: AbstractMesh | null | undefined): void => {
    if (mesh && mesh !== carrier) carrierWas.copyFrom(mesh.computeWorldMatrix(true));
    carrier = mesh ?? null;
  };
  /** Off every floor's carry: flying, swimming, placed, or moved by someone else. */
  const letGo = (): void => {
    keepCarrier(null);
    carriedTurn = 0;
  };

  /**
   * A floor that moved since the last step takes the feet and the heading
   * with it: the same change of place and turn, applied before gravity and the
   * visitor's own move. Set directly, as the floor's own geometry moves with
   * them; a collision move would be stopped by a lift's floor rising into it.
   */
  const carry = (realDt: number): void => {
    carriedTurn = 0;
    // A floor that was removed stops moving, so it carries no one; the probe then finds what stands in its place.
    if (!carrier) return;
    const now = carrier.computeWorldMatrix(true);
    if (now.equals(carrierWas)) return;
    // Back into the floor's own space from where it was, then out from where it is.
    carrierWas.invertToRef(carrierWas).multiplyToRef(now, carryStep);
    carrierWas.copyFrom(now);
    const feet = Vector3.TransformCoordinates(collider.position, carryStep);
    if (Vector3.Distance(feet, collider.position) > CARRY_MAX_SPEED_MPS * realDt) return keepCarrier(null);
    const ahead = Vector3.TransformNormal(new Vector3(Math.sin(yaw), 0, Math.cos(yaw)), carryStep);
    const turn = Math.atan2(ahead.x, ahead.z) - yaw;
    carriedTurn = Math.atan2(Math.sin(turn), Math.cos(turn));
    yaw += carriedTurn;
    collider.position.copyFrom(feet);
    collider.computeWorldMatrix(true);
  };

  // The SHARED grounding/collision core. `moveX`/`moveZ` are the WORLD-space
  // horizontal displacement for this tick (already speed·dt-scaled); `dt` is the
  // ALREADY-CLAMPED delta (> 0). Applies gravity (hold-until-first-grounded),
  // the SINGLE `moveWithCollisions` pass, blocked-descent grounding, bounds
  // relocate, and the un-bury snap. BOTH `tick` (desktop, camera-relative axes)
  // and `moveFeetWithCollisions` (VR, world-space deltas) route
  // through THIS function — provably ONE grounding/collision path (VR
  // movement obeys the SAME rules as desktop, never a second physics path).
  const applyMotion = (moveX: number, moveZ: number, dt: number, realDt: number): void => {
    carry(realDt);
    // HOLD-UNTIL-FIRST-GROUNDED (C.4 deviation): before the first
    // genuine contact, an empty walkable column means the floor is still
    // streaming — suppress gravity so height holds EXACTLY (no per-tick
    // drift over a long load). Horizontal movement stays live. Once the
    // probe sees walkable ground below, normal gravity resumes and the
    // player falls onto it. Under the default policy, once everGrounded
    // latches this branch is never consulted again (a real ledge falls,
    // bounded by the wrap). Under `'always'` (a floorless world) the
    // latch is ignored and the hold is re-evaluated every tick: off the
    // model hovers, over it falls.
    holding =
      (holdAlways || !everGrounded) &&
      probeWalkableSurfaceY(walkables, collider.position.x, collider.position.z, collider.position.y) ===
        null;
    if (holding) {
      verticalVelocityMps = 0;
    } else {
      // A POSITIVE magnitude: the world's hint, or the planet's that holds the visitor.
      verticalVelocityMps = Math.max(
        verticalVelocityMps - gravityNow() * dt,
        -TERMINAL_FALL_SPEED_MPS,
      );
    }

    // Horizontal intent + gravity in ONE moveWithCollisions call, so the
    // collision response slides along obstacles instead of fighting a
    // second pass.
    const expectedDy = verticalVelocityMps * dt;

    // NullEngine has no render loop to refresh world matrices, and in the
    // browser our tick runs before scene.render() — keep the absolute
    // position fresh ourselves.
    collider.computeWorldMatrix(true);
    const prevX = collider.position.x;
    const prevY = collider.position.y;
    const prevZ = collider.position.z;
    collider.moveWithCollisions(new Vector3(moveX, expectedDy, moveZ));

    // STEP UP: the capsule's collision response stops at the foot of a slope
    // or at a ledge however low, so a walker blocked while on the ground tries
    // the move again lifted by the step allowance (the same allowance the
    // ground probe grants), then settles back down onto whatever is there.
    // A wall higher than the allowance still stops it: lifted, the move gets
    // no further, and the step is undone.
    const wanted = Math.hypot(moveX, moveZ);
    if (wanted > 1e-5 && verticalVelocityMps <= 0 && sinceGroundContactS < GROUNDED_GRACE_S) {
      // Progress along the intended direction: a capsule pushed back counts as none.
      const along = (x: number, z: number) => ((x - prevX) * moveX + (z - prevZ) * moveZ) / wanted;
      const got = along(collider.position.x, collider.position.z);
      if (got < 0.5 * wanted) {
        const blocked = collider.position.clone();
        // Lifted by setting the position: a collision move out of the crease where the floor meets
        // a slope is stopped as the walk was, and the step would never start.
        collider.position.set(prevX, prevY + STEP_UP_ALLOWANCE_M, prevZ);
        collider.computeWorldMatrix(true);
        collider.moveWithCollisions(new Vector3(moveX, 0, moveZ));
        // Ground under the new spot higher than the lift means it moved into a ledge it cannot clear.
        const under = probeWalkableSurfaceY(walkables, collider.position.x, collider.position.z, prevY + STEP_UP_ALLOWANCE_M);
        const cleared = under === null || under <= prevY + STEP_UP_ALLOWANCE_M + 1e-3;
        collider.moveWithCollisions(new Vector3(0, -(STEP_UP_ALLOWANCE_M + STEP_SETTLE_M), 0));
        const stepped = along(collider.position.x, collider.position.z);
        const surface = probeWalkableSurface(walkables, collider.position.x, collider.position.z, collider.position.y);
        const landed = surface ? surface.y + slopeClearanceM(surface.up) : null;
        // Kept only if it got further and ended standing on ground at another level than it started (up
        // a step or a slope, or down one out of the crease where it meets a wall), rising by no more
        // than the allowance. Settling back to the same level means it slid alongside a ledge it could
        // not clear, partly inside it; sunk into one, the un-bury snap would otherwise lift it on top.
        if (
          cleared &&
          stepped > got + 1e-4 &&
          landed !== null &&
          Math.abs(landed - collider.position.y) < STEP_SETTLE_M + MAX_SLOPE_CLEARANCE_M &&
          Math.abs(landed - prevY) > 1e-3 &&
          landed - prevY <= STEP_UP_ALLOWANCE_M + 1e-3
        ) {
          collider.position.y = landed;
          groundContact();
        } else {
          collider.position.copyFrom(blocked);
        }
        collider.computeWorldMatrix(true);
      }
    }

    // Blocked-descent grounding (the normal rest mechanism; C.5 deviation:
    // inferred from the collision response rather than a 0.25 m feet ray):
    // if a downward move was substantially absorbed by geometry, we are at
    // rest.
    //
    // FLOOR ON THE INFERENCE (low-gravity fix): Babylon swallows collision
    // moves smaller than its ~1e-3 collisions epsilon even in FREE SPACE, so
    // a sub-millimeter descent reads as "fully absorbed" with no geometry
    // anywhere near. Under default gravity the first descending frame is
    // already ≈2.7 mm so this never fired mid-air — under a §5.2 low-gravity
    // hint (moon: 1.62 → 0.45 mm) it froze the player at the jump apex
    // forever. 1.5e-3 sits above the swallow epsilon; genuine rest frames
    // (≥ 2.7 mm absorbed at default g) still clear it, and low-gravity rest
    // is held by the ground stick rather than this inference.
    sinceGroundContactS += dt;
    if (verticalVelocityMps < 0) {
      const actualDy = collider.position.y - prevY;
      const blockedBy = actualDy - expectedDy; // >= 0 when ground absorbed the fall
      if (blockedBy > Math.max(1.5e-3, -0.25 * expectedDy)) {
        groundContact();
      }
    }

    // Height correction after movement (C.1), with two C.1 deviations: it
    // runs every render tick (no 25 ms throttle) and orders bounds-relocate
    // BEFORE the un-bury snap (the relocate branch lands directly, so a
    // separate un-bury pass on relocate ticks is redundant).
    // One post-move probe serves both the bounds landing and the un-bury
    // snap.
    // Feet-relative selection (indoor fix): a roof overhead is never ground.
    const ground = probeWalkableSurface(walkables, collider.position.x, collider.position.z, collider.position.y);
    const groundY = ground ? ground.y : null;
    // Where the feet rest on that ground: on it when it is level, a little over it on a slope.
    const restY = ground ? ground.y + slopeClearanceM(ground.up) : null;

    // Bounds relocate (C.2/C.3): two independent checks, in the
    // conformance order with its exact targets, x/z preserved. On the relocate tick, land
    // on whatever walkable geometry is in the column (C.2 deviation: no
    // ~164 s free fall); an empty column keeps falling and wraps again —
    // bounded forever. A world with planets has none: its planets bound the visitor.
    let relocated = false;
    const bounded = !options.unbounded?.();
    if (bounded && collider.position.y < MIN_HEIGHT_Y) {
      collider.position.y = MAX_HEIGHT_Y - 1;
      relocated = true;
    }
    if (bounded && collider.position.y > MAX_HEIGHT_Y) {
      collider.position.y = MIN_HEIGHT_Y + 1;
      relocated = true;
    }
    if (relocated) {
      verticalVelocityMps = 0; // re-entry, not a continued fall
      // The relocate landing keeps the LEGACY TOPMOST contract (C.2/C.3:
      // land on the column's topmost walkable geometry on the relocate
      // tick) — re-probe without feet relativity, since the pre-relocate
      // feet height is meaningless here.
      const landingY = probeWalkableSurfaceY(
        walkables,
        collider.position.x,
        collider.position.z,
      );
      if (landingY !== null) {
        collider.position.y = landingY;
        groundContact();
      }
      collider.computeWorldMatrix(true);
    } else if (groundY !== null && collider.position.y < groundY - BURY_SNAP_EPSILON_M) {
      // Un-bury snap (C.4 deviation): feet buried below the topmost
      // walkable surface → snap up onto it in one tick instead of a
      // repeated doubling raise. Snap only UP — feet above the surface is
      // normal falling and gravity owns it.
      collider.position.y = restY!;
      groundContact();
      collider.computeWorldMatrix(true);
    } else if (
      groundY !== null &&
      verticalVelocityMps <= 0 &&
      sinceGroundContactS < GROUNDED_GRACE_S &&
      collider.position.y <= groundY + GROUND_STICK_M
    ) {
      // GROUND STICK (jitter fix — see GROUND_STICK_M): a recently-grounded,
      // non-rising player within the band rests EXACTLY on the surface. The
      // else-if chain guarantees feet ≥ groundY − BURY_SNAP_EPSILON_M here, so
      // this only ever corrects the millimeter micro-cycle or a small step-down.
      // groundContact() every stuck frame keeps the contact clock fresh — a
      // standing player must stay jump-eligible indefinitely.
      if (collider.position.y !== restY) {
        collider.position.y = restY!;
        collider.computeWorldMatrix(true);
      }
      groundContact();
    }
    // The floor stood on carries the visitor from the next step, and keeps
    // carrying through a jump while it is still the ground below; other
    // ground, or none, ends the carry.
    keepCarrier(
      !relocated && ground?.mesh && (ground.mesh === carrier || sinceGroundContactS < GROUNDED_GRACE_S) ? ground.mesh : null,
    );
  };

  /**
   * The swim core (the `water` profile, What water does), the one path both
   * the desktop tick and the VR seam take while in water. Three axes at the
   * swim speed; idle drifts to the float depth; `up` is a stroke that stops
   * just under the surface; the bed and every collidable mesh still stop the
   * capsule; ground within the step allowance above the feet is climbed onto,
   * which is how the visitor leaves the water. No gravity, no jump arc.
   */
  const applySwim = (moveX: number, moveZ: number, up: boolean, down: boolean, dt: number, surfaceY: number): void => {
    const feetY = collider.position.y;
    const ceiling = surfaceY - SWIM_SURFACE_SLACK_M;
    let dy: number;
    if (up !== down) {
      dy = (up ? 1 : -1) * SWIM_SPEED_MPS * dt;
    } else {
      const floatY = Math.min(ceiling, surfaceY - SWIM_FLOAT_DEPTH_M);
      const toFloat = floatY - feetY;
      dy = Math.sign(toFloat) * Math.min(Math.abs(toFloat), SWIM_RISE_MPS * dt);
    }
    if (feetY + dy > ceiling) dy = Math.max(0, ceiling - feetY);
    // Leaving the water: ground just ahead of the capsule, within the step
    // allowance above the feet, is climbed onto (a shore, a dock, a ramp).
    // The probe under the feet cannot see it yet and the capsule's side would
    // only be stopped by it, so the lift is taken before the move.
    const horizontal = Math.hypot(moveX, moveZ);
    if (horizontal > 0) {
      const reach = CAPSULE_RADIUS_M + SWIM_CLIMB_LOOKAHEAD_M;
      const aheadX = collider.position.x + (moveX / horizontal) * reach;
      const aheadZ = collider.position.z + (moveZ / horizontal) * reach;
      const groundAhead = probeWalkableSurfaceY(walkables, aheadX, aheadZ, feetY);
      if (groundAhead !== null && groundAhead > feetY && groundAhead - feetY <= STEP_UP_ALLOWANCE_M) {
        dy = Math.max(dy, groundAhead - feetY + SWIM_CLIMB_CLEARANCE_M);
      }
    }
    verticalVelocityMps = 0;
    collider.computeWorldMatrix(true);
    collider.moveWithCollisions(new Vector3(moveX, dy, moveZ));
    // Floating at the surface (no stroke up or down), the view swells with the water.
    const floating = up === down && Math.abs(collider.position.y - Math.min(ceiling, surfaceY - SWIM_FLOAT_DEPTH_M)) < SWIM_FLOAT_BAND_M;
    bobClockS += dt;
    diveShown = Math.min(1, Math.max(0, diveShown + (down && !up ? 1 : -1) * SWIM_DIVE_RATE_PER_S * dt));
    bobShown = Math.min(1, Math.max(0, bobShown + (floating ? 1 : -1) * SWIM_BOB_FADE_PER_S * dt));
    // The bed holds the swimmer up, and a shore within the step allowance is
    // climbed onto: the same feet-relative probe the walking path trusts.
    const groundY = probeWalkableSurfaceY(walkables, collider.position.x, collider.position.z, collider.position.y);
    if (groundY !== null && groundY > collider.position.y && groundY - collider.position.y <= STEP_UP_ALLOWANCE_M) {
      collider.position.y = groundY;
      collider.computeWorldMatrix(true);
      groundContact();
    } else {
      // In the water counts as in the world: the streaming-floor hold is
      // over, and a swimmer who climbs out is immediately jump-eligible.
      everGrounded = true;
      sinceGroundContactS = 0;
    }
  };

  /** The water at the feet, when the controller was given water and the feet are under a surface. */
  const waterAtFeet = (): number | null => {
    const sample = options.waterQuery?.(collider.position) ?? null;
    return sample !== null && collider.position.y < sample.surfaceY ? sample.surfaceY : null;
  };

  return {
    tick(dtS: number): void {
      if (disposed) return;
      const dt = clampDt(dtS);
      if (dt === 0) return;

      // While an external owner drives the camera/feet (the camera-
      // follows-entity path), suppress our OWN motion: consume the look delta so
      // it does not accumulate (a re-entry would otherwise jump), record it as
      // zero (no phantom `look` inputevent / `Input.GetLookValue`), and return
      // before move/gravity/syncCamera. The follow loop owns position this frame.
      if (externalPositionControl) {
        letGo();
        input.consumeLookDelta();
        input.consumeJump?.(); // drain — a press during follow must not fire on release
        lastLookX = 0;
        lastLookY = 0;
        return;
      }

      // Mouse-look.
      const look = input.consumeLookDelta();
      // Record the raw delta BEFORE it is scaled into yaw/pitch, so
      // the `look` inputevent + `Input.GetLookValue` read what this tick applied
      // (the controller owns the destructive consume; a second consume would
      // steal it). `{x: yaw px, y: pitch px}` — the script API's look value.
      lastLookX = look.yawPx;
      lastLookY = look.pitchPx;
      const speed = options.lookSpeed?.() ?? 1;
      const sensitivity = LOOK_SENSITIVITY_RAD_PER_PX * (Number.isFinite(speed) && speed > 0 ? speed : 1);
      yaw += look.yawPx * sensitivity;
      pitch = clampPitch(pitch + look.pitchPx * sensitivity);

      // Seated: the seat carries the feet and turns the view; nothing of the visitor's own moves them.
      if (seat) {
        letGo();
        input.consumeJump?.();
        const at = seat(dt);
        if (at && Number.isFinite(at.feet.x) && Number.isFinite(at.feet.y) && Number.isFinite(at.feet.z)) {
          collider.position.copyFrom(at.feet);
          if (Number.isFinite(at.turnRad)) yaw += at.turnRad;
        }
        verticalVelocityMps = 0;
        sinceGroundContactS = 0;
        syncCamera();
        return;
      }

      // §5.1 fly (noclip): free flight along the LOOK direction — no
      // gravity, no collision, no grounding. Space ascends, Shift descends;
      // the jump edge-queue is drained so a press never banks for landing.
      if (flyMode) {
        letGo();
        input.consumeJump?.();
        const axes = input.moveAxes();
        let f = axes.forward;
        let s = axes.strafe;
        const len = Math.hypot(f, s);
        if (len > 1) {
          f /= len;
          s /= len;
        }
        const sinY = Math.sin(yaw);
        const cosY = Math.cos(yaw);
        const cosP = Math.cos(pitch);
        const asked = options.flySpeedMps?.();
        const step = (asked! > 0 ? asked! : FLY_SPEED_MPS) * dt;
        // Forward follows yaw AND pitch (camera.rotation.x positive looks
        // DOWN, so forward.y = −sin(pitch)); strafe stays horizontal.
        const dx = (sinY * cosP * f + cosY * s) * step;
        const dz = (cosY * cosP * f - sinY * s) * step;
        let dy = -Math.sin(pitch) * f * step;
        const ascend = input.jumpHeld?.() ? 1 : 0;
        const descend = input.descendHeld?.() ? 1 : 0;
        dy += (ascend - descend) * step;
        collider.position.addInPlaceFromFloats(dx, dy, dz);
        collider.computeWorldMatrix(true);
        syncCamera();
        return;
      }

      // The water profile: feet under a surface and outside every blocker
      // swim. Space is a stroke up, Shift down; the queued jump press is
      // drained so it cannot bank for the landing.
      const surfaceY = waterAtFeet();
      if (surfaceY !== null) {
        swimming = true;
        letGo();
        input.consumeJump?.();
        const swimAxes = input.moveAxes();
        const swim = computeHorizontalMove(swimAxes.forward, swimAxes.strafe, yaw, SWIM_SPEED_MPS, dt);
        applySwim(swim.x, swim.z, input.jumpHeld?.() ?? false, input.descendHeld?.() ?? false, dt, surfaceY);
        syncCamera();
        return;
      }
      swimming = false;
      bobShown = 0;
      // Out of the water, a view still ducked rises back as it would while floating.
      diveShown = Math.max(0, diveShown - SWIM_DIVE_RATE_PER_S * dt);

      // Camera-relative horizontal intent → world displacement.
      const axes = input.moveAxes();
      const pace = walkSpeedMps * (input.runHeld?.() ? RUN_SPEED_MULTIPLIER : 1);
      const move = computeHorizontalMove(axes.forward, axes.strafe, yaw, pace, dt);

      // Jump (Space): edge-triggered press OR (autoJumpOnHold) the held level —
      // holding the key re-jumps on every landing (bunny hop). Gated on ground
      // contact within the grace window (= coyote time off a ledge). ALWAYS
      // consume the queued press — a mid-air press must be discarded, not
      // banked until landing (the HELD level re-jumping on landing is the
      // deliberate, opt-out-able exception). The ground-stick's rising guard
      // (vy > 0) lets the take-off clear the band.
      const jumpPressed = input.consumeJump?.() ?? false;
      const jumpIntent = jumpPressed || (autoJumpOnHold && (input.jumpHeld?.() ?? false));
      // Take-off speed follows the pull, √(2·g·h), so a jump reaches the same height under any gravity.
      const jumpSpeedMps = Math.sqrt(2 * gravityNow() * jumpApexM);
      if (jumpIntent && jumpSpeedMps > 0 && sinceGroundContactS < GROUNDED_GRACE_S) {
        verticalVelocityMps = jumpSpeedMps;
        sinceGroundContactS = Number.POSITIVE_INFINITY; // airborne: no double jump
      }

      // The SAME grounding/collision core the VR path uses.
      applyMotion(move.x, move.z, dt, dtS);

      syncCamera();
    },
    moveFeetWithCollisions(worldDx: number, worldDz: number, dtS: number, stick?: MoveAxes): Vector3 {
      // The VR translation seam. Applies a WORLD-space
      // horizontal move (already speed·dt-scaled by the caller's
      // `computeHorizontalMove` with the head yaw) THROUGH the SAME
      // `applyMotion` core as desktop `tick` (identical gravity/collision/
      // grounding/relocate), then returns the collision-resolved feet so the
      // caller (the XR chunk) can translate the rig by the same amount. No
      // mouse-look (the headset owns head look; turn is the reference-space
      // rotate). Non-finite inputs are ignored.
      if (disposed) return collider.position.clone();
      if (!Number.isFinite(worldDx) || !Number.isFinite(worldDz)) {
        return collider.position.clone();
      }
      const dt = clampDt(dtS);
      if (dt === 0) return collider.position.clone();
      // Seated, in a headset: this step is the only one there is, so it runs the seat, with the headset's stick
      // for the seat to drive by. The seat carries the feet; the walking move is not theirs to make.
      if (seat) {
        const at = seat(dt, stick);
        carriedTurn = 0;
        if (at && Number.isFinite(at.feet.x + at.feet.y + at.feet.z)) {
          collider.position.copyFrom(at.feet);
          if (Number.isFinite(at.turnRad)) carriedTurn = at.turnRad;
        }
        verticalVelocityMps = 0;
        return collider.position.clone();
      }
      // In water the VR move swims too: the same core, scaled to the swim
      // speed from the walk speed the caller used; no vertical input in VR.
      const surfaceY = waterAtFeet();
      if (surfaceY !== null) {
        swimming = true;
        letGo();
        const ratio = walkSpeedMps > 0 ? SWIM_SPEED_MPS / walkSpeedMps : 1;
        applySwim(worldDx * ratio, worldDz * ratio, false, false, dt, surfaceY);
      } else {
        swimming = false;
        bobShown = 0;
        applyMotion(worldDx, worldDz, dt, dtS);
      }
      syncCamera();
      return collider.position.clone();
    },
    get yaw(): number {
      return yaw;
    },
    get pitch(): number {
      return pitch;
    },
    feetPosition(): Vector3 {
      return collider.position.clone();
    },
    lastLookDelta(): { x: number; y: number } {
      return { x: lastLookX, y: lastLookY };
    },
    isGrounded(): boolean {
      return sinceGroundContactS < GROUNDED_GRACE_S;
    },
    hasEverGrounded(): boolean {
      return everGrounded;
    },
    isSwimming(): boolean {
      return swimming;
    },
    carriedTurnRad(): number {
      return carriedTurn;
    },
    followFloor(realDt: number): void {
      if (!carrier) return;
      // The turn carried this frame is the tick's and this step's together.
      const turned = carriedTurn;
      carry(realDt);
      carriedTurn += turned;
      syncCamera();
    },
    isHolding(): boolean {
      return holding;
    },
    teleportFeet(position: Vector3): void {
      if (disposed) return;
      if (
        !Number.isFinite(position.x) ||
        !Number.isFinite(position.y) ||
        !Number.isFinite(position.z)
      ) {
        return; // NaN/Infinity would permanently defeat bounds + probe math
      }
      collider.position.copyFrom(position);
      letGo();
      verticalVelocityMps = 0;
      collider.computeWorldMatrix(true);
      syncCamera();
    },
    get roll(): number {
      return roll;
    },
    setOrientation(yawRad: number, pitchRad: number, rollRad?: number): void {
      if (disposed) return;
      if (!Number.isFinite(yawRad) || !Number.isFinite(pitchRad)) return;
      if (rollRad !== undefined && !Number.isFinite(rollRad)) return;
      yaw = yawRad;
      pitch = clampPitch(pitchRad);
      if (rollRad !== undefined) roll = Math.abs(rollRad) < 1e-9 ? 0 : rollRad;
      syncCamera();
    },
    setExternalPositionControl(active: boolean): void {
      const next = !!active;
      if (next === externalPositionControl) return;
      externalPositionControl = next;
      if (next) {
        upBeforeExternal = camera.upVector.clone();
      } else {
        // Restore free-look: a `rotationQuaternion` set by `applyExternalCamera`
        // would otherwise override `syncCamera`'s euler write (Babylon prefers
        // the quaternion), freezing the view. Clear it, then re-sync from the
        // controller's own yaw/pitch so the camera resumes normal control.
        camera.rotationQuaternion = null;
        // Babylon turns the camera's up vector with a quaternion it draws, and
        // never turns it back for an euler rotation without roll: left as the
        // external camera had it, turning would roll the view.
        camera.upVector.copyFrom(upBeforeExternal ?? Vector3.Up());
        upBeforeExternal = null;
        syncCamera();
      }
    },
    setSeat(next): void {
      seat = next;
      if (!next) {
        // Up again: a fresh fall from where the seat left them.
        verticalVelocityMps = 0;
        sinceGroundContactS = Number.POSITIVE_INFINITY;
      }
    },
    isExternalPositionControl(): boolean {
      return externalPositionControl;
    },
    setFlyMode(enabled: boolean): void {
      const next = !!enabled;
      if (next === flyMode) return;
      flyMode = next;
      if (!next) {
        // Exit: fresh fall from the current altitude; any Space press made
        // while flying was already drained each tick.
        verticalVelocityMps = 0;
        sinceGroundContactS = Number.POSITIVE_INFINITY;
      }
    },
    isFlyMode(): boolean {
      return flyMode;
    },
    applyExternalCamera(worldPos: Vector3, rotation?: Quaternion): void {
      if (disposed) return;
      // A no-op unless external-position-control is active: the
      // follow loop only calls this while attached, but the guard makes the seam
      // match its spec — the controller's own syncCamera owns the camera otherwise.
      if (!externalPositionControl) return;
      if (
        !Number.isFinite(worldPos.x) ||
        !Number.isFinite(worldPos.y) ||
        !Number.isFinite(worldPos.z)
      ) {
        return;
      }
      // The CONTROLLER writes the camera (never a direct `camera.position`
      // write from the follow loop). Position always; rotation only when the
      // caller supplies a finite quaternion.
      camera.position.set(worldPos.x, worldPos.y, worldPos.z);
      if (
        rotation &&
        Number.isFinite(rotation.x) &&
        Number.isFinite(rotation.y) &&
        Number.isFinite(rotation.z) &&
        Number.isFinite(rotation.w)
      ) {
        if (!camera.rotationQuaternion) camera.rotationQuaternion = rotation.clone();
        else camera.rotationQuaternion.copyFrom(rotation);
      }
    },
    dispose(): void {
      disposed = true;
      collider.dispose();
    },
  };
}
