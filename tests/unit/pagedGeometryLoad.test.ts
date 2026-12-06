// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// A glb with paged geometry through the real loader chunk, under NullEngine: the glb's own mesh is drawn first,
// the clusters take its place when enough pages have come, and they go with it. The glb and its pages are made
// by the ingest's own builder; the pages are served from memory through the scene's world access.

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Ray } from '@babylonjs/core/Culling/ray.core';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { Scene } from '@babylonjs/core/scene';
import { pageGlb } from '@fivesqd/ingest/paged/build';
import { setWorldAccess } from '../../src/net/worldRequests';
import type { PagedWorker } from '../../src/scene/pagedGeometry/remote';
import { ringGlb } from '../helpers/glb';
import { pagedLoopback } from '../helpers/pagedLoopback';
// Dynamic import only: the chunk is code-split, and loaded here the way the world builder loads it.
const importGltfChunk = () => import('../../src/engine/gltfChunk');

const GLB_URL = 'https://world.test/assets/model.glb';

describe('a glb with paged geometry, through the loader', () => {
  let glb: Uint8Array;
  let files: Map<string, Uint8Array>;
  let engine: NullEngine | undefined;

  beforeAll(async () => {
    const built = await pageGlb(ringGlb(), { over: 5000, budget: 2500, sizes: { first: 8 << 10, least: 16 << 10, most: 64 << 10 } });
    glb = built.glb;
    files = new Map(built.files.map((f) => [`https://world.test/assets/${f.name}`, f.bytes]));
    expect(files.size).toBeGreaterThan(5);
  }, 120_000);

  afterEach(() => {
    engine?.dispose();
    engine = undefined;
    vi.restoreAllMocks();
  });

  /** A scene whose world serves the pages from memory, and what was asked of it. */
  const stage = (serve = (url: string): Uint8Array | undefined => files.get(url)) => {
    engine = new NullEngine({ renderWidth: 1920, renderHeight: 1080, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1 });
    const scene = new Scene(engine);
    const camera = new FreeCamera('eye', new Vector3(4.6, 0.3, 0), scene);
    camera.fov = Math.PI / 3;
    camera.setTarget(new Vector3(3, 0, 0));
    const asked: string[] = [];
    setWorldAccess(scene, {
      refuses: () => false,
      fetch: async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        asked.push(url);
        const bytes = serve(url);
        return bytes ? new Response(bytes.slice()) : new Response('', { status: 404 });
      },
    });
    return { scene, camera, asked };
  };
  const load = async (scene: Scene, options: { onMesh?: (mesh: AbstractMesh) => void; detailError?: () => string | null; worker?: () => Promise<PagedWorker> } = {}) => {
    const { loadGlbContainer } = await importGltfChunk();
    const bytes = glb.slice();
    const container = await loadGlbContainer(bytes.buffer, scene, 'model.glb', undefined, { baseUrl: GLB_URL, paged: { level: () => 'ultra', ...options } });
    container.addAllToScene();
    const embedded = container.meshes.find((m) => m.getTotalVertices() > 0)!;
    return { container, embedded };
  };
  /** Draws frames, letting answers land between them, until `done` or a few hundred frames have gone. */
  const frames = async (scene: Scene, done: () => boolean) => {
    for (let i = 0; i < 400 && !done(); i++) {
      scene.render();
      await new Promise((r) => setTimeout(r, 0));
    }
    return done();
  };
  const pagedOf = (scene: Scene) => scene.meshes.find((m) => m.name.endsWith(':paged'));

  it('draws the glb as it is at first, then the clusters in its place, finer than it, and never both', async () => {
    const { scene } = stage();
    const tracked: AbstractMesh[] = [];
    const { embedded } = await load(scene, { onMesh: (mesh) => tracked.push(mesh) });
    // The glb alone is a whole model, within its budget.
    expect(embedded.getTotalIndices() / 3).toBeLessThanOrEqual(2500);
    expect(embedded.isVisible).toBe(true);
    expect(await frames(scene, () => pagedOf(scene)?.isEnabled() === true)).toBe(true);
    const paged = pagedOf(scene)!;
    expect(tracked).toEqual([paged]);
    expect(embedded.isVisible).toBe(false);
    expect(embedded.isEnabled()).toBe(true);
    expect(paged.parent).toBe(embedded.parent);
    expect(paged.material).toBe(embedded.material);
    // Settled close to it, the ring is drawn with every triangle it came with: slots of 128, some of no area.
    await frames(scene, () => paged.subMeshes[0]!.indexCount / 3 >= 20480);
    const indices = paged.getIndices()!;
    let real = 0;
    for (let i = 0; i < paged.subMeshes[0]!.indexCount; i += 3) if (!(indices[i] === indices[i + 1] && indices[i + 1] === indices[i + 2])) real++;
    expect(real).toBe(20480);
  });

  it('draws fewer triangles from far off', async () => {
    const { scene, camera } = stage();
    await load(scene);
    await frames(scene, () => (pagedOf(scene)?.subMeshes?.[0]?.indexCount ?? 0) / 3 >= 20480);
    const near = pagedOf(scene)!.subMeshes[0]!.indexCount;
    camera.position.set(60, 10, 0);
    await frames(scene, () => pagedOf(scene)!.subMeshes[0]!.indexCount < near / 4);
    expect(pagedOf(scene)!.subMeshes[0]!.indexCount).toBeLessThan(near / 4);
    expect(pagedOf(scene)!.isEnabled()).toBe(true);
  });

  it('draws the same with the choosing on a worker: every triangle near, fewer from far off, and the mesh still holds what is drawn', async () => {
    const { scene, camera } = stage();
    const loopback = pagedLoopback();
    await load(scene, { worker: () => Promise.resolve(loopback.worker) });
    expect(await frames(scene, () => (pagedOf(scene)?.subMeshes?.[0]?.indexCount ?? 0) / 3 >= 20480)).toBe(true);
    expect(loopback.toWorker.some((m) => m.t === 'step')).toBe(true);
    const paged = pagedOf(scene)!;
    // The mesh's own copy is what a ray is tried against: it has every triangle the ring came with.
    const real = () => {
      const indices = paged.getIndices()!;
      const positions = paged.getVerticesData('position')!;
      let n = 0;
      for (let i = 0; i < paged.subMeshes[0]!.indexCount; i += 3) {
        const [a, b, c] = [indices[i]!, indices[i + 1]!, indices[i + 2]!];
        if (a === b && b === c) continue;
        // A triangle of the ring is not at the origin, where an unwritten slot's would be.
        if (Math.hypot(positions[a * 3]!, positions[a * 3 + 1]!, positions[a * 3 + 2]!) > 1) n++;
      }
      return n;
    };
    expect(real()).toBe(20480);
    const near = paged.subMeshes[0]!.indexCount;
    camera.position.set(60, 10, 0);
    await frames(scene, () => paged.subMeshes[0]!.indexCount < near / 4);
    expect(paged.subMeshes[0]!.indexCount).toBeLessThan(near / 4);
    // Back near, slots are rewritten in place: the mesh's own copy follows them.
    camera.position.set(4.6, 0.3, 0);
    await frames(scene, () => paged.subMeshes[0]!.indexCount / 3 >= 20480 && real() === 20480);
    expect(real()).toBe(20480);
    expect(paged.isEnabled()).toBe(true);
  });

  it('after a walk chosen on a worker, the mesh holds the very triangles it holds when chosen here', async () => {
    /** The triangles a paged mesh's own arrays draw, each as its three positions, sorted. */
    const held = (paged: AbstractMesh): string[] => {
      const indices = paged.getIndices()!;
      const positions = paged.getVerticesData('position')!;
      const out: string[] = [];
      for (let i = 0; i < paged.subMeshes[0]!.indexCount; i += 3) {
        const [a, b, c] = [indices[i]!, indices[i + 1]!, indices[i + 2]!];
        if (a === b && b === c) continue;
        out.push([a, b, c].map((v) => `${positions[v * 3]},${positions[v * 3 + 1]},${positions[v * 3 + 2]}`).join(' '));
      }
      return out.sort();
    };
    /** Draws frames until what is drawn has stood still for a good many of them. */
    const still = async (scene: Scene) => {
      let last = -1;
      let run = 0;
      await frames(scene, () => {
        const now = pagedOf(scene)?.subMeshes?.[0]?.indexCount ?? -1;
        run = now === last && now > 0 ? run + 1 : 0;
        last = now;
        return run > 40;
      });
    };
    const at = (a: number): [number, number, number] => {
      const r = 7.5 + 1.5 * Math.sin(a * 3);
      return [r * Math.cos(a), 1, r * Math.sin(a)];
    };

    const walked = stage();
    const loopback = pagedLoopback();
    await load(walked.scene, { worker: () => Promise.resolve(loopback.worker) });
    for (let a = 0; a < 4; a += 0.3) {
      walked.camera.position.set(...at(a));
      await still(walked.scene);
    }
    const end = at(3.9);
    const afterWalk = held(pagedOf(walked.scene)!);
    // The walk was sent, in part, as slots rewritten in place.
    const updates = loopback.fromWorker.filter((m) => m.t === 'update').map((m) => (m as unknown as { update: { whole: boolean; runs: unknown[] } }).update);
    expect(updates.filter((u) => !u.whole && u.runs.length > 0).length).toBeGreaterThan(2);
    const first = engine!;

    const stood = stage();
    stood.camera.position.set(...end);
    await load(stood.scene);
    await still(stood.scene);
    expect(afterWalk.length).toBeGreaterThan(0);
    expect(afterWalk).toEqual(held(pagedOf(stood.scene)!));
    first.dispose();
  });

  it('stops its worker when the glb mesh goes', async () => {
    const { scene } = stage();
    const loopback = pagedLoopback();
    const { embedded } = await load(scene, { worker: () => Promise.resolve(loopback.worker) });
    await frames(scene, () => pagedOf(scene)?.isEnabled() === true);
    embedded.dispose();
    expect(loopback.terminated).toBe(true);
    expect(pagedOf(scene)).toBeUndefined();
  });

  it('draws as finely as the world asks, follows the world when it changes its mind, and its own default where the world says auto', async () => {
    const { scene, camera } = stage();
    camera.position.set(30, 2, 0);
    let asked: string | null = '16';
    await load(scene, { detailError: () => asked });
    const drawn = async (): Promise<number> => {
      let last = -1;
      let still = 0;
      await frames(scene, () => {
        const now = pagedOf(scene)?.subMeshes?.[0]?.indexCount ?? -1;
        still = now === last && now > 0 ? still + 1 : 0;
        last = now;
        return still > 30;
      });
      return last;
    };
    const coarse = await drawn();
    asked = '0.25';
    const fine = await drawn();
    expect(fine).toBeGreaterThan(coarse * 2);
    // Auto, nothing, and what is not a number in range all leave the shell's default: one pixel at this level.
    asked = 'auto';
    const own = await drawn();
    expect(own).toBeGreaterThan(coarse);
    expect(own).toBeLessThan(fine);
    for (const word of [null, '', 'plenty', '0', '400']) {
      asked = word;
      expect(await drawn()).toBe(own);
    }
  });

  it('fetches the index and pages as the world may, from beside the glb', async () => {
    const { scene, asked } = stage();
    await load(scene);
    await frames(scene, () => pagedOf(scene)?.isEnabled() === true);
    expect(asked.length).toBeGreaterThan(2);
    expect(asked[0]).toMatch(/^https:\/\/world\.test\/assets\/paged-[0-9a-f]{10}\.index\.bin$/);
    for (const url of asked.slice(1)) expect(url).toMatch(/^https:\/\/world\.test\/assets\/[0-9a-f]{64}\.bin$/);
  });

  it('pages two heavy meshes of one glb each on its own, and the one drawn a tenth the size needs fewer triangles from as far', async () => {
    // The same ring twice: as it is at the origin, and a tenth the size twenty units along z.
    const built = await pageGlb(ringGlb([{}, { translation: [0, 0, 20], scale: [0.1, 0.1, 0.1] }]), { over: 5000, budget: 2500, sizes: { first: 8 << 10, least: 16 << 10, most: 64 << 10 } });
    const served = new Map(built.files.map((f) => [`https://world.test/assets/${f.name}`, f.bytes]));
    const { scene, camera } = stage((url) => served.get(url));
    // As far from the one as from the other.
    camera.position.set(12, 0.3, 10);
    const { loadGlbContainer } = await importGltfChunk();
    const container = await loadGlbContainer(built.glb.slice().buffer, scene, 'model.glb', undefined, { baseUrl: GLB_URL, paged: { level: () => 'ultra' } });
    container.addAllToScene();
    const both = () => scene.meshes.filter((m) => m.name.endsWith(':paged'));
    expect(await frames(scene, () => both().length === 2 && both().every((m) => m.isEnabled()))).toBe(true);
    // Let both settle: no change in what either draws for a run of frames.
    let last = '';
    let still = 0;
    await frames(scene, () => {
      const now = both().map((m) => m.subMeshes[0]!.indexCount).join();
      still = now === last ? still + 1 : 0;
      last = now;
      return still > 30;
    });
    const [large, small] = both().sort((a, b) => a.getAbsolutePosition().z - b.getAbsolutePosition().z);
    // Where the loader stands the second ring, as measured: the camera above is as far from it as from the first.
    expect(small!.getAbsolutePosition().z).toBeCloseTo(20, 0);
    expect(Vector3.Distance(camera.position, small!.getAbsolutePosition())).toBeCloseTo(Vector3.Distance(camera.position, large!.getAbsolutePosition()), 0);
    expect(small!.subMeshes[0]!.indexCount).toBeGreaterThan(0);
    expect(small!.subMeshes[0]!.indexCount).toBeLessThan(large!.subMeshes[0]!.indexCount / 2);
    // Each stands in for its own glb mesh.
    expect(container.meshes.filter((m) => m.getTotalVertices() > 0 && !m.isVisible).length).toBe(2);
  });

  it('draws a model a tenth the size, seen from a tenth as far, triangle for triangle as it draws the model at full size (§7.1)', async () => {
    /** The indices drawn once settled, for the ring stood as `place` says and seen from `eye`. */
    const drawnFrom = async (place: { scale?: [number, number, number] }, eye: [number, number, number]): Promise<number> => {
      const built = await pageGlb(ringGlb([place]), { over: 5000, budget: 2500, sizes: { first: 8 << 10, least: 16 << 10, most: 64 << 10 } });
      const served = new Map(built.files.map((f) => [`https://world.test/assets/${f.name}`, f.bytes]));
      const { scene, camera } = stage((url) => served.get(url));
      camera.position.set(...eye);
      const { loadGlbContainer } = await importGltfChunk();
      (await loadGlbContainer(built.glb.slice().buffer, scene, 'model.glb', undefined, { baseUrl: GLB_URL, paged: { level: () => 'ultra' } })).addAllToScene();
      expect(await frames(scene, () => pagedOf(scene)?.isEnabled() === true)).toBe(true);
      let last = -1;
      let still = 0;
      await frames(scene, () => {
        const now = pagedOf(scene)!.subMeshes[0]!.indexCount;
        still = now === last ? still + 1 : 0;
        last = now;
        return still > 30;
      });
      engine!.dispose();
      engine = undefined;
      return last;
    };
    const full = await drawnFrom({}, [30, 2, 0]);
    const tenth = await drawnFrom({ scale: [0.1, 0.1, 0.1] }, [3, 0.2, 0]);
    // From there the ring is drawn in part: neither everything nor the coarsest.
    expect(full).toBeGreaterThan(128 * 3 * 4);
    expect(full).toBeLessThan(20480 * 3);
    expect(tenth).toBe(full);
  });

  it('leaves the glb mesh what a visitor stands on and walks into, once the clusters are what is seen', async () => {
    const { scene } = stage();
    const { embedded } = await load(scene);
    // As the world builder leaves every mesh of a model.
    embedded.checkCollisions = true;
    await frames(scene, () => pagedOf(scene)?.isEnabled() === true);
    const paged = pagedOf(scene)!;
    expect(embedded.isVisible).toBe(false);
    // What the engine asks of a mesh before colliding with it: enabled, and marked to collide.
    expect(embedded.isEnabled()).toBe(true);
    expect(embedded.checkCollisions).toBe(true);
    // The clusters are for looking at: nothing walks into them, so nothing is collided with twice.
    expect(paged.checkCollisions).toBe(false);
    // The ground probe's own question, a ray straight down onto the top of the ring: the unseen glb mesh answers.
    embedded.computeWorldMatrix(true);
    const down = new Ray(new Vector3(3, 50, 0), new Vector3(0, -1, 0), 100);
    const hit = down.intersectsMesh(embedded);
    expect(hit.hit).toBe(true);
    expect(hit.pickedPoint!.y).toBeGreaterThan(0.8);
    expect(hit.pickedPoint!.y).toBeLessThan(1.2);
  });

  it('goes when the glb mesh goes', async () => {
    const { scene } = stage();
    const { embedded } = await load(scene);
    await frames(scene, () => pagedOf(scene)?.isEnabled() === true);
    embedded.dispose();
    expect(pagedOf(scene)).toBeUndefined();
    // Frames after it are drawn without complaint.
    scene.render();
  });

  it('leaves the glb as it is when the index is not there, or is not the one the glb names', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const serve of [(): undefined => undefined, (url: string) => (url.endsWith('.index.bin') ? files.get(url)!.slice().fill(7, 30, 40) : files.get(url))]) {
      const { scene, asked } = stage(serve);
      const { embedded } = await load(scene);
      await frames(scene, () => asked.length > 0 && warn.mock.calls.length > 0);
      for (let i = 0; i < 5; i++) scene.render();
      expect(pagedOf(scene)).toBeUndefined();
      expect(embedded.isVisible).toBe(true);
      expect(asked.length).toBe(1);
      engine!.dispose();
      engine = undefined;
      warn.mockClear();
    }
  });
});
