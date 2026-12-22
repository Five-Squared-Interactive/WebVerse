// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Many copies of one model (script interface §2.7): `SetCopies` and
 * `SetCopiesFrom`.
 *
 * A script gives one array, eleven numbers a copy (a place, a turn, a size
 * and a tint), and the entity's model is drawn once for each, in the
 * entity's own frame. The array is given again whenever the copies move: a
 * field of rocks that follows the view. What these hold the host to: every
 * copy lands where its numbers say, whatever nodes the model's file wraps
 * its meshes in; the array is taken whole or not at all; the bounds are
 * kept; and null gives the one model back.
 */
import '@babylonjs/core/Collisions/collisionCoordinator';
import { beforeAll, describe, expect, it } from 'vitest';
import { newQuickJSWASMModuleFromVariant, TestQuickJSWASMModule, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { createScriptEntityApi } from '../../src/scene/scriptEntityApi';
import { COPY_FLOATS, COPY_LIMITS, createModelCopies } from '../../src/scene/modelCopies';
import type { FirstPersonController } from '../../src/controller/firstPersonController';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { PeopleScriptHost, Sandbox, WorldosScriptHost } from '../../src/sandbox/sandboxTypes';

/** One copy's eleven numbers. */
const copy = (p: [number, number, number], q: [number, number, number, number] = [0, 0, 0, 1], scale = 1, tint: [number, number, number] = [1, 1, 1]): number[] => [...p, ...q, scale, ...tint];
const bytes = (...copies: number[][]): Uint8Array => new Uint8Array(new Float32Array(copies.flat()).buffer);

/**
 * A rock as a loader builds one: the entity's node, a wrapper turned a quarter turn about the upright and moved,
 * and the rock's mesh under it; and a plain cube entity whose mesh is the entity's own node.
 */
function world() {
  const scene = new Scene(new NullEngine());
  const camera = new FreeCamera('c', new Vector3(0, 2, -10), scene);
  const reg = createEntityRegistry();
  const rock = new TransformNode('rock', scene);
  const wrapper = new TransformNode('__root__', scene);
  wrapper.parent = rock;
  wrapper.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), Math.PI / 2);
  wrapper.position.set(0, 3, 0);
  const stone = CreateBox('stone', { size: 1 }, scene);
  stone.parent = wrapper;
  const chip = CreateBox('chip', { size: 0.2 }, scene);
  chip.parent = wrapper;
  reg.register({ id: 'rock', tag: 'rock', type: 'mesh', rootNode: rock, meshes: [stone, chip] });
  const pebble = CreateBox('pebble', { size: 1 }, scene);
  pebble.parent = stone;
  reg.register({ id: 'pebble', tag: 'pebble', type: 'cubemesh', rootNode: pebble, meshes: [pebble] });
  const cube = CreateBox('cube', { size: 1 }, scene);
  reg.register({ id: 'cube', tag: 'cube', type: 'cubemesh', rootNode: cube, meshes: [cube] });
  const empty = new TransformNode('empty', scene);
  reg.register({ id: 'empty', tag: 'empty', type: 'container', rootNode: empty });
  const api = createScriptEntityApi({ scene, registry: reg, camera, controller: { feetPosition: () => new Vector3() } as unknown as FirstPersonController, worldUrl: 'https://host/world.veml' });
  const warnings: string[] = [];
  const copies = createModelCopies((id) => api.entityModel!(id), (m) => warnings.push(m));
  /** Where a point of the mesh's own lands for copy `i`, in the entity's frame. */
  const placed = (mesh: Mesh, i: number, point: Vector3, root: TransformNode): Vector3 => {
    mesh.computeWorldMatrix(true);
    root.computeWorldMatrix(true);
    // The engine keeps each copy's matrix in the mesh's own terms, and applies the mesh's own after it.
    const world = mesh.thinInstanceGetWorldMatrices()[i]!.multiply(mesh.getWorldMatrix());
    return Vector3.TransformCoordinates(Vector3.TransformCoordinates(point, world), Matrix.Invert(root.getWorldMatrix()));
  };
  return { scene, reg, api, copies, warnings, rock, wrapper, stone, chip, pebble, cube, placed };
}
const near = (a: Vector3, b: [number, number, number]): void => {
  expect(a.x).toBeCloseTo(b[0], 4);
  expect(a.y).toBeCloseTo(b[1], 4);
  expect(a.z).toBeCloseTo(b[2], 4);
};

describe('copies of a model', () => {
  it('are drawn once for each set of numbers, every mesh of the model, and no other entity’s', async () => {
    const w = world();
    expect(w.copies.set('rock', bytes(copy([10, 0, 0]), copy([0, 0, 20]), copy([5, 5, 5])))).toBe(true);
    await w.copies.settled();
    expect(w.stone.thinInstanceCount).toBe(3);
    expect(w.chip.thinInstanceCount).toBe(3);
    expect(w.pebble.thinInstanceCount).toBe(0);
    expect(w.cube.thinInstanceCount).toBe(0);
    expect(w.copies.count('rock')).toBe(3);
  });

  it('land in the entity’s own frame, whatever node the model’s file wraps its meshes in', async () => {
    const w = world();
    const quarter = Math.SQRT1_2;
    w.copies.set('rock', bytes(copy([10, 0, 0]), copy([0, 0, 20], [0, 0, 0, 1], 2), copy([0, 0, 0], [0, quarter, 0, quarter])));
    await w.copies.settled();
    // Where the mesh's own origin stands in the entity's frame with no copies at all: the wrapper's place.
    const origin = new Vector3(0, 0, 0);
    near(w.placed(w.stone, 0, origin, w.rock), [10, 3, 0]);
    // Twice the size is twice as far from the copy's own place.
    near(w.placed(w.stone, 1, origin, w.rock), [0, 6, 20]);
    // A quarter turn about the upright turns the model about the copy's place, wrapper and all.
    const corner = new Vector3(1, 0, 0);
    const plain = Vector3.TransformCoordinates(corner, w.wrapper.computeWorldMatrix(true));
    const turned = Vector3.TransformCoordinates(plain, Matrix.FromQuaternionToRef(new Quaternion(0, quarter, 0, quarter), new Matrix()));
    near(w.placed(w.stone, 2, corner, w.rock), [turned.x, turned.y, turned.z]);
    // Moving the entity moves every copy with it.
    w.rock.position.set(100, 0, 0);
    w.stone.computeWorldMatrix(true);
    const moved = Vector3.TransformCoordinates(origin, w.stone.thinInstanceGetWorldMatrices()[0]!.multiply(w.stone.getWorldMatrix()));
    near(moved, [110, 3, 0]);
  });

  it('carry a tint each, and a turn of any length is taken as the turn it points to', async () => {
    const w = world();
    // A turn about the upright given at five times its length, and a tint that strays past 0 and 1.
    w.copies.set('cube', bytes(copy([1, 0, 0], [0, 3, 0, 4], 1, [1, 0.5, 0.25]), copy([2, 0, 0], [0, 0, 0, 1], 1, [2, -1, 0.5])));
    await w.copies.settled();
    expect(Array.from(w.copies.tintsOf('cube')!)).toEqual([1, 0.5, 0.25, 1, 1, 0, 0.5, 1]);
    const first = w.cube.thinInstanceGetWorldMatrices()[0]!;
    expect(first.getTranslation().x).toBeCloseTo(1, 5);
    // The same turn at length 1 is (0, 0.6, 0, 0.8): nothing is stretched by the length it came at.
    expect(first.m[0]).toBeCloseTo(1 - 2 * 0.36, 5);
    expect(Math.hypot(first.m[0]!, first.m[1]!, first.m[2]!)).toBeCloseTo(1, 5);
  });

  it('take a size for each axis when given thirteen numbers a copy', async () => {
    const w = world();
    // x y z, the turn, three sizes, the tint.
    const wide = [5, 0, 0, 0, 0, 0, 1, 2, 3, 4, 1, 0.5, 0.25];
    const turned = [0, 0, 0, 0, Math.SQRT1_2, 0, Math.SQRT1_2, 2, 3, 4, 1, 1, 1];
    expect(w.copies.set('cube', new Uint8Array(new Float32Array([...wide, ...turned]).buffer), 13)).toBe(true);
    await w.copies.settled();
    expect(w.copies.count('cube')).toBe(2);
    expect(Array.from(w.copies.tintsOf('cube')!)).toEqual([1, 0.5, 0.25, 1, 1, 1, 1, 1]);
    const [first, second] = w.cube.thinInstanceGetWorldMatrices();
    near(Vector3.TransformCoordinates(new Vector3(1, 1, 1), first!), [7, 3, 4]);
    // Sized along the model's own axes first, then turned: a quarter turn about the upright carries its x to the far side of z.
    const p = Vector3.TransformCoordinates(new Vector3(1, 1, 1), second!);
    const want = Vector3.TransformCoordinates(new Vector3(2, 3, 4), Matrix.FromQuaternionToRef(new Quaternion(0, Math.SQRT1_2, 0, Math.SQRT1_2), new Matrix()));
    near(p, [want.x, want.y, want.z]);
    // Thirteen numbers read as eleven, or eleven as thirteen, are not a whole number of copies.
    expect(w.copies.set('cube', new Uint8Array(new Float32Array(wide).buffer), 11)).toBe(false);
    expect(w.copies.set('cube', bytes(copy([1, 0, 0])), 13)).toBe(false);
    expect(w.copies.set('cube', new Uint8Array(new Float32Array(12).fill(1).buffer), 12 as 11)).toBe(false);
    expect(w.copies.count('cube')).toBe(2);
  });

  it('refuse a size that is 0 or less, in either form', async () => {
    const w = world();
    w.copies.set('cube', bytes(copy([1, 0, 0])));
    await w.copies.settled();
    expect(w.copies.set('cube', bytes(copy([2, 0, 0], [0, 0, 0, 1], 0)))).toBe(false);
    expect(w.copies.set('cube', bytes(copy([2, 0, 0], [0, 0, 0, 1], -1)))).toBe(false);
    for (const sizes of [[0, 1, 1], [1, -2, 1], [1, 1, 0]]) {
      expect(w.copies.set('cube', new Uint8Array(new Float32Array([2, 0, 0, 0, 0, 0, 1, ...sizes, 1, 1, 1]).buffer), 13), sizes.join()).toBe(false);
    }
    await w.copies.settled();
    expect(w.cube.thinInstanceGetWorldMatrices().map((m) => m.getTranslation().x)).toEqual([1]);
  });

  it('are given again in place: the same count rewrites the same buffers, another count makes new ones', async () => {
    const w = world();
    w.copies.set('cube', bytes(copy([1, 0, 0]), copy([2, 0, 0])));
    await w.copies.settled();
    const tints = w.copies.tintsOf('cube');
    w.copies.set('cube', bytes(copy([7, 0, 0]), copy([8, 0, 0], [0, 0, 0, 1], 1, [0, 1, 0])));
    await w.copies.settled();
    expect(w.copies.tintsOf('cube')).toBe(tints);
    expect(w.cube.thinInstanceGetWorldMatrices().map((m) => m.getTranslation().x)).toEqual([7, 8]);
    expect(Array.from(tints!.slice(4))).toEqual([0, 1, 0, 1]);
    w.copies.set('cube', bytes(copy([3, 0, 0])));
    await w.copies.settled();
    expect(w.cube.thinInstanceCount).toBe(1);
    expect(w.copies.count('cube')).toBe(1);
  });

  it('are never dropped from view for where the model itself stands', async () => {
    const w = world();
    expect(w.cube.alwaysSelectAsActiveMesh).toBe(false);
    w.copies.set('cube', bytes(copy([5000, 0, 0])));
    await w.copies.settled();
    expect(w.cube.alwaysSelectAsActiveMesh).toBe(true);
    w.copies.set('cube', null);
    await w.copies.settled();
    expect(w.cube.alwaysSelectAsActiveMesh).toBe(false);
  });

  it('give the one model back with null', async () => {
    const w = world();
    w.copies.set('rock', bytes(copy([10, 0, 0]), copy([20, 0, 0])));
    await w.copies.settled();
    expect(w.copies.set('rock', null)).toBe(true);
    await w.copies.settled();
    expect(w.stone.thinInstanceCount).toBe(0);
    expect(w.chip.thinInstanceCount).toBe(0);
    expect(w.copies.count('rock')).toBe(0);
    // And null where there were none is nothing to do.
    expect(w.copies.set('cube', null)).toBe(true);
  });

  it('are refused whole, with what was drawn left as it was, when the numbers are not copies', async () => {
    const w = world();
    w.copies.set('cube', bytes(copy([1, 0, 0])));
    await w.copies.settled();
    const one = copy([2, 0, 0]);
    const wrong: Array<Uint8Array | null | undefined> = [
      new Uint8Array(0),
      new Uint8Array(COPY_FLOATS * 4 - 4),
      new Uint8Array(COPY_FLOATS * 4 + 4),
      new Uint8Array(43),
      bytes(one.map((v, i) => (i === 1 ? NaN : v))),
      bytes(one.map((v, i) => (i === 7 ? Infinity : v))),
      bytes(copy([2, 0, 0], [0, 0, 0, 0])),
      undefined,
    ];
    for (const b of wrong) expect(w.copies.set('cube', b as Uint8Array | null)).toBe(false);
    await w.copies.settled();
    expect(w.cube.thinInstanceGetWorldMatrices().map((m) => m.getTranslation().x)).toEqual([1]);
    expect(w.warnings.length).toBe(1);
  });

  it('are refused for an entity that draws nothing, and for none', async () => {
    const w = world();
    expect(w.copies.set('empty', bytes(copy([1, 0, 0])))).toBe(false);
    expect(w.copies.set('nobody', bytes(copy([1, 0, 0])))).toBe(false);
    expect(w.copies.count('empty')).toBe(0);
  });

  it('hold an entity, and a world, to a number of copies, and give a cleared or deleted entity’s back', async () => {
    const w = world();
    expect(COPY_LIMITS.entity).toBeGreaterThanOrEqual(20_000);
    const full = new Uint8Array(new Float32Array(COPY_LIMITS.entity * COPY_FLOATS).map((_, i) => (i % COPY_FLOATS === 6 || i % COPY_FLOATS >= 7 ? 1 : 0)).buffer);
    expect(w.copies.set('cube', new Uint8Array(new Float32Array((COPY_LIMITS.entity + 1) * COPY_FLOATS).fill(1).buffer))).toBe(false);
    expect(w.copies.set('cube', full)).toBe(true);
    expect(w.copies.count('cube')).toBe(COPY_LIMITS.entity);
    // A world's total: as many entities as fill it, and one more is refused.
    const fit = Math.floor(COPY_LIMITS.world / COPY_LIMITS.entity);
    for (let i = 1; i < fit; i++) {
      const box = CreateBox(`b${i}`, { size: 1 }, w.scene);
      w.reg.register({ id: `b${i}`, tag: `b${i}`, type: 'cubemesh', rootNode: box, meshes: [box] });
      expect(w.copies.set(`b${i}`, full)).toBe(true);
    }
    const left = COPY_LIMITS.world - fit * COPY_LIMITS.entity;
    const over = new Uint8Array(new Float32Array((left + 1) * COPY_FLOATS).fill(1).buffer);
    expect(w.copies.set('rock', over)).toBe(false);
    expect(w.warnings.at(-1)).toContain(String(COPY_LIMITS.world));
    expect(w.copies.set('cube', null)).toBe(true);
    expect(w.copies.set('rock', over)).toBe(true);
    expect(w.api.delete('rock')).toBe(true);
    expect(w.copies.count('rock')).toBe(0);
    expect(w.copies.set('cube', over)).toBe(true);
  });
});

describe('from a script', () => {
  let baseModule: QuickJSWASMModule;
  beforeAll(async () => {
    baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
  });

  it('SetCopies takes a Float32Array of eleven numbers a copy; SetCopiesFrom asks the store for a count of them; the last call wins', async () => {
    const w = world();
    const asked: Array<{ name: string; bytes: number; stop: AbortSignal | undefined; answer: (b: Uint8Array | null) => void }> = [];
    const host: WorldosScriptHost = {
      request: async () => null,
      subscribe: () => null,
      unsubscribe: () => false,
      data: (_plugin, name, wanted, stop) => new Promise<Uint8Array | null>((resolve) => void asked.push({ name, bytes: wanted, stop, answer: resolve })),
    };
    const people = { hintsGet: (key: string) => (key === 'placements.src' ? 'https://worlds.example/p.json' : null), worldos: () => host } as unknown as PeopleScriptHost;
    const sandbox: Sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), { entityApi: w.api, peopleHost: people });
    const value = (code: string): unknown => {
      const r = sandbox.evaluate(code);
      expect(r.ok, `${code}: ${JSON.stringify(r)}`).toBe(true);
      return (r as { value: unknown }).value;
    };
    const turn = async (): Promise<void> => {
      for (let i = 0; i < 4; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        sandbox.tick(16);
      }
    };
    try {
      value(`var cube = Entity.Get('cube'); var results = {};
             function later(key, promise) { results[key] = 'waiting'; promise.then(function (ok) { results[key] = ok; }, function () { results[key] = 'rejected'; }); }
             0`);
      expect(value('cube.SetCopies(new Float32Array([4,0,0, 0,0,0,1, 1, 1,1,1,  6,0,0, 0,0,0,1, 1, 1,1,1]))')).toBe(true);
      await turn();
      expect(w.cube.thinInstanceGetWorldMatrices().map((m) => m.getTranslation().x)).toEqual([4, 6]);
      for (const wrong of ['new Float32Array(10)', '[4,0,0, 0,0,0,1, 1, 1,1,1]', 'new Float64Array(11)', 'undefined', '"rocks"']) expect(value(`cube.SetCopies(${wrong})`), wrong).toBe(false);
      value(`later('a', cube.SetCopiesFrom('terrain', 'rocks', 3)); later('none', cube.SetCopiesFrom('terrain', 'rocks', 0)); later('many', cube.SetCopiesFrom('terrain', 'rocks', ${COPY_LIMITS.entity + 1})); later('half', cube.SetCopiesFrom('terrain', 'rocks', 2.5)); 0`);
      expect(asked.map((a) => [a.name, a.bytes])).toEqual([['rocks', 3 * COPY_FLOATS * 4]]);
      asked[0]!.answer(bytes(copy([1, 0, 0]), copy([2, 0, 0]), copy([3, 0, 0])));
      await turn();
      expect([value('results.a'), value('results.none'), value('results.many'), value('results.half')]).toEqual([true, false, false, false]);
      expect(w.cube.thinInstanceCount).toBe(3);
      // Thirteen numbers a copy, when the script says so; any other number is refused.
      expect(value('cube.SetCopies(new Float32Array([4,0,0, 0,0,0,1, 1,2,3, 1,1,1]), 13)')).toBe(true);
      expect(value('cube.SetCopies(new Float32Array([4,0,0, 0,0,0,1, 1,2,3, 1,1,1]), 12)')).toBe(false);
      expect(value('cube.SetCopies(new Float32Array([4,0,0, 0,0,0,1, 1,2,3, 1,1,1]))')).toBe(false);
      value(`later('wide', cube.SetCopiesFrom('terrain', 'rocks', 2, 13)); later('odd', cube.SetCopiesFrom('terrain', 'rocks', 2, 12)); 0`);
      expect(asked.slice(1).map((a) => [a.name, a.bytes])).toEqual([['rocks', 2 * 13 * 4]]);
      asked[1]!.answer(new Uint8Array(new Float32Array([1,0,0, 0,0,0,1, 1,2,3, 1,1,1, 2,0,0, 0,0,0,1, 1,2,3, 1,1,1]).buffer));
      await turn();
      expect([value('results.wide'), value('results.odd')]).toEqual([true, false]);
      expect(w.cube.thinInstanceCount).toBe(2);
      asked.splice(1, 1);
      // A fill still being read is overtaken by copies the script gives itself.
      value(`later('b', cube.SetCopiesFrom('terrain', 'rocks', 1)); cube.SetCopies(null); 0`);
      expect(asked[1]!.stop?.aborted).toBe(true);
      asked[1]!.answer(bytes(copy([9, 0, 0])));
      await turn();
      expect(value('results.b')).toBe(false);
      expect(w.cube.thinInstanceCount).toBe(0);
    } finally {
      sandbox.dispose();
    }
  });
});
