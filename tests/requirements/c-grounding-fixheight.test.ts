// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Requirements tier — grounding, keyed to conformance clauses C.1–C.5.
//
// Registered deviations from the previous runtime are EXPECTED behavior,
// asserted as such here, never failures:
//   C.4 row 1: hold-until-first-grounded + probe snap replaces the doubling
//              raise-loop (web streaming load window).
//   C.2 row 2: landing on the relocate tick replaces post-relocate free fall.
//   C.4/C.5 row 3: ground raycasts accept only designated-walkable meshes.
//   C.5 row 4: rest detection via blocked descent, not a 0.25 m feet ray.
//
// (Header uses // comments: Vite 8/rolldown terminates /** */ blocks on
// clause-id patterns like A.*/C.*.)
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import {
  createFirstPersonController,
  MAX_HEIGHT_Y,
  MIN_HEIGHT_Y,
  PROBE_SPAN_M,
  PROBE_TOP_Y,
} from '../../src/controller/firstPersonController';
import { probeWalkableSurfaceY } from '../../src/controller/groundProbe';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

const DT = 1 / 60;

const idleInput: LocomotionInputSource = {
  moveAxes: () => ({ forward: 0, strafe: 0 }),
  consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }),
};

interface World {
  scene: Scene;
  camera: FreeCamera;
  walkableSet: Set<AbstractMesh>;
  dispose(): void;
}

function makeWorld(): World {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.collisionsEnabled = true;
  const camera = new FreeCamera('camera', new Vector3(0, 0, 0), scene);
  return { scene, camera, walkableSet: new Set(), dispose: () => engine.dispose() };
}

function makeController(w: World, spawnFeet: Vector3) {
  return createFirstPersonController(w.scene, w.camera, idleInput, spawnFeet, () => [
    ...w.walkableSet,
  ]);
}

function addGround(w: World, y = 0): AbstractMesh {
  const ground = CreateGround('ground', { width: 40, height: 40 }, w.scene);
  ground.position.y = y;
  ground.checkCollisions = true;
  ground.computeWorldMatrix(true);
  w.walkableSet.add(ground);
  return ground;
}

function addColumn(w: World, topY: number): AbstractMesh {
  const column = CreateBox('column', { width: 2, depth: 2, height: topY }, w.scene);
  column.position = new Vector3(0, topY / 2, 0);
  column.checkCollisions = true;
  column.computeWorldMatrix(true);
  w.walkableSet.add(column);
  return column;
}

/** Ground the player (latch everGrounded), then optionally empty the world. */
function groundedController(w: World, feetY: number) {
  const c = makeController(w, new Vector3(0, feetY + 0.02, 0));
  for (let i = 0; i < 30; i++) c.tick(DT);
  expect(c.hasEverGrounded()).toBe(true);
  return c;
}

function emptyTheWorld(w: World): void {
  for (const m of w.walkableSet) m.checkCollisions = false;
  w.walkableSet.clear();
}

describe('C.2 — minHeight −8192; below-min relocates to maxHeight − 1', () => {
  it('C.2: the bound is −8192 and the relocate target is exactly maxHeight − 1, x/z preserved', () => {
    expect(MIN_HEIGHT_Y).toBe(-8192);
    const w = makeWorld();
    addGround(w);
    const c = groundedController(w, 0);
    emptyTheWorld(w); // empty column: the exact target is observable
    c.teleportFeet(new Vector3(11, MIN_HEIGHT_Y - 5, -13));
    c.tick(DT);
    expect(c.feetPosition().y).toBe(MAX_HEIGHT_Y - 1);
    expect(c.feetPosition().x).toBeCloseTo(11, 6);
    expect(c.feetPosition().z).toBeCloseTo(-13, 6);
    w.dispose();
  });

  it('C.2 deviation (register row 2): re-entry LANDS on the column geometry on the relocate tick', () => {
    const w = makeWorld();
    addColumn(w, 50);
    const c = groundedController(w, 50);
    c.teleportFeet(new Vector3(0, MIN_HEIGHT_Y - 5, 0));
    c.tick(DT);
    // Lands NOW (registered deviation); a plain free fall from 8191 would
    // reach this same terminal state only after minutes.
    expect(c.feetPosition().y).toBeCloseTo(50, 3);
    w.dispose();
  });

  it('C.2/C.3: an empty column never lands and never escapes the bounds — bounded fall forever', () => {
    const w = makeWorld();
    addGround(w);
    const c = groundedController(w, 0);
    emptyTheWorld(w);
    c.teleportFeet(new Vector3(0, MIN_HEIGHT_Y - 5, 0));
    for (let i = 0; i < 240; i++) {
      c.tick(DT);
      const y = c.feetPosition().y;
      expect(y).toBeGreaterThanOrEqual(MIN_HEIGHT_Y - 6); // one tick of fall past the bound at most
      expect(y).toBeLessThanOrEqual(MAX_HEIGHT_Y - 1);
    }
    expect(c.hasEverGrounded()).toBe(true); // still latched — falling, not holding
    expect(c.isHolding()).toBe(false);
    w.dispose();
  });
});

describe('C.3 — maxHeight +8192; above-max relocates to minHeight + 1', () => {
  it('C.3: the bound is +8192 and the relocate target is exactly minHeight + 1, x/z preserved', () => {
    expect(MAX_HEIGHT_Y).toBe(8192);
    const w = makeWorld();
    addGround(w);
    const c = groundedController(w, 0);
    emptyTheWorld(w);
    c.teleportFeet(new Vector3(-7, MAX_HEIGHT_Y + 5, 9));
    c.tick(DT);
    expect(c.feetPosition().y).toBe(MIN_HEIGHT_Y + 1);
    expect(c.feetPosition().x).toBeCloseTo(-7, 6);
    expect(c.feetPosition().z).toBeCloseTo(9, 6);
    w.dispose();
  });

  it('C.3 + C.4 deviation (register rows 1–2): bottom re-entry is buried and snaps up onto the column', () => {
    const w = makeWorld();
    addColumn(w, 50);
    const c = groundedController(w, 50);
    c.teleportFeet(new Vector3(0, MAX_HEIGHT_Y + 5, 0));
    c.tick(DT);
    // A doubling raise-loop from −8191 (2,4,…,1024 then 2048/tick
    // saturated — the C.4 note) takes many ticks; the relocate-tick landing
    // reaches the identical terminal state (standing on the column) in one
    // tick.
    expect(c.feetPosition().y).toBeCloseTo(50, 3);
    w.dispose();
  });
});

describe('C.4 — no ground below (deviation register row 1: hold/snap replaces the raise-loop)', () => {
  it('C.4 deviation: before first contact, an empty walkable column HOLDS height exactly (streaming floor)', () => {
    const w = makeWorld();
    const c = makeController(w, new Vector3(0, 6, 0));
    for (let i = 0; i < 120; i++) c.tick(DT);
    expect(c.feetPosition().y).toBe(6);
    expect(c.isHolding()).toBe(true);
    expect(c.hasEverGrounded()).toBe(false);
    w.dispose();
  });

  it('C.4 deviation: when the floor streams in, the hold releases and the player grounds on it', () => {
    const w = makeWorld();
    const c = makeController(w, new Vector3(0, 6, 0));
    for (let i = 0; i < 60; i++) c.tick(DT);
    addGround(w);
    for (let i = 0; i < 180; i++) c.tick(DT);
    expect(c.hasEverGrounded()).toBe(true);
    expect(Math.abs(c.feetPosition().y)).toBeLessThan(0.1);
    w.dispose();
  });

  it('C.4/C.5 deviation (register row 3): only DESIGNATED meshes are ever ground — a pickable, collidable backdrop is invisible to the probe', () => {
    const w = makeWorld();
    // The backdrop/sky bug class: a real mesh right in the column, pickable
    // AND collidable — everything except designated.
    const backdrop = CreateGround('backdrop', { width: 60, height: 60 }, w.scene);
    backdrop.position.y = 3;
    backdrop.isPickable = true;
    backdrop.checkCollisions = true;
    backdrop.computeWorldMatrix(true);

    expect(probeWalkableSurfaceY(() => [...w.walkableSet], 0, 0)).toBeNull();

    const c = makeController(w, new Vector3(0, 6, 0));
    for (let i = 0; i < 120; i++) c.tick(DT);
    // Still holding at spawn height: the backdrop below was never accepted.
    expect(c.feetPosition().y).toBe(6);
    expect(c.isHolding()).toBe(true);
    w.dispose();
  });

  it('C.4 probe contract: casts from maxHeight + 100 down the FULL vertical span (AC 2)', () => {
    expect(PROBE_TOP_Y).toBe(MAX_HEIGHT_Y + 100);
    expect(PROBE_SPAN_M).toBe(PROBE_TOP_Y - MIN_HEIGHT_Y);
    // Behavior, not just constants: geometry near both extremes is found.
    const w = makeWorld();
    const high = CreateBox('high', { size: 20 }, w.scene);
    high.position.y = 8000 - 10; // top at 8000
    high.computeWorldMatrix(true);
    w.walkableSet.add(high);
    expect(probeWalkableSurfaceY(() => [...w.walkableSet], 0, 0)).toBeCloseTo(8000, 3);
    w.walkableSet.clear();
    const low = CreateBox('low', { size: 20 }, w.scene);
    low.position.y = -8000 - 10; // top at −8000
    low.computeWorldMatrix(true);
    w.walkableSet.add(low);
    expect(probeWalkableSurfaceY(() => [...w.walkableSet], 0, 0)).toBeCloseTo(-8000, 3);
    w.dispose();
  });
});

describe('C.5 — surface rest (deviation register row 4: blocked descent, not a 0.25 m feet ray)', () => {
  it('C.5: a falling player on a walkable surface comes to rest and stays at rest', () => {
    const w = makeWorld();
    addGround(w);
    const c = makeController(w, new Vector3(0, 3, 0));
    for (let i = 0; i < 120; i++) c.tick(DT);
    expect(c.hasEverGrounded()).toBe(true);
    const y0 = c.feetPosition().y;
    expect(Math.abs(y0)).toBeLessThan(0.1);
    // One more second: no sinking, no bouncing, no probe-launch.
    for (let i = 0; i < 60; i++) c.tick(DT);
    expect(Math.abs(c.feetPosition().y - y0)).toBeLessThan(0.01);
    w.dispose();
  });
});

describe('C.1 — correction order: fixHeight runs after movement, within the same tick', () => {
  it('C.1: a single tick both moves (gravity) and corrects (relocate) — no correction-less frames', () => {
    const w = makeWorld();
    addGround(w);
    const c = groundedController(w, 0);
    emptyTheWorld(w);
    // Teleport JUST above the min bound: the tick's own movement crosses it,
    // and the SAME tick's correction must relocate — the player is never
    // left below minHeight at a tick boundary.
    c.teleportFeet(new Vector3(0, MIN_HEIGHT_Y + 0.0005, 0));
    c.tick(DT);
    expect(c.feetPosition().y).toBe(MAX_HEIGHT_Y - 1);
    w.dispose();
  });
});
