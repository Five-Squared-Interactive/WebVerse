// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * With fetches to spare, the planet view fetches the tiles the eye will want
 * where it will be PREFETCH_AHEAD_S from now, along its path: a descent
 * finds the finer ground it is coming down to already on its way.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { aheadOf, createPlanetView, PREFETCH_AHEAD_S } from '../../src/scene/planet/planetView';
import type { VemlPlanet } from '../../src/veml/documentModel';
import type { Vec3 } from '../../src/scene/planet/planetFrame';

const R = 25000;

describe('where the eye will be', () => {
  it('is its path PREFETCH_AHEAD_S on, none when it is all but still, and never under a quarter of its height', () => {
    const eye: Vec3 = [R + 8000, 0, 0];
    expect(aheadOf(eye, [0, 0, 0], R)).toBeNull();
    expect(aheadOf(eye, [-0.5, 0, 0], R)).toBeNull();
    const across = aheadOf(eye, [0, 100, 0], R)!;
    expect(across[1]).toBeCloseTo(100 * PREFETCH_AHEAD_S, 6);
    const down = aheadOf(eye, [-2000, 0, 0], R)!;
    expect(down[0]).toBeCloseTo(R + 8000 - 2000 * PREFETCH_AHEAD_S, 6);
    // Faster down than the ground allows: a quarter of its height over it.
    const plunge = aheadOf(eye, [-20000, 0, 0], R)!;
    expect(Math.hypot(...plunge)).toBeCloseTo(R + 2000, 6);
  });
});

describe('fetching ahead of the eye', () => {
  const run = async (metresPerTick: number) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 16000, 0), scene);
    const tileset = {
      asset: { version: '1.1' },
      geometricError: 4000,
      root: {
        boundingVolume: { sphere: [0, 0, 0, R + 100] },
        geometricError: 1000,
        refine: 'REPLACE',
        content: { uri: 'coarse.glb' },
        children: ['a', 'b'].map((n) => ({ boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 0, content: { uri: `${n}.glb` } })),
      },
    };
    const fetched: string[] = [];
    const fetchImpl = async (url: string) => {
      fetched.push(url);
      if (url.endsWith('p.json')) return new Response(JSON.stringify({ format: 'planet/1', terrain: 'terrain/tileset.json' }), { status: 200 });
      if (url.endsWith('tileset.json')) return new Response(JSON.stringify(tileset), { status: 200 });
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    };
    const loadGlb = async (_bytes: ArrayBuffer, name: string) => {
      const c = new AssetContainer(scene);
      const m = CreateBox(/\/(\w+)\.glb/.exec(name)![1]!, { size: 10 }, scene);
      scene.removeMesh(m);
      const mat = new StandardMaterial('ground', scene);
      scene.removeMaterial(mat);
      m.material = mat;
      m.isReady = () => true;
      c.meshes.push(m);
      c.materials.push(mat);
      return c;
    };
    let now = 0;
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {}, now: () => now });
    for (let i = 0; i < 40; i++) {
      now += 16;
      camera.position.y -= metresPerTick;
      view.tick(16);
      await new Promise((r) => setTimeout(r, 0));
    }
    const finer = fetched.filter((u) => /\/(a|b)\.glb/.test(u)).length;
    view.dispose();
    engine.dispose();
    return { finer };
  };

  it('fetches the finer tiles a descent is coming down to before it gets there, and not while the eye is still', async () => {
    const still = await run(0);
    const descending = await run(100);
    expect(still.finer).toBe(0);
    expect(descending.finer).toBe(2);
  });
});
