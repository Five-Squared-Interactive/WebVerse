// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The CHARACTER PHYSICS & MOTION host surface (KINEMATIC degrade) over
// a real NullEngine scene + a real EntityRegistry, with a floor + a wall registered
// as walkable. Proves Move grounds + wall-blocks (SAME primitives as the player),
// Jump arcs, SetPhysicalProperties records + toggles surface/free, GetPhysicalProperties
// round-trips, updateCharacters integrates + drops Deleted, and forged/non-character
// ids degrade to false/null.
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { createEntityRegistry, type EntityRegistry } from '../../src/scene/entityRegistry';
import { createScriptEntityApi } from '../../src/scene/scriptEntityApi';
import type { EntityApiHost } from '../../src/sandbox/sandboxTypes';
import type { FirstPersonController } from '../../src/controller/firstPersonController';

let engine: NullEngine;
let scene: Scene;
let registry: EntityRegistry;
let api: EntityApiHost;

beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  scene.collisionsEnabled = true;
  registry = createEntityRegistry();
  const camera = { position: new Vector3(0, 1.75, 0), rotation: new Vector3(0, 0, 0) } as unknown as FreeCamera;
  const controller = {
    teleportFeet: () => {},
    setOrientation: () => {},
    setExternalPositionControl: () => {},
    applyExternalCamera: () => {},
    feetPosition: () => new Vector3(0, 0, 0),
  } as unknown as FirstPersonController;
  api = createScriptEntityApi({ scene, registry, camera, controller, worldUrl: 'https://host/w.veml' });

  // A floor slab (top at y=0) + a wall at x=5, registered walkable + enabled.
  const floor = CreateBox('floor', { width: 40, height: 2, depth: 40 }, scene);
  floor.position.set(0, -1, 0);
  floor.checkCollisions = true;
  floor.setEnabled(true);
  floor.computeWorldMatrix(true);
  registry.register({ id: 'floor', tag: 'floor', type: 'cubemesh', rootNode: floor, meshes: [floor] });
  const wall = CreateBox('wall', { width: 1, height: 10, depth: 40 }, scene);
  wall.position.set(5, 5, 0);
  wall.checkCollisions = true;
  wall.setEnabled(true);
  wall.computeWorldMatrix(true);
  registry.register({ id: 'wall', tag: 'wall', type: 'cubemesh', rootNode: wall, meshes: [wall] });
});

afterEach(() => {
  scene.dispose();
  engine.dispose();
});

/** Create a visible, SURFACE-mode capsule character above the floor. */
function makeCharacter(pos = { x: 0, y: 5, z: 0 }): string {
  const id = api.createEntity({ kind: 'character', position: pos, id: 'char' });
  api.setVisibility(id, true); // enable (spawn-hidden → walkable/collidable)
  api.characterSetPhysicalProperties(id, { gravitational: true }); // SURFACE mode
  return id;
}

describe('CharacterEntity motion — the KINEMATIC surface (Story 9.6)', () => {
  it('Move + gravity ground the character on the floor (cannot fall through)', () => {
    const id = makeCharacter({ x: 0, y: 6, z: 0 });
    for (let i = 0; i < 90; i++) api.updateCharacters(16);
    const p = api.getPosition(id, false)!;
    // The capsule half-height ~ (default primitive capsule); it rests near the
    // floor top (y≈0), never below −SURFACE_PROBE.
    expect(p.y).toBeGreaterThan(-0.5);
    expect(p.y).toBeLessThan(2);
  });

  it('Move into the wall STOPS (the SAME collision as the player)', () => {
    const id = makeCharacter({ x: 0, y: 1, z: 0 });
    for (let i = 0; i < 5; i++) api.updateCharacters(16); // settle on floor
    for (let i = 0; i < 40; i++) api.characterMove(id, { x: 0.5, y: 0, z: 0 });
    const p = api.getPosition(id, false)!;
    expect(p.x).toBeLessThan(5); // blocked short of the wall centre
  });

  it('Jump is grounded-gated → rises then lands back on the floor', () => {
    const id = makeCharacter({ x: 0, y: 1, z: 0 });
    for (let i = 0; i < 40; i++) api.updateCharacters(16); // rest on floor
    const restY = api.getPosition(id, false)!.y;
    expect(api.characterJump(id, 6, true)).toBe(true); // grounded → allowed
    let apex = restY;
    for (let i = 0; i < 8; i++) {
      api.updateCharacters(16);
      apex = Math.max(apex, api.getPosition(id, false)!.y);
    }
    expect(apex).toBeGreaterThan(restY + 0.1); // rose
    for (let i = 0; i < 90; i++) api.updateCharacters(16); // fall back
    const landY = api.getPosition(id, false)!.y;
    expect(Math.abs(landY - restY)).toBeLessThan(0.6); // landed ≈ where it started
  });

  it('a mid-air Jump (discardIfFalling) is a no-op', () => {
    const id = makeCharacter({ x: 0, y: 20, z: 0 }); // high in the air
    expect(api.characterJump(id, 6, true)).toBe(false);
    // discardIfFalling=false forces it.
    expect(api.characterJump(id, 6, false)).toBe(true);
  });

  it('SetPhysicalProperties records all fields + GetPhysicalProperties round-trips', () => {
    const id = makeCharacter();
    expect(
      api.characterSetPhysicalProperties(id, {
        angularDrag: 0.1,
        drag: 0.2,
        mass: 2,
        gravitational: false,
        centerOfMass: { x: 1, y: 2, z: 3 },
      }),
    ).toBe(true);
    const got = api.characterGetPhysicalProperties(id)!;
    expect(got.mass).toBe(2);
    expect(got.drag).toBe(0.2);
    expect(got.angularDrag).toBe(0.1);
    expect(got.gravitational).toBe(false);
    expect(got.centerOfMass).toEqual({ x: 1, y: 2, z: 3 });
  });

  it('gravitational toggles SURFACE (falls) ↔ FREE (held)', () => {
    const id = makeCharacter({ x: 0, y: 6, z: 0 });
    // FREE: no ambient gravity → stays where SetPosition/create put it.
    api.characterSetPhysicalProperties(id, { gravitational: false });
    const startY = api.getPosition(id, false)!.y;
    for (let i = 0; i < 30; i++) api.updateCharacters(16);
    expect(api.getPosition(id, false)!.y).toBeCloseTo(startY, 1);
    // SURFACE: gravity → falls to the floor.
    api.characterSetPhysicalProperties(id, { gravitational: true });
    for (let i = 0; i < 90; i++) api.updateCharacters(16);
    expect(api.getPosition(id, false)!.y).toBeLessThan(startY - 1);
  });

  it('a Deleted character is dropped from updateCharacters (no use-after-free)', () => {
    const id = makeCharacter({ x: 0, y: 6, z: 0 });
    api.characterJump(id, 6, false); // an arc in progress
    api.delete(id);
    // updateCharacters must not throw on the deleted target; the map drops it.
    expect(() => {
      for (let i = 0; i < 5; i++) api.updateCharacters(16);
    }).not.toThrow();
    expect(api.characterMove(id, { x: 1, y: 0, z: 0 })).toBe(false);
    expect(api.characterGetPhysicalProperties(id)).toBeNull();
  });

  it('forged / non-character ids degrade to false/null (no crash, no pollution)', () => {
    expect(api.characterMove('nope', { x: 1, y: 0, z: 0 })).toBe(false);
    expect(api.characterJump('nope', 5, true)).toBe(false);
    expect(api.characterSetPhysicalProperties('__proto__', { gravitational: true })).toBe(false);
    expect(api.characterGetPhysicalProperties('nope')).toBeNull();
    // A non-character entity (a cube) → false.
    const cube = api.createEntity({ kind: 'cubemesh', position: { x: 0, y: 0, z: 0 } });
    expect(api.characterMove(cube, { x: 1, y: 0, z: 0 })).toBe(false);
    expect(api.characterGetPhysicalProperties(cube)).toBeNull();
    // A hostile props object never pollutes Object.prototype.
    api.characterSetPhysicalProperties(makeCharacter(), JSON.parse('{"__proto__":{"polluted":true}}'));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('REGRESSION: Jump still rises with per-frame Move(0,0,0) (the corpus loop)', () => {
    // The corpus (thirdpersoncharacter.js:95-97) calls Move(new Vector3(0,0,0)) on
    // EVERY CharacterUpdate tick while in physical mode. The SURFACE ground-snap must
    // not cancel an in-progress Jump — else the arc rises ~0 and the corpus Jump is dead.
    const id = makeCharacter({ x: 0, y: 1, z: 0 });
    for (let i = 0; i < 40; i++) api.updateCharacters(16); // rest on floor
    const restY = api.getPosition(id, false)!.y;
    expect(api.characterJump(id, 6, true)).toBe(true);
    let apex = restY;
    for (let i = 0; i < 24; i++) {
      api.characterMove(id, { x: 0, y: 0, z: 0 }); // physical-mode Move every tick
      api.updateCharacters(16);
      apex = Math.max(apex, api.getPosition(id, false)!.y);
    }
    expect(apex - restY).toBeGreaterThan(0.5); // a Jump(6) rises ~1.8 m — assert >0.5 m
    // and it still lands back on the floor with continued per-frame Move.
    for (let i = 0; i < 120; i++) {
      api.characterMove(id, { x: 0, y: 0, z: 0 });
      api.updateCharacters(16);
    }
    expect(Math.abs(api.getPosition(id, false)!.y - restY)).toBeLessThan(0.6);
  });

  it('a SURFACE character grounds on ANOTHER (FREE, held) character — own-mesh excluded', () => {
    // The supported avatar policy: a FREE (SetPosition-held) character is a solid
    // platform; a SURFACE character dropped onto it grounds on its capsule (A excludes
    // only A's OWN meshes, so B's capsule is in A's walkable source). B, being FREE, is
    // not stepped by updateCharacters, so it holds its position (no probe chase).
    const b = makeCharacter({ x: 0, y: 3, z: 0 });
    api.characterSetPhysicalProperties(b, { gravitational: false }); // FREE — a held platform
    const bY = api.getPosition(b, false)!.y;
    const a = api.createEntity({ kind: 'character', position: { x: 0, y: bY + 5, z: 0 }, id: 'charA' });
    api.setVisibility(a, true);
    api.characterSetPhysicalProperties(a, { gravitational: true }); // SURFACE — falls
    for (let i = 0; i < 150; i++) api.updateCharacters(16);
    const aY = api.getPosition(a, false)!.y;
    // A came to rest ON B (above B's centre), did NOT fall through B to the floor;
    // B (FREE) stayed put.
    expect(aY).toBeGreaterThan(bY); // rested on B, not on the far-below floor (y≈0)
    expect(api.getPosition(b, false)!.y).toBeCloseTo(bY, 5);
  });

  it('a SURFACE character walked off an edge over a pit falls without NaN/crash (bounded)', () => {
    // No floor under x=100 → probe finds nothing → gravity pulls it down forever, but
    // velocity is terminal-clamped and the position stays finite (no NaN / no throw).
    const id = makeCharacter({ x: 100, y: 5, z: 0 }); // off the 40-wide floor slab
    expect(() => { for (let i = 0; i < 300; i++) api.updateCharacters(16); }).not.toThrow();
    const p = api.getPosition(id, false)!;
    expect(Number.isFinite(p.y)).toBe(true);
    expect(p.y).toBeLessThan(0); // it fell
  });

  it('FREE-default: a naive Move (no SetPhysicalProperties) translates but does NOT fall', () => {
    // Documents the DEFAULT-FREE deviation: a character created + Moved without
    // SetPhysicalProperties(gravitational=true) floats at its Y (no grounding).
    const id = api.createEntity({ kind: 'character', position: { x: 0, y: 5, z: 0 }, id: 'naive' });
    api.setVisibility(id, true);
    const y0 = api.getPosition(id, false)!.y;
    api.characterMove(id, { x: 1, y: 0, z: 0 });
    for (let i = 0; i < 60; i++) api.updateCharacters(16);
    const p = api.getPosition(id, false)!;
    expect(p.x).toBeGreaterThan(0.5); // translated
    expect(p.y).toBeCloseTo(y0, 1); // but floats — no ambient gravity in FREE mode
  });

  it('a non-finite Move / a NaN Jump amount is a safe no-op', () => {
    const id = makeCharacter({ x: 0, y: 1, z: 0 });
    for (let i = 0; i < 30; i++) api.updateCharacters(16);
    const before = api.getPosition(id, false)!;
    api.characterMove(id, { x: NaN, y: 0, z: 0 });
    const after = api.getPosition(id, false)!;
    expect(after.x).toBeCloseTo(before.x, 5);
    expect(api.characterJump(id, NaN, true)).toBe(false);
  });
});
