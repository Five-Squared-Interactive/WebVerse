// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What a planet view's lines at the ground and the water cost a frame: a line
 * is cast only at the meshes whose box it crosses, and the water surfaces are
 * known when a tile arrives, not looked for among its meshes every frame. The
 * visitor stands where they stood either way.
 */
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Ray } from '@babylonjs/core/Culling/ray.core';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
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

/**
 * A planet whose one tile is a slab of ground under the arrival, its top 131 m
 * up, and blocks of ground and of water a kilometre and more away along the
 * surface, each under a node of its own so none is merged with another.
 */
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
    const material = (name: string) => {
      const mat = new StandardMaterial(name, scene);
      scene.removeMaterial(mat);
      c.materials.push(mat);
      return mat;
    };
    const m = CreateBox('slab', { width: 10, depth: 2000, height: 2000 }, scene);
    scene.removeMesh(m);
    m.parent = top;
    m.position.set(-(R + 126), 0, 0);
    m.scaling.set(1, 1, -1);
    m.material = material('ground');
    c.meshes.push(top, m);
    for (let i = 0; i < 20; i++) {
      const node = new TransformNode(`far-node-${i}`, scene);
      scene.removeTransformNode(node);
      node.parent = top;
      c.transformNodes.push(node);
      const b = CreateBox(`far-${i % 2 ? 'water' : 'ground'}-${i}`, { size: 20 }, scene);
      scene.removeMesh(b);
      b.parent = node;
      b.position.set(-(R + 126), 0, (i % 4 < 2 ? 1 : -1) * (1500 + 40 * i));
      b.material = material(i % 2 ? 'water' : 'ground');
      c.meshes.push(b);
    }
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
  const far = scene.meshes.filter((m) => m.name.startsWith('far-'));
  return { engine, scene, view, far, feet: () => feet, setFeet: (p: Vector3) => void (feet = p) };
};

describe('a planet view’s lines at the ground and the water', () => {
  it('casts no line at a mesh whose box it misses, and keeps the visitor on the ground', async () => {
    const { engine, view, far, feet, setFeet } = await standing();
    expect(far.length).toBe(20);
    expect(feet().y).toBeCloseTo(131, 1);
    const spy = vi.spyOn(Ray.prototype, 'intersectsMesh');
    for (let i = 0; i < 30; i++) {
      view.tick(16);
      view.waterAt(feet());
    }
    // Pushed into the ground, they are lifted back onto its top.
    const f = feet();
    setFeet(new Vector3(f.x, f.y - 4, f.z));
    view.tick(16);
    expect(feet().y).toBeCloseTo(131, 1);
    const castAt = new Set(spy.mock.calls.map((c) => c[0].name));
    spy.mockRestore();
    expect(castAt.has('slab'), 'the ground under them').toBe(true);
    expect([...castAt].filter((n) => n.startsWith('far-'))).toEqual([]);
    view.dispose();
    engine.dispose();
  });

  it('reads no far mesh’s box frame after frame, once its box is kept, and leaves it out of the column under the visitor', async () => {
    const { engine, view, far, feet, setFeet } = await standing();
    view.tick(16);
    view.waterAt(feet());
    let reads = 0;
    for (const m of far) {
      const own = m.getBoundingInfo.bind(m);
      m.getBoundingInfo = () => (reads++, own());
    }
    for (let i = 0; i < 30; i++) {
      view.tick(16);
      view.waterAt(feet());
    }
    const f = feet();
    setFeet(new Vector3(f.x, f.y - 4, f.z));
    view.tick(16);
    expect(feet().y).toBeCloseTo(131, 1);
    expect(reads).toBe(0);
    const column = view.walkableMeshes(f.x, f.z).map((m) => m.name);
    expect(column).toContain('slab');
    expect(column.filter((n) => n.startsWith('far-'))).toEqual([]);
    expect(view.walkableMeshes().filter((m) => m.name.startsWith('far-')).length).toBe(10);
    view.dispose();
    engine.dispose();
  });

  it('looks over no tile mesh’s material to find the water, frame after frame', async () => {
    const { engine, view, far, feet } = await standing();
    // The far blocks only: the ground under the visitor is cast at, and Babylon reads a mesh's material when it is.
    const meshes = far;
    let reads = 0;
    for (const m of meshes) {
      let mat = m.material;
      Object.defineProperty(m, 'material', {
        configurable: true,
        get: () => (reads++, mat),
        set: (v) => void (mat = v),
      });
    }
    for (let i = 0; i < 10; i++) {
      view.tick(16);
      view.waterAt(feet());
    }
    expect(reads).toBe(0);
    for (const m of meshes) delete (m as Partial<AbstractMesh>).material;
    view.dispose();
    engine.dispose();
  });
});
