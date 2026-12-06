// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests for the portal picker. NullEngine scenes: pickPortal calls
// computeWorldMatrix itself (no render loop does it), so these tests do
// NOT pre-compute matrices — a picker that forgot to refresh them fails here.
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Ray } from '@babylonjs/core/Culling/ray.core';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import {
  pickPortal,
  pickEntity,
  pickGroundPoint,
  PORTAL_MAX_REACH_M,
  TELEPORT_MAX_REACH_M,
  type PortalCandidate,
} from '../../src/interaction/portalPicker';
import type { VemlLink } from '../../src/veml/documentModel';

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

function link(label: string): VemlLink {
  return { href: `${label}.veml`, resolvedHref: `https://host/${label}.veml`, label };
}

function candidate(mesh: AbstractMesh, label: string): PortalCandidate & { tag: string } {
  return { link: link(label), meshes: [mesh], tag: label };
}

// A ray from the origin looking down +Z (the crosshair aim in a default scene).
function forwardRay(reach = PORTAL_MAX_REACH_M): Ray {
  return new Ray(new Vector3(0, 0, 0), new Vector3(0, 0, 1), reach);
}

describe('pickPortal (Story 4.4 AC1)', () => {
  it('reach constant is the documented 50 m', () => {
    expect(PORTAL_MAX_REACH_M).toBe(50);
  });

  it('returns the link-carrying mesh the ray hits, with its candidate identity', () => {
    const { scene, dispose } = makeScene();
    const box = CreateBox('portal', { size: 1 }, scene);
    box.position = new Vector3(0, 0, 6);
    const pick = pickPortal(forwardRay(), [candidate(box, 'a')]);
    expect(pick).not.toBeNull();
    expect((pick!.candidate as { tag: string }).tag).toBe('a');
    expect(pick!.mesh).toBe(box);
    expect(pick!.distance).toBeGreaterThan(0);
    dispose();
  });

  it('returns null when the ray misses every candidate (deliberate miss)', () => {
    const { scene, dispose } = makeScene();
    const box = CreateBox('portal', { size: 1 }, scene);
    box.position = new Vector3(20, 0, 6); // far to the side of the +Z ray
    expect(pickPortal(forwardRay(), [candidate(box, 'a')])).toBeNull();
    dispose();
  });

  it('returns null for an empty candidate set', () => {
    expect(pickPortal(forwardRay(), [])).toBeNull();
  });

  it('picks the NEAREST of two aligned portals', () => {
    const { scene, dispose } = makeScene();
    const near = CreateBox('near', { size: 1 }, scene);
    near.position = new Vector3(0, 0, 4);
    const far = CreateBox('far', { size: 1 }, scene);
    far.position = new Vector3(0, 0, 12);
    const pick = pickPortal(forwardRay(), [candidate(far, 'far'), candidate(near, 'near')]);
    expect((pick!.candidate as { tag: string }).tag).toBe('near');
    dispose();
  });

  it('does NOT pick a portal beyond reach (ray length bounds it)', () => {
    const { scene, dispose } = makeScene();
    const box = CreateBox('portal', { size: 1 }, scene);
    box.position = new Vector3(0, 0, 30);
    // A short ray (reach 10) cannot reach the portal at z=30.
    expect(pickPortal(forwardRay(10), [candidate(box, 'a')])).toBeNull();
    // A full-reach ray (50) does.
    expect(pickPortal(forwardRay(50), [candidate(box, 'a')])).not.toBeNull();
    dispose();
  });

  it('skips a disposed candidate mesh', () => {
    const { scene, dispose } = makeScene();
    const box = CreateBox('portal', { size: 1 }, scene);
    box.position = new Vector3(0, 0, 6);
    box.dispose();
    expect(pickPortal(forwardRay(), [candidate(box, 'a')])).toBeNull();
    dispose();
  });
});

describe('pickEntity (Story 6.4 — the general entity-hit, reused raycast)', () => {
  it('returns the registry id of the hit entity (handle-as-id — an id string, not a node)', () => {
    const { scene, dispose } = makeScene();
    const box = CreateBox('cube', { size: 1 }, scene);
    box.position = new Vector3(0, 0, 6);
    const pick = pickEntity(forwardRay(), [{ id: 'cube-1', meshes: [box] }]);
    expect(pick).not.toBeNull();
    expect(pick!.id).toBe('cube-1');
    expect(typeof pick!.id).toBe('string');
    expect(pick!.mesh).toBe(box);
    dispose();
  });

  it('picks the NEAREST entity of several along the ray', () => {
    const { scene, dispose } = makeScene();
    const near = CreateBox('near', { size: 1 }, scene);
    near.position = new Vector3(0, 0, 4);
    const far = CreateBox('far', { size: 1 }, scene);
    far.position = new Vector3(0, 0, 12);
    const pick = pickEntity(forwardRay(), [
      { id: 'far', meshes: [far] },
      { id: 'near', meshes: [near] },
    ]);
    expect(pick!.id).toBe('near');
    dispose();
  });

  it('returns null on a miss / empty set / disposed mesh', () => {
    const { scene, dispose } = makeScene();
    const side = CreateBox('side', { size: 1 }, scene);
    side.position = new Vector3(20, 0, 6);
    expect(pickEntity(forwardRay(), [{ id: 'side', meshes: [side] }])).toBeNull();
    expect(pickEntity(forwardRay(), [])).toBeNull();
    const gone = CreateBox('gone', { size: 1 }, scene);
    gone.position = new Vector3(0, 0, 6);
    gone.dispose();
    expect(pickEntity(forwardRay(), [{ id: 'gone', meshes: [gone] }])).toBeNull();
    dispose();
  });
});

// A ray aimed straight DOWN at the floor (the VR teleport aim). Origin above.
function downRay(reach = TELEPORT_MAX_REACH_M): Ray {
  return new Ray(new Vector3(0, 5, 0), new Vector3(0, -1, 0), reach);
}

describe('pickGroundPoint (Story 5.3 AC2 — teleport ground pick)', () => {
  it('reach constant is the documented 50 m', () => {
    expect(TELEPORT_MAX_REACH_M).toBe(50);
  });

  it('returns the hit POINT on a walkable floor mesh the ray hits', () => {
    const { scene, dispose } = makeScene();
    const floor = CreateBox('floor', { width: 10, height: 0.2, depth: 10 }, scene);
    floor.position = new Vector3(0, 0, 0);
    const pick = pickGroundPoint(downRay(), [floor]);
    expect(pick).not.toBeNull();
    expect(pick!.mesh).toBe(floor);
    // The hit point is on top of the floor near y≈0.1 (half-thickness), x/z≈0.
    expect(Math.abs(pick!.point.x)).toBeLessThan(0.5);
    expect(Math.abs(pick!.point.z)).toBeLessThan(0.5);
    expect(pick!.point.y).toBeGreaterThan(-0.5);
    expect(pick!.point.y).toBeLessThan(0.5);
    dispose();
  });

  it('returns the NEAREST ground when multiple walkable meshes stack under the ray', () => {
    const { scene, dispose } = makeScene();
    const low = CreateBox('low', { width: 10, height: 0.2, depth: 10 }, scene);
    low.position = new Vector3(0, 0, 0);
    const high = CreateBox('high', { width: 4, height: 0.2, depth: 4 }, scene);
    high.position = new Vector3(0, 2, 0); // a platform closer to the ray origin
    const pick = pickGroundPoint(downRay(), [low, high]);
    expect(pick!.mesh).toBe(high); // nearest along the down-ray wins
    dispose();
  });

  it('AC2 — excludes sky/backdrop BY CONSTRUCTION: a mesh NOT in the walkable set is unreachable', () => {
    const { scene, dispose } = makeScene();
    // A "sky" mesh directly under the ray — but it is NOT passed as a candidate
    // (the VR teleport only ever passes registry.walkableMeshes(); sky/backdrop
    // are isPickable=false + never registered, so they never enter this set).
    const sky = CreateBox('sky', { width: 100, height: 0.2, depth: 100 }, scene);
    sky.position = new Vector3(0, 0, 0);
    // With the sky excluded from candidates, the ray hits nothing → no target.
    expect(pickGroundPoint(downRay(), [])).toBeNull();
    // Sanity: it WOULD hit if (wrongly) included — proving the exclusion is the
    // candidate set, not a geometry accident.
    expect(pickGroundPoint(downRay(), [sky])).not.toBeNull();
    dispose();
  });

  it('a ray pointing UP at the sky (no ground below the aim) returns null', () => {
    const { scene, dispose } = makeScene();
    const floor = CreateBox('floor', { width: 10, height: 0.2, depth: 10 }, scene);
    floor.position = new Vector3(0, 0, 0);
    // Aim UP from below the floor — the floor is behind the ray, nothing ahead.
    const up = new Ray(new Vector3(0, 5, 0), new Vector3(0, 1, 0), TELEPORT_MAX_REACH_M);
    expect(pickGroundPoint(up, [floor])).toBeNull();
    dispose();
  });

  it('clamps by reach (a floor beyond ray.length is not a target)', () => {
    const { scene, dispose } = makeScene();
    const floor = CreateBox('floor', { width: 10, height: 0.2, depth: 10 }, scene);
    floor.position = new Vector3(0, 0, 0);
    // Origin 5 above, reach only 2 → the floor (~4.9 away) is out of reach.
    const short = new Ray(new Vector3(0, 5, 0), new Vector3(0, -1, 0), 2);
    expect(pickGroundPoint(short, [floor])).toBeNull();
    dispose();
  });

  it('AC2 SAFETY — a NaN-direction ray never yields a (NaN) teleport target', () => {
    const { scene, dispose } = makeScene();
    const floor = CreateBox('floor', { width: 40, height: 0.2, depth: 40 }, scene);
    floor.position = new Vector3(0, 0, 10);
    // A malformed/corrupt controller pose → a NaN ray direction. Without the
    // finite guard this hit reports a finite distance but a NaN world point,
    // which would teleportFeet(NaN) and poison the XR reference space. Guarded:
    // the picker treats a non-finite target as no hit (never teleport into void).
    const nanDir = new Ray(new Vector3(0, 2, 0), new Vector3(NaN, NaN, NaN), TELEPORT_MAX_REACH_M);
    expect(pickGroundPoint(nanDir, [floor])).toBeNull();
    // A NaN origin likewise yields no target.
    const nanOrigin = new Ray(new Vector3(NaN, 2, 0), new Vector3(0, -1, 1).normalize(), TELEPORT_MAX_REACH_M);
    expect(pickGroundPoint(nanOrigin, [floor])).toBeNull();
    dispose();
  });
});
