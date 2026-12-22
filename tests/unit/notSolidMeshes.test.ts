// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * A model made of lines or points is never solid.
 *
 * The walking collider tests every solid mesh as triangles: three indices
 * at a time. A model whose primitive is lines or points has no triangles,
 * and one whose index count is not a multiple of three has an index missing
 * where the collider reads its third, which throws inside the frame and
 * stops the picture. So a mesh the loader brings in that is not made of
 * triangles cannot be made solid, whatever the document or a script says of
 * its entity afterwards. A triangle mesh is solid as before.
 *
 * The models here are built in the test: one primitive each, of the mode
 * and index count the case names.
 */
import '@babylonjs/core/Collisions/collisionCoordinator';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';

// The loader's module is fetched as the client fetches it, never imported outright.
let loadGlbContainer: typeof import('../../src/engine/gltfChunk').loadGlbContainer;
let madeOfTriangles: typeof import('../../src/engine/gltfChunk').madeOfTriangles;
beforeAll(async () => {
  ({ loadGlbContainer, madeOfTriangles } = await import('../../src/engine/gltfChunk'));
});

const POINTS = 0;
const LINES = 1;
const LINE_STRIP = 3;
const TRIANGLES = 4;
/** The square as triangles, facing both ways. */
const SQUARE = [0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2];

/** A glb of one primitive in `mode`, drawing `indices` over the corners of a two-metre square standing at the origin. */
function glb(mode: number, indices: number[] | null): ArrayBuffer {
  const corners = [-1, 0, 0, 1, 0, 0, 1, 2, 0, -1, 2, 0];
  const positions = new Float32Array(corners);
  const index = new Uint16Array(indices ?? []);
  const indexBytes = Math.ceil(index.byteLength / 4) * 4;
  const bin = new Uint8Array(positions.byteLength + indexBytes);
  bin.set(new Uint8Array(positions.buffer), 0);
  bin.set(new Uint8Array(index.buffer), positions.byteLength);
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'shape' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode, ...(indices ? { indices: 1 } : {}) }] }],
    buffers: [{ byteLength: bin.byteLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positions.byteLength },
      ...(indices ? [{ buffer: 0, byteOffset: positions.byteLength, byteLength: index.byteLength }] : []),
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [-1, 0, 0], max: [1, 2, 0] },
      ...(indices ? [{ bufferView: 1, componentType: 5123, count: index.length, type: 'SCALAR' }] : []),
    ],
  };
  let text = JSON.stringify(json);
  while (text.length % 4 !== 0) text += ' ';
  const jsonBytes = new TextEncoder().encode(text);
  const total = 12 + 8 + jsonBytes.byteLength + 8 + bin.byteLength;
  const out = new DataView(new ArrayBuffer(total));
  out.setUint32(0, 0x46546c67, true);
  out.setUint32(4, 2, true);
  out.setUint32(8, total, true);
  out.setUint32(12, jsonBytes.byteLength, true);
  out.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(out.buffer).set(jsonBytes, 20);
  const at = 20 + jsonBytes.byteLength;
  out.setUint32(at, bin.byteLength, true);
  out.setUint32(at + 4, 0x004e4942, true);
  new Uint8Array(out.buffer).set(bin, at + 8);
  return out.buffer;
}

let engine: NullEngine;
let scene: Scene;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});

/** The model's drawn meshes, in the scene, each marked solid as every caller of the loader marks them. */
async function solidModel(mode: number, indices: number[] | null): Promise<AbstractMesh[]> {
  const container = await loadGlbContainer(glb(mode, indices), scene, 'shape.glb');
  container.addAllToScene();
  const drawn = container.meshes.filter((m) => m.getTotalVertices() > 0);
  expect(drawn.length).toBeGreaterThan(0);
  for (const m of container.meshes) m.checkCollisions = true;
  for (const m of container.meshes) m.computeWorldMatrix(true);
  return drawn;
}

/** Walks a visitor's capsule from in front of the square at the origin through to behind it; where it ends up. */
function walkThrough(): Vector3 {
  const walker = new Mesh('walker', scene);
  walker.ellipsoid = new Vector3(0.3, 0.9, 0.3);
  walker.ellipsoidOffset = new Vector3(0, 0.9, 0);
  walker.position.set(0, 0.1, -2);
  walker.computeWorldMatrix(true);
  for (let step = 0; step < 16; step += 1) {
    // As the client's own walker does before each move: the move starts from where the last one ended.
    walker.computeWorldMatrix(true);
    walker.moveWithCollisions(new Vector3(0, 0, 0.25));
  }
  return walker.position.clone();
}

describe('a model whose primitive is not triangles', () => {
  it('of two-index lines is not solid, and walking into it neither throws nor stops the visitor', async () => {
    const meshes = await solidModel(LINES, [0, 1]);
    let end: Vector3 | undefined;
    expect(() => (end = walkThrough())).not.toThrow();
    expect(end!.z).toBeCloseTo(2, 3);
    for (const m of meshes) expect(m.checkCollisions, m.name).toBe(false);
  });

  it('of lines whose index count happens to be a multiple of three is not solid either', async () => {
    const meshes = await solidModel(LINES, [0, 1, 1, 2, 2, 3]);
    for (const m of meshes) expect(m.checkCollisions, m.name).toBe(false);
    expect(walkThrough().z).toBeCloseTo(2, 3);
  });

  it('of a line strip, or of points with or without indices, is not solid', async () => {
    for (const [mode, indices] of [
      [LINE_STRIP, [0, 1, 2, 3]],
      // Three indices each: only how they are drawn says these are not a triangle.
      [LINE_STRIP, [0, 1, 2]],
      [POINTS, [0, 1, 2]],
      [POINTS, [0, 1, 2, 3]],
      [POINTS, null],
    ] as const) {
      const meshes = await solidModel(mode, indices ? [...indices] : null);
      for (const m of meshes) expect(m.checkCollisions, `mode ${mode}`).toBe(false);
    }
    expect(() => walkThrough()).not.toThrow();
  });

  it('stays not solid however often it is made solid again', async () => {
    const [mesh] = await solidModel(LINES, [0, 1]);
    for (let i = 0; i < 3; i += 1) {
      mesh!.checkCollisions = false;
      mesh!.checkCollisions = true;
    }
    expect(mesh!.checkCollisions).toBe(false);
    expect(() => walkThrough()).not.toThrow();
  });
});

describe('a triangle model whose index count is not a multiple of three', () => {
  it('of five indices is not solid, and walking into it does not throw', async () => {
    const meshes = await solidModel(TRIANGLES, [0, 1, 2, 0, 2]);
    expect(() => walkThrough()).not.toThrow();
    for (const m of meshes) expect(m.checkCollisions, m.name).toBe(false);
  });
});

describe('a model made of triangles', () => {
  it('is solid when it is made solid, and stops the visitor, as before', async () => {
    const meshes = await solidModel(TRIANGLES, SQUARE);
    for (const m of meshes) expect(m.checkCollisions, m.name).toBe(true);
    // The capsule's radius short of the square.
    expect(walkThrough().z).toBeLessThan(-0.25);
  });

  it('is not solid until something makes it so, and can be made not solid again', async () => {
    const container = await loadGlbContainer(glb(TRIANGLES, SQUARE), scene, 'shape.glb');
    container.addAllToScene();
    const mesh = container.meshes.find((m) => m.getTotalVertices() > 0)!;
    expect(mesh.checkCollisions).toBe(false);
    mesh.checkCollisions = true;
    expect(mesh.checkCollisions).toBe(true);
    mesh.checkCollisions = false;
    expect(mesh.checkCollisions).toBe(false);
    expect(walkThrough().z).toBeCloseTo(2, 3);
  });
});

describe('the rule itself', () => {
  it('reads a mesh by how it is drawn and by its index counts', async () => {
    const lines = (await solidModel(LINES, [0, 1]))[0]!;
    const triangles = (await solidModel(TRIANGLES, SQUARE))[0]!;
    const five = (await solidModel(TRIANGLES, [0, 1, 2, 0, 2]))[0]!;
    expect(madeOfTriangles(lines)).toBe(false);
    expect(madeOfTriangles(triangles)).toBe(true);
    expect(madeOfTriangles(five)).toBe(false);
    // A node with nothing to draw has nothing to collide with, and is left as it is.
    expect(madeOfTriangles(new Mesh('empty', scene))).toBe(true);
  });
});
