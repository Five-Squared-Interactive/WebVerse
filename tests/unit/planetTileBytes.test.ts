// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What a far tile costs once the planet view holds it: the vertex data it
 * keeps, on the GPU and in the page. A tile is written as the planet server
 * writes one (ground in parts, water, 16-bit indices; position, normal and
 * colour as floats and a texture coordinate) and read by the real glTF
 * reader.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { createPlanetView } from '../../src/scene/planet/planetView';
import type { VemlPlanet } from '../../src/veml/documentModel';

const R = 25000;

/** A grid of `n`×`n` cells, two triangles a cell, each triangle with its own three vertices (a face its own normal and colour). */
function part(n: number, size: number): { positions: Float32Array; normals: Float32Array; colours: Float32Array; uvs: Float32Array; indices: Uint16Array } {
  const verts = n * n * 6;
  const positions = new Float32Array(verts * 3);
  const normals = new Float32Array(verts * 3);
  const colours = new Float32Array(verts * 3);
  const uvs = new Float32Array(verts * 2);
  const indices = new Uint16Array(verts);
  let v = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const corners = [[i, j], [i + 1, j], [i, j + 1], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
      for (const [x, z] of corners) {
        positions.set([(x! / n - 0.5) * size, R, (z! / n - 0.5) * size], v * 3);
        normals.set([0, 1, 0], v * 3);
        colours.set([0.2, 0.5, 0.1], v * 3);
        uvs.set([0.5, 0.5], v * 2);
        indices[v] = v;
        v++;
      }
    }
  }
  return { positions, normals, colours, uvs, indices };
}

/**
 * A .glb of ground in two parts and one part of water, as the planet server writes a plain tile; or, lean, as a
 * plain cut is written now: the ground one part (its skirt in it), its colour four 16-bit numbers.
 */
function plainTile(leanGround = false): ArrayBuffer {
  const parts = leanGround
    ? [{ ...part(20, 200), material: 0 }, { ...part(10, 200), material: 1 }]
    : [{ ...part(20, 200), material: 0 }, { ...part(10, 200), material: 0 }, { ...part(10, 200), material: 1 }];
  const chunks: Uint8Array[] = [];
  const views: object[] = [];
  const accessors: object[] = [];
  let offset = 0;
  const add = (data: ArrayBufferView, type: string, componentType: number, count: number, target: number, extra: object = {}, byteStride?: number): number => {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const padded = new Uint8Array(Math.ceil(bytes.length / 4) * 4);
    padded.set(bytes);
    chunks.push(padded);
    views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target, ...(byteStride ? { byteStride } : {}) });
    offset += padded.length;
    accessors.push({ bufferView: views.length - 1, componentType, count, type, ...extra });
    return accessors.length - 1;
  };
  const primitives = parts.map((p) => {
    const count = p.positions.length / 3;
    let min = [Infinity, Infinity, Infinity];
    let max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < count; i++) {
      const c = [p.positions[i * 3]!, p.positions[i * 3 + 1]!, p.positions[i * 3 + 2]!];
      min = min.map((m, k) => Math.min(m, c[k]!));
      max = max.map((m, k) => Math.max(m, c[k]!));
    }
    return {
      attributes: {
        POSITION: add(p.positions, 'VEC3', 5126, count, 34962, { min, max }),
        // The water's normals padded to four floats a point (a stride of 16), as a padded attribute is written: the
        // GPU holds the padding too.
        NORMAL:
          p.material === 1
            ? add(Float32Array.from({ length: count * 4 }, (_, i) => (i % 4 === 3 ? 0 : p.normals[Math.floor(i / 4) * 3 + (i % 4)]!)), 'VEC3', 5126, count, 34962, {}, 16)
            : add(p.normals, 'VEC3', 5126, count, 34962),
        // The water's colour as four 16-bit numbers, as a leaner tile writes it; the ground's as three floats.
        COLOR_0:
          p.material === 1 || leanGround
            ? add(Uint16Array.from({ length: count * 4 }, (_, i) => Math.round((i % 4 === 3 ? 1 : p.colours[Math.floor(i / 4) * 3 + (i % 4)]!) * 65535)), 'VEC4', 5123, count, 34962, { normalized: true })
            : add(p.colours, 'VEC3', 5126, count, 34962),
        TEXCOORD_0: add(p.uvs, 'VEC2', 5126, count, 34962),
      },
      indices: add(p.indices, 'SCALAR', 5123, p.indices.length, 34963),
      material: p.material,
    };
  });
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives }],
    materials: [{ name: 'ground', pbrMetallicRoughness: { metallicFactor: 0 } }, { name: 'water', pbrMetallicRoughness: { metallicFactor: 0 } }],
    buffers: [{ byteLength: offset }],
    bufferViews: views,
    accessors,
  };
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonChunk = new Uint8Array(Math.ceil(text.length / 4) * 4).fill(0x20);
  jsonChunk.set(text);
  const bin = new Uint8Array(offset);
  let at = 0;
  for (const c of chunks) {
    bin.set(c, at);
    at += c.length;
  }
  const out = new Uint8Array(12 + 8 + jsonChunk.length + 8 + bin.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, out.length, true);
  dv.setUint32(12, jsonChunk.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonChunk, 20);
  dv.setUint32(20 + jsonChunk.length, bin.length, true);
  dv.setUint32(24 + jsonChunk.length, 0x004e4942, true);
  out.set(bin, 28 + jsonChunk.length);
  return out.buffer;
}

/**
 * A planet whose one tile has `sphere` as its volume: one round the eye (which
 * the view puts out at twice the planet's radius here), or a small one at the
 * planet's centre, far from it.
 */
const ROUND_THE_EYE: [number, number, number, number] = [0, 0, 0, 3 * R];
async function aPlanetWithOneTile(sphere: [number, number, number, number], leanGround = false) {
  const { loadGlbContainer } = await import('../../src/engine/gltfChunk');
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('c', new Vector3(0, R + 2, 0), scene);
  const tileset = { asset: { version: '1.1' }, geometricError: 1000, root: { boundingVolume: { sphere }, geometricError: 0, refine: 'REPLACE', content: { uri: 'far.glb' } } };
  const fetchImpl = async (url: string) => {
    if (url.endsWith('p.json')) return new Response(JSON.stringify({ format: 'planet/1', terrain: 'terrain/tileset.json' }), { status: 200 });
    if (url.endsWith('tileset.json')) return new Response(JSON.stringify(tileset), { status: 200 });
    return new Response(plainTile(leanGround), { status: 200 });
  };
  const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
  const view = await createPlanetView({
    scene,
    camera,
    planet,
    fragment: '',
    fetchImpl,
    loadGlb: (bytes, name) => loadGlbContainer(bytes, scene, name, 'webgl'),
    warn: () => {},
  });
  for (let i = 0; i < 40; i++) {
    view.tick(100);
    await new Promise((r) => setTimeout(r, 0));
  }
  return { view, engine, scene };
}

/** The tile's meshes with vertices, and whether the page still holds their positions. */
const tileMeshes = (scene: Scene): Mesh[] => scene.meshes.filter((m) => m.getTotalVertices() > 0) as Mesh[];
const pageHolds = (m: Mesh): boolean => m.getVerticesData('position', false, false) !== null;
type Held = {
  held: number;
  shown: number;
  bytes: number;
  page: number;
  byDepth: Record<string, number>;
  letGo: Record<'unwanted' | 'coarser' | 'furthest', Record<string, number>>;
  askedAgain: Record<string, number>;
};
const lastHeld = (): Held => (performance.getEntriesByName('webverse:planet-held').at(-1) as PerformanceMark).detail as Held;

describe('a far tile held by the planet view', () => {
  it('draws ground whose colour is four 16-bit numbers opaque, its colour kept as written; water keeps its opacity', async () => {
    // The glTF reader marks any mesh with a four-part colour as having vertex alpha, and a mesh so marked is
    // drawn blended: sorted with the see-through things, never hiding the sun. Far ground is opaque.
    const { view, engine, scene } = await aPlanetWithOneTile(ROUND_THE_EYE, true);
    const ground = tileMeshes(scene).filter((m) => m.material?.name === 'ground');
    const water = tileMeshes(scene).filter((m) => m.material?.name === 'water');
    expect(ground.length).toBeGreaterThan(0);
    for (const m of ground) {
      expect(m.hasVertexAlpha, m.name).toBe(false);
      expect(m.material!.needAlphaBlendingForMesh(m), m.name).toBe(false);
    }
    for (const m of water) expect(m.hasVertexAlpha, m.name).toBe(true);
    // The one part is not merged, so its colour stays as written: four 16-bit numbers, not floats.
    for (const m of ground) expect(m.getVertexBuffer('color')!.type, m.name).toBe(5123);
    view.dispose();
    engine.dispose();
  });

  it('keeps no copy of its vertices in the page once it is far from the visitor, only what the GPU draws', async () => {
    performance.clearMarks();
    const { view, engine, scene } = await aPlanetWithOneTile([0, 0, 0, 100]);
    const meshes = tileMeshes(scene);
    expect(meshes.length).toBeGreaterThan(0);
    for (const m of meshes) expect(pageHolds(m), m.name).toBe(false);
    // Still drawn as it was: its bounds are kept.
    for (const m of meshes) expect(m.getBoundingInfo().boundingSphere.radius).toBeGreaterThan(0);
    const held = lastHeld();
    expect(held.bytes).toBeGreaterThan(0);
    expect(held.page).toBe(0);
    // Since the view began: how many tiles each rule let go, and how many let go were asked for again, by depth.
    expect(held.letGo).toEqual({ unwanted: {}, coarser: {}, furthest: {} });
    expect(held.askedAgain).toEqual({});
    view.dispose();
    engine.dispose();
  });

  it('keeps its vertices in the page while the visitor is near it, for the ground under them and the blocks over it', async () => {
    performance.clearMarks();
    const { view, engine, scene } = await aPlanetWithOneTile(ROUND_THE_EYE);
    const meshes = tileMeshes(scene);
    expect(meshes.length).toBeGreaterThan(0);
    for (const m of meshes) expect(pageHolds(m), m.name).toBe(true);
    expect(lastHeld().page).toBeGreaterThan(0);
    view.dispose();
    engine.dispose();
  });

  it('keeps no copy of a tile some 800 m off: the page reads none past the blocks’ reach and the visitor’s own column', async () => {
    performance.clearMarks();
    // The eye stands at twice the radius on the -x axis in this harness; this tile's volume is about 800 m from it.
    const { view, engine, scene } = await aPlanetWithOneTile([-2 * R + 900, 0, 0, 100]);
    const meshes = tileMeshes(scene);
    expect(meshes.length).toBeGreaterThan(0);
    for (const m of meshes) expect(pageHolds(m), m.name).toBe(false);
    view.dispose();
    engine.dispose();
  });

  it('marks what the GPU holds as it is laid out, padding included, split by the tile’s depth in the tree', async () => {
    performance.clearMarks();
    const { view, engine, scene } = await aPlanetWithOneTile(ROUND_THE_EYE);
    let gpu = 0;
    for (const m of tileMeshes(scene)) {
      for (const k of m.getVerticesDataKinds()) {
        const vb = m.getVertexBuffer(k)!;
        // A point's share of its buffer is its stride: the padding a padded attribute is written with is held too.
        gpu += m.getTotalVertices() * vb.byteStride;
      }
      gpu += m.getTotalIndices() * (m.getIndices(false, false) instanceof Uint16Array ? 2 : 4);
    }
    const held = lastHeld();
    expect(held.bytes).toBe(gpu);
    expect(Object.values(held.byDepth).reduce((a, b) => a + b, 0)).toBe(held.bytes);
    view.dispose();
    engine.dispose();
  });
});
