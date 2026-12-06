// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests for the first-person controller core.
// Pure math is tested directly; collision/gravity behavior runs on a real
// Babylon scene under NullEngine (computeWorldMatrix(true) on meshes — no
// render loop does it for you).
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3, Quaternion } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { probeWalkableSurfaceY } from '../../src/controller/groundProbe';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import {
  BURY_SNAP_EPSILON_M,
  CAPSULE_RADIUS_M,
  clampDt,
  clampPitch,
  computeHorizontalMove,
  createFirstPersonController,
  DEFAULT_WALK_SPEED_MPS,
  FLY_SPEED_MPS,
  RUN_SPEED_MULTIPLIER,
  EYE_HEIGHT_M,
  GROUNDED_GRACE_S,
  LOOK_SENSITIVITY_RAD_PER_PX,
  MAX_HEIGHT_Y,
  MAX_PITCH_RAD,
  MAX_TICK_DT_S,
  MIN_HEIGHT_Y,
  type WalkableSource,
} from '../../src/controller/firstPersonController';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

const DT = 1 / 60;

/** Plain-object input double (never spread a class instance). */
function makeInput(): LocomotionInputSource & {
  forward: number;
  strafe: number;
  yawPx: number;
  pitchPx: number;
  jump: boolean;
  jumpHeldFlag: boolean;
  descendFlag: boolean;
} {
  return {
    forward: 0,
    strafe: 0,
    yawPx: 0,
    pitchPx: 0,
    jump: false,
    jumpHeldFlag: false,
    descendFlag: false,
    moveAxes() {
      return { forward: this.forward, strafe: this.strafe };
    },
    consumeLookDelta() {
      const d = { yawPx: this.yawPx, pitchPx: this.pitchPx };
      this.yawPx = 0;
      this.pitchPx = 0;
      return d;
    },
    consumeJump() {
      const j = this.jump;
      this.jump = false;
      return j;
    },
    jumpHeld() {
      return this.jumpHeldFlag;
    },
    descendHeld() {
      return this.descendFlag;
    },
  };
}

interface World {
  scene: Scene;
  camera: FreeCamera;
  /** Explicit walkable designation — seeded with the ground. */
  walkableSet: Set<AbstractMesh>;
  walkables: WalkableSource;
  dispose(): void;
}

function makeWorld(options: { withGround?: boolean } = {}): World {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.collisionsEnabled = true;
  const camera = new FreeCamera('camera', new Vector3(0, 0, 0), scene);
  const walkableSet = new Set<AbstractMesh>();
  if (options.withGround !== false) {
    const ground = CreateGround('ground', { width: 40, height: 40 }, scene);
    ground.checkCollisions = true;
    ground.computeWorldMatrix(true);
    walkableSet.add(ground);
  }
  return {
    scene,
    camera,
    walkableSet,
    walkables: () => [...walkableSet],
    dispose: () => engine.dispose(),
  };
}

function makeController(
  w: World,
  input: LocomotionInputSource,
  spawnFeet: Vector3,
  options?: Parameters<typeof createFirstPersonController>[5],
): ReturnType<typeof createFirstPersonController> {
  return createFirstPersonController(w.scene, w.camera, input, spawnFeet, w.walkables, options);
}

function tickSeconds(controller: { tick(dt: number): void }, seconds: number): void {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) controller.tick(DT);
}

describe('pure controller math', () => {
  it('clampDt limits a backgrounded-tab spike and rejects garbage', () => {
    expect(clampDt(DT)).toBeCloseTo(DT, 10);
    expect(clampDt(5)).toBe(MAX_TICK_DT_S);
    expect(clampDt(0)).toBe(0);
    expect(clampDt(-1)).toBe(0);
    expect(clampDt(Number.NaN)).toBe(0);
  });

  it('clampPitch never exceeds ±89°', () => {
    expect(clampPitch(0.5)).toBe(0.5);
    expect(clampPitch(10)).toBe(MAX_PITCH_RAD);
    expect(clampPitch(-10)).toBe(-MAX_PITCH_RAD);
  });

  it('moves at exactly speed×dt straight ahead (yaw 0 → +Z)', () => {
    const m = computeHorizontalMove(1, 0, 0, 3, DT);
    expect(m.x).toBeCloseTo(0, 10);
    expect(m.z).toBeCloseTo(3 * DT, 10);
  });

  it('diagonals are normalized — never 1.41× walk speed', () => {
    const m = computeHorizontalMove(1, 1, 0, 3, DT);
    expect(Math.hypot(m.x, m.z)).toBeCloseTo(3 * DT, 10);
  });

  it('sub-unit analog deflection keeps its magnitude (Story 1.4 contract)', () => {
    const m = computeHorizontalMove(0.5, 0, 0, 3, DT);
    expect(Math.hypot(m.x, m.z)).toBeCloseTo(0.5 * 3 * DT, 10);
  });

  it('is camera-relative: yaw 90° turns forward into +X (Babylon LH)', () => {
    const m = computeHorizontalMove(1, 0, Math.PI / 2, 3, DT);
    expect(m.x).toBeCloseTo(3 * DT, 10);
    expect(m.z).toBeCloseTo(0, 10);
  });

  it('strafe right at yaw 0 is +X', () => {
    const m = computeHorizontalMove(0, 1, 0, 3, DT);
    expect(m.x).toBeCloseTo(3 * DT, 10);
    expect(m.z).toBeCloseTo(0, 10);
  });

  it('zero intent produces zero displacement', () => {
    expect(computeHorizontalMove(0, 0, 1.2, 3, DT)).toEqual({ x: 0, z: 0 });
  });
});

describe('controller on a collidable scene (NullEngine)', () => {
  it('walks forward at the default 3 m/s (AC 1)', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.5); // settle onto the ground
    input.forward = 1;
    const start = c.feetPosition();
    tickSeconds(c, 1);
    const end = c.feetPosition();
    const dist = Math.hypot(end.x - start.x, end.z - start.z);
    expect(dist).toBeCloseTo(DEFAULT_WALK_SPEED_MPS, 1);
    expect(end.z).toBeGreaterThan(start.z); // yaw 0 → +Z
    w.dispose();
  });

  it('honors a configured walk speed (AC 1: configurable)', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0), { walkSpeedMps: 5 });
    tickSeconds(c, 0.5);
    input.forward = 1;
    const start = c.feetPosition();
    tickSeconds(c, 1);
    const end = c.feetPosition();
    expect(Math.hypot(end.x - start.x, end.z - start.z)).toBeCloseTo(5, 1);
    w.dispose();
  });

  it('keeps the camera at eye height 1.75 m above the feet (AC 1)', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 1);
    expect(w.camera.position.y - c.feetPosition().y).toBeCloseTo(EYE_HEIGHT_M, 6);
    // Resting ON the ground plane at y≈0, the eye sits at ≈1.75.
    expect(w.camera.position.y).toBeCloseTo(EYE_HEIGHT_M, 1);
    w.dispose();
  });

  it('applies mouse-look: yaw/pitch from pixel deltas, pitch clamped (AC 1)', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    input.yawPx = 100;
    input.pitchPx = -50;
    c.tick(DT);
    expect(c.yaw).toBeCloseTo(100 * LOOK_SENSITIVITY_RAD_PER_PX, 10);
    expect(c.pitch).toBeCloseTo(-50 * LOOK_SENSITIVITY_RAD_PER_PX, 10);
    expect(w.camera.rotation.y).toBeCloseTo(c.yaw, 10);
    expect(w.camera.rotation.x).toBeCloseTo(c.pitch, 10);

    input.pitchPx = 1_000_000; // crank far past vertical
    c.tick(DT);
    expect(c.pitch).toBe(MAX_PITCH_RAD);
    w.dispose();
  });

  it('gravity drops the player from a height to rest ON the ground (AC 3)', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 3, 0));
    expect(c.isGrounded()).toBe(false);
    tickSeconds(c, 2);
    expect(c.isGrounded()).toBe(true);
    expect(c.feetPosition().y).toBeLessThan(0.1);
    expect(c.feetPosition().y).toBeGreaterThan(-0.1);
    // At rest: another second of ticks does not sink or bounce.
    const y0 = c.feetPosition().y;
    tickSeconds(c, 1);
    expect(Math.abs(c.feetPosition().y - y0)).toBeLessThan(0.01);
    w.dispose();
  });

  it('cannot pass through a wall (AC 2)', () => {
    const w = makeWorld();
    const wall = CreateBox('wall', { width: 10, height: 3, depth: 0.5 }, w.scene);
    wall.position = new Vector3(0, 1.5, 2);
    wall.checkCollisions = true;
    wall.computeWorldMatrix(true);

    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.5);
    input.forward = 1;
    tickSeconds(c, 3); // 9 m of intent; the wall face is at z = 1.75
    const feet = c.feetPosition();
    expect(feet.z).toBeLessThan(1.75 - CAPSULE_RADIUS_M + 0.05); // never inside
    expect(feet.z).toBeGreaterThan(1.0); // actually reached the wall
    w.dispose();
  });

  it('slides along an obstacle instead of sticking (AC 2)', () => {
    const w = makeWorld();
    const wall = CreateBox('wall', { width: 10, height: 3, depth: 0.5 }, w.scene);
    wall.position = new Vector3(0, 1.5, 2);
    wall.checkCollisions = true;
    wall.computeWorldMatrix(true);

    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.5);
    input.forward = 1;
    input.strafe = 1; // 45° into the wall
    tickSeconds(c, 2);
    const feet = c.feetPosition();
    expect(feet.z).toBeLessThan(1.75 - CAPSULE_RADIUS_M + 0.05); // blocked in z
    expect(feet.x).toBeGreaterThan(1.5); // slid sideways along the wall
    w.dispose();
  });

  it('walking off a ledge: fall starts immediately, grounded flag expires within the grace window (1.2 review)', () => {
    // GROUNDED_GRACE_S affects the REPORTED FLAG only — this pins that the
    // physics never coasts: leaving the ledge, y starts dropping at once,
    // the flag expires within one grace window, and the player re-grounds
    // on the lower floor.
    const w = makeWorld();
    const platform = CreateBox('platform', { width: 4, depth: 4, height: 1.5 }, w.scene);
    platform.position = new Vector3(0, 0.75, 0); // top at y=1.5, edge at z=2
    platform.checkCollisions = true;
    platform.computeWorldMatrix(true);

    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 1.52, 0));
    tickSeconds(c, 0.5); // settle on the platform top
    expect(c.isGrounded()).toBe(true);
    expect(c.feetPosition().y).toBeCloseTo(1.5, 1);

    // Walk +Z until the capsule is clearly past the edge (no side contact).
    input.forward = 1;
    let guard = 0;
    while (c.feetPosition().z < 2.0 + CAPSULE_RADIUS_M + 0.15 && guard < 600) {
      c.tick(DT);
      guard += 1;
    }
    expect(guard).toBeLessThan(600); // actually reached the edge

    // Fully airborne now: gravity is never masked by the flag — two more
    // frames and y has strictly dropped …
    const yOffLedge = c.feetPosition().y;
    c.tick(DT);
    c.tick(DT);
    expect(c.feetPosition().y).toBeLessThan(yOffLedge);
    // … and the flag itself expires within one grace window of the edge.
    let graceFrames = 2;
    while (c.isGrounded() && graceFrames < 60) {
      c.tick(DT);
      graceFrames += 1;
    }
    expect(graceFrames * DT).toBeLessThanOrEqual(GROUNDED_GRACE_S + 2 * DT);

    // Lands and re-grounds on the lower floor.
    tickSeconds(c, 1.5);
    expect(c.isGrounded()).toBe(true);
    expect(c.feetPosition().y).toBeLessThan(0.1);
    expect(c.feetPosition().y).toBeGreaterThan(-0.1);
    w.dispose();
  });

  it('dispose removes the collider and makes tick a no-op', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    const before = w.scene.meshes.length;
    c.dispose();
    expect(w.scene.meshes.length).toBe(before - 1);
    expect(() => c.tick(DT)).not.toThrow();
    w.dispose();
  });
});

// --- grounding that never falls forever -------------------------------------

describe('hold-until-first-grounded (Story 1.3 AC 1)', () => {
  it('holds height EXACTLY while no walkable ground exists (no per-tick drift)', () => {
    const w = makeWorld({ withGround: false });
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 6, 0));
    tickSeconds(c, 2); // a long "load window": 120 ticks
    expect(c.feetPosition().y).toBe(6); // exact, not approximate — zero drift
    expect(c.isHolding()).toBe(true);
    expect(c.hasEverGrounded()).toBe(false);
    w.dispose();
  });

  it('horizontal movement stays live while holding; y still does not move', () => {
    const w = makeWorld({ withGround: false });
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 6, 0));
    input.forward = 1;
    tickSeconds(c, 1);
    const feet = c.feetPosition();
    expect(feet.z).toBeGreaterThan(2); // walked ~3 m
    expect(feet.y).toBe(6);
    w.dispose();
  });

  it('a floor streaming in mid-hold ends the hold: player falls and rests on it', () => {
    const w = makeWorld({ withGround: false });
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 6, 0));
    tickSeconds(c, 1);
    expect(c.feetPosition().y).toBe(6);

    // The "glb finished streaming" moment: floor appears AND is designated.
    const floor = CreateGround('lateFloor', { width: 40, height: 40 }, w.scene);
    floor.checkCollisions = true;
    w.walkableSet.add(floor);

    tickSeconds(c, 3);
    expect(c.hasEverGrounded()).toBe(true);
    expect(c.isHolding()).toBe(false);
    expect(Math.abs(c.feetPosition().y)).toBeLessThan(0.1);
    w.dispose();
  });

  it('after first contact the hold NEVER re-engages: empty column means fall', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.5);
    expect(c.hasEverGrounded()).toBe(true);

    // The world drops out from under the player entirely.
    for (const m of w.walkableSet) {
      m.checkCollisions = false;
    }
    w.walkableSet.clear();

    const y0 = c.feetPosition().y;
    tickSeconds(c, 0.5);
    expect(c.feetPosition().y).toBeLessThan(y0 - 0.5); // genuinely falling
    expect(c.isHolding()).toBe(false);
    w.dispose();
  });

  it('everGrounded latches from real contact, independent of the reporting grace flag', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.5); // settle → latch
    for (const m of w.walkableSet) {
      m.checkCollisions = false;
    }
    w.walkableSet.clear();
    // Fall well past the grace window: the reporting flag expires but the
    // latch (and therefore fall-not-hold semantics) must persist.
    tickSeconds(c, GROUNDED_GRACE_S * 4);
    expect(c.isGrounded()).toBe(false);
    expect(c.hasEverGrounded()).toBe(true);
    w.dispose();
  });
});

// --- the hold is a property of the WORLD, not of the controller -------------
//
// hold-until-first-grounded exists for "the floor has not streamed in yet",
// and it latches off on first contact. In an authored world that is right:
// there is a floor, and after it arrives you stand on it. A synthesized
// model world has NO floor — the only walkable geometry is the model — so a
// latch would disarm the rescue on the first step onto the model, and the
// first step off it would be a fall to the ±8192 wrap and back, forever.
//
// The policy is therefore an OPTION the world chooses: an authored world
// keeps the latch (`until-first-contact`, the default, which every test
// above uses); a floorless world says `always`, and the hold re-engages
// whenever nothing walkable is below. Stepping off the model hovers;
// stepping back over it falls onto it.
describe('the hold is a property of the world: a floorless world holds whenever nothing is below (#163)', () => {
  /** A world with NO floor and one walkable unit box at the origin (spans y 0..1, top y=1). */
  function makeModelWorld(): World & { box: AbstractMesh } {
    const w = makeWorld({ withGround: false });
    const box = CreateBox('model', { size: 1 }, w.scene);
    box.position = new Vector3(0, 0.5, 0);
    box.checkCollisions = true;
    box.computeWorldMatrix(true);
    w.walkableSet.add(box);
    return Object.assign(w, { box });
  }

  it('DEFAULT policy is unchanged: after first contact, an empty column is a fall (authored-world contract)', () => {
    const w = makeModelWorld();
    const c = makeController(w, makeInput(), new Vector3(0, 1.02, 0));
    tickSeconds(c, 0.5);
    expect(c.hasEverGrounded()).toBe(true);
    c.teleportFeet(new Vector3(30, 1, 0)); // off the model, nothing below
    tickSeconds(c, 0.5);
    expect(c.feetPosition().y).toBeLessThan(0); // falling
    expect(c.isHolding()).toBe(false);
    w.dispose();
  });

  it("`holdWhenNoGround: 'always'`: step off the model and HOLD exactly — no fall, no drift", () => {
    const w = makeModelWorld();
    const c = makeController(w, makeInput(), new Vector3(0, 1.02, 0), { holdWhenNoGround: 'always' });
    tickSeconds(c, 0.5);
    expect(c.hasEverGrounded()).toBe(true); // stood on the model: the old latch WOULD have fired
    expect(c.feetPosition().y).toBeCloseTo(1, 2);

    c.teleportFeet(new Vector3(30, 1, 0)); // step off into empty space
    tickSeconds(c, 2);
    expect(c.feetPosition().y).toBe(1); // exact — the hold, not a slow fall
    expect(c.isHolding()).toBe(true);
    w.dispose();
  });

  it("`'always'`: back over the model, gravity resumes and the player lands on it; off again, holds again", () => {
    const w = makeModelWorld();
    const c = makeController(w, makeInput(), new Vector3(30, 3, 0), { holdWhenNoGround: 'always' });
    tickSeconds(c, 1);
    expect(c.feetPosition().y).toBe(3); // holding over nothing

    c.teleportFeet(new Vector3(0, 3, 0)); // over the model, 2 m above its top
    tickSeconds(c, 2);
    expect(c.isHolding()).toBe(false);
    expect(c.feetPosition().y).toBeCloseTo(1, 1); // fell onto it

    c.teleportFeet(new Vector3(-30, 1, 0)); // off the other side
    tickSeconds(c, 2);
    expect(c.isHolding()).toBe(true);
    expect(c.feetPosition().y).toBe(1); // re-armed: the rescue is not one-shot
    w.dispose();
  });

  it("`'always'` still lets a floor that streams in end the hold (the original case is a subset)", () => {
    const w = makeWorld({ withGround: false });
    const c = makeController(w, makeInput(), new Vector3(0, 6, 0), { holdWhenNoGround: 'always' });
    tickSeconds(c, 1);
    expect(c.feetPosition().y).toBe(6);
    const floor = CreateGround('lateFloor', { width: 40, height: 40 }, w.scene);
    floor.checkCollisions = true;
    w.walkableSet.add(floor);
    tickSeconds(c, 3);
    expect(c.isHolding()).toBe(false);
    expect(Math.abs(c.feetPosition().y)).toBeLessThan(0.1);
    w.dispose();
  });

  it("`'always'` does not disturb the ±8192 relocate: a teleport past the bound still re-enters and lands", () => {
    const w = makeModelWorld();
    const c = makeController(w, makeInput(), new Vector3(0, 1.02, 0), { holdWhenNoGround: 'always' });
    tickSeconds(c, 0.5);
    c.teleportFeet(new Vector3(0, MIN_HEIGHT_Y - 8, 0));
    c.tick(DT);
    // Relocate is position-based and independent of the hold; the landing
    // probe finds the model's top in this column.
    expect(c.feetPosition().y).toBeCloseTo(1, 6);
    w.dispose();
  });
});

describe('±8192 bounds relocate (Story 1.3 AC 3; conformance C.2/C.3)', () => {
  /** Ground the player on a walkable+collidable column top, then clear it. */
  function groundedController(w: World, input: LocomotionInputSource, spawn: Vector3) {
    const c = makeController(w, input, spawn);
    tickSeconds(c, 0.5);
    expect(c.hasEverGrounded()).toBe(true);
    return c;
  }

  it('falling below minHeight relocates to EXACTLY maxHeight − 1, x/z preserved (C.2)', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = groundedController(w, input, new Vector3(0, 0.02, 0));
    for (const m of w.walkableSet) {
      m.checkCollisions = false;
    }
    w.walkableSet.clear(); // empty column: the exact relocate target is observable

    c.teleportFeet(new Vector3(5, MIN_HEIGHT_Y - 8, 7));
    c.tick(DT);
    const feet = c.feetPosition();
    expect(feet.y).toBe(MAX_HEIGHT_Y - 1); // exact relocate target
    expect(feet.x).toBeCloseTo(5, 6);
    expect(feet.z).toBeCloseTo(7, 6);

    // Empty column afterwards: keeps FALLING (bounded), never lands, never holds.
    tickSeconds(c, 0.5);
    expect(c.feetPosition().y).toBeLessThan(MAX_HEIGHT_Y - 1);
    expect(c.feetPosition().y).toBeGreaterThan(MIN_HEIGHT_Y);
    expect(c.isHolding()).toBe(false);
    w.dispose();
  });

  it('rising above maxHeight relocates to EXACTLY minHeight + 1, x/z preserved (C.3)', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = groundedController(w, input, new Vector3(0, 0.02, 0));
    for (const m of w.walkableSet) {
      m.checkCollisions = false;
    }
    w.walkableSet.clear();

    c.teleportFeet(new Vector3(-3, MAX_HEIGHT_Y + 8, 4));
    c.tick(DT);
    const feet = c.feetPosition();
    expect(feet.y).toBe(MIN_HEIGHT_Y + 1);
    expect(feet.x).toBeCloseTo(-3, 6);
    expect(feet.z).toBeCloseTo(4, 6);
    w.dispose();
  });

  it('keeps no height bounds while the host says the world has none (a world with planets), and keeps them again after', () => {
    const w = makeWorld();
    const input = makeInput();
    let unbounded = true;
    const c = makeController(w, input, new Vector3(0, 0.02, 0), { unbounded: () => unbounded });
    tickSeconds(c, 0.5);
    for (const m of w.walkableSet) m.checkCollisions = false;
    w.walkableSet.clear();
    c.teleportFeet(new Vector3(-3, MAX_HEIGHT_Y + 8, 4));
    c.tick(DT);
    expect(c.feetPosition().y).toBeGreaterThan(MAX_HEIGHT_Y);
    c.teleportFeet(new Vector3(-3, MIN_HEIGHT_Y - 8, 4));
    c.tick(DT);
    expect(c.feetPosition().y).toBeLessThan(MIN_HEIGHT_Y);
    unbounded = false;
    c.tick(DT);
    expect(c.feetPosition().y).toBe(MAX_HEIGHT_Y - 1);
    w.dispose();
  });

  it('below-min re-entry LANDS on the column geometry on the relocate tick (C.2 deviation)', () => {
    const w = makeWorld({ withGround: false });
    const column = CreateBox('column', { width: 2, depth: 2, height: 50 }, w.scene);
    column.position = new Vector3(0, 25, 0); // top at y=50
    column.checkCollisions = true;
    column.computeWorldMatrix(true);
    w.walkableSet.add(column);

    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 50.02, 0));
    tickSeconds(c, 0.5); // ground on the column top
    expect(c.hasEverGrounded()).toBe(true);

    c.teleportFeet(new Vector3(0, MIN_HEIGHT_Y - 8, 0));
    c.tick(DT);
    expect(c.feetPosition().y).toBeCloseTo(50, 3); // landed, same tick
    expect(c.isGrounded()).toBe(true);
    w.dispose();
  });

  it('above-max re-entry at minHeight+1 lands on the column top on the relocate tick (C.3 + C.2-deviation landing)', () => {
    const w = makeWorld({ withGround: false });
    const column = CreateBox('column', { width: 2, depth: 2, height: 50 }, w.scene);
    column.position = new Vector3(0, 25, 0);
    column.checkCollisions = true;
    column.computeWorldMatrix(true);
    w.walkableSet.add(column);

    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 50.02, 0));
    tickSeconds(c, 0.5);

    c.teleportFeet(new Vector3(0, MAX_HEIGHT_Y + 8, 0));
    c.tick(DT);
    expect(c.feetPosition().y).toBeCloseTo(50, 3);
    w.dispose();
  });
});

describe('un-bury snap (Story 1.3; C.4 deviation)', () => {
  it('feet buried under a walkable surface snap up onto it in one tick', () => {
    const w = makeWorld({ withGround: false });
    // Walkable but NOT collidable: isolates the probe snap from the capsule.
    const slab = CreateBox('slab', { width: 20, depth: 20, height: 20 }, w.scene);
    slab.position = new Vector3(0, 0, 0); // spans y ∈ [-10, 10], top at 10
    slab.computeWorldMatrix(true);
    w.walkableSet.add(slab);

    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 5, 0)); // buried 5 m
    c.tick(DT);
    expect(c.feetPosition().y).toBeCloseTo(10, 3);
    expect(c.hasEverGrounded()).toBe(true);
    w.dispose();
  });

  it('a sub-epsilon burial does NOT snap (no jitter fight with the collision micro-cycle)', () => {
    const w = makeWorld({ withGround: false });
    const slab = CreateBox('slab', { width: 20, depth: 20, height: 20 }, w.scene);
    slab.position = new Vector3(0, 0, 0);
    slab.computeWorldMatrix(true);
    w.walkableSet.add(slab);

    const input = makeInput();
    // One tick of gravity from the exact surface descends ~2.7 mm — far less
    // than BURY_SNAP_EPSILON_M — so the first tick must NOT teleport up.
    const c = makeController(w, input, new Vector3(0, 10, 0));
    c.tick(DT);
    expect(c.feetPosition().y).toBeLessThan(10);
    expect(c.feetPosition().y).toBeGreaterThan(10 - BURY_SNAP_EPSILON_M);
    w.dispose();
  });

  it('resting on collidable walkable ground stays stable — the probe never launches the player', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.5);
    let maxAbsY = 0;
    for (let i = 0; i < 200; i++) {
      c.tick(DT);
      maxAbsY = Math.max(maxAbsY, Math.abs(c.feetPosition().y));
    }
    expect(maxAbsY).toBeLessThan(0.05);
    w.dispose();
  });
});

describe('teleportFeet (Story 1.3 — the Epic 2 spawn seam)', () => {
  it('moves the feet, resets vertical velocity, and syncs the camera immediately', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.5); // settle (latch everGrounded)

    // Put the player into a genuine fall so the velocity reset is observable.
    c.teleportFeet(new Vector3(0, 30, 0));
    tickSeconds(c, 0.4); // fall speed builds to ≈ 3.9 m/s

    c.teleportFeet(new Vector3(2, 8, -3));
    const feet = c.feetPosition();
    expect(feet.x).toBe(2);
    expect(feet.y).toBe(8);
    expect(feet.z).toBe(-3);
    expect(w.camera.position.y).toBeCloseTo(8 + EYE_HEIGHT_M, 6);

    // Vertical velocity was reset: the very next tick falls from ~rest
    // (one tick of gravity ≈ 2.7 mm), not from the accumulated fall speed
    // (which would drop ≈ 65 mm).
    c.tick(DT);
    expect(8 - c.feetPosition().y).toBeLessThan(0.01);
    w.dispose();
  });

  it('rejects non-finite coordinates (no-op): NaN must never enter bounds/probe math', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.5);
    const before = c.feetPosition();

    c.teleportFeet(new Vector3(Number.NaN, 5, 0));
    c.teleportFeet(new Vector3(0, Number.POSITIVE_INFINITY, 0));
    const after = c.feetPosition();
    expect(after.x).toBe(before.x);
    expect(after.y).toBe(before.y);
    expect(after.z).toBe(before.z);

    // Controller still fully functional afterwards.
    c.tick(DT);
    expect(Number.isFinite(c.feetPosition().y)).toBe(true);
    expect(w.camera.position.y).toBeCloseTo(c.feetPosition().y + EYE_HEIGHT_M, 6);
    w.dispose();
  });
});

// `lastLookDelta()` exposes the raw look delta the controller
// CONSUMED + applied on the most recent tick (the non-destructive source for
// the `look` inputevent + `Input.GetLookValue` — the controller owns the
// destructive `input.consumeLookDelta`).
describe('firstPersonController.lastLookDelta (Story 9.4)', () => {
  it('is {0,0} before the first tick and reflects the consumed delta after', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0, 0));
    expect(c.lastLookDelta()).toEqual({ x: 0, y: 0 });
    input.yawPx = 12;
    input.pitchPx = -4;
    c.tick(DT);
    // The RAW px delta (x=yaw, y=pitch) the tick applied — pre-sensitivity-scale.
    expect(c.lastLookDelta()).toEqual({ x: 12, y: -4 });
    w.dispose();
  });

  it('returns {0,0} on an idle (no-mouse-move) tick', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0, 0));
    input.yawPx = 5;
    c.tick(DT);
    expect(c.lastLookDelta()).toEqual({ x: 5, y: 0 });
    // No new delta this tick → the accumulator was consumed to zero last tick.
    c.tick(DT);
    expect(c.lastLookDelta()).toEqual({ x: 0, y: 0 });
    w.dispose();
  });

  it('returns a FRESH object each call (safe to mutate)', () => {
    const w = makeWorld();
    const c = makeController(w, makeInput(), new Vector3(0, 0, 0));
    const a = c.lastLookDelta();
    const b = c.lastLookDelta();
    expect(a).not.toBe(b);
    w.dispose();
  });
});

// external-position-control + applyExternalCamera: the camera-
// follows-entity seam. While external, tick() suppresses its OWN motion so a
// follow loop owns the camera/feet; applyExternalCamera writes the camera
// through the controller; clearing external restores free-look.
describe('firstPersonController external-position-control (Story 9.5)', () => {
  const Q = new Quaternion(0, 0, 0, 1);

  it('while external, tick() does NOT move the feet under held WASD', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0, 0));
    input.forward = 1; // holding W
    c.setExternalPositionControl(true);
    const before = c.feetPosition();
    tickSeconds(c, 1);
    const after = c.feetPosition();
    expect(after.x).toBeCloseTo(before.x, 5);
    expect(after.z).toBeCloseTo(before.z, 5);
    w.dispose();
  });

  it('applyExternalCamera places the camera at the given world position', () => {
    const w = makeWorld();
    const c = makeController(w, makeInput(), new Vector3(0, 0, 0));
    c.setExternalPositionControl(true);
    c.applyExternalCamera(new Vector3(5, 1, 1));
    expect(w.camera.position.x).toBeCloseTo(5, 5);
    expect(w.camera.position.y).toBeCloseTo(1, 5);
    expect(w.camera.position.z).toBeCloseTo(1, 5);
    w.dispose();
  });

  it('a non-finite external camera pose is a no-op', () => {
    const w = makeWorld();
    const c = makeController(w, makeInput(), new Vector3(0, 0, 0));
    c.setExternalPositionControl(true);
    c.applyExternalCamera(new Vector3(2, 2, 2));
    c.applyExternalCamera(new Vector3(NaN, 0, 0));
    expect(w.camera.position.x).toBeCloseTo(2, 5); // unchanged by the NaN pose
    w.dispose();
  });

  it('while external, a queued jump is DRAINED (never fires on release)', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.5); // settle + latch grounded
    c.setExternalPositionControl(true);
    input.jump = true;
    c.tick(DT); // external tick must consume-and-discard
    expect(input.jump).toBe(false);
    c.setExternalPositionControl(false);
    tickSeconds(c, 0.5);
    expect(c.feetPosition().y).toBeLessThan(0.1); // never launched
    w.dispose();
  });

  it('clearing external-position-control restores free-look (WASD moves again + rotationQuaternion cleared)', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0, 0));
    c.setExternalPositionControl(true);
    c.applyExternalCamera(new Vector3(5, 1, 1), Q); // sets rotationQuaternion
    expect(w.camera.rotationQuaternion).not.toBeNull();
    c.setExternalPositionControl(false);
    // rotationQuaternion cleared so the euler free-look sync wins again.
    expect(w.camera.rotationQuaternion).toBeNull();
    // WASD walks again.
    input.forward = 1;
    const before = c.feetPosition();
    tickSeconds(c, 1);
    expect(c.feetPosition().z).toBeGreaterThan(before.z + 0.5);
    w.dispose();
  });

  it('arrives looking where it is told: the heading and the pitch, the pitch held to the look’s limits', () => {
    const w = makeWorld();
    const c = makeController(w, makeInput(), new Vector3(0, 0, 0), { initialYawRad: 1.5, initialPitchRad: -0.35 });
    expect(c.yaw).toBeCloseTo(1.5, 9);
    expect(c.pitch).toBeCloseTo(-0.35, 9);
    expect(w.camera.rotation.x).toBeCloseTo(-0.35, 9);
    const steep = makeController(w, makeInput(), new Vector3(0, 0, 0), { initialPitchRad: -5 });
    expect(Math.abs(steep.pitch)).toBeLessThan(Math.PI / 2);
    w.dispose();
  });

  it('gives the view back level: after a pitched external camera, turning does not roll it', () => {
    const w = makeWorld();
    const c = makeController(w, makeInput(), new Vector3(0, 0, 0));
    c.setExternalPositionControl(true);
    // Looking steeply down from over the feet along a heading, as a zoom does; the view is drawn so.
    c.applyExternalCamera(new Vector3(0, 20, 10), Quaternion.FromEulerAngles(1.2, Math.PI, 0));
    w.camera.getViewMatrix(true);
    c.setExternalPositionControl(false);
    c.setOrientation(1, 0);
    // The view's up, in the world: straight up, with nothing of the zoom's pitch left in it.
    const up = Vector3.TransformNormal(Vector3.Up(), w.camera.getViewMatrix(true).clone().invert());
    expect(up.x).toBeCloseTo(0, 6);
    expect(up.y).toBeCloseTo(1, 6);
    expect(up.z).toBeCloseTo(0, 6);
    w.dispose();
  });
});

// --- Jump + ground stick (the jumping/jitter fix) ---------------------------

describe('ground stick — resting height is exactly constant (jitter fix)', () => {
  it('after settling, the end-of-tick feet height NEVER varies at rest', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 1); // settle
    const restY = c.feetPosition().y;
    // 5 simulated seconds at rest: the pre-fix collision-epsilon micro-cycle
    // showed up here as a millimeter sawtooth. The stick pins the END-OF-TICK
    // height (what the camera reads) to be IDENTICAL every frame.
    for (let i = 0; i < 300; i++) {
      c.tick(DT);
      expect(c.feetPosition().y).toBe(restY);
      expect(w.camera.position.y).toBe(restY + EYE_HEIGHT_M);
    }
    w.dispose();
  });

  it('walking on flat ground keeps the eye height constant too', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 1);
    const restY = c.feetPosition().y;
    input.forward = 1;
    for (let i = 0; i < 300; i++) {
      c.tick(DT);
      expect(c.feetPosition().y).toBe(restY);
    }
    w.dispose();
  });
});

describe('jump (Space — consumeJump)', () => {
  it('a grounded jump rises to ≈1.1 m and lands back on the ground', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.5); // settle + latch grounded
    const restY = c.feetPosition().y;

    input.jump = true;
    let apexY = restY;
    for (let i = 0; i < 120; i++) {
      // 2 s: full arc
      c.tick(DT);
      apexY = Math.max(apexY, c.feetPosition().y);
    }
    expect(apexY - restY).toBeGreaterThan(0.9); // actually jumped
    expect(apexY - restY).toBeLessThan(1.3); // v²/2g ≈ 1.1 m, not a launch
    expect(c.feetPosition().y).toBe(restY); // landed, re-stuck exactly
    expect(c.isGrounded()).toBe(true);
    w.dispose();
  });

  it('a mid-air press is DISCARDED — no double jump, no banked jump on landing', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.5);
    const restY = c.feetPosition().y;

    input.jump = true;
    tickSeconds(c, 0.25); // rising, clearly airborne
    expect(c.feetPosition().y).toBeGreaterThan(restY + 0.5);
    input.jump = true; // pressed again mid-air
    tickSeconds(c, 1.75); // finish the arc and land
    expect(c.feetPosition().y).toBe(restY);
    // A banked press would launch again right after landing — it must not.
    let maxAfter = restY;
    for (let i = 0; i < 60; i++) {
      c.tick(DT);
      maxAfter = Math.max(maxAfter, c.feetPosition().y);
    }
    expect(maxAfter).toBe(restY);
    w.dispose();
  });

  it('standing still for a long time stays jump-eligible (contact clock stays fresh)', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 5); // long idle — far past the grace window
    const restY = c.feetPosition().y;
    input.jump = true;
    let apexY = restY;
    for (let i = 0; i < 60; i++) {
      c.tick(DT);
      apexY = Math.max(apexY, c.feetPosition().y);
    }
    expect(apexY - restY).toBeGreaterThan(0.9);
    w.dispose();
  });

  it('HOLDING jump re-jumps on every landing (bunny hop — autoJumpOnHold default)', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.5); // settle
    const restY = c.feetPosition().y;

    input.jumpHeldFlag = true; // Space held down, never tapped
    // 4 s: a full arc is ~0.95 s, so a working hold-to-jump completes several
    // hops. Count launches (grounded → clearly airborne transitions).
    let launches = 0;
    let airborne = false;
    for (let i = 0; i < 240; i++) {
      c.tick(DT);
      const up = c.feetPosition().y > restY + 0.5;
      if (up && !airborne) launches += 1;
      airborne = up;
    }
    expect(launches).toBeGreaterThanOrEqual(3);

    // Releasing the key ends the hopping: land and stay put.
    input.jumpHeldFlag = false;
    tickSeconds(c, 2);
    expect(c.feetPosition().y).toBe(restY);
    let maxAfter = restY;
    for (let i = 0; i < 60; i++) {
      c.tick(DT);
      maxAfter = Math.max(maxAfter, c.feetPosition().y);
    }
    expect(maxAfter).toBe(restY);
    w.dispose();
  });

  it('autoJumpOnHold: false — a held key jumps ONCE (the edge), never re-jumps', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0), { autoJumpOnHold: false });
    tickSeconds(c, 0.5);
    const restY = c.feetPosition().y;

    input.jump = true; // the physical press edge…
    input.jumpHeldFlag = true; // …and the key stays held
    let launches = 0;
    let airborne = false;
    for (let i = 0; i < 240; i++) {
      c.tick(DT);
      const up = c.feetPosition().y > restY + 0.5;
      if (up && !airborne) launches += 1;
      airborne = up;
    }
    expect(launches).toBe(1); // the tap jump fired; the hold never re-fired
    expect(c.feetPosition().y).toBe(restY);
    w.dispose();
  });

  it('an input source WITHOUT consumeJump (touch sticks) still works — no jump, no crash', () => {
    const w = makeWorld();
    const input = makeInput();
    // Simulate the pre-jump LocomotionInputSource shape.
    delete (input as Partial<typeof input>).consumeJump;
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 1);
    expect(c.feetPosition().y).toBeLessThan(0.1);
    expect(c.isGrounded()).toBe(true);
    w.dispose();
  });
});

// VEML §5.2 locomotion hints: world-tuned gravity + jump apex, clamped by
// the shell (MAY-clamp latitude). Take-off speed is derived √(2·g·h), so
// the apex is the invariant a world author declares.
describe('VEML §5.2 locomotion hints (gravityMps2 / jumpHeightM options)', () => {
  function jumpAndTrack(
    c: ReturnType<typeof createFirstPersonController>,
    input: ReturnType<typeof makeInput>,
    seconds: number,
  ): number {
    input.jump = true;
    let apexY = c.feetPosition().y;
    const steps = Math.round(seconds / DT);
    for (let i = 0; i < steps; i++) {
      c.tick(DT);
      apexY = Math.max(apexY, c.feetPosition().y);
    }
    return apexY;
  }

  it('jumpHeightM sets the apex (≈2 m instead of the ≈1.1 default)', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0), { jumpHeightM: 2 });
    tickSeconds(c, 0.5);
    const restY = c.feetPosition().y;
    const apex = jumpAndTrack(c, input, 2.5);
    expect(apex - restY).toBeGreaterThan(1.7);
    expect(apex - restY).toBeLessThan(2.3);
    expect(c.feetPosition().y).toBe(restY); // landed and re-stuck
    w.dispose();
  });

  it('low gravity reaches the SAME declared apex, but slower (moon world)', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0), {
      gravityMps2: 1.62,
      jumpHeightM: 2,
    });
    tickSeconds(c, 0.5);
    const restY = c.feetPosition().y;

    // Time to apex is √(2h/g) ≈ 1.57 s — after 0.8 s the player must still
    // be rising/airborne well off the ground (under default gravity the
    // whole 2 m arc would already be finished).
    input.jump = true;
    tickSeconds(c, 0.8);
    expect(c.feetPosition().y).toBeGreaterThan(restY + 0.8);

    // The full arc completes and the apex is the DECLARED height.
    let apexY = c.feetPosition().y;
    for (let i = 0; i < Math.round(4 / DT); i++) {
      c.tick(DT);
      apexY = Math.max(apexY, c.feetPosition().y);
    }
    expect(apexY - restY).toBeGreaterThan(1.7);
    expect(apexY - restY).toBeLessThan(2.3);
    expect(c.feetPosition().y).toBe(restY);
    w.dispose();
  });

  it('jumpHeightM: 0 declares a no-jump world — Space does nothing', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0), { jumpHeightM: 0 });
    tickSeconds(c, 0.5);
    const restY = c.feetPosition().y;
    const apex = jumpAndTrack(c, input, 1);
    expect(apex).toBe(restY);
    w.dispose();
  });

  it('absurd hints are clamped — never a launch (shell MAY-clamp policy)', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0), {
      gravityMps2: 1e9,
      jumpHeightM: 500,
    });
    tickSeconds(c, 0.5);
    const restY = c.feetPosition().y;
    const apex = jumpAndTrack(c, input, 2.5);
    expect(apex - restY).toBeLessThan(5.6); // apex clamp 5 m (+ integration slack)
    expect(apex - restY).toBeGreaterThan(1); // but the jump still works
    w.dispose();
  });

  it('non-finite hints fall back to the defaults', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0), {
      gravityMps2: Number.NaN,
      jumpHeightM: Number.POSITIVE_INFINITY,
    });
    tickSeconds(c, 0.5);
    const restY = c.feetPosition().y;
    const apex = jumpAndTrack(c, input, 2);
    expect(apex - restY).toBeGreaterThan(0.9); // the default ≈1.1 arc
    expect(apex - restY).toBeLessThan(1.3);
    w.dispose();
  });
});

// A world whose planets each have their own gravity: the walker reads it every
// frame, so walking onto a moon changes how hard it pulls without a reload.
describe('gravity read every frame (gravityNowMps2)', () => {
  /** Seconds a jump stays in the air: takes off, rises, lands. */
  function airTime(c: ReturnType<typeof createFirstPersonController>, input: ReturnType<typeof makeInput>): { seconds: number; apex: number } {
    const restY = c.feetPosition().y;
    input.jump = true;
    let apex = restY;
    let t = 0;
    let left = false;
    for (let i = 0; i < Math.round(10 / DT); i++) {
      c.tick(DT);
      t += DT;
      input.jump = false;
      const y = c.feetPosition().y;
      apex = Math.max(apex, y);
      if (y > restY + 0.05) left = true;
      if (left && y <= restY) break;
    }
    return { seconds: t, apex: apex - restY };
  }

  it('pulls at what it says now, and keeps the declared jump height', () => {
    const w = makeWorld();
    const input = makeInput();
    let now: number | undefined;
    const c = makeController(w, input, new Vector3(0, 0.02, 0), { gravityNowMps2: () => now });
    tickSeconds(c, 0.5);
    const earth = airTime(c, input);
    tickSeconds(c, 0.5);
    now = 1.62;
    const moon = airTime(c, input);
    // The same apex either way; under a sixth of the pull the arc lasts √6 ≈ 2.4 times as long.
    expect(moon.apex).toBeGreaterThan(earth.apex * 0.85);
    expect(moon.apex).toBeLessThan(earth.apex * 1.15);
    expect(moon.seconds / earth.seconds).toBeGreaterThan(2);
    expect(moon.seconds / earth.seconds).toBeLessThan(2.8);
    w.dispose();
  });

  it('falls back to the world’s own gravity when it says nothing, and clamps what it says', () => {
    const w = makeWorld();
    const input = makeInput();
    let now: number | undefined = 1e9;
    const c = makeController(w, input, new Vector3(0, 0.02, 0), { gravityMps2: 1.62, gravityNowMps2: () => now });
    tickSeconds(c, 0.5);
    const clamped = airTime(c, input);
    tickSeconds(c, 0.5);
    now = undefined;
    const world = airTime(c, input);
    // 40 m/s² at most against the world's 1.62: the world's own arc is √(40/1.62) ≈ 5 times as long.
    expect(world.seconds / clamped.seconds).toBeGreaterThan(4);
    w.dispose();
  });
});

// --- Indoor grounding -------------------------------------------------------
// Topmost-surface semantics would hoist any indoor player onto the ROOF.
// Ground selection is feet-relative: the highest
// walkable surface at-or-below feet (+ step allowance); a surface overhead
// is never ground unless the player is genuinely buried beneath everything.

describe('indoor grounding — a roof is not the floor', () => {
  function roomWorld(): World {
    const w = makeWorld(); // ground plane at y=0 (walkable + collidable)
    const roof = CreateBox('roof', { width: 40, depth: 40, height: 0.2 }, w.scene);
    roof.position = new Vector3(0, 3, 0); // ceiling slab over the whole floor
    roof.checkCollisions = true;
    roof.computeWorldMatrix(true);
    w.walkableSet.add(roof);
    return w;
  }

  it('a player between floor and ceiling settles on the FLOOR and stays there', () => {
    const w = roomWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 2);
    expect(c.feetPosition().y).toBeLessThan(0.5); // on the floor…
    expect(c.feetPosition().y).toBeGreaterThan(-0.5); // …not hoisted to y≈3.1
    expect(c.isGrounded()).toBe(true);
    w.dispose();
  });

  it('walking indoors keeps the player on the floor for the whole walk', () => {
    const w = roomWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.5);
    input.forward = 1;
    for (let i = 0; i < 240; i++) {
      c.tick(DT);
      expect(c.feetPosition().y, `tick ${i}`).toBeLessThan(0.5);
    }
    w.dispose();
  });

  it('jumping indoors returns to the floor, never the roof', () => {
    const w = roomWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.5);
    const restY = c.feetPosition().y;
    input.jump = true;
    tickSeconds(c, 2);
    expect(c.feetPosition().y).toBeCloseTo(restY, 1);
    w.dispose();
  });

  it('buried beneath the floor, emergence chooses the FLOOR above, not the roof', () => {
    const w = roomWorld();
    const input = makeInput();
    // Feet 5 m under the floor slab: the nearest surface ABOVE is the floor
    // (y=0); the roof (y≈3.1) must not win.
    const c = makeController(w, input, new Vector3(0, -5, 0));
    tickSeconds(c, 1);
    expect(c.feetPosition().y).toBeLessThan(0.5);
    expect(c.feetPosition().y).toBeGreaterThan(-0.5);
    w.dispose();
  });

  it('standing on an upper floor still grounds on the upper floor (bridge case)', () => {
    const w = roomWorld(); // roof slab top ≈ y=3.1 doubles as the upper floor
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 3.2, 0));
    tickSeconds(c, 1);
    expect(c.feetPosition().y).toBeGreaterThan(2.5); // stays up, no fall-through-select
    w.dispose();
  });
});

// --- Fly mode (§5.1 `fly`, noclip inspection) --------------------------------
// Toggleable free flight: camera-relative movement INCLUDING pitch, Space
// ascends / Shift descends, no gravity, no collision (through walls), and
// toggling back off restores normal walking physics.

describe('fly mode (§5.1 fly — noclip inspection)', () => {
  function walledWorld(): World {
    const w = makeWorld();
    const wall = CreateBox('wall', { width: 20, height: 10, depth: 0.5 }, w.scene);
    wall.position = new Vector3(0, 5, 3);
    wall.checkCollisions = true;
    wall.computeWorldMatrix(true);
    return w;
  }

  it('flies THROUGH a collidable wall (noclip)', () => {
    const w = walledWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.5);
    c.setFlyMode(true);
    input.forward = 1;
    tickSeconds(c, 2); // 2 s at fly speed — far past the wall at z=3
    expect(c.feetPosition().z).toBeGreaterThan(4);
    w.dispose();
  });

  it('flies as fast as the host says, read each frame (a planet scales it with height), and at the baseline without it', () => {
    const w = makeWorld();
    const input = makeInput();
    let speed = 100;
    const c = makeController(w, input, new Vector3(0, 0.02, 0), { flySpeedMps: () => speed });
    tickSeconds(c, 0.5);
    c.setFlyMode(true);
    input.forward = 1;
    tickSeconds(c, 1);
    expect(c.feetPosition().z).toBeGreaterThan(95);
    const z = c.feetPosition().z;
    speed = Number.NaN;
    tickSeconds(c, 1);
    // A speed that is not a number is the baseline's.
    expect(c.feetPosition().z - z).toBeCloseTo(FLY_SPEED_MPS, 0);
    w.dispose();
  });

  it('Space ascends and Shift descends; idle hover has NO gravity', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.5);
    c.setFlyMode(true);
    input.jumpHeldFlag = true; // Space = ascend in fly mode
    tickSeconds(c, 1);
    const up = c.feetPosition().y;
    expect(up).toBeGreaterThan(2);
    input.jumpHeldFlag = false;
    tickSeconds(c, 1); // hover: no gravity
    expect(c.feetPosition().y).toBeCloseTo(up, 3);
    input.descendFlag = true;
    tickSeconds(c, 0.5);
    expect(c.feetPosition().y).toBeLessThan(up - 1);
    w.dispose();
  });

  it('W follows the LOOK direction: pitched up, forward gains altitude', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.5);
    c.setFlyMode(true);
    c.setOrientation(0, -0.6); // look up (negative pitch = up in this rig)
    const y0 = c.feetPosition().y;
    input.forward = 1;
    tickSeconds(c, 1);
    expect(c.feetPosition().y).toBeGreaterThan(y0 + 1);
    w.dispose();
  });

  it('toggling fly OFF restores gravity and grounding', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.5);
    c.setFlyMode(true);
    input.jumpHeldFlag = true;
    tickSeconds(c, 1); // rise to altitude
    input.jumpHeldFlag = false;
    c.setFlyMode(false);
    expect(c.isFlyMode()).toBe(false);
    tickSeconds(c, 3); // falls and re-grounds on the floor
    expect(c.feetPosition().y).toBeLessThan(0.5);
    expect(c.isGrounded()).toBe(true);
    w.dispose();
  });

  it('while flying, a jump never fires (Space is ascend, not jump)', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.5);
    c.setFlyMode(true);
    input.jump = true; // an edge-press queued
    tickSeconds(c, 0.2);
    c.setFlyMode(false);
    tickSeconds(c, 1); // the stale press must not fire a jump on exit
    expect(c.feetPosition().y).toBeLessThan(0.5);
    w.dispose();
  });
});

// Look speed, a visitor setting from the menu: it scales the
// turn for mouse and stick alike, read live so a change needs no reload.
describe('look speed (#425 test 5)', () => {
  it('scales the turn, and a change applies on the next frame', () => {
    const w = makeWorld();
    const input = makeInput();
    let speed = 2;
    const c = makeController(w, input, new Vector3(0, 0.02, 0), { lookSpeed: () => speed });
    input.yawPx = 100;
    c.tick(DT);
    expect(c.yaw).toBeCloseTo(200 * LOOK_SENSITIVITY_RAD_PER_PX, 10);
    speed = 0.5;
    const before = c.yaw;
    input.yawPx = 100;
    c.tick(DT);
    expect(c.yaw - before).toBeCloseTo(50 * LOOK_SENSITIVITY_RAD_PER_PX, 10);
    w.dispose();
  });
});

describe('running', () => {
  it('walks twice as fast while run is held, and back to walking when it is let go', () => {
    const w = makeWorld();
    let running = false;
    const input = { ...makeInput(), runHeld: () => running };
    input.moveAxes = () => ({ forward: 1, strafe: 0 });
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.5);
    const distance = () => {
      const s = c.feetPosition();
      tickSeconds(c, 1);
      const e = c.feetPosition();
      return Math.hypot(e.x - s.x, e.z - s.z);
    };
    expect(distance()).toBeCloseTo(DEFAULT_WALK_SPEED_MPS, 1);
    running = true;
    expect(distance()).toBeCloseTo(DEFAULT_WALK_SPEED_MPS * RUN_SPEED_MULTIPLIER, 1);
    running = false;
    expect(distance()).toBeCloseTo(DEFAULT_WALK_SPEED_MPS, 1);
    w.dispose();
  });
});

describe('stepping up', () => {
  /** A walkable, collidable block of the given height, its near face 1 m ahead (+z). */
  const ledge = (w: World, height: number): void => {
    const box = CreateBox('ledge', { width: 4, depth: 4, height }, w.scene);
    box.position = new Vector3(0, height / 2, 3);
    // A material, as every drawn mesh has: without one the probe reads only the bounding box.
    box.material = new StandardMaterial('surface', w.scene);
    box.checkCollisions = true;
    box.computeWorldMatrix(true);
    w.walkableSet.add(box);
  };

  it('walks up a ledge lower than the step allowance without a jump, as a block game lets you', () => {
    const w = makeWorld();
    ledge(w, 0.3);
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.3);
    input.forward = 1;
    tickSeconds(c, 1.5);
    expect(c.feetPosition().z).toBeGreaterThan(2);
    expect(c.feetPosition().y).toBeCloseTo(0.3, 1);
    w.dispose();
  });

  it('walks up a ledge just under the step allowance', () => {
    const w = makeWorld();
    ledge(w, 0.45);
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.3);
    input.forward = 1;
    tickSeconds(c, 1.5);
    expect(c.feetPosition().z).toBeGreaterThan(2);
    expect(c.feetPosition().y).toBeCloseTo(0.45, 1);
    w.dispose();
  });

  for (const [label, run] of [['a ramp at 40 degrees, rising one metre over 1.19', 1.19], ['a ramp steeper than 45 degrees, rising one metre over 0.84', 0.84]] as const)
  it(`walks up ${label}`, () => {
    const w = makeWorld();
    // A slab tilted to rise a metre from the floor at z = 1 to z = 1 + run, then ground a metre up to z = 9.
    const angle = Math.atan2(1, run);
    const ramp = CreateBox('ramp', { width: 4, height: 0.2, depth: Math.hypot(1, run) }, w.scene);
    ramp.material = new StandardMaterial('surface', w.scene);
    const placeRamp = (sign: number) => {
      ramp.rotation.x = sign * angle;
      // The slab's top face is centred half way up the slope; its centre lies 0.1 below that, along the face's normal.
      const n = new Vector3(0, Math.cos(angle), -Math.sign(sign) * Math.sin(angle) * -1);
      ramp.position = new Vector3(0, 0.5, 1 + run / 2).subtract(n.scale(0.1));
      ramp.computeWorldMatrix(true);
    };
    placeRamp(-1);
    if (Math.abs((probeWalkableSurfaceY(() => [ramp], 0, 1 + run / 2) ?? 99) - 0.5) > 0.05) placeRamp(1);
    expect(probeWalkableSurfaceY(() => [ramp], 0, 1 + run / 2)).toBeCloseTo(0.5, 1);
    expect(probeWalkableSurfaceY(() => [ramp], 0, 1 + run * 0.9)).toBeCloseTo(0.9, 1);
    ramp.checkCollisions = true;
    w.walkableSet.add(ramp);
    const plateau = CreateBox('plateau', { width: 4, height: 1, depth: 8 - run }, w.scene);
    plateau.material = new StandardMaterial('surface', w.scene);
    plateau.position = new Vector3(0, 0.5, 1 + run + (8 - run) / 2);
    plateau.checkCollisions = true;
    plateau.computeWorldMatrix(true);
    w.walkableSet.add(plateau);
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.3);
    input.forward = 1;
    tickSeconds(c, 2);
    expect(c.feetPosition().z).toBeGreaterThan(2.5);
    expect(c.feetPosition().y).toBeCloseTo(1, 1);
    w.dispose();
  });

  it('is still stopped by one higher than the allowance', () => {
    const w = makeWorld();
    ledge(w, 0.8);
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0.02, 0));
    tickSeconds(c, 0.3);
    input.forward = 1;
    tickSeconds(c, 1.5);
    expect(c.feetPosition().z).toBeLessThan(1);
    expect(c.feetPosition().y).toBeLessThan(0.1);
    w.dispose();
  });
});

describe('standing on a slope', () => {
  it('walks down a twisted ramp, not held fast by its own rounded bottom dipping into the slope behind it', () => {
    // One triangle of a part-block ramp, from a real chunk where the walker stuck: about 28°, falling toward −z.
    const w = makeWorld({ withGround: false });
    const ramp = new Mesh('ramp', w.scene);
    const vd = new VertexData();
    vd.positions = [-0.34, 0.21, 0.51, -0.3, -0.29, -0.41, 0.62, -0.04, -0.33];
    vd.indices = [0, 1, 2];
    vd.applyToMesh(ramp);
    ramp.material = new StandardMaterial('ground', w.scene);
    ramp.checkCollisions = true;
    ramp.computeWorldMatrix(true);
    w.walkableSet.add(ramp);
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0, 0));
    tickSeconds(c, 0.1);
    const start = c.feetPosition();
    input.forward = -1;
    tickSeconds(c, 1 / 3);
    const end = c.feetPosition();
    expect(Math.hypot(end.x - start.x, end.z - start.z)).toBeGreaterThan(0.8);
    w.dispose();
  });

  it('still stands exactly on flat ground', () => {
    const w = makeWorld();
    const c = makeController(w, makeInput(), new Vector3(0, 0.3, 0));
    tickSeconds(c, 1);
    expect(c.feetPosition().y).toBe(0);
    w.dispose();
  });
});

describe('seated (a vehicle carries the visitor)', () => {
  it('holds the feet where the seat says, turns with it, ignores walking and gravity, and keeps looking free', () => {
    const w = makeWorld();
    const input = makeInput();
    const c = makeController(w, input, new Vector3(0, 0, 0));
    tickSeconds(c, 0.3);
    let feet = new Vector3(5, 3, 2);
    let turn = 0.1;
    c.setSeat(() => ({ feet, turnRad: turn }));
    input.forward = 1;
    const yaw0 = c.yaw;
    c.tick(DT);
    expect(c.feetPosition().equalsWithEpsilon(feet, 1e-6)).toBe(true);
    expect(c.yaw).toBeCloseTo(yaw0 + 0.1, 6);
    turn = 0;
    feet = new Vector3(6, 3, 2);
    tickSeconds(c, 1);
    expect(c.feetPosition().equalsWithEpsilon(feet, 1e-6)).toBe(true); // no walking, no falling
    input.yawPx = 100;
    c.tick(DT);
    expect(c.yaw).not.toBeCloseTo(yaw0 + 0.1, 3); // looking about still works
    c.setSeat(null);
    tickSeconds(c, 1);
    expect(c.feetPosition().y).toBeLessThan(1); // back to walking: it falls to the ground
    w.dispose();
  });
});
