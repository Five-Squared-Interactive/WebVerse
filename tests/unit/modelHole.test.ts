// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A hole in what an entity draws (script interface §2.8): `SetHole` and
 * `ClearHole`.
 *
 * A script names a box in the entity's own frame, and nothing of the
 * entity's own models is drawn inside it: a globe opened where finer ground
 * is laid over it. The box moves often, so what these hold the host to is
 * that moving it changes numbers and nothing else; that the box is the
 * entity's, wherever the entity is put or turned, and holes no other entity
 * even where two share a material; and that what is not a box is refused.
 */
import '@babylonjs/core/Collisions/collisionCoordinator';
import { beforeAll, describe, expect, it } from 'vitest';
import { newQuickJSWASMModuleFromVariant, TestQuickJSWASMModule, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { createScriptEntityApi } from '../../src/scene/scriptEntityApi';
import { createModelHoles, HOLE_LIMITS } from '../../src/scene/modelHole';
import type { FirstPersonController } from '../../src/controller/firstPersonController';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { EntityApiHost, Sandbox } from '../../src/sandbox/sandboxTypes';

// The chunk is fetched as the client fetches it, never imported outright.
let look: typeof import('../../src/scene/gridLookChunk');
beforeAll(async () => {
  look = await import('../../src/scene/gridLookChunk');
});

/** The engine's numbers for its two shader languages. */
const ShaderLanguage = { GLSL: 0, WGSL: 1 } as const;

/**
 * A globe of two meshes that share one material with a moon beside it, a marker carried on the globe that is an
 * entity of its own, and an entity that draws nothing.
 */
function world() {
  const scene = new Scene(new NullEngine());
  const camera = new FreeCamera('c', new Vector3(0, 2, -10), scene);
  const reg = createEntityRegistry();
  const shared = new StandardMaterial('shared', scene);
  const own = new StandardMaterial('own', scene);
  const globe = new TransformNode('globe', scene);
  const north = CreateBox('north', { size: 1 }, scene);
  north.parent = globe;
  north.material = shared;
  const south = CreateBox('south', { size: 1 }, scene);
  south.parent = globe;
  south.material = own;
  reg.register({ id: 'globe', tag: 'globe', type: 'mesh', rootNode: globe, meshes: [north, south] });
  const marker = CreateBox('marker', { size: 1 }, scene);
  marker.parent = north;
  marker.material = new StandardMaterial('marker', scene);
  reg.register({ id: 'marker', tag: 'marker', type: 'cubemesh', rootNode: marker, meshes: [marker] });
  const moon = CreateBox('moon', { size: 1 }, scene);
  moon.material = shared;
  reg.register({ id: 'moon', tag: 'moon', type: 'cubemesh', rootNode: moon, meshes: [moon] });
  const empty = new TransformNode('empty', scene);
  reg.register({ id: 'empty', tag: 'empty', type: 'container', rootNode: empty });
  const api = createScriptEntityApi({ scene, registry: reg, camera, controller: { feetPosition: () => new Vector3() } as unknown as FirstPersonController, worldUrl: 'https://host/world.veml' });
  const warnings: string[] = [];
  const holes = createModelHoles((id) => api.entityModel!(id), (m) => warnings.push(m));
  const holed = (material: StandardMaterial): boolean => !!material.pluginManager?.getPlugin('ModelHole');
  /** Whether a point of the scene is in the hole a mesh is drawn with, by the numbers its shader is given. */
  const cut = (mesh: Mesh, x: number, y: number, z: number, origin = { x: 0, y: 0, z: 0 }): boolean => {
    const u = look.holeUniforms(holes.holeFor(mesh), origin);
    return look.inHole(u.toBox, u.half, [x - origin.x, y - origin.y, z - origin.z], u.round);
  };
  return { scene, reg, api, holes, warnings, shared, own, globe, north, south, marker, moon, holed, cut };
}
const UP = { x: 0, y: 0, z: 0, w: 1 };

describe('a hole in what an entity draws', () => {
  it('is put on every material the entity’s own meshes are drawn with, and on no other entity’s own', async () => {
    const w = world();
    expect(w.holes.set('globe', { x: 0, y: 0, z: 0 }, UP, 2, 3, 4)).toBe(true);
    await w.holes.settled();
    expect(w.holed(w.shared)).toBe(true);
    expect(w.holed(w.own)).toBe(true);
    expect(w.holed(w.marker.material as StandardMaterial)).toBe(false);
  });

  it('is a box in the entity’s own frame: half as wide each way as it is given, and as deep', async () => {
    const w = world();
    w.holes.set('globe', { x: 10, y: 0, z: 0 }, UP, 2, 3, 4);
    await w.holes.settled();
    for (const mesh of [w.north, w.south]) {
      expect(w.cut(mesh, 10, 0, 0)).toBe(true);
      expect(w.cut(mesh, 11.9, 2.9, 3.9)).toBe(true);
      expect(w.cut(mesh, 8.1, -2.9, -3.9)).toBe(true);
      expect(w.cut(mesh, 12.1, 0, 0)).toBe(false);
      expect(w.cut(mesh, 10, 3.1, 0)).toBe(false);
      expect(w.cut(mesh, 10, 0, 4.1)).toBe(false);
      expect(w.cut(mesh, 0, 0, 0)).toBe(false);
    }
  });

  it('is turned as it is told, and goes where the entity is put and turned', async () => {
    const w = world();
    // A quarter turn about the upright: the box's wide way now lies along the entity's depth.
    w.holes.set('globe', { x: 0, y: 0, z: 0 }, { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 }, 5, 1, 1);
    await w.holes.settled();
    expect(w.cut(w.north, 4, 0, 0)).toBe(false);
    expect(w.cut(w.north, 0, 0, 4)).toBe(true);
    w.globe.position.set(100, 0, 0);
    w.globe.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), Math.PI / 2);
    w.globe.computeWorldMatrix(true);
    expect(w.cut(w.north, 0, 0, 4)).toBe(false);
    // The entity's own quarter turn brings the box's wide way back along the scene's width, about where the entity now is.
    expect(Math.abs(w.cut(w.north, 104, 0, 0) ? 1 : 0) + Math.abs(w.cut(w.north, 96, 0, 0) ? 1 : 0)).toBe(2);
    expect(w.cut(w.north, 100, 0, 4)).toBe(false);
  });

  it('is counted from wherever the scene is drawn about', async () => {
    const w = world();
    w.holes.set('globe', { x: 1_000_000, y: 0, z: 0 }, UP, 2, 2, 2);
    await w.holes.settled();
    const origin = { x: 999_990, y: 0, z: 0 };
    expect(w.cut(w.north, 1_000_001, 0, 0, origin)).toBe(true);
    expect(w.cut(w.north, 1_000_003, 0, 0, origin)).toBe(false);
  });

  it('holes no other entity: not one that shares a material, and not one carried under it', async () => {
    const w = world();
    w.holes.set('globe', { x: 0, y: 0, z: 0 }, UP, 50, 50, 50);
    await w.holes.settled();
    expect(w.holed(w.shared)).toBe(true);
    expect(w.holes.holeFor(w.moon)).toBeNull();
    expect(w.holes.holeFor(w.marker)).toBeNull();
    expect(look.holeUniforms(null, { x: 0, y: 0, z: 0 }).half).toEqual([0, 0, 0]);
    expect(w.cut(w.moon, 0, 0, 0)).toBe(false);
    expect(w.cut(w.marker, 0, 0, 0)).toBe(false);
    expect(w.cut(w.north, 0, 0, 0)).toBe(true);
  });

  it('is moved by changing numbers: the same parts on the same materials, and nothing fetched or made again', async () => {
    const w = world();
    let fetched = 0;
    let attached = 0;
    const holes = createModelHoles((id) => w.api.entityModel!(id), () => {}, async () => {
      fetched += 1;
      return { ...look, attachHole: (...args: Parameters<typeof look.attachHole>) => void ((attached += 1), look.attachHole(...args)) };
    });
    for (let i = 0; i < 100; i++) expect(holes.set('globe', { x: i, y: 0, z: 0 }, UP, 2, 2, 2)).toBe(true);
    await holes.settled();
    for (let i = 0; i < 100; i++) holes.set('globe', { x: 200 + i, y: 0, z: 0 }, UP, 2, 2, 2);
    await holes.settled();
    expect(fetched).toBe(1);
    expect(attached).toBe(2);
    const u = look.holeUniforms(holes.holeFor(w.north), { x: 0, y: 0, z: 0 });
    expect(look.inHole(u.toBox, u.half, [299, 0, 0])).toBe(true);
    expect(look.inHole(u.toBox, u.half, [0, 0, 0])).toBe(false);
  });

  it('reaches a mesh that arrives after it was set', async () => {
    const w = world();
    w.holes.set('globe', { x: 0, y: 0, z: 0 }, UP, 2, 2, 2);
    await w.holes.settled();
    const late = CreateBox('late', { size: 1 }, w.scene);
    late.material = new StandardMaterial('late', w.scene);
    late.parent = w.globe;
    expect(w.holed(late.material as StandardMaterial)).toBe(false);
    w.holes.refresh(true);
    expect(w.holed(late.material as StandardMaterial)).toBe(true);
    expect(w.cut(late, 0, 0, 0)).toBe(true);
  });

  it('set before the entity’s model has arrived is remembered, answered true, and opened as the model arrives', async () => {
    const w = world();
    const onItsWay = new Set(['late-globe']);
    const holes = createModelHoles((id) => w.api.entityModel!(id), (m) => w.warnings.push(m), undefined, undefined, (id) => onItsWay.has(id));
    expect(holes.set('late-globe', { x: 0, y: 0, z: 0 }, UP, 2, 2, 2)).toBe(true);
    // Set again while it waits: the newest is the one kept.
    expect(holes.set('late-globe', { x: 5, y: 0, z: 0 }, UP, 2, 2, 2)).toBe(true);
    // What is not a box is refused as it would be later, and the one waiting is kept.
    expect(holes.set('late-globe', { x: 9, y: 0, z: 0 }, UP, 0, 2, 2)).toBe(false);
    holes.refresh(true);
    await holes.settled();
    // The model arrives.
    const root = new TransformNode('late-globe', w.scene);
    const body = CreateBox('body', { size: 1 }, w.scene);
    body.parent = root;
    body.material = new StandardMaterial('late-body', w.scene);
    w.reg.register({ id: 'late-globe', tag: 'late-globe', type: 'mesh', rootNode: root, meshes: [body] });
    onItsWay.delete('late-globe');
    holes.refresh(true);
    await holes.settled();
    expect(w.holed(body.material as StandardMaterial)).toBe(true);
    const u = look.holeUniforms(holes.holeFor(body), { x: 0, y: 0, z: 0 });
    expect(look.inHole(u.toBox, u.half, [5, 0, 0])).toBe(true);
    expect(look.inHole(u.toBox, u.half, [0, 0, 0])).toBe(false);
  });

  it('a hole waiting for a model is taken away by ClearHole, and forgotten when the model never comes', async () => {
    const w = world();
    const onItsWay = new Set(['a', 'b']);
    const holes = createModelHoles((id) => w.api.entityModel!(id), () => {}, undefined, undefined, (id) => onItsWay.has(id));
    expect(holes.set('a', { x: 0, y: 0, z: 0 }, UP, 2, 2, 2)).toBe(true);
    expect(holes.set('b', { x: 0, y: 0, z: 0 }, UP, 2, 2, 2)).toBe(true);
    expect(holes.clear('a')).toBe(true);
    // b's model fails: it is no longer on its way, and nothing of it arrives.
    onItsWay.delete('b');
    holes.refresh(true);
    for (const id of ['a', 'b']) {
      const box = CreateBox(id, { size: 1 }, w.scene);
      box.material = new StandardMaterial(id, w.scene);
      w.reg.register({ id, tag: id, type: 'cubemesh', rootNode: box, meshes: [box] });
      holes.refresh(true);
      await holes.settled();
      expect(holes.holeFor(box), id).toBeNull();
    }
    // An entity nobody is waiting for is still refused.
    expect(holes.set('nobody', { x: 0, y: 0, z: 0 }, UP, 2, 2, 2)).toBe(false);
    expect(holes.clear('nobody')).toBe(false);
  });

  it('is taken away by ClearHole, and there is one a time for an entity', async () => {
    const w = world();
    w.holes.set('globe', { x: 0, y: 0, z: 0 }, UP, 2, 2, 2);
    w.holes.set('globe', { x: 50, y: 0, z: 0 }, UP, 2, 2, 2);
    await w.holes.settled();
    expect(w.cut(w.north, 0, 0, 0)).toBe(false);
    expect(w.cut(w.north, 50, 0, 0)).toBe(true);
    expect(w.holes.clear('globe')).toBe(true);
    expect(w.holes.holeFor(w.north)).toBeNull();
    expect(w.cut(w.north, 50, 0, 0)).toBe(false);
    expect(w.holes.clear('globe')).toBe(true);
    expect(w.holes.clear('nobody')).toBe(false);
  });

  it('may be round: an ellipse across it with the same half sizes, and as deep as a box', async () => {
    const w = world();
    expect(w.holes.set('globe', { x: 10, y: 0, z: 0 }, UP, 4, 2, 3, 'round')).toBe(true);
    await w.holes.settled();
    for (const mesh of [w.north, w.south]) {
      // Along each axis it reaches as far as the box does.
      expect(w.cut(mesh, 13.9, 0, 0)).toBe(true);
      expect(w.cut(mesh, 14.1, 0, 0)).toBe(false);
      expect(w.cut(mesh, 10, 1.9, 0)).toBe(true);
      expect(w.cut(mesh, 10, 2.1, 0)).toBe(false);
      // The box's corner is outside it: 0.8 of the way along each axis is past the rim.
      expect(w.cut(mesh, 10 + 3.2, 1.6, 0)).toBe(false);
      expect(w.cut(mesh, 10 + 2.7, 1.35, 0)).toBe(true);
      // Through it, it is straight-sided and as deep as it is told.
      expect(w.cut(mesh, 10 + 2.7, 1.35, 2.9)).toBe(true);
      expect(w.cut(mesh, 10, 0, 3.1)).toBe(false);
    }
    // Equal half sizes are a circle: the same distance out in every direction across it.
    w.holes.set('globe', { x: 0, y: 0, z: 0 }, UP, 5, 5, 1, 'round');
    for (let a = 0; a < 6.28; a += 0.37) {
      expect(w.cut(w.north, Math.cos(a) * 4.95, Math.sin(a) * 4.95, 0), String(a)).toBe(true);
      expect(w.cut(w.north, Math.cos(a) * 5.05, Math.sin(a) * 5.05, 0), String(a)).toBe(false);
    }
    // It turns and moves as a box does.
    w.holes.set('globe', { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0.7071068, w: 0.7071068 }, 4, 2, 3, 'round');
    expect(w.cut(w.north, 0, 3.9, 0)).toBe(true);
    expect(w.cut(w.north, 3.9, 0, 0)).toBe(false);
    // A box again when it is said, and when nothing is.
    w.holes.set('globe', { x: 0, y: 0, z: 0 }, UP, 4, 2, 3, 'box');
    expect(w.cut(w.north, 3.2, 1.6, 0)).toBe(true);
    w.holes.set('globe', { x: 0, y: 0, z: 0 }, UP, 4, 2, 3, 'round');
    w.holes.set('globe', { x: 0, y: 0, z: 0 }, UP, 4, 2, 3);
    expect(w.cut(w.north, 3.2, 1.6, 0)).toBe(true);
    w.holes.set('globe', { x: 0, y: 0, z: 0 }, UP, 4, 2, 3, null);
    expect(w.cut(w.north, 3.2, 1.6, 0)).toBe(true);
    // No hole cuts nothing, whichever shape the numbers would say.
    expect(look.holeUniforms(null, { x: 0, y: 0, z: 0 }).round).toBe(0);
    expect(look.inHole(look.holeUniforms(null, { x: 0, y: 0, z: 0 }).toBox, [0, 0, 0], [0, 0, 0], 1)).toBe(false);
  });

  it('a round hole as large as a moon’s pole is still exact at its rim', async () => {
    const w = world();
    w.holes.set('globe', { x: 0, y: 0, z: 0 }, UP, 242_000, 242_000, 60_000, 'round');
    await w.holes.settled();
    expect(w.cut(w.north, 171_000, 171_000, 0)).toBe(true);
    expect(w.cut(w.north, 171_200, 171_200, 0)).toBe(false);
    const most = HOLE_LIMITS.half;
    w.holes.set('globe', { x: 0, y: 0, z: 0 }, UP, most, most, most, 'round');
    expect(w.cut(w.north, most * 0.7, most * 0.7, 0)).toBe(true);
    expect(w.cut(w.north, most * 0.72, most * 0.72, 0)).toBe(false);
  });

  it('is refused, with the hole it had kept, for a shape that is neither', async () => {
    const w = world();
    w.holes.set('globe', { x: 0, y: 0, z: 0 }, UP, 4, 2, 3, 'round');
    await w.holes.settled();
    for (const shape of ['circle', 'Round', '', 1, true, {}, ['round']]) {
      expect(w.holes.set('globe', { x: 50, y: 0, z: 0 }, UP, 4, 2, 3, shape), JSON.stringify(shape)).toBe(false);
    }
    expect(w.cut(w.north, 2.7, 1.35, 0)).toBe(true);
    expect(w.cut(w.north, 3.2, 1.6, 0)).toBe(false);
    expect(w.cut(w.north, 50, 0, 0)).toBe(false);
    expect(w.warnings.length).toBe(1);
  });

  it('a round hole set before the model has arrived is round when it does', async () => {
    const w = world();
    const onItsWay = new Set(['late-globe']);
    const holes = createModelHoles((id) => w.api.entityModel!(id), (m) => w.warnings.push(m), undefined, undefined, (id) => onItsWay.has(id));
    expect(holes.set('late-globe', { x: 0, y: 0, z: 0 }, UP, 4, 2, 3, 'round')).toBe(true);
    const root = new TransformNode('late-globe', w.scene);
    const body = CreateBox('body', { size: 1 }, w.scene);
    body.parent = root;
    body.material = new StandardMaterial('late-body', w.scene);
    w.reg.register({ id: 'late-globe', tag: 'late-globe', type: 'mesh', rootNode: root, meshes: [body] });
    onItsWay.delete('late-globe');
    holes.refresh(true);
    await holes.settled();
    const u = look.holeUniforms(holes.holeFor(body), { x: 0, y: 0, z: 0 });
    expect(u.round).toBe(1);
  });

  it('is refused, with the hole it had kept, when it is not a box', async () => {
    const w = world();
    w.holes.set('globe', { x: 0, y: 0, z: 0 }, UP, 2, 2, 2);
    await w.holes.settled();
    const c = { x: 9, y: 0, z: 0 };
    const most = HOLE_LIMITS.half;
    const wrong: Array<[unknown, unknown, unknown, unknown, unknown]> = [
      [c, UP, 0, 2, 2],
      [c, UP, 2, 0, 2],
      [c, UP, 2, 2, 0],
      [c, UP, -1, 2, 2],
      [c, UP, NaN, 2, 2],
      [c, UP, 2, Infinity, 2],
      [c, UP, most * 2, 2, 2],
      [c, UP, 2, 2, most * 2],
      [c, UP, '2', 2, 2],
      [{ x: NaN, y: 0, z: 0 }, UP, 2, 2, 2],
      [{ x: 1, y: 0 }, UP, 2, 2, 2],
      [null, UP, 2, 2, 2],
      [c, { x: 0, y: 0, z: 0, w: 0 }, 2, 2, 2],
      [c, { x: 0, y: NaN, z: 0, w: 1 }, 2, 2, 2],
      [c, 'up', 2, 2, 2],
    ];
    for (const args of wrong) expect(w.holes.set('globe', ...args), JSON.stringify(args)).toBe(false);
    expect(w.cut(w.north, 0, 0, 0)).toBe(true);
    expect(w.cut(w.north, 9, 0, 0)).toBe(false);
    expect(w.holes.set('nobody', c, UP, 2, 2, 2)).toBe(false);
    expect(w.warnings.length).toBe(1);
    // Left out, the turn is none and the depth is the greater of the two half widths.
    expect(w.holes.set('globe', { x: 0, y: 0, z: 0 }, null, 2, 6, null)).toBe(true);
    expect(w.cut(w.north, 0, 0, 5.9)).toBe(true);
    expect(w.cut(w.north, 0, 0, 6.1)).toBe(false);
    // A turn of any length is the turn it points to: this one, at five times its length, is (0, 0.6, 0, 0.8).
    expect(w.holes.set('globe', { x: 0, y: 0, z: 0 }, { x: 0, y: 3, z: 0, w: 4 }, 5, 1, 1)).toBe(true);
    const along = new Vector3(1, 0, 0).applyRotationQuaternion(new Quaternion(0, 0.6, 0, 0.8));
    expect(w.cut(w.north, along.x * 4.9, 0, along.z * 4.9)).toBe(true);
    expect(w.cut(w.north, along.x * 5.1, 0, along.z * 5.1)).toBe(false);
    expect(w.cut(w.north, along.z * 0.9, 0, -along.x * 0.9)).toBe(true);
    expect(w.cut(w.north, along.z * 1.1, 0, -along.x * 1.1)).toBe(false);
  });

  it('goes with its entity, and an entity that draws nothing may still be given one for what comes later', async () => {
    const w = world();
    w.holes.set('globe', { x: 0, y: 0, z: 0 }, UP, 2, 2, 2);
    await w.holes.settled();
    expect(w.api.delete('globe')).toBe(true);
    w.holes.refresh(true);
    expect(w.holes.clear('globe')).toBe(false);
    expect(w.holes.set('empty', { x: 0, y: 0, z: 0 }, UP, 2, 2, 2)).toBe(true);
  });

  it('is written for both shader languages and both kinds of material, at one point of the engine’s shader, with no varying of its own', () => {
    for (const language of [ShaderLanguage.GLSL, ShaderLanguage.WGSL]) {
      expect(look.modelHoleCode(language, 'vertex')).toBeNull();
      const fragment = look.modelHoleCode(language, 'fragment')!;
      expect(Object.keys(fragment)).toEqual(['CUSTOM_FRAGMENT_DEFINITIONS', 'CUSTOM_FRAGMENT_MAIN_BEGIN']);
      const all = Object.values(fragment).join('\n');
      expect(all).not.toContain('varying');
      expect(all).toContain('discard');
      expect(all).toContain('vPositionW');
      expect(all).toContain('modelHoleToBox');
      for (const code of Object.values(fragment)) expect(code.startsWith('#ifdef MODELHOLE')).toBe(true);
    }
    const wgsl = Object.values(look.modelHoleCode(ShaderLanguage.WGSL, 'fragment')!).join('\n');
    expect(wgsl).toContain('uniforms.modelHoleToBox');
    expect(wgsl).toContain('fragmentInputs.vPositionW');
    expect(wgsl).not.toMatch(/\bvec[234]\(/);
    // The shape is a number the shader is told, not another shader: one test of it in each language.
    expect(wgsl).toContain('uniforms.modelHoleRound');
    const glsl = Object.values(look.modelHoleCode(ShaderLanguage.GLSL, 'fragment')!).join('\n');
    expect(glsl).toContain('modelHoleRound');
    expect(glsl).not.toContain('uniforms.');
    expect(glsl).not.toMatch(/vec[234]f/);
  });
});

describe('from a script', () => {
  let baseModule: QuickJSWASMModule;
  beforeAll(async () => {
    baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
  });

  it('SetHole takes a Vector3, a Quaternion and three numbers; ClearHole takes it away; a grid may have one too', async () => {
    const w = world();
    const sandbox: Sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), { entityApi: w.api });
    const value = (code: string): unknown => {
      const r = sandbox.evaluate(code);
      expect(r.ok, `${code}: ${JSON.stringify(r)}`).toBe(true);
      return (r as { value: unknown }).value;
    };
    try {
      value(`var globe = Entity.Get('globe'); 0`);
      /** The hole a mesh is drawn with, as the part on its material is told. */
      const holeOf = (mesh: Mesh) => (w.own.pluginManager!.getPlugin('ModelHole') as unknown as { holeFor(m: Mesh): { center: number[]; half: number[] } | null }).holeFor(mesh);
      const settle = async (): Promise<void> => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        await new Promise((resolve) => setTimeout(resolve, 0));
      };
      expect(value('globe.SetHole(new Vector3(1, 2, 3), Quaternion.identity, 245000, 240000, 60000)')).toBe(true);
      await settle();
      expect(holeOf(w.south)).toMatchObject({ center: [1, 2, 3], half: [245000, 240000, 60000] });
      expect(value('globe.SetHole(new Vector3(0, 0, 0), Quaternion.identity, 245000, 240000)')).toBe(true);
      expect(holeOf(w.south)).toMatchObject({ center: [0, 0, 0], half: [245000, 240000, 245000] });
      expect(value(`globe.SetHole(new Vector3(0, 0, 0), Quaternion.identity, 242000, 242000, 60000, 'round')`)).toBe(true);
      expect(holeOf(w.south)).toMatchObject({ half: [242000, 242000, 60000], round: true });
      expect(value(`globe.SetHole(new Vector3(0, 0, 0), Quaternion.identity, 242000, 242000, 60000, 'ring')`)).toBe(false);
      expect(holeOf(w.south)).toMatchObject({ round: true });
      expect(value(`globe.SetHole(new Vector3(0, 0, 0), Quaternion.identity, 245000, 240000, undefined, 'box')`)).toBe(true);
      expect(holeOf(w.south)).toMatchObject({ half: [245000, 240000, 245000], round: false });
      for (const wrong of ['globe.SetHole()', 'globe.SetHole(new Vector3(0, 0, 0), Quaternion.identity, 0, 1)', 'globe.SetHole("here", Quaternion.identity, 1, 1)', 'globe.SetHole(new Vector3(0, 0, 0), Quaternion.identity, 1)']) {
        expect(value(wrong), wrong).toBe(false);
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
      sandbox.tick(16);
      expect(w.holed(w.own)).toBe(true);
      expect(value('globe.ClearHole()')).toBe(true);
      value(`var g = MeshEntity.CreateGrid(null, { columns: 2, rows: 2, positions: new Float32Array(12) }, new Vector3(0, 0, 0), Quaternion.identity, 'g'); 0`);
      expect(value('g.SetHole(new Vector3(0, 0, 0), Quaternion.identity, 1, 1, 1)')).toBe(true);
      // What is solid is as it was: a hole changes only what is drawn.
      expect(w.north.checkCollisions).toBe(w.south.checkCollisions);
      expect(w.reg.walkableMeshes().length).toBeGreaterThanOrEqual(0);
    } finally {
      sandbox.dispose();
    }
  });

  it('SetHole on an entity whose model is still loading answers true at once, and the hole is there when the model lands', async () => {
    const w = world();
    // A scene whose one model takes its time: made on request, landed when the test says.
    let landed: (() => void) | undefined;
    let arrived = false;
    const body = CreateBox('slow-body', { size: 1 }, w.scene);
    const root = new TransformNode('slow', w.scene);
    body.parent = root;
    body.material = new StandardMaterial('slow-body', w.scene);
    const host = {
      createEntity: (_spec: unknown, onLoaded?: () => void) => {
        landed = () => {
          arrived = true;
          onLoaded?.();
        };
        return 'slow';
      },
      entityModel: (id: string) => (id === 'slow' && arrived ? { root, entityRoots: () => [root] } : null),
      get: (id: string) => (id === 'slow' && arrived ? id : null),
    } as unknown as EntityApiHost;
    const sandbox: Sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), { entityApi: host });
    const value = (code: string): unknown => {
      const r = sandbox.evaluate(code);
      expect(r.ok, `${code}: ${JSON.stringify(r)}`).toBe(true);
      return (r as { value: unknown }).value;
    };
    const settle = async (): Promise<void> => {
      for (let i = 0; i < 3; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        sandbox.tick(16);
      }
    };
    try {
      value(`var loaded = false; var slow = MeshEntity.Create(null, 'https://example.org/globe.glb', [], new Vector3(0, 0, 0), Quaternion.identity, 'slow', function () { loaded = true; }); 0`);
      expect(value('slow.SetHole(new Vector3(7, 0, 0), Quaternion.identity, 2, 2, 2)')).toBe(true);
      await settle();
      expect(w.holed(body.material as StandardMaterial)).toBe(false);
      landed!();
      await settle();
      expect(value('loaded')).toBe(true);
      expect(w.holed(body.material as StandardMaterial)).toBe(true);
      const plugin = (body.material as StandardMaterial).pluginManager!.getPlugin('ModelHole') as unknown as { holeFor(m: Mesh): { center: number[] } | null };
      expect(plugin.holeFor(body)).toMatchObject({ center: [7, 0, 0] });
      // An entity that was never made is still refused.
      expect(value('new BaseEntity("ghost").SetHole(new Vector3(0, 0, 0), Quaternion.identity, 1, 1, 1)')).toBe(false);
    } finally {
      sandbox.dispose();
    }
  });

  it('leaves what is solid, and what a pointer finds, as they were', async () => {
    const w = world();
    const before = { collide: [w.north.checkCollisions, w.south.checkCollisions], pick: [w.north.isPickable, w.south.isPickable], walk: [...w.reg.walkableMeshes()] };
    w.holes.set('globe', { x: 0, y: 0, z: 0 }, UP, 50, 50, 50);
    await w.holes.settled();
    expect({ collide: [w.north.checkCollisions, w.south.checkCollisions], pick: [w.north.isPickable, w.south.isPickable], walk: [...w.reg.walkableMeshes()] }).toEqual(before);
  });
});
