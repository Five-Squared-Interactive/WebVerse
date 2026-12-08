// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Water in the scene (`specs/veml/profiles/water.md`, Client story): one
 * surface per body, never walkable; one volume test (below a surface, not in
 * a blocker) for the visitor controller; one material that arrives from a
 * code-split chunk, with a flat-colour fallback when it cannot.
 *
 * Runs under NullEngine with a fake chunk loader: the real shader cannot
 * compile headless, so the chunk's selection of GLSL or WGSL is tested as a
 * pure function and the material swap is tested through the fake.
 */
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { BED_BUDGET_MS, createWater, type WaterChunkModule } from '../../src/scene/water/water';
import type { VemlWaterBlocker, VemlWaterBody } from '../../src/veml/documentModel';

const RGBA = (r: number, g: number, b: number, a = 1) => ({ r, g, b, a });

function body(over: Partial<VemlWaterBody> = {}): VemlWaterBody {
  return {
    position: { x: 0, y: 0, z: 0 },
    extent: { x: 40, y: 4, z: 40 },
    color: RGBA(0.16, 0.44, 0.59),
    deepColor: RGBA(0.04, 0.16, 0.23),
    clarity: 4,
    waves: 0.1,
    ...over,
  };
}

function blocker(over: Partial<VemlWaterBlocker> = {}): VemlWaterBlocker {
  return {
    position: { x: 10, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    extent: { x: 4, y: 4, z: 4 },
    ...over,
  };
}

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

/** A fake chunk: hands back a plain material and records what it was given. */
function fakeChunk(): { loader: () => Promise<WaterChunkModule>; calls: () => number } {
  let calls = 0;
  const loader = async (): Promise<WaterChunkModule> => ({
    createWaterMaterial(_spec, scene) {
      calls += 1;
      const material = new StandardMaterial('fake-water', scene);
      return {
        material,
        setTime() {},
        isReady: () => true,
        dispose: () => material.dispose(),
      };
    },
  });
  return { loader, calls: () => calls };
}

describe('createWater', () => {
  it('builds one surface per body, at the surface height and extent, pickable by nothing and walkable by nothing', async () => {
    const { scene, dispose } = makeScene();
    const chunk = fakeChunk();
    const water = createWater(
      scene,
      { bodies: [body(), body({ position: { x: 100, y: 2, z: 0 }, extent: { x: 10, y: 1, z: 20 } })], blockers: [] },
      { loader: chunk.loader, walkables: () => [] },
    );
    await water.ready();
    const surfaces = water.surfaces();
    expect(surfaces).toHaveLength(2);
    const second = surfaces[1]!;
    second.computeWorldMatrix(true);
    expect(second.position.y).toBeCloseTo(2, 5);
    const bounds = second.getBoundingInfo().boundingBox;
    expect(bounds.extendSizeWorld.x).toBeCloseTo(5, 3);
    expect(bounds.extendSizeWorld.z).toBeCloseTo(10, 3);
    for (const s of surfaces) {
      expect(s.isPickable).toBe(false);
      expect(s.checkCollisions).toBe(false);
    }
    expect(water.report()).toMatchObject({ bodies: 2, blockers: 0, surfaces: 2, material: 'shader' });
    expect(chunk.calls()).toBe(2);
    water.dispose();
    expect(scene.meshes.filter((m) => m.name.startsWith('water:'))).toHaveLength(0);
    dispose();
  });

  it('answers the volume test: below a surface inside the box is water, outside the box or above the surface is not, inside a blocker is dry', async () => {
    const { scene, dispose } = makeScene();
    const water = createWater(
      scene,
      { bodies: [body()], blockers: [blocker()] },
      { loader: fakeChunk().loader, walkables: () => [] },
    );
    await water.ready();
    expect(water.query(new Vector3(0, -1, 0))).toEqual({ surfaceY: 0, bedY: null });
    expect(water.query(new Vector3(0, 0.5, 0))).toBeNull(); // above the surface
    expect(water.query(new Vector3(30, -1, 0))).toBeNull(); // outside the box
    expect(water.query(new Vector3(0, -5, 0))).toBeNull(); // below the box
    expect(water.query(new Vector3(10, -1, 0))).toBeNull(); // inside the blocker
    expect(water.query(new Vector3(13, -1, 0))).toEqual({ surfaceY: 0, bedY: null }); // just outside it
    water.dispose();
    dispose();
  });

  it('honours a blocker’s rotation: a box turned a quarter turn covers what its long side now spans', async () => {
    const { scene, dispose } = makeScene();
    // 2 m along x, 10 m along z; turned 90° about y it spans 10 m along x.
    const turned = blocker({
      position: { x: 0, y: 0, z: 0 },
      extent: { x: 2, y: 4, z: 10 },
      rotation: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 },
    });
    const water = createWater(scene, { bodies: [body()], blockers: [turned] }, { loader: fakeChunk().loader, walkables: () => [] });
    await water.ready();
    expect(water.query(new Vector3(4, -1, 0))).toBeNull(); // dry: within the turned long side
    expect(water.query(new Vector3(0, -1, 4))).not.toBeNull(); // wet: the short side no longer reaches here
    water.dispose();
    dispose();
  });

  it('reads the bed from the walkable set: a floor under the body is the bed, no floor is bottomless', async () => {
    const { scene, dispose } = makeScene();
    const floor = CreateGround('floor', { width: 100, height: 100 }, scene);
    floor.position.y = -3;
    floor.computeWorldMatrix(true);
    const walkables: AbstractMesh[] = [floor];
    const water = createWater(
      scene,
      { bodies: [body({ position: { x: 0, y: 0, z: 0 }, extent: { x: 40, y: 10, z: 40 } })], blockers: [] },
      { loader: fakeChunk().loader, walkables: () => walkables },
    );
    await water.ready();
    expect(water.query(new Vector3(0, -1, 0))).toEqual({ surfaceY: 0, bedY: -3 });
    water.dispose();
    dispose();
  });

  it('falls back to a flat colour material when the chunk cannot be loaded, and the rules above still hold', async () => {
    const { scene, dispose } = makeScene();
    const loader = vi.fn(async (): Promise<WaterChunkModule> => {
      throw new Error('no shader support here');
    });
    const water = createWater(scene, { bodies: [body()], blockers: [] }, { loader, walkables: () => [] });
    await water.ready();
    expect(loader).toHaveBeenCalledTimes(1);
    expect(water.report().material).toBe('flat');
    const surface = water.surfaces()[0]!;
    expect(surface.material).toBeInstanceOf(StandardMaterial);
    expect((surface.material as StandardMaterial).alpha).toBeCloseTo(1, 5);
    expect(water.query(new Vector3(0, -1, 0))).toEqual({ surfaceY: 0, bedY: null });
    water.dispose();
    dispose();
  });

  it('never loads the chunk for a world with no bodies', async () => {
    const { scene, dispose } = makeScene();
    const chunk = fakeChunk();
    const loader = vi.fn(chunk.loader);
    const water = createWater(scene, { bodies: [], blockers: [blocker()] }, { loader, walkables: () => [] });
    await water.ready();
    expect(loader).not.toHaveBeenCalled();
    expect(water.report()).toMatchObject({ bodies: 0, surfaces: 0, material: 'flat' });
    water.dispose();
    dispose();
  });

  it('tints the view toward deep-color when the eye is under a surface, and clears it when it is not', async () => {
    const { scene, dispose } = makeScene();
    const water = createWater(scene, { bodies: [body()], blockers: [blocker()] }, { loader: fakeChunk().loader, walkables: () => [] });
    await water.ready();
    water.tick(1 / 60, new Vector3(0, -1, 0));
    expect(water.report().underwater).toBe(true);
    expect(scene.fogMode).not.toBe(Scene.FOGMODE_NONE);
    expect(scene.fogColor.r).toBeCloseTo(0.04, 3);
    expect(scene.fogDensity).toBeLessThan(0.2); // the world stays visible
    water.tick(1 / 60, new Vector3(10, -1, 0)); // inside the blocker: dry
    expect(water.report().underwater).toBe(false);
    water.tick(1 / 60, new Vector3(0, 2, 0));
    expect(water.report().underwater).toBe(false);
    expect(scene.fogMode).toBe(Scene.FOGMODE_NONE);
    water.dispose();
    dispose();
  });
});

describe('the water chunk', () => {
  it('selects WGSL on WebGPU and GLSL otherwise, and the two sources name the same uniforms', async () => {
    const chunk = await import('../../src/scene/water/waterChunk');
    const wgsl = chunk.selectWaterShaderSources('webgpu');
    const glsl = chunk.selectWaterShaderSources('webgl2');
    expect(wgsl.shaderLanguage).not.toBe(glsl.shaderLanguage);
    for (const name of ['shallowColor', 'deepColor', 'clarity', 'waves', 'time', 'blockerCount']) {
      expect(glsl.fragmentSource + glsl.vertexSource).toContain(name);
      expect(wgsl.fragmentSource + wgsl.vertexSource).toContain(name);
    }
  });
});

// A body's bed is read without holding up the page: what lies under it changes as the world loads, and only the
// columns under what changed are read again, a little each frame, against matrices kept as they are.
describe('the bed under a large body, as the world loads', () => {
  const SEA = { position: { x: 0, y: 0, z: 0 }, extent: { x: 2400, y: 40, z: 2400 } };
  const block = (scene: Scene, i: number, x: number, z: number, top = -2): AbstractMesh => {
    const m = CreateGround(`block-${i}`, { width: 20, height: 20 }, scene);
    m.position.set(x, top, z);
    m.computeWorldMatrix(true);
    return m;
  };
  const depthAt = (water: ReturnType<typeof createWater>, x: number, z: number): number => {
    const mesh = water.surfaces()[0]!;
    const pos = mesh.getVerticesData('position')!;
    const depth = mesh.getVerticesData('depth')!;
    let best = 0;
    let bestD = Infinity;
    for (let v = 0; v < pos.length / 3; v++) {
      const d = Math.hypot(pos[v * 3]! - x, pos[v * 3 + 2]! - z);
      if (d < bestD) {
        bestD = d;
        best = v;
      }
    }
    return depth[best]!;
  };

  /**
   * The water's own clock, counted instead of read off the wall. The water reads the bed column by column and
   * looks at its clock before each one, stopping for the frame once its budget is spent. Here each look moves the
   * clock on by COLUMN_MS, so a frame's work is a count of columns: the same on a quiet machine and on one running
   * other suites beside this one, where a frame that did a millisecond of work can be kept waiting sixty for the
   * processor. A frame is long when it reads more columns than its budget pays for.
   */
  const COLUMN_MS = 0.02;
  /** The most columns one frame's budget pays for on that clock, and the looks at the clock that go with them. */
  const FRAME_LOOKS = Math.ceil(BED_BUDGET_MS / COLUMN_MS) + 2;
  const countedClock = () => {
    let at = 0;
    let looks = 0;
    return {
      now: (): number => {
        looks += 1;
        return (at += COLUMN_MS);
      },
      looks: (): number => looks,
    };
  };
  /** One frame of `water` on `clock`: how many times it looked at the clock, which is the columns it read and one. */
  const frameOn = (water: ReturnType<typeof createWater>, clock: ReturnType<typeof countedClock>): number => {
    const before = clock.looks();
    water.tick(1 / 60);
    return clock.looks() - before;
  };

  it('no frame of the water takes long while hundreds of walkable meshes arrive, and the bed comes right', async () => {
    const { scene, dispose } = makeScene();
    let walkables: AbstractMesh[] = [];
    const clock = countedClock();
    const water = createWater(scene, { bodies: [body(SEA)], blockers: [] }, { loader: fakeChunk().loader, walkables: () => walkables, now: clock.now });
    await water.ready();
    let longest = 0;
    let reading = 0;
    const tick = (): void => {
      const looks = frameOn(water, clock);
      longest = Math.max(longest, looks);
      if (looks > 1) reading += 1;
    };
    // Three hundred blocks across the sea, in batches, a new array each time as the registry hands one out.
    for (let batch = 0; batch < 3; batch++) {
      const more: AbstractMesh[] = [];
      for (let i = 0; i < 100; i++) {
        const k = batch * 100 + i;
        // On the sea's vertices, which stand every 37.5 m from -1200.
        more.push(block(scene, k, -1200 + (3 + (k % 20) * 3) * 37.5, -1200 + (3 + Math.floor(k / 20) * 4) * 37.5));
      }
      walkables = [...walkables, ...more];
      for (let f = 0; f < 5; f++) tick();
    }
    for (let f = 0; f < 2000; f++) tick();
    // No frame read more than its budget pays for, and the reading was spread over many frames, not done in one.
    expect(longest).toBeLessThanOrEqual(FRAME_LOOKS);
    expect(reading).toBeGreaterThan(10);
    // Under a block the bed is its top, two metres down; far from every block, bottomless.
    expect(depthAt(water, -1087.5, -1087.5)).toBeCloseTo(2, 1);
    expect(depthAt(water, 1150, 1150)).toBe(body(SEA).clarity * 2 + 1);
    water.dispose();
    dispose();
  });

  it('a body made over a world already loaded (900 walkable meshes) reads its whole bed over frames, none of them long', async () => {
    const { scene, dispose } = makeScene();
    const walkables: AbstractMesh[] = [];
    // About as many as the city has (some 950 walkable meshes), on the sea's vertices.
    for (let k = 0; k < 900; k++) walkables.push(block(scene, k, -1200 + (3 + (k % 30) * 2) * 37.5, -1200 + (3 + Math.floor(k / 30) * 2) * 37.5));
    const clock = countedClock();
    const water = createWater(scene, { bodies: [body(SEA)], blockers: [] }, { loader: fakeChunk().loader, walkables: () => walkables, now: clock.now });
    await water.ready();
    let longest = 0;
    let reading = 0;
    for (let f = 0; f < 3000; f++) {
      const looks = frameOn(water, clock);
      longest = Math.max(longest, looks);
      if (looks > 1) reading += 1;
    }
    expect(longest).toBeLessThanOrEqual(FRAME_LOOKS);
    expect(reading).toBeGreaterThan(10);
    expect(depthAt(water, -1087.5, -1087.5)).toBeCloseTo(2, 1);
    water.dispose();
    dispose();
  });

  it('a mesh that arrives later has only the columns under it read again', async () => {
    const { scene, dispose } = makeScene();
    let walkables: AbstractMesh[] = [];
    let probes = 0;
    const source = (): AbstractMesh[] => {
      probes += 1;
      return walkables;
    };
    const water = createWater(scene, { bodies: [body(SEA)], blockers: [] }, { loader: fakeChunk().loader, walkables: source });
    await water.ready();
    for (let f = 0; f < 2000; f++) water.tick(1 / 60);
    probes = 0;
    walkables = [block(scene, 1, 0, 0)];
    for (let f = 0; f < 200; f++) water.tick(1 / 60);
    // A 20 m block covers a few dozen of the sea's 4225 vertices; its columns, and a check of the set each frame.
    expect(probes).toBeLessThan(400);
    expect(depthAt(water, 0, 0)).toBeCloseTo(2, 1);
    // A mesh already seen is read as it stands: its matrix is not worked out again for each column.
    const first = walkables[0]!;
    const forced = vi.spyOn(first, 'computeWorldMatrix');
    walkables = [first, block(scene, 2, 37.5, 37.5)];
    for (let f = 0; f < 200; f++) water.tick(1 / 60);
    expect(forced.mock.calls.filter((c) => c[0] === true)).toHaveLength(0);
    water.dispose();
    dispose();
  });
});
