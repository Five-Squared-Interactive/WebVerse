// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * An area's chunks near the viewer (specs/veml/profiles/planet-cube-sphere.md,
 * Areas and chunks): which chunks are asked for, how they are drawn, and the
 * hand-over, where the terrain under a column is cut away only once all of
 * that column's chunks have arrived.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { SubMesh } from '@babylonjs/core/Meshes/subMesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { MultiMaterial } from '../../src/engine/shaderImports';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { probeWalkableSurfaceY } from '../../src/controller/groundProbe';
import { areaToPlanet, readCubeSphere, slotOfGrid } from '../../src/scene/planet/cubeSphere';
import { createAreaChunks } from '../../src/scene/planet/areaChunks';
import { isCompileAhead } from '../../src/engine/compileAhead';
import { anchorTransform } from '../../src/scene/planet/planetView';
import { geoOf, type Vec3 } from '../../src/scene/planet/planetFrame';

const R = 25000;
const cs = readCubeSphere(
  {
    scheme: 'https://www.fivesqd.com/schemas/veml/4.0/profiles/planet/schemes/cube-sphere/1',
    tilesPerFaceEdge: 32,
    tileBlocks: 1227,
    areasPerFaceEdge: 2,
    altitudeZeroY: -0.5,
    areas: [{ slot: 'pz,0,1', chunks: 'area/a/chunk/{x}_{y}_{z}.glb' }],
  },
  'https://x.example/planet.json',
).surface!;
const slot = slotOfGrid(cs, 'pz', 9816.5, 29448.5)!;
const here = geoOf(areaToPlanet(cs, R, slot, [0, 129.5, 0]), R);
const anchor = anchorTransform(R, here.lat, here.lon, 0);
const toScene = (p: Vec3) => anchor.apply(p);
const fromScene = (s: Vec3) => anchor.unapply(s);
const sceneOf = (a: Vec3) => toScene(areaToPlanet(cs, R, slot, a));

/** Terrain over area x, z in [−half, half], `step` blocks apart, its surface at block y 129.5 (the top of block 129). */
function terrainTile(scene: Scene, half = 48, step = 2): Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const n = (2 * half) / step + 1;
  for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) positions.push(...sceneOf([-half + step * i, 129.5, -half + step * k]));
  for (let k = 0; k < n - 1; k++)
    for (let i = 0; i < n - 1; i++) {
      const a = k * n + i;
      indices.push(a, a + 1, a + n, a + 1, a + n + 1, a + n);
    }
  const m = new Mesh('terrain', scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.applyToMesh(m);
  return m;
}

describe('an area’s chunks', () => {
  it('asks for the chunks around the viewer, nearest first, stands them on the blocks, and cuts the terrain only under complete columns', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const tile = terrainTile(scene);
    const fullIndices = tile.getTotalIndices();
    const fetched: string[] = [];
    const fetchImpl = async (url: string) => {
      fetched.push(url);
      if (url.endsWith('/16_128_16.glb')) return new Response('', { status: 500 });
      if (/_128_/.test(url)) return new Response(new Uint8Array([1]), { status: 200 });
      return new Response(null, { status: 204 });
    };
    // A chunk: one slab of blocks at y 129, in the area's coordinates, as a loaded glTF's root would hold it.
    const loadGlb = async (_bytes: ArrayBuffer, name: string) => {
      const [, x, y, z] = /\/(-?\d+)_(-?\d+)_(-?\d+)\.glb$/.exec(name)!.map(Number);
      const c = new AssetContainer(scene);
      const m = CreateBox('blocks', { width: 16, depth: 16, height: 1 }, scene);
      scene.removeMesh(m);
      m.position.set(x! + 7.5, y! + 1, z! + 7.5);
      const mat = new StandardMaterial('ground', scene);
      scene.removeMaterial(mat);
      m.material = mat;
      c.meshes.push(m);
      c.materials.push(mat);
      return c;
    };
    const chunks = createAreaChunks({ scene, surface: cs, radius: R, fetchImpl, loadGlb, warn: () => {} });
    const feet = sceneOf([0, 129.5, 0]);
    const state = { toScene, fromScene, feet, active: true, tiles: [{ url: 't', meshes: [tile] }] };
    for (let i = 0; i < 60; i++) {
      chunks.update(state);
      await chunks.idle();
    }
    // The viewer's own column comes first.
    expect(fetched.slice(0, 2).sort()).toEqual(['https://x.example/area/a/chunk/0_112_0.glb', 'https://x.example/area/a/chunk/0_128_0.glb']);
    // Only columns the terrain reaches, and only the levels its heights need.
    expect(fetched.every((u) => /_(112|128)_/.test(u))).toBe(true);
    expect(new Set(fetched).size).toBe(fetched.length);

    // The blocks are drawn and stood on.
    const walk = chunks.walkable();
    expect(walk.length).toBeGreaterThan(0);
    expect(walk.every((m) => m.checkCollisions)).toBe(true);
    const at = sceneOf([8, 129.5, 8]);
    expect(probeWalkableSurfaceY(() => walk, at[0], at[2])).toBeCloseTo(at[1], 0);

    // The terrain is cut under the complete column, and kept under the one whose chunk failed.
    expect(tile.getTotalIndices()).toBeLessThan(fullIndices);
    expect(probeWalkableSurfaceY(() => [tile], at[0], at[2])).toBeNull();
    const failed = sceneOf([24, 129.5, 24]);
    expect(probeWalkableSurfaceY(() => [tile], failed[0], failed[2])).toBeCloseTo(failed[1], 1);

    // From altitude, the chunks are put away and the terrain is whole again.
    chunks.update({ ...state, active: false });
    expect(tile.getTotalIndices()).toBe(fullIndices);
    expect(chunks.walkable()).toEqual([]);
    expect(walk.every((m) => !m.isEnabled())).toBe(true);

    chunks.dispose();
    expect(scene.meshes.filter((m) => m.name === 'blocks')).toEqual([]);
    engine.dispose();
  });

  it('hides what a tile draws standing on its ground, one instance at a time, where the chunks under it have arrived', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const tile = terrainTile(scene);
    const fetchImpl = async (url: string) => {
      if (url.endsWith('/16_128_16.glb')) return new Response('', { status: 500 });
      if (/_128_/.test(url)) return new Response(new Uint8Array([1]), { status: 200 });
      return new Response(null, { status: 204 });
    };
    const loadGlb = async () => {
      const c = new AssetContainer(scene);
      const m = CreateBox('blocks', { width: 16, depth: 16, height: 1 }, scene);
      scene.removeMesh(m);
      c.meshes.push(m);
      return c;
    };
    // What the tile draws standing on its ground: one shape, drawn twice, over a column that will be complete and
    // over the one whose chunk fails.
    const standing = CreateBox('standins', { size: 1 }, scene);
    const placed = [sceneOf([8, 132, 8]), sceneOf([24, 132, 24])];
    const matrices = new Float32Array(32);
    placed.forEach((p, i) => Matrix.Compose(new Vector3(3, 6, 3), Quaternion.Identity(), new Vector3(...p)).copyToArray(matrices, i * 16));
    // As the glTF loader hands instances over: in a buffer drawn from as it is, which takes no changes.
    standing.thinInstanceSetBuffer('matrix', matrices, 16, true);
    const chunks = createAreaChunks({ scene, surface: cs, radius: R, fetchImpl, loadGlb, warn: () => {} });
    const state = { toScene, fromScene, feet: sceneOf([0, 129.5, 0]), active: true, tiles: [{ url: 't', meshes: [tile, standing] }] };
    for (let i = 0; i < 60; i++) {
      chunks.update(state);
      await chunks.idle();
    }
    const scaleOf = (i: number) => {
      const s = new Vector3();
      // The buffer the instances are drawn from, as handed over.
      Matrix.FromArray((standing as unknown as { _thinInstanceDataStorage: { matrixData: Float32Array } })._thinInstanceDataStorage.matrixData, i * 16).decompose(s);
      return s;
    };
    // What is drawn from takes the change: the instances are drawn from a buffer that can be changed.
    const storage = (standing as unknown as { _thinInstanceDataStorage: { matrixBuffer: { isUpdatable(): boolean } | null } })._thinInstanceDataStorage;
    expect(storage.matrixBuffer?.isUpdatable()).toBe(true);
    // Over the complete column it is gone; over the column whose chunk failed it stands as it came.
    expect(scaleOf(0).length()).toBeLessThan(1e-6);
    expect(scaleOf(1).y).toBeCloseTo(6, 5);
    // Its shape is left whole: an instance is hidden, never the triangles all its instances share.
    expect(standing.getTotalIndices()).toBe(36);
    // From altitude, every instance stands again.
    chunks.update({ ...state, active: false });
    expect(scaleOf(0).y).toBeCloseTo(6, 5);
    chunks.dispose();
    engine.dispose();
  });

  it('cuts a tile of several parts part by part: each keeps only its own triangles and its material, and gets them all back', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    // Terrain over area x, z in [−48, 48], its west triangles in part 0 and its east ones in part 1.
    const half = 48, step = 2, n = (2 * half) / step + 1;
    const xOf = (v: number) => -half + step * (v % n);
    const positions: number[] = [];
    for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) positions.push(...sceneOf([-half + step * i, 129.5, -half + step * k]));
    const west: number[] = [], east: number[] = [];
    for (let k = 0; k < n - 1; k++)
      for (let i = 0; i < n - 1; i++) {
        const a = k * n + i;
        for (const t of [[a, a + 1, a + n], [a + 1, a + n + 1, a + n]]) (t.every((v) => xOf(v) <= 0) ? west : east).push(...t);
      }
    const tile = new Mesh('terrain', scene);
    const vd = new VertexData();
    vd.positions = positions;
    vd.indices = [...west, ...east];
    vd.applyToMesh(tile);
    const multi = new MultiMaterial('ground', scene);
    multi.subMaterials.push(new StandardMaterial('ground', scene), new StandardMaterial('ground', scene));
    tile.material = multi;
    tile.subMeshes = [];
    new SubMesh(0, 0, n * n, 0, west.length, tile);
    new SubMesh(1, 0, n * n, west.length, east.length, tile);
    // A failed chunk on each side keeps some of each part.
    const fetchImpl = async (url: string) => {
      if (url.endsWith('/16_128_16.glb') || url.endsWith('/-32_128_-32.glb')) return new Response('', { status: 500 });
      return /_128_/.test(url) ? new Response(new Uint8Array([1]), { status: 200 }) : new Response(null, { status: 204 });
    };
    const loadGlb = async () => {
      const c = new AssetContainer(scene);
      const m = CreateBox('blocks', { size: 1 }, scene);
      scene.removeMesh(m);
      c.meshes.push(m);
      return c;
    };
    const chunks = createAreaChunks({ scene, surface: cs, radius: R, fetchImpl, loadGlb, warn: () => {} });
    const state = { toScene, fromScene, feet: sceneOf([0, 129.5, 0]), active: true, tiles: [{ url: 't', meshes: [tile] }] };
    for (let i = 0; i < 60; i++) {
      chunks.update(state);
      await chunks.idle();
    }
    // Cut: fewer triangles, and each part still only its own side's, under its own material.
    const parts = () =>
      tile.subMeshes.map((s) => {
        const ix = tile.getIndices()!.slice(s.indexStart, s.indexStart + s.indexCount);
        return { material: s.materialIndex, count: s.indexCount, westOnly: [...ix].every((v) => xOf(v) <= 0), eastOnly: [...ix].every((v) => xOf(v) >= 0) };
      });
    expect(tile.getTotalIndices()).toBeLessThan(west.length + east.length);
    const cut = parts();
    expect(cut.find((p) => p.material === 0)!.westOnly).toBe(true);
    expect(cut.find((p) => p.material === 1)!.eastOnly).toBe(true);
    expect(cut.reduce((s, p) => s + p.count, 0)).toBe(tile.getTotalIndices());
    // Put away: the parts are whole again.
    chunks.update({ ...state, active: false });
    expect(parts().map((p) => [p.material, p.count])).toEqual([[0, west.length], [1, east.length]]);
    chunks.dispose();
    engine.dispose();
  });

  it('keeps each cut part of a tile held in place bounded where it is drawn, so the view never culls it as out of sight', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    // As the planet view hangs its tiles: in the planet's frame under a node that carries them into the scene, held there.
    const half = 48, step = 2, n = (2 * half) / step + 1;
    const xOf = (v: number) => -half + step * (v % n);
    const lift: Vec3 = [3000, -2000, 1000];
    const positions: number[] = [];
    for (let k = 0; k < n; k++)
      for (let i = 0; i < n; i++) {
        const s = sceneOf([-half + step * i, 129.5, -half + step * k]);
        positions.push(s[0] - lift[0], s[1] - lift[1], s[2] - lift[2]);
      }
    const west: number[] = [], east: number[] = [];
    for (let k = 0; k < n - 1; k++)
      for (let i = 0; i < n - 1; i++) {
        const a = k * n + i;
        for (const t of [[a, a + 1, a + n], [a + 1, a + n + 1, a + n]]) (t.every((v) => xOf(v) <= 0) ? west : east).push(...t);
      }
    const holder = new TransformNode('planet', scene);
    holder.position.set(...lift);
    const tile = new Mesh('terrain', scene);
    tile.parent = holder;
    const vd = new VertexData();
    vd.positions = positions;
    vd.indices = [...west, ...east];
    vd.applyToMesh(tile);
    const multi = new MultiMaterial('ground', scene);
    multi.subMaterials.push(new StandardMaterial('ground', scene), new StandardMaterial('ground', scene));
    tile.material = multi;
    tile.subMeshes = [];
    new SubMesh(0, 0, n * n, 0, west.length, tile);
    new SubMesh(1, 0, n * n, west.length, east.length, tile);
    holder.computeWorldMatrix(true);
    tile.freezeWorldMatrix();
    const fetchImpl = async (url: string) => {
      if (url.endsWith('/16_128_16.glb') || url.endsWith('/-32_128_-32.glb')) return new Response('', { status: 500 });
      return /_128_/.test(url) ? new Response(new Uint8Array([1]), { status: 200 }) : new Response(null, { status: 204 });
    };
    const loadGlb = async () => {
      const c = new AssetContainer(scene);
      const m = CreateBox('blocks', { size: 1 }, scene);
      scene.removeMesh(m);
      c.meshes.push(m);
      return c;
    };
    const chunks = createAreaChunks({ scene, surface: cs, radius: R, fetchImpl, loadGlb, warn: () => {} });
    const state = { toScene, fromScene, feet: sceneOf([0, 129.5, 0]), active: true, tiles: [{ url: 't', meshes: [tile] }] };
    // Every part's bounds, as the view culls with them, around every vertex it draws, where it is drawn.
    const bounded = () => {
      const w = tile.getWorldMatrix();
      const ix = tile.getIndices()!;
      for (const s of tile.subMeshes) {
        const b = s.getBoundingInfo().boundingBox;
        for (let i = s.indexStart; i < s.indexStart + s.indexCount; i++) {
          const v = Vector3.TransformCoordinates(Vector3.FromArray(positions, ix[i]! * 3), w);
          for (const k of ['x', 'y', 'z'] as const) {
            expect(v[k], `part ${s.materialIndex} ${k}`).toBeGreaterThanOrEqual(b.minimumWorld[k] - 1e-3);
            expect(v[k], `part ${s.materialIndex} ${k}`).toBeLessThanOrEqual(b.maximumWorld[k] + 1e-3);
          }
        }
      }
    };
    for (let i = 0; i < 60; i++) {
      chunks.update(state);
      await chunks.idle();
    }
    expect(tile.getTotalIndices()).toBeLessThan(west.length + east.length);
    expect(tile.subMeshes.length).toBe(2);
    bounded();
    chunks.update({ ...state, active: false });
    bounded();
    chunks.dispose();
    engine.dispose();
  });

  it('cuts the terrain’s water as it cuts the ground, leaving no gap, and draws the chunks’ water first, over it', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    // The same skin twice: as ground, and as the sea's surface.
    const ground = terrainTile(scene, 48, 4);
    ground.material = new StandardMaterial('ground', scene);
    const water = terrainTile(scene, 48, 4);
    water.material = new StandardMaterial('water', scene);
    const fetchImpl = async (url: string) => {
      if (url.endsWith('/16_128_16.glb')) return new Response('', { status: 500 });
      return /_128_/.test(url) ? new Response(new Uint8Array([1]), { status: 200 }) : new Response(null, { status: 204 });
    };
    // A chunk: blocks, and its water.
    const loadGlb = async () => {
      const c = new AssetContainer(scene);
      const m = CreateBox('blocks', { size: 1 }, scene);
      scene.removeMesh(m);
      c.meshes.push(m);
      const w = CreateBox('chunk-water', { size: 1 }, scene);
      scene.removeMesh(w);
      const mat = new StandardMaterial('water', scene);
      scene.removeMaterial(mat);
      w.material = mat;
      c.meshes.push(w);
      c.materials.push(mat);
      return c;
    };
    const chunks = createAreaChunks({ scene, surface: cs, radius: R, fetchImpl, loadGlb, warn: () => {} });
    const state = { toScene, fromScene, feet: sceneOf([0, 129.5, 0]), active: true, tiles: [{ url: 't', meshes: [ground, water] }] };
    for (let i = 0; i < 60; i++) {
      chunks.update(state);
      await chunks.idle();
    }
    // Ground and water keep the same triangles: a triangle over a complete and a failed column stays in both, so no ground shows through.
    expect(water.getTotalIndices()).toBe(ground.getTotalIndices());
    const failed = sceneOf([24, 129.5, 24]);
    expect(probeWalkableSurfaceY(() => [water], failed[0], failed[2])).toBeCloseTo(failed[1], 1);
    // Where both waters lie, the chunks' is drawn first and keeps its depth, so the terrain's under it does not show as well.
    const chunkWater = chunks.water();
    expect(chunkWater.length).toBeGreaterThan(0);
    for (const w of chunkWater) {
      expect(w.alphaIndex).toBe(0);
      expect(w.material!.forceDepthWrite).toBe(true);
    }
    chunks.dispose();
    engine.dispose();
  });

  it('knows its chunks’ water when they arrive, and hands it out without looking over their meshes again', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const tile = terrainTile(scene, 48, 4);
    const fetchImpl = async (url: string) => (/_128_/.test(url) ? new Response(new Uint8Array([1]), { status: 200 }) : new Response(null, { status: 204 }));
    const loadGlb = async () => {
      const c = new AssetContainer(scene);
      for (const name of ['ground', 'leaves', 'water']) {
        const m = CreateBox(`chunk-${name}`, { size: 1 }, scene);
        scene.removeMesh(m);
        const mat = new StandardMaterial(name, scene);
        scene.removeMaterial(mat);
        m.material = mat;
        c.meshes.push(m);
        c.materials.push(mat);
      }
      return c;
    };
    const chunks = createAreaChunks({ scene, surface: cs, radius: R, fetchImpl, loadGlb, warn: () => {} });
    const state = { toScene, fromScene, feet: sceneOf([0, 129.5, 0]), active: true, tiles: [{ url: 't', meshes: [tile] }] };
    for (let i = 0; i < 60; i++) {
      chunks.update(state);
      await chunks.idle();
    }
    const meshes = chunks.meshes();
    expect(meshes.length).toBeGreaterThan(0);
    // Each is drawn once what it is drawn with is built, so a chunk of a new kind does not stall the frame.
    for (const m of meshes) expect(isCompileAhead(m)).toBe(true);
    const water = meshes.filter((m) => m.material?.name === 'water');
    expect(water.length).toBeGreaterThan(0);
    let reads = 0;
    for (const m of meshes) {
      let mat = m.material;
      Object.defineProperty(m, 'material', { configurable: true, get: () => (reads++, mat), set: (v) => void (mat = v) });
    }
    for (let i = 0; i < 5; i++) expect(chunks.water()).toEqual(water);
    expect(reads).toBe(0);
    for (const m of meshes) delete (m as { material?: unknown }).material;
    chunks.dispose();
    engine.dispose();
  });

  it('asks for more chunks while those already arrived are still being made into meshes: its fetches are limited, not its unpacking', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const tile = terrainTile(scene, 160, 4);
    const fetched: string[] = [];
    const fetchImpl = async (url: string) => {
      fetched.push(url);
      return new Response(new Uint8Array([1]), { status: 200 });
    };
    // Every chunk's meshes are made slowly: none is done while this test counts.
    const making: Array<() => void> = [];
    const loadGlb = () => new Promise<AssetContainer>((ok) => making.push(() => ok(new AssetContainer(scene))));
    const chunks = createAreaChunks({ scene, surface: cs, radius: R, fetchImpl, loadGlb, warn: () => {}, chunkRadius: 2 });
    const state = { toScene, fromScene, feet: sceneOf([0, 129.5, 0]), active: true, tiles: [{ url: 't', meshes: [tile] }] };
    for (let i = 0; i < 20; i++) {
      chunks.update(state);
      await new Promise((r) => setTimeout(r, 0));
    }
    // Six fetches at a time, as a browser has to one host; more asked for once those six have arrived.
    expect(fetched.length).toBeGreaterThan(6);
    for (const done of making) done();
    chunks.dispose();
    engine.dispose();
  });

  it('says nothing of a chunk the planet says is not there yet (503), only of one that failed', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const tile = terrainTile(scene, 160, 4);
    const warned: string[] = [];
    const fetchImpl = async (url: string) =>
      url.includes('/0_') ? new Response(null, { status: 500 }) : new Response(null, { status: 503, headers: { 'retry-after': '1' } });
    const chunks = createAreaChunks({ scene, surface: cs, radius: R, fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: (name, d) => warned.push(`${name} ${d}`), chunkRadius: 1 });
    const state = { toScene, fromScene, feet: sceneOf([0, 129.5, 0]), active: true, tiles: [{ url: 't', meshes: [tile] }] };
    for (let i = 0; i < 10; i++) {
      chunks.update(state);
      await chunks.idle();
    }
    expect(warned.some((w) => w.endsWith(': 503'))).toBe(false);
    expect(warned.some((w) => w.endsWith(': 500'))).toBe(true);
    chunks.dispose();
    engine.dispose();
  });

  it('asks for chunks only as far out as its reach, which a quality tier sets', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const tile = terrainTile(scene, 160, 4);
    const fetched: string[] = [];
    const fetchImpl = async (url: string) => {
      fetched.push(url);
      return new Response(null, { status: 204 });
    };
    const loadGlb = async () => new AssetContainer(scene);
    const reach = 2;
    const chunks = createAreaChunks({ scene, surface: cs, radius: R, fetchImpl, loadGlb, warn: () => {}, chunkRadius: reach });
    const state = { toScene, fromScene, feet: sceneOf([0, 129.5, 0]), active: true, tiles: [{ url: 't', meshes: [tile] }] };
    for (let i = 0; i < 60; i++) {
      chunks.update(state);
      await chunks.idle();
    }
    const columns = fetched.map((u) => /\/(-?\d+)_-?\d+_(-?\d+)\.glb$/.exec(u)!.slice(1).map((v) => Number(v) / 16));
    expect(columns.length).toBeGreaterThan(0);
    // Within the reach, in columns, of the visitor's column.
    for (const [cx, cz] of columns) expect(cx! ** 2 + cz! ** 2).toBeLessThanOrEqual(reach * reach);
    chunks.dispose();
    engine.dispose();
  });

  it('asks for chunks up a cliff beside the visitor, and none kilometres up, however tall the terrain under them reads', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const tile = terrainTile(scene, 160, 4);
    const triangle = (a: Vec3, b: Vec3, c: Vec3): Mesh => {
      const m = new Mesh('terrain', scene);
      const vd = new VertexData();
      vd.positions = [...sceneOf(a), ...sceneOf(b), ...sceneOf(c)];
      vd.indices = [0, 1, 2];
      vd.applyToMesh(m);
      return m;
    };
    // A coarse tile's triangle seen from far off, as an area reads it: a few metres across, kilometres tall.
    const tall = triangle([2, 129.5, 2], [6, 129.5, 2], [2, 15000, 6]);
    // A real cliff in the next column: 120 m up, three times the reach across.
    const cliff = triangle([-6, 129.5, -6], [-2, 129.5, -6], [-6, 249.5, -2]);
    const fetched: string[] = [];
    const fetchImpl = async (url: string) => {
      fetched.push(url);
      return new Response(null, { status: 204 });
    };
    const reach = 2;
    const chunks = createAreaChunks({ scene, surface: cs, radius: R, fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {}, chunkRadius: reach });
    const at = (y: number) => ({ toScene, fromScene, feet: sceneOf([0, y, 0]), active: true, tiles: [{ url: 't', meshes: [tile, tall, cliff] }] });
    for (let i = 0; i < 60; i++) {
      chunks.update(at(129.5));
      await chunks.idle();
    }
    const levels = fetched.map((u) => Number(/_(-?\d+)_-?\d+\.glb$/.exec(u)![1]));
    // The ground's chunks, the cliff's to its top, and none past three times the reach across, up or down.
    expect(levels).toContain(128);
    expect(fetched).toContain('https://x.example/area/a/chunk/-16_240_-16.glb');
    for (const y of levels) expect(Math.abs(y + 8 - 129.5)).toBeLessThanOrEqual(3 * (reach + 1) * 16);
    chunks.dispose();
    engine.dispose();
  });

  it('reads coarse terrain by where its triangles lie, not where its corners are', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    // Corners 40 blocks apart: most columns hold none.
    const tile = terrainTile(scene, 80, 40);
    const fetched: string[] = [];
    const fetchImpl = async (url: string) => {
      fetched.push(url);
      if (url.endsWith('/16_128_16.glb')) return new Response('', { status: 500 });
      return new Response(null, { status: 204 });
    };
    const chunks = createAreaChunks({ scene, surface: cs, radius: R, fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {} });
    const state = { toScene, fromScene, feet: sceneOf([0, 129.5, 0]), active: true, tiles: [{ url: 't', meshes: [tile] }] };
    for (let i = 0; i < 60; i++) {
      chunks.update(state);
      await chunks.idle();
    }
    // Column (1, 0) has no corner in it, and the terrain covers it.
    expect(fetched).toContain('https://x.example/area/a/chunk/16_128_0.glb');
    // The triangles over the failed column (1, 1) stay, though all their corners are in complete columns.
    const failed = sceneOf([24, 129.5, 24]);
    expect(probeWalkableSurfaceY(() => [tile], failed[0], failed[2])).toBeCloseTo(failed[1], 1);
    // Triangles wholly over complete columns go.
    const done = sceneOf([-25, 129.5, -15]);
    expect(probeWalkableSurfaceY(() => [tile], done[0], done[2])).toBeNull();
    chunks.dispose();
    engine.dispose();
  });

  it('keeps a wall of a kept crown where the cell beside it is cut, and lets a cut crown’s wall go with it', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    // Ground in cells 4 blocks wide, and over it two crowns side by side, each a box 6 m tall with its walls facing out:
    // A over x 12..16, z 20..24, reaching into column (1, 1), whose chunk fails, so A stays; B over x 8..12, wholly in
    // complete column (0, 1), so B goes. On their shared side, x 12, stand A's wall facing B and B's wall facing A.
    const ground = terrainTile(scene, 48, 4);
    const positions = [...ground.getVerticesData('position')!];
    const normals: number[] = [];
    for (let v = 0; v < positions.length / 3; v++) normals.push(...sceneOf([0, 1, 0]).map((c, n) => c - sceneOf([0, 0, 0])[n]!));
    const indices = [...ground.getIndices()!];
    const quad = (corners: Vec3[], out: Vec3) => {
      const base = positions.length / 3;
      const o = sceneOf([0, 0, 0]), d = sceneOf(out).map((c, n) => c - o[n]!);
      for (const c of corners) {
        positions.push(...sceneOf(c));
        normals.push(...d);
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
      return indices.length / 3 - 2;
    };
    const crown = (x0: number, x1: number, z0: number, z1: number) => ({
      top: quad([[x0, 135.5, z0], [x1, 135.5, z0], [x1, 135.5, z1], [x0, 135.5, z1]], [0, 1, 0]),
      west: quad([[x0, 129.5, z0], [x0, 129.5, z1], [x0, 135.5, z1], [x0, 135.5, z0]], [-1, 0, 0]),
      east: quad([[x1, 129.5, z1], [x1, 129.5, z0], [x1, 135.5, z0], [x1, 135.5, z1]], [1, 0, 0]),
    });
    const a = crown(12, 16, 20, 24), b = crown(8, 12, 20, 24);
    const tile = new Mesh('terrain', scene);
    const vd = new VertexData();
    vd.positions = positions;
    vd.normals = normals;
    vd.indices = indices;
    vd.applyToMesh(tile);
    ground.dispose();
    const fetchImpl = async (url: string) => (url.endsWith('/16_128_16.glb') ? new Response('', { status: 500 }) : new Response(null, { status: 204 }));
    const chunks = createAreaChunks({ scene, surface: cs, radius: R, fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {} });
    const state = { toScene, fromScene, feet: sceneOf([0, 129.5, 0]), active: true, tiles: [{ url: 't', meshes: [tile] }] };
    for (let i = 0; i < 60; i++) {
      chunks.update(state);
      await chunks.idle();
    }
    // A triangle is kept when its three corners are still drawn together.
    const kept = new Set<string>();
    const ix = tile.getIndices()!;
    for (let t = 0; t < ix.length; t += 3) kept.add([ix[t], ix[t + 1], ix[t + 2]].join());
    const has = (tri: number) => kept.has(indices.slice(tri * 3, tri * 3 + 3).join());
    expect(tile.getTotalIndices()).toBeLessThan(indices.length);
    // A stays whole: its top, and its wall facing the cut cell, though that wall lies over complete columns only.
    for (const t of [a.top, a.west, a.east]) {
      expect(has(t), `A ${t}`).toBe(true);
      expect(has(t + 1), `A ${t + 1}`).toBe(true);
    }
    // B goes whole, its wall on the shared side with it, though the cell that wall faces is kept.
    for (const t of [b.top, b.west, b.east]) {
      expect(has(t), `B ${t}`).toBe(false);
      expect(has(t + 1), `B ${t + 1}`).toBe(false);
    }
    chunks.dispose();
    engine.dispose();
  });

  it('says what its last step saw: where it stopped, what it read, and a tile whose copy the page dropped as unreadable', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const tile = terrainTile(scene);
    const dropped = terrainTile(scene, 48, 4);
    dropped.geometry!.clearCachedData();
    const fetchImpl = async () => new Response(null, { status: 204 });
    const chunks = createAreaChunks({ scene, surface: cs, radius: R, fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {}, chunkRadius: 2 });
    const state = { toScene, fromScene, feet: sceneOf([0, 129.5, 0]), active: true, tiles: [{ url: 't', meshes: [tile, dropped] }] };
    chunks.update({ ...state, active: false });
    expect(chunks.seen().exit).toBe('inactive');
    chunks.update(state);
    const first = chunks.seen();
    expect(first.exit).toBeNull();
    expect(first.slot).toBe(slot.key);
    expect(first.tiles).toBe(1);
    expect(first.meshes).toBe(2);
    // One read; the other has no copy, is not counted as a read, and is passed over.
    expect(first.tried).toBe(1);
    // The dropped copy reads as nothing, and stays unread.
    expect(first.noPositions).toBe(1);
    for (let i = 0; i < 10; i++) {
      chunks.update(state);
      await chunks.idle();
    }
    const later = chunks.seen();
    expect(later.unread).toBe(1);
    expect(later.shownReads).toBe(1);
    expect(later.columns).toBeGreaterThan(0);
    expect(later.askedTotal).toBeGreaterThan(0);
    chunks.dispose();
    engine.dispose();
  });

  it('is not held up by tiles whose copy the page dropped: it reads past them, asks for their copy at once, and asks for the columns under the feet', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    // From the first frame, finished tiles only: flat ground as two wide triangles, and three meshes with no copy that
    // come first nearest-first (their bounds reach further past the feet).
    const ground = terrainTile(scene, 160, 320);
    const copyless = [0, 1, 2].map(() => {
      const m = terrainTile(scene, 400, 400);
      m.geometry!.clearCachedData();
      return m;
    });
    const fetched: string[] = [];
    const fetchImpl = async (url: string) => {
      fetched.push(url);
      return new Response(null, { status: 204 });
    };
    const wanted: unknown[] = [];
    const chunks = createAreaChunks({
      scene, surface: cs, radius: R, fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {}, chunkRadius: 2,
      wantCopy: (m) => wanted.push(m),
    });
    const state = { toScene, fromScene, feet: sceneOf([0, 129.5, 0]), active: true, tiles: [{ url: 't', meshes: [...copyless, ground] }] };
    for (let i = 0; i < 3; i++) {
      chunks.update(state);
      await chunks.idle();
    }
    expect(fetched).toContain('https://x.example/area/a/chunk/0_128_0.glb');
    expect(chunks.seen().shownReads).toBe(1);
    // Each mesh without its copy is asked for at once.
    for (const m of copyless) expect(wanted).toContain(m);
    chunks.dispose();
    engine.dispose();
  });

  it('asks for the chunks under flat ground a finished tile draws as a few wide triangles', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    // Two triangles over twenty columns a side: flat ground (a slab, the sea) as a finished, simplified tile draws it.
    const tile = terrainTile(scene, 160, 320);
    const fetched: string[] = [];
    const fetchImpl = async (url: string) => {
      fetched.push(url);
      return new Response(null, { status: 204 });
    };
    const chunks = createAreaChunks({ scene, surface: cs, radius: R, fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {}, chunkRadius: 3 });
    for (let i = 0; i < 40; i++) {
      chunks.update({ toScene, fromScene, feet: sceneOf([0, 129.5, 0]), active: true, tiles: [{ url: 't', meshes: [tile] }] });
      await chunks.idle();
    }
    // The visitor's own column first, then every column within the reach, at the levels the ground needs.
    expect(fetched.slice(0, 2).sort()).toEqual(['https://x.example/area/a/chunk/0_112_0.glb', 'https://x.example/area/a/chunk/0_128_0.glb']);
    const columns = new Set(fetched.map((u) => /\/(-?\d+)_-?\d+_(-?\d+)\.glb$/.exec(u)!.slice(1).join(',')));
    expect(columns.size).toBe(29); // every column with dx² + dz² ≤ 3²
    expect(fetched).toContain('https://x.example/area/a/chunk/48_128_0.glb');
    expect(fetched).not.toContain('https://x.example/area/a/chunk/64_128_0.glb');
    expect(fetched.every((u) => /_(112|128)_/.test(u))).toBe(true);
    chunks.dispose();
    engine.dispose();
  });

  it('reads a wide sloping triangle column by column: each column asks only the levels its own ground needs', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    // One wide slope, rising a block for every block east: 320 blocks of rise across it. Read whole, every column
    // under it would ask for chunks the full height of the slope.
    const m = new Mesh('terrain', scene);
    const vd = new VertexData();
    vd.positions = [...sceneOf([-160, -30.5, -160]), ...sceneOf([160, 289.5, -160]), ...sceneOf([-160, -30.5, 160]), ...sceneOf([160, 289.5, 160])];
    vd.indices = [0, 1, 2, 1, 3, 2];
    vd.applyToMesh(m);
    const fetched: string[] = [];
    const fetchImpl = async (url: string) => {
      fetched.push(url);
      return new Response(null, { status: 204 });
    };
    const chunks = createAreaChunks({ scene, surface: cs, radius: R, fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {}, chunkRadius: 2 });
    for (let i = 0; i < 40; i++) {
      chunks.update({ toScene, fromScene, feet: sceneOf([0, 129.5, 0]), active: true, tiles: [{ url: 't', meshes: [m] }] });
      await chunks.idle();
    }
    // The visitor's column holds ground from 129 to 145: its chunks are about those, not the slope's 320 blocks.
    const own = fetched.filter((u) => /\/0_-?\d+_0\.glb$/.test(u)).map((u) => Number(/_(-?\d+)_0\.glb$/.exec(u)![1]));
    expect(own.length).toBeGreaterThan(0);
    for (const y of own) expect(y).toBeGreaterThanOrEqual(96);
    for (const y of own) expect(y).toBeLessThanOrEqual(160);
    // Two columns east, the ground is 32 blocks higher, and so are its chunks.
    const east = fetched.filter((u) => /\/32_-?\d+_0\.glb$/.test(u)).map((u) => Number(/_(-?\d+)_0\.glb$/.exec(u)![1]));
    expect(Math.min(...east)).toBeGreaterThan(Math.min(...own));
    chunks.dispose();
    engine.dispose();
  });

  it('draws a chunk again when the planet changes it, keeping the old one drawn until the new one is in, and says where the area hangs', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const tile = terrainTile(scene);
    const fetched: string[] = [];
    const isChunk = (u: string) => u.includes('/0_128_0.glb');
    let gen = 0;
    const fetchImpl = async (url: string) => {
      fetched.push(url);
      return isChunk(url) ? new Response(new Uint8Array([1]), { status: 200 }) : new Response(null, { status: 204 });
    };
    let release: () => void = () => {};
    let hold = false;
    const loadGlb = async () => {
      if (hold) await new Promise<void>((r) => (release = r));
      const c = new AssetContainer(scene);
      const m = CreateBox(`blocks-${++gen}`, { size: 1 }, scene);
      scene.removeMesh(m);
      const mat = new StandardMaterial('ground', scene);
      scene.removeMaterial(mat);
      m.material = mat;
      c.meshes.push(m);
      c.materials.push(mat);
      return c;
    };
    // A mesh is ready to draw once it has been through a frame (the null engine builds no shaders to wait for).
    const framed = new WeakSet<object>();
    scene.onAfterRenderObservable.add(() => scene.meshes.forEach((m) => framed.add(m)));
    const chunks = createAreaChunks({ scene, surface: cs, radius: R, fetchImpl, loadGlb, warn: () => {}, drawable: (m) => framed.has(m) });
    const state = { toScene, fromScene, feet: sceneOf([0, 129.5, 0]), active: true, tiles: [{ url: 't', meshes: [tile] }] };
    for (let i = 0; i < 30; i++) {
      chunks.update(state);
      await chunks.idle();
    }
    expect(chunks.area()?.slot).toBe(slot.key);
    expect(chunks.area()?.node).toBeInstanceOf(TransformNode);
    const before = scene.getMeshByName('blocks-1')!;
    expect(before).toBeTruthy();
    hold = true;
    const again = chunks.reload(slot.key, [0, 128, 0]);
    await new Promise((r) => setTimeout(r, 0));
    // Still drawn while the new one comes.
    expect(before.isDisposed()).toBe(false);
    expect(chunks.meshes()).toContain(before);
    release();
    // Drawn: it says so.
    expect(await again).toBe(true);
    // The old one stays drawn under the new one until the new one has drawn (its pipelines built): no frame without
    // the chunk. Then it is hidden, and let go a few frames later: a WebGPU frame still drawing it would otherwise bind
    // a material whose textures are gone.
    expect(before.isEnabled()).toBe(true);
    expect(chunks.meshes().map((m) => m.name)).toContain(`blocks-${gen}`);
    for (let i = 0; i < 2; i++) scene.onAfterRenderObservable.notifyObservers(scene);
    expect(before.isEnabled()).toBe(false);
    expect(before.isDisposed()).toBe(false);
    for (let i = 0; i < 3; i++) scene.onAfterRenderObservable.notifyObservers(scene);
    expect(before.isDisposed()).toBe(true);
    expect(chunks.meshes().map((m) => m.name)).toContain(`blocks-${gen}`);
    // Asked for afresh: no cache answers with the old one.
    expect(fetched.filter(isChunk)).toHaveLength(2);
    expect(fetched.at(-1)).not.toBe(fetched.find(isChunk));
    // A chunk it does not hold, or another area's, is left alone.
    expect(await chunks.reload(slot.key, [512, 128, 512])).toBe(false);
    expect(await chunks.reload('nz,0,0', [0, 128, 0])).toBe(false);
    expect(fetched.filter(isChunk)).toHaveLength(2);
    // Two drawings asked at once, the older answered last: the newer stands, and the older says it was not drawn.
    hold = true;
    const older = chunks.reload(slot.key, [0, 128, 0]);
    await new Promise((r) => setTimeout(r, 0));
    hold = false;
    expect(await chunks.reload(slot.key, [0, 128, 0])).toBe(true);
    const newer = `blocks-${gen}`;
    release();
    expect(await older).toBe(false);
    expect(chunks.meshes().map((m) => m.name)).toContain(newer);
    chunks.dispose();
    engine.dispose();
  });

  it('asks again for an edited chunk the planet says is not there yet (503), and draws it when it comes', async () => {
    // After an edit its chunk is asked for again; one being baked again (its generation changed) is answered "not
    // yet". Given up on, the edit was never drawn.
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const tile = terrainTile(scene);
    const isChunk = (u: string) => u.includes('/0_128_0.glb');
    let notYet = 0;
    const fetchImpl = async (url: string) => {
      if (!isChunk(url)) return new Response(null, { status: 204 });
      if (url.includes('v=') && notYet-- > 0) return new Response(null, { status: 503, headers: { 'retry-after': '0' } });
      return new Response(new Uint8Array([1]), { status: 200 });
    };
    let gen = 0;
    const loadGlb = async () => {
      const c = new AssetContainer(scene);
      const m = CreateBox(`blocks-${++gen}`, { size: 1 }, scene);
      scene.removeMesh(m);
      c.meshes.push(m);
      return c;
    };
    const chunks = createAreaChunks({ scene, surface: cs, radius: R, fetchImpl, loadGlb, warn: () => {} });
    const state = { toScene, fromScene, feet: sceneOf([0, 129.5, 0]), active: true, tiles: [{ url: 't', meshes: [tile] }] };
    for (let i = 0; i < 30; i++) {
      chunks.update(state);
      await chunks.idle();
    }
    const before = gen;
    notYet = 2;
    await chunks.reload(slot.key, [0, 128, 0]);
    // Not there twice, then there: drawn.
    expect(gen).toBe(before + 1);
    expect(chunks.meshes().map((m) => m.name)).toContain(`blocks-${gen}`);
    chunks.dispose();
    engine.dispose();
  });

  it('draws a chunk again, for an edit, in the style the ground is drawn in', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const styled = readCubeSphere(
      { tilesPerFaceEdge: 32, tileBlocks: 1227, areasPerFaceEdge: 2, altitudeZeroY: -0.5, areas: [{ slot: 'pz,0,1', chunks: 'area/a/chunk/{x}_{y}_{z}.glb?style={style}' }] },
      'https://x.example/planet.json',
    ).surface!;
    const tile = terrainTile(scene);
    const fetched: string[] = [];
    const fetchImpl = async (url: string) => {
      fetched.push(url);
      return /_128_/.test(url) ? new Response(new Uint8Array([1]), { status: 200 }) : new Response(null, { status: 204 });
    };
    const loadGlb = async () => {
      const c = new AssetContainer(scene);
      const m = CreateBox('chunk', { size: 1 }, scene);
      scene.removeMesh(m);
      c.meshes.push(m);
      return c;
    };
    const chunks = createAreaChunks({ scene, surface: styled, radius: R, fetchImpl, loadGlb, warn: () => {}, chunkRadius: 1 });
    const state = { toScene, fromScene, feet: sceneOf([0, 129.5, 0]), active: true, tiles: [{ url: 't', meshes: [tile] }], style: 'blocks' };
    for (let i = 0; i < 30; i++) {
      chunks.update(state);
      await chunks.idle();
    }
    fetched.length = 0;
    await chunks.reload(slot.key, [0, 128, 0]);
    expect(fetched).toHaveLength(1);
    expect(fetched[0]).toMatch(/\/0_128_0\.glb\?style=blocks&v=\d+$/);
    chunks.dispose();
    engine.dispose();
  });

  it('changes style chunk by chunk: each drawn chunk stays drawn, stood on and cut under, until the one in the new style replaces it', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const styled = readCubeSphere(
      { tilesPerFaceEdge: 32, tileBlocks: 1227, areasPerFaceEdge: 2, altitudeZeroY: -0.5, areas: [{ slot: 'pz,0,1', chunks: 'area/a/chunk/{x}_{y}_{z}.glb?style={style}' }] },
      'https://x.example/planet.json',
    ).surface!;
    const tile = terrainTile(scene);
    const fullIndices = tile.getTotalIndices();
    const fetched: string[] = [];
    // The blocks arrive only when let through.
    let letThrough: () => void = () => {};
    const gate = new Promise<void>((r) => (letThrough = r));
    const fetchImpl = async (url: string) => {
      fetched.push(url);
      if (url.endsWith('style=blocks')) await gate;
      if (/_128_/.test(url)) return new Response(new Uint8Array([1]), { status: 200 });
      return new Response(null, { status: 204 });
    };
    const loadGlb = async (_bytes: ArrayBuffer, name: string) => {
      const [, x, y, z, style] = /\/(-?\d+)_(-?\d+)_(-?\d+)\.glb\?style=(\w+)$/.exec(name)!;
      const c = new AssetContainer(scene);
      const m = CreateBox(`blocks-${style}`, { width: 16, depth: 16, height: 1 }, scene);
      scene.removeMesh(m);
      m.position.set(Number(x) + 7.5, Number(y) + 1, Number(z) + 7.5);
      const mat = new StandardMaterial('ground', scene);
      scene.removeMaterial(mat);
      m.material = mat;
      c.meshes.push(m);
      c.materials.push(mat);
      return c;
    };
    const chunks = createAreaChunks({ scene, surface: styled, radius: R, fetchImpl, loadGlb, warn: () => {}, chunkRadius: 1 });
    const state = { toScene, fromScene, feet: sceneOf([0, 129.5, 0]), active: true, tiles: [{ url: 't', meshes: [tile] }], style: 'smooth' };
    for (let i = 0; i < 30; i++) {
      chunks.update(state);
      await chunks.idle();
    }
    const smooth = chunks.walkable();
    expect(smooth.length).toBeGreaterThan(0);
    expect(smooth.every((m) => m.name === 'blocks-smooth')).toBe(true);
    const cut = tile.getTotalIndices();
    expect(cut).toBeLessThan(fullIndices);
    expect(fetched.every((u) => u.endsWith('?style=smooth'))).toBe(true);

    // The world asks for blocks: they are asked for, and until they come every smooth chunk stays.
    fetched.length = 0;
    for (let i = 0; i < 10; i++) {
      chunks.update({ ...state, style: 'blocks' });
      await Promise.resolve();
    }
    expect(fetched.length).toBeGreaterThan(0);
    expect(fetched.every((u) => u.endsWith('?style=blocks'))).toBe(true);
    expect(chunks.walkable()).toEqual(smooth);
    expect(smooth.every((m) => m.isEnabled() && !m.isDisposed())).toBe(true);
    expect(tile.getTotalIndices()).toBe(cut);

    // They arrive and take the smooth ones' places, which are let go in a frame, never as a fetch ends: what draws
    // them (the sun's shadows) lets go of them in the frame they go.
    letThrough();
    await chunks.idle();
    expect(smooth.every((m) => !m.isDisposed())).toBe(true);
    // Once replaced, hidden in that frame, and disposed only some frames later, when nothing draws them any more.
    let hidden = 0;
    for (let i = 0; i < 10; i++) {
      const drawnBefore = smooth.filter((m) => !m.isDisposed() && m.isEnabled());
      chunks.update({ ...state, style: 'blocks' });
      const goneNow = drawnBefore.filter((m) => m.isDisposed() || !m.isEnabled());
      expect(goneNow.every((m) => !m.isDisposed())).toBe(true);
      hidden += goneNow.length;
      await chunks.idle();
      // A frame drawn: what is let go is disposed some drawn frames on.
      scene.onAfterRenderObservable.notifyObservers(scene);
    }
    expect(hidden).toBeGreaterThan(0);
    for (let i = 0; i < 30; i++) {
      chunks.update({ ...state, style: 'blocks' });
      await chunks.idle();
      scene.onAfterRenderObservable.notifyObservers(scene);
    }
    const blocks = chunks.walkable();
    expect(blocks.length).toBe(smooth.length);
    expect(blocks.every((m) => m.name === 'blocks-blocks' && m.isEnabled())).toBe(true);
    expect(smooth.every((m) => m.isDisposed())).toBe(true);
    expect(tile.getTotalIndices()).toBe(cut);
    chunks.dispose();
    engine.dispose();
  });

  it('keeps an old style’s chunk drawn while its replacement fails, asks again after a wait, and lets it go once one arrives', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const styled = readCubeSphere(
      { tilesPerFaceEdge: 32, tileBlocks: 1227, areasPerFaceEdge: 2, altitudeZeroY: -0.5, areas: [{ slot: 'pz,0,1', chunks: 'area/a/chunk/{x}_{y}_{z}.glb?style={style}' }] },
      'https://x.example/planet.json',
    ).surface!;
    const tile = terrainTile(scene);
    const fetched: string[] = [];
    // Each blocks chunk fails its first ask (the server busy), and arrives on the next.
    const asked = new Map<string, number>();
    const fetchImpl = async (url: string) => {
      fetched.push(url);
      if (url.endsWith('style=blocks')) {
        const n = (asked.get(url) ?? 0) + 1;
        asked.set(url, n);
        if (n === 1) return new Response(null, { status: 503 });
      }
      if (/_128_/.test(url)) return new Response(new Uint8Array([1]), { status: 200 });
      return new Response(null, { status: 204 });
    };
    const loadGlb = async (_bytes: ArrayBuffer, name: string) => {
      const [, x, y, z, style] = /\/(-?\d+)_(-?\d+)_(-?\d+)\.glb\?style=(\w+)$/.exec(name)!;
      const c = new AssetContainer(scene);
      const m = CreateBox(`blocks-${style}`, { width: 16, depth: 16, height: 1 }, scene);
      scene.removeMesh(m);
      m.position.set(Number(x) + 7.5, Number(y) + 1, Number(z) + 7.5);
      const mat = new StandardMaterial('ground', scene);
      scene.removeMaterial(mat);
      m.material = mat;
      c.meshes.push(m);
      c.materials.push(mat);
      return c;
    };
    let clock = 0;
    const chunks = createAreaChunks({ scene, surface: styled, radius: R, fetchImpl, loadGlb, warn: () => {}, chunkRadius: 1, now: () => clock });
    const state = { toScene, fromScene, feet: sceneOf([0, 129.5, 0]), active: true, tiles: [{ url: 't', meshes: [tile] }], style: 'smooth' };
    for (let i = 0; i < 30; i++) {
      chunks.update(state);
      await chunks.idle();
    }
    const smooth = chunks.walkable();
    const cut = tile.getTotalIndices();
    const at = sceneOf([8, 129.5, 8]);
    /** Something to stand on in the visitor's column: a chunk drawn, or the terrain there. */
    const ground = () => probeWalkableSurfaceY(() => [...chunks.walkable(), tile], at[0], at[2]);
    // Every replacement fails: the smooth chunks stay, drawn and stood on, frame after frame.
    for (let i = 0; i < 30; i++) {
      chunks.update({ ...state, style: 'blocks' });
      expect(ground(), `frame ${i}`).not.toBeNull();
      await chunks.idle();
    }
    expect(chunks.walkable()).toEqual(smooth);
    expect(smooth.every((m) => m.isEnabled() && !m.isDisposed())).toBe(true);
    expect(tile.getTotalIndices()).toBe(cut);
    expect([...asked.values()].every((n) => n === 1)).toBe(true);
    // A while later each is asked for again, arrives, and takes its place.
    clock += 60_000;
    for (let i = 0; i < 30; i++) {
      chunks.update({ ...state, style: 'blocks' });
      expect(ground(), `frame ${i}`).not.toBeNull();
      await chunks.idle();
    }
    expect([...asked.values()].every((n) => n === 2)).toBe(true);
    expect(chunks.walkable().every((m) => m.name === 'blocks-blocks')).toBe(true);
    expect(chunks.walkable().length).toBe(smooth.length);
    chunks.dispose();
    engine.dispose();
  });
});
