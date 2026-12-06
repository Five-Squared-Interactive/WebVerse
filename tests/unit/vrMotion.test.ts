// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tier: VR joystick translation goes THROUGH the SAME
// firstPersonController grounding/collision as desktop (moveFeetWithCollisions
// shares the internal applyMotion with tick — NOT a second physics path).
// Runs on a real Babylon scene under NullEngine
// (computeWorldMatrix(true) — no render loop refreshes matrices for you).
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import {
  computeHorizontalMove,
  createFirstPersonController,
  DEFAULT_WALK_SPEED_MPS,
  type WalkableSource,
} from '../../src/controller/firstPersonController';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

const DT = 1 / 60;

function makeInput(): LocomotionInputSource & { forward: number; strafe: number } {
  return {
    forward: 0,
    strafe: 0,
    moveAxes() {
      return { forward: this.forward, strafe: this.strafe };
    },
    consumeLookDelta() {
      return { yawPx: 0, pitchPx: 0 };
    },
  };
}

interface World {
  scene: Scene;
  camera: FreeCamera;
  walkableSet: Set<AbstractMesh>;
  walkables: WalkableSource;
  dispose(): void;
}

function makeWorld(withWall = false): World {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.collisionsEnabled = true;
  const camera = new FreeCamera('camera', new Vector3(0, 0, 0), scene);
  const walkableSet = new Set<AbstractMesh>();
  const ground = CreateGround('ground', { width: 60, height: 60 }, scene);
  ground.checkCollisions = true;
  ground.computeWorldMatrix(true);
  walkableSet.add(ground);
  if (withWall) {
    // A wall at z = +2 blocking forward (+Z) travel.
    const wall = CreateBox('wall', { width: 20, height: 6, depth: 0.5 }, scene);
    wall.position.set(0, 3, 2);
    wall.checkCollisions = true;
    wall.computeWorldMatrix(true);
  }
  return {
    scene,
    camera,
    walkableSet,
    walkables: () => [...walkableSet],
    dispose: () => engine.dispose(),
  };
}

function settle(c: { moveFeetWithCollisions(x: number, z: number, dt: number): Vector3 }): void {
  for (let i = 0; i < 30; i++) c.moveFeetWithCollisions(0, 0, DT);
}

describe('moveFeetWithCollisions — the VR translation seam (Story 5.2, AC2)', () => {
  it('translates the feet through moveWithCollisions + grounding (walks + stays grounded)', () => {
    const w = makeWorld();
    const c = createFirstPersonController(w.scene, w.camera, makeInput(), new Vector3(0, 0.02, 0), w.walkables);
    settle(c);
    expect(c.hasEverGrounded()).toBe(true);
    const start = c.feetPosition();
    // One second of forward world-space translation at the desktop step.
    for (let i = 0; i < 60; i++) {
      const move = computeHorizontalMove(1, 0, 0, DEFAULT_WALK_SPEED_MPS, DT);
      c.moveFeetWithCollisions(move.x, move.z, DT);
    }
    const end = c.feetPosition();
    // Moved ~3 m in +Z (default walk speed), stayed on the ground (y ~ 0).
    expect(end.z - start.z).toBeGreaterThan(2.5);
    expect(Math.abs(end.y)).toBeLessThan(0.2);
    w.dispose();
  });

  it('a wall BLOCKS VR movement identically to desktop tick (SAME collision path)', () => {
    // Desktop: drive tick INTO the wall.
    const wa = makeWorld(true);
    const input = makeInput();
    const desktop = createFirstPersonController(wa.scene, wa.camera, input, new Vector3(0, 0.02, 0), wa.walkables);
    for (let i = 0; i < 30; i++) desktop.tick(DT);
    input.forward = 1; // walk forward (+Z) into the wall
    for (let i = 0; i < 120; i++) desktop.tick(DT);
    const desktopZ = desktop.feetPosition().z;

    // VR: drive moveFeetWithCollisions with the SAME world-space forward intent.
    const wb = makeWorld(true);
    const vr = createFirstPersonController(wb.scene, wb.camera, makeInput(), new Vector3(0, 0.02, 0), wb.walkables);
    settle(vr);
    for (let i = 0; i < 120; i++) {
      const move = computeHorizontalMove(1, 0, 0, DEFAULT_WALK_SPEED_MPS, DT);
      vr.moveFeetWithCollisions(move.x, move.z, DT);
    }
    const vrZ = vr.feetPosition().z;

    // Both are stopped by the wall (well short of z=2, the wall face ~1.45 with
    // the 0.3 m capsule radius) and land at the SAME blocked position — proof the
    // VR path is the SAME grounding/collision path, not a second physics.
    expect(desktopZ).toBeLessThan(1.9);
    expect(vrZ).toBeLessThan(1.9);
    expect(vrZ).toBeCloseTo(desktopZ, 1);
    wa.dispose();
    wb.dispose();
  });

  it('falls off a ledge under gravity (grounding rules apply to the VR path)', () => {
    // No ground at all → after everGrounded, an empty column is a real ledge.
    const engine = new NullEngine();
    const scene = new Scene(engine);
    scene.collisionsEnabled = true;
    const camera = new FreeCamera('camera', new Vector3(0, 0, 0), scene);
    const ground = CreateGround('g', { width: 4, height: 4 }, scene);
    ground.checkCollisions = true;
    ground.computeWorldMatrix(true);
    const walkables: WalkableSource = () => [ground];
    const c = createFirstPersonController(scene, camera, makeInput(), new Vector3(0, 0.02, 0), walkables);
    for (let i = 0; i < 30; i++) c.moveFeetWithCollisions(0, 0, DT); // ground on the small pad
    expect(c.hasEverGrounded()).toBe(true);
    const yBefore = c.feetPosition().y;
    // Step far off the pad in +X (world), then keep ticking → gravity pulls down.
    for (let i = 0; i < 60; i++) c.moveFeetWithCollisions(0.2, 0, DT);
    expect(c.feetPosition().y).toBeLessThan(yBefore - 1);
    engine.dispose();
  });

  it('non-finite deltas are a no-op (NaN never defeats bounds/probe math)', () => {
    const w = makeWorld();
    const c = createFirstPersonController(w.scene, w.camera, makeInput(), new Vector3(0, 0.02, 0), w.walkables);
    settle(c);
    const before = c.feetPosition();
    const after = c.moveFeetWithCollisions(Number.NaN, 0, DT);
    expect(after.x).toBeCloseTo(before.x, 10);
    expect(after.z).toBeCloseTo(before.z, 10);
    w.dispose();
  });
});
