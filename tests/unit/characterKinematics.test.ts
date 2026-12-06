// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The shared grounded-kinematic-step helper (KINEMATIC degrade) over a
// real NullEngine scene with a floor + a wall. Proves the character reuses the SAME
// collision/grounding PRIMITIVES the player uses (`moveWithCollisions` +
// `groundProbe.probeWalkableSurfaceY`): a fall lands on the floor (not through), a
// horizontal step into a wall STOPS, the ground probe excludes the character's own
// mesh, and gravity integrates.
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { WalkableSource } from '../../src/controller/groundProbe';
import {
  moveCharacter,
  stepCharacterGravity,
  isOnSurface,
  characterCollider,
  SURFACE_PROBE_M,
  type CharacterKinematicState,
} from '../../src/controller/characterKinematics';

let engine: NullEngine;
let scene: Scene;
let floor: AbstractMesh;
let wall: AbstractMesh;

beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  scene.collisionsEnabled = true;
  // Floor slab: top at y=0 (width/depth 40, height 2 centred at y=-1).
  floor = CreateBox('floor', { width: 40, height: 2, depth: 40 }, scene);
  floor.position.set(0, -1, 0);
  floor.checkCollisions = true;
  floor.computeWorldMatrix(true);
  // Wall at x=5, spanning z, tall.
  wall = CreateBox('wall', { width: 1, height: 10, depth: 40 }, scene);
  wall.position.set(5, 5, 0);
  wall.checkCollisions = true;
  wall.computeWorldMatrix(true);
});

afterEach(() => {
  scene.dispose();
  engine.dispose();
});

/** A capsule-like character collider (1×2×1 box, ellipsoid half-height 1 → bottom = y−1). */
function makeCharacter(x: number, y: number, z: number): AbstractMesh {
  const c = CreateBox('char', { width: 1, height: 2, depth: 1 }, scene);
  c.position.set(x, y, z);
  c.ellipsoid = new Vector3(0.5, 1, 0.5);
  c.checkCollisions = true;
  c.computeWorldMatrix(true);
  return c;
}

describe('character kinematics — the shared grounded step (Story 9.6)', () => {
  it('falls under gravity and LANDS on the floor (cannot fall through)', () => {
    const char = makeCharacter(0, 6, 0);
    const walkables: WalkableSource = () => [floor];
    const state: CharacterKinematicState = { verticalVelocityMps: 0, grounded: false };
    // ~1.2 s of 16 ms frames.
    for (let i = 0; i < 75; i++) stepCharacterGravity(char, characterCollider(char), walkables, 0.016, state);
    char.computeWorldMatrix(true);
    const bottom = char.getBoundingInfo().boundingBox.minimumWorld.y;
    // Rests with its bottom on the floor top (y≈0), NOT below it.
    expect(bottom).toBeGreaterThan(-SURFACE_PROBE_M);
    expect(bottom).toBeLessThan(0.1);
    expect(state.grounded).toBe(true);
  });

  it('a horizontal Move into a wall STOPS (the SAME collision as the player)', () => {
    const char = makeCharacter(0, 0.5, 0); // bottom ~ -0.5, resting near floor
    const walkables: WalkableSource = () => [floor];
    const state: CharacterKinematicState = { verticalVelocityMps: 0, grounded: true };
    // Walk toward the wall at x=5 (its near face ~x=4.5) in 0.5 m steps.
    for (let i = 0; i < 30; i++) {
      moveCharacter(char, characterCollider(char), walkables, 0.5, 0, 0, true, state);
    }
    char.computeWorldMatrix(true);
    // Blocked well short of the wall centre (x=5); the ellipsoid radius 0.5 + wall
    // half-width 0.5 → stops around x≈4.
    expect(char.position.x).toBeLessThan(4.5);
    expect(char.position.x).toBeGreaterThan(2);
  });

  it('a grounded Move stays glued to the floor (does not sink / float)', () => {
    const char = makeCharacter(0, 3, 0); // start above; a first move+snap glues it
    const walkables: WalkableSource = () => [floor];
    const state: CharacterKinematicState = { verticalVelocityMps: 0, grounded: false };
    // Move it near the floor first via gravity, then a horizontal walk.
    for (let i = 0; i < 60; i++) stepCharacterGravity(char, characterCollider(char), walkables, 0.016, state);
    for (let i = 0; i < 10; i++) moveCharacter(char, characterCollider(char), walkables, 0, 0, 0.5, true, state);
    char.computeWorldMatrix(true);
    const bottom = char.getBoundingInfo().boundingBox.minimumWorld.y;
    expect(bottom).toBeGreaterThan(-0.1);
    expect(bottom).toBeLessThan(0.1);
  });

  it('isOnSurface is true resting on the floor, false high in the air', () => {
    const walkables: WalkableSource = () => [floor];
    const grounded = makeCharacter(0, 1, 0); // bottom ~ 0
    expect(isOnSurface(characterCollider(grounded), grounded, walkables)).toBe(true);
    const airborne = makeCharacter(0, 20, 0);
    expect(isOnSurface(characterCollider(airborne), airborne, walkables)).toBe(false);
  });

  it('honors the caller-supplied (own-mesh-excluded) walkable source', () => {
    // The host passes a walkable source that EXCLUDES the character's own meshes so
    // it never self-grounds on its own capsule. The helper grounds on exactly the
    // meshes it is given: a character resting just above the floor grounds on it;
    // with an EMPTY source (all own meshes excluded, no other ground) it does not.
    const char = makeCharacter(0, 1, 0); // bottom ~ 0, on the floor
    expect(isOnSurface(characterCollider(char), char, () => [floor])).toBe(true);
    expect(isOnSurface(characterCollider(char), char, () => [])).toBe(false); // nothing to stand on
  });

  it('gravity integrates the vertical velocity toward terminal while airborne', () => {
    const char = makeCharacter(0, 500, 0); // far above any ground
    const walkables: WalkableSource = () => [floor];
    const state: CharacterKinematicState = { verticalVelocityMps: 0, grounded: false };
    stepCharacterGravity(char, characterCollider(char), walkables, 0.016, state);
    expect(state.verticalVelocityMps).toBeLessThan(0); // pulled down
    expect(state.grounded).toBe(false);
  });
});
