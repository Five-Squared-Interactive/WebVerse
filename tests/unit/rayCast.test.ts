// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The shared ray cast under a real NullEngine scene: it is what the session
// hands the placements view, so what it finds is where a placement lands.
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { StandardMaterial } from '../../src/engine/shaderImports';
import '@babylonjs/core/Meshes/Builders/boxBuilder';
import '@babylonjs/core/Meshes/Builders/groundBuilder';
import { afterEach, describe, expect, it } from 'vitest';
import { castNearest } from '../../src/scene/rayCast';

let engine: NullEngine | undefined;
afterEach(() => {
  engine?.dispose();
  engine = undefined;
});

function rig() {
  engine = new NullEngine();
  const scene = new Scene(engine);
  // A mesh with no material is tested by its bounds alone (the hit lands on its centre); the
  // shell's meshes all carry one, so these do too, and the hits below are on surfaces.
  const floor = MeshBuilder.CreateGround('floor', { width: 50, height: 50 }, scene);
  floor.material = new StandardMaterial('floor', scene);
  const box = MeshBuilder.CreateBox('box', { size: 1 }, scene);
  box.material = new StandardMaterial('box', scene);
  box.position.set(0, 0.5, 3);
  box.computeWorldMatrix(true);
  // A second box further along the same line of sight, added to the scene first so that scene
  // order and ray order disagree.
  const far = MeshBuilder.CreateBox('far', { size: 1 }, scene);
  far.material = new StandardMaterial('far', scene);
  far.position.set(0, 0.5, 6);
  far.computeWorldMatrix(true);
  scene.meshes.splice(scene.meshes.indexOf(far), 1);
  scene.meshes.unshift(far);
  return { scene, floor, box, far };
}

const DOWN = new Vector3(0, -1, 0);
const FORWARD = new Vector3(0, 0, 1);

describe('castNearest', () => {
  it('finds the floor under the eye, at its distance', () => {
    const { scene, floor } = rig();
    const hit = castNearest(scene, new Vector3(0, 1.6, -5), DOWN, 12, () => true);
    expect(hit?.hit).toBe(true);
    expect(hit?.pickedMesh).toBe(floor);
    expect(hit?.distance).toBeCloseTo(1.6, 3);
  });

  it('returns the nearest of two meshes on the ray, not the first in the scene', () => {
    const { scene, box } = rig();
    // From the eye looking forward: the box face at z=2.5 comes before the floor would.
    const hit = castNearest(scene, new Vector3(0, 0.5, 0), FORWARD, 12, () => true);
    expect(hit?.pickedMesh).toBe(box);
    expect(hit?.distance).toBeCloseTo(2.5, 3);
  });

  it('leaves out what the caller does not admit, and what is past reach', () => {
    const { scene, box, floor } = rig();
    const eye = new Vector3(0, 0.5, 0);
    expect(castNearest(scene, eye, FORWARD, 12, (m) => m !== box)?.pickedMesh ?? null).not.toBe(box);
    expect(castNearest(scene, eye, FORWARD, 2, () => true)).toBeNull();
    expect(castNearest(scene, new Vector3(0, 1.6, -5), DOWN, 12, (m) => m !== floor)).toBeNull();
  });
});
