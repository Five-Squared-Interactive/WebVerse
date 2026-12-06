// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Swimming (`specs/veml/profiles/water.md`, What water does): a visitor
 * whose feet are below a surface and not in a blocker swims — three axes,
 * slower than walking, a gentle rise when idle, a stroke upward on the jump
 * input, out onto ground within the step height, never below the bed.
 *
 * The water itself is a query the controller is handed; this file drives it
 * with a scripted one so the rules are tested apart from the scene's water.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import {
  createFirstPersonController,
  DEFAULT_WALK_SPEED_MPS,
  EYE_HEIGHT_M,
  SWIM_BOB_M,
  SWIM_DIVE_DROP_M,
  SWIM_FLOAT_DEPTH_M,
  SWIM_SPEED_MPS,
  type WaterQuery,
} from '../../src/controller/firstPersonController';
import { STEP_UP_ALLOWANCE_M } from '../../src/controller/groundProbe';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

const DT = 1 / 60;

interface ScriptedInput extends LocomotionInputSource {
  forward: number;
  strafe: number;
  jump: boolean;
  jumpHeldFlag: boolean;
  descendFlag: boolean;
}

function makeInput(): ScriptedInput {
  const input: ScriptedInput = {
    forward: 0,
    strafe: 0,
    jump: false,
    jumpHeldFlag: false,
    descendFlag: false,
    moveAxes: () => ({ forward: input.forward, strafe: input.strafe }),
    consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }),
    consumeJump: () => {
      const j = input.jump;
      input.jump = false;
      return j;
    },
    jumpHeld: () => input.jumpHeldFlag,
    descendHeld: () => input.descendFlag,
  };
  return input;
}

/** A lake: water from y=0 down to y=-6 over x,z in ±20; a bed (floor) and a shore (dock) are optional. */
function lake(options: { bedY?: number | null; blockerAt?: { x: number; z: number; half: number } } = {}) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.collisionsEnabled = true;
  const walkables: AbstractMesh[] = [];
  if (options.bedY !== null && options.bedY !== undefined) {
    const bed = CreateGround('bed', { width: 60, height: 60 }, scene);
    bed.position.y = options.bedY;
    bed.checkCollisions = true;
    bed.computeWorldMatrix(true);
    walkables.push(bed);
  }
  const bedY = options.bedY ?? null;
  const water: WaterQuery = (feet) => {
    if (Math.abs(feet.x) > 20 || Math.abs(feet.z) > 20) return null;
    if (feet.y >= 0 || feet.y < -6) return null;
    const b = options.blockerAt;
    if (b && Math.abs(feet.x - b.x) <= b.half && Math.abs(feet.z - b.z) <= b.half) return null;
    return { surfaceY: 0, bedY };
  };
  const camera = new FreeCamera('cam', new Vector3(0, 1.75, 0), scene);
  const make = (feet: Vector3) =>
    createFirstPersonController(scene, camera, input, feet, () => walkables, { waterQuery: water });
  const input = makeInput();
  return { scene, camera, walkables, input, make, dispose: () => engine.dispose() };
}

function run(c: { tick(dt: number): void }, ticks: number): void {
  for (let i = 0; i < ticks; i += 1) c.tick(DT);
}

describe('swimming', () => {
  it('feet below the surface and outside blockers: the visitor swims — no fall, a gentle rise toward the float depth when idle', () => {
    const w = lake({ bedY: null });
    const c = w.make(new Vector3(0, -4, 0));
    run(c, 1);
    expect(c.isSwimming()).toBe(true);
    const y1 = c.feetPosition().y;
    run(c, 60);
    const y2 = c.feetPosition().y;
    expect(y2).toBeGreaterThan(y1); // rising, not falling
    expect(y2 - y1).toBeLessThan(1.5); // gently: well under a metre a second
    run(c, 600);
    expect(c.feetPosition().y).toBeCloseTo(-SWIM_FLOAT_DEPTH_M, 2); // settles at the float depth
    expect(c.isSwimming()).toBe(true);
    w.dispose();
  });

  it('bobs the view gently while floating still at the surface, the body staying put, and not while diving', () => {
    const w = lake({ bedY: null });
    const c = w.make(new Vector3(0, -SWIM_FLOAT_DEPTH_M, 0));
    run(c, 300);
    const eyes: number[] = [];
    const feet: number[] = [];
    for (let i = 0; i < 240; i += 1) {
      c.tick(DT);
      eyes.push(w.camera.position.y);
      feet.push(c.feetPosition().y);
    }
    const range = (a: number[]) => Math.max(...a) - Math.min(...a);
    expect(range(eyes)).toBeGreaterThan(1.5 * SWIM_BOB_M);
    expect(range(eyes)).toBeLessThan(2.1 * SWIM_BOB_M);
    expect(range(feet)).toBeLessThan(1e-3);
    // The eye rides above the water all the while.
    expect(Math.min(...eyes)).toBeGreaterThan(0);
    // Diving, the view follows the body again, with no swell: the body ducked into the dive.
    w.input.descendFlag = true;
    run(c, 180);
    expect(Math.abs(w.camera.position.y - c.feetPosition().y - (EYE_HEIGHT_M - SWIM_DIVE_DROP_M))).toBeLessThan(0.005);
    w.dispose();
  });

  it('moves on three axes at the swim speed, which is slower than walking', () => {
    expect(SWIM_SPEED_MPS).toBeLessThan(DEFAULT_WALK_SPEED_MPS);
    const w = lake({ bedY: null });
    const c = w.make(new Vector3(0, -3, 0));
    w.input.forward = 1;
    run(c, 60);
    const after = c.feetPosition();
    expect(after.z).toBeCloseTo(SWIM_SPEED_MPS, 1); // one second forward at swim speed, not walk speed
    w.input.forward = 0;
    w.input.descendFlag = true;
    const before = c.feetPosition().y;
    run(c, 30);
    expect(c.feetPosition().y).toBeLessThan(before - 0.5); // down on demand
    w.input.descendFlag = false;
    w.dispose();
  });

  it('the jump input at the surface is a stroke upward, not a jump: holding it lifts the visitor but never above the surface', () => {
    const w = lake({ bedY: null });
    const c = w.make(new Vector3(0, -3, 0));
    w.input.jumpHeldFlag = true;
    run(c, 300);
    expect(c.feetPosition().y).toBeLessThanOrEqual(0 + 1e-6);
    expect(c.feetPosition().y).toBeGreaterThan(-0.2);
    expect(c.isSwimming()).toBe(true); // still in the water, not launched out of it
    w.dispose();
  });

  it('holding descend takes the view under water smoothly, and keeps it there; letting go floats it back up gently', () => {
    // Water two metres deep: standing on the bed, the eye would be just under the surface, where the swell crosses it.
    const w = lake({ bedY: -2 });
    const c = w.make(new Vector3(0, -SWIM_FLOAT_DEPTH_M, 0));
    run(c, 120);
    expect(w.camera.position.y).toBeGreaterThan(0.3);
    const eyes: number[] = [];
    w.input.descendFlag = true;
    for (let i = 0; i < 180; i += 1) {
      c.tick(DT);
      eyes.push(w.camera.position.y);
    }
    // Under, and well under, by the end of three seconds, and staying under once it got there.
    expect(eyes.at(-1)!).toBeLessThan(-0.6);
    const firstUnder = eyes.findIndex((y) => y < -0.3);
    expect(firstUnder).toBeGreaterThan(0);
    expect(Math.max(...eyes.slice(firstUnder))).toBeLessThan(-0.3);
    // Smoothly: no step of the view between two frames of more than its swim speed and its ducking together.
    const steps = eyes.slice(1).map((y, i) => Math.abs(y - eyes[i]!));
    expect(Math.max(...steps)).toBeLessThan(0.06);
    w.input.descendFlag = false;
    const up: number[] = [];
    for (let i = 0; i < 600; i += 1) {
      c.tick(DT);
      up.push(w.camera.position.y);
    }
    expect(up.at(-1)!).toBeGreaterThan(0.3);
    expect(Math.max(...up.slice(1).map((y, i) => Math.abs(y - up[i]!)))).toBeLessThan(0.04);
    w.dispose();
  });

  it('is held above the bed: descending stops at the walkable floor under the body', () => {
    const w = lake({ bedY: -3 });
    const c = w.make(new Vector3(0, -1, 0));
    w.input.descendFlag = true;
    run(c, 300);
    expect(c.feetPosition().y).toBeCloseTo(-3, 1);
    expect(c.isSwimming()).toBe(true);
    w.dispose();
  });

  it('inside a blocker the visitor stands on the ground as if there were no water', () => {
    const w = lake({ bedY: -3, blockerAt: { x: 10, z: 0, half: 3 } });
    const c = w.make(new Vector3(10, -1, 0));
    run(c, 120);
    expect(c.isSwimming()).toBe(false);
    expect(c.feetPosition().y).toBeCloseTo(-3, 1); // fell to the floor: dry
    w.dispose();
  });

  it('leaves the water onto solid ground no higher than the step height above the surface', () => {
    const w = lake({ bedY: -6 });
    const dock = CreateBox('dock', { width: 10, height: 1, depth: 10 }, w.scene);
    // Top at +0.3: within the step allowance above the surface.
    dock.position.set(10, 0.3 - 0.5, 0);
    dock.checkCollisions = true;
    dock.computeWorldMatrix(true);
    w.walkables.push(dock);
    const c = w.make(new Vector3(4, -0.5, 0));
    w.input.strafe = 1; // +x toward the dock
    w.input.jumpHeldFlag = true; // stroke up to the surface while swimming toward it
    run(c, 150);
    expect(c.feetPosition().x).toBeGreaterThan(5);
    expect(c.isSwimming()).toBe(false); // out of the water
    // Let go: on land a held jump is a jump, so release it and settle.
    w.input.strafe = 0;
    w.input.jumpHeldFlag = false;
    run(c, 150);
    expect(c.isSwimming()).toBe(false);
    expect(c.feetPosition().y).toBeCloseTo(0.3, 1); // standing on the dock
    expect(0.3).toBeLessThan(STEP_UP_ALLOWANCE_M);
    w.dispose();
  });

  it('without a water query, or outside every body, nothing changes: the visitor falls under gravity as before', () => {
    const w = lake({ bedY: -3 });
    const c = w.make(new Vector3(30, 2, 0)); // outside the lake in x
    run(c, 120);
    expect(c.isSwimming()).toBe(false);
    expect(c.feetPosition().y).toBeCloseTo(-3, 1);
    w.dispose();
  });
});
