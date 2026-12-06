// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What a planet view costs a frame when nothing in it moves: the terrain's
 * places are worked out once, when a tile arrives and when the origin moves,
 * not every frame, and the ground under the visitor is found where it is
 * drawn either way.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { createPlanetView } from '../../src/scene/planet/planetView';
import type { VemlPlanet } from '../../src/veml/documentModel';

const R = 25000;
const tileset = {
  asset: { version: '1.1' },
  geometricError: 100,
  root: { boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 0, refine: 'REPLACE', content: { uri: 'tile.glb' } },
};
const description = { format: 'planet/1', terrain: 'terrain/tileset.json' };
const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };

/** A planet whose one tile is a slab of ground under the arrival, its top 131 m up, hung from a root with nothing to draw that turns it, as a glTF's does. */
const standing = async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
  const fetchImpl = async (url: string) => {
    const body = url.endsWith('p.json') ? description : url.endsWith('tileset.json') ? tileset : null;
    return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response(new Uint8Array([1]), { status: 200 });
  };
  const loadGlb = async () => {
    const c = new AssetContainer(scene);
    const top = new Mesh('__root__', scene);
    scene.removeMesh(top);
    top.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), Math.PI);
    top.scaling.set(1, 1, -1);
    const m = CreateBox('slab', { width: 10, depth: 2000, height: 2000 }, scene);
    scene.removeMesh(m);
    m.parent = top;
    // Turned half round and mirrored in z by the root: along the planet's +x. Mirrored itself, as a glTF's
    // data is, so its faces still face out.
    m.position.set(-(R + 126), 0, 0);
    m.scaling.set(1, 1, -1);
    const mat = new StandardMaterial('ground', scene);
    scene.removeMaterial(mat);
    m.material = mat;
    c.meshes.push(top, m);
    c.materials.push(mat);
    return c;
  };
  let feet = new Vector3(0, 0, 0);
  const controller = {
    feetPosition: () => feet.clone(),
    yaw: 0,
    teleportFeet: (p: Vector3) => {
      feet = p.clone();
    },
    setExternalPositionControl: () => {},
    applyExternalCamera: () => {},
  };
  const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {} });
  view.attachController(controller);
  for (let i = 0; i < 20 && feet.y === 0; i++) {
    view.tick(16);
    await view.idle();
  }
  const slab = scene.meshes.find((m) => m.name === 'slab')!;
  const top = slab.parent as TransformNode;
  return { engine, scene, view, slab, top, feet: () => feet, setFeet: (p: Vector3) => void (feet = p) };
};

/** How many times each mesh's world matrix is worked out while `run` runs. */
const recomputes = (meshes: TransformNode[], run: () => void): number[] => {
  const n = meshes.map(() => 0);
  const observers = meshes.map((m, i) => m.onAfterWorldMatrixUpdateObservable.add(() => void n[i]!++));
  run();
  meshes.forEach((m, i) => m.onAfterWorldMatrixUpdateObservable.remove(observers[i]!));
  return n;
};

/** The world matrix and bounds `m` would have if worked out afresh from its parents now. */
const fresh = (m: AbstractMesh) => {
  const chain: AbstractMesh[] = [];
  for (let n: AbstractMesh | null = m; n; n = n.parent as AbstractMesh | null) chain.unshift(n);
  for (const n of chain) n.unfreezeWorldMatrix();
  return { world: m.getWorldMatrix().clone(), centre: m.getBoundingInfo().boundingSphere.centerWorld.clone() };
};

const near = (a: Matrix, b: Matrix) => {
  for (let i = 0; i < 16; i++) expect(Math.abs(a.m[i]! - b.m[i]!), `element ${i}`).toBeLessThan(1e-6);
};

describe('a planet view’s terrain, standing still', () => {
  it('holds a tile’s place once it is drawn: no frame works it out again while nothing moves', async () => {
    const { engine, scene, view, slab, top, feet } = await standing();
    expect(feet().y).toBeCloseTo(131, 1);
    expect(slab.isWorldMatrixFrozen, 'the slab').toBe(true);
    expect(top.isWorldMatrixFrozen, 'its node').toBe(true);
    const n = recomputes([slab, top], () => {
      for (let i = 0; i < 10; i++) {
        view.tick(16);
        scene.render();
      }
    });
    expect(n).toEqual([0, 0]);
    // Frozen where it is drawn: its place is the one its parents give it.
    const held = { world: slab.getWorldMatrix().clone(), centre: slab.getBoundingInfo().boundingSphere.centerWorld.clone() };
    const now = fresh(slab);
    near(held.world, now.world);
    expect(Vector3.Distance(held.centre, now.centre)).toBeLessThan(1e-6);
    view.dispose();
    engine.dispose();
  });

  it('moves a tile with the origin, once, and finds the ground under the visitor where it is drawn after', async () => {
    const { engine, scene, view, slab, top, feet, setFeet } = await standing();
    // Walked far enough that the origin moves to them.
    setFeet(new Vector3(300, 131, 0));
    const n = recomputes([slab, top], () => view.tick(16));
    expect(n).toEqual([1, 1]);
    expect(Math.hypot(feet().x, feet().z), 'the origin moved').toBeLessThan(1);
    expect(slab.isWorldMatrixFrozen).toBe(true);
    // Standing still after it, the tile holds.
    expect(recomputes([slab, top], () => {
      for (let i = 0; i < 5; i++) {
        view.tick(16);
        scene.render();
      }
    })).toEqual([0, 0]);
    // A visitor put a few metres into the ground is lifted onto its top as drawn.
    const f = feet();
    setFeet(new Vector3(f.x, f.y - 4, f.z));
    view.tick(16);
    const lifted = feet().y;
    const held = { world: slab.getWorldMatrix().clone(), centre: slab.getBoundingInfo().boundingSphere.centerWorld.clone() };
    const now = fresh(slab);
    near(held.world, now.world);
    expect(Vector3.Distance(held.centre, now.centre)).toBeLessThan(1e-6);
    // The slab's top, worked out afresh, under the visitor's feet: the slab is flat on the planet, so the new origin's up is along its normal.
    const up = Vector3.TransformNormal(new Vector3(1, 0, 0), now.world).normalize();
    // The root mirrors the slab's x: its top face is at its own −x.
    const topFace = Vector3.TransformCoordinates(new Vector3(-5, 0, 0), now.world);
    const along = Vector3.Dot(feet().subtract(topFace), up);
    expect(Math.abs(along), `${lifted}`).toBeLessThan(0.05);
    view.dispose();
    engine.dispose();
  });

  it('gives a frame no mesh to look over for a tile’s root, which has nothing to draw, and lays the ground where the root turns it', async () => {
    const { engine, scene, view, slab, top, feet } = await standing();
    expect(scene.meshes.filter((m) => m.getTotalVertices() === 0).map((m) => m.name)).toEqual([]);
    expect(top.name).toBe('__root__');
    expect(feet().y).toBeCloseTo(131, 1);
    expect(slab.getBoundingInfo().boundingSphere.centerWorld.y).toBeCloseTo(126, 3);
    view.dispose();
    expect(scene.transformNodes.filter((n) => n.name === '__root__')).toEqual([]);
    expect(scene.meshes.filter((m) => m.name === 'slab')).toEqual([]);
    engine.dispose();
  });
});
