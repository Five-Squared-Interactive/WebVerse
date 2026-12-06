// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * On WebGPU a streamed tile is left out of the frame until the pipelines it
 * is drawn with are built (compileAhead.ts). Shown in place of a coarser
 * tile before then, it left a black square where the coarser one had been.
 * A finer tile is warmed first, drawn with every pixel dropped so its
 * pipelines are asked for, and takes the coarser one's place only once it
 * draws.
 */
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { StandardMaterial } from '../../src/engine/shaderImports';
import type { VemlPlanet } from '../../src/veml/documentModel';

// Which meshes the engine still leaves out, their pipelines being built.
const building = new Set<string>();
vi.mock('../../src/engine/compileAhead', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/engine/compileAhead')>();
  return { ...real, pipelineWaiting: (mesh: AbstractMesh) => building.has(mesh.name) };
});
const { createPlanetView } = await import('../../src/scene/planet/planetView');

const R = 25000;

describe('a finer tile whose pipelines are still being built', () => {
  it('is warmed unseen while the coarser tile stays shown, and takes its place once it draws', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const tileset = {
      asset: { version: '1.1' },
      geometricError: 1000,
      root: {
        boundingVolume: { sphere: [0, 0, 0, R + 100] },
        geometricError: 1000,
        refine: 'REPLACE',
        content: { uri: 'coarse.glb' },
        children: ['a', 'b'].map((n) => ({ boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 0, content: { uri: `${n}.glb` } })),
      },
    };
    // The finer tiles arrive only when let through.
    let letThrough!: () => void;
    const finer = new Promise<void>((r) => (letThrough = r));
    const fetchImpl = async (url: string) => {
      if (url.endsWith('p.json')) return new Response(JSON.stringify({ format: 'planet/1', terrain: 'terrain/tileset.json' }), { status: 200 });
      if (url.endsWith('tileset.json')) return new Response(JSON.stringify(tileset), { status: 200 });
      if (!url.endsWith('coarse.glb')) await finer;
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    };
    const loadGlb = async (_bytes: ArrayBuffer, name: string) => {
      const c = new AssetContainer(scene);
      const m = CreateBox(/\/(\w+)\.glb/.exec(name)![1]!, { size: 10 }, scene);
      scene.removeMesh(m);
      const mat = new StandardMaterial('ground', scene);
      scene.removeMaterial(mat);
      m.material = mat;
      // The null engine builds shaders on a timer these frames do not wait for.
      m.isReady = () => true;
      c.meshes.push(m);
      c.materials.push(mat);
      return c;
    };
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {} });
    const shown = () => view.walkableMeshes().map((m) => m.name).sort();
    const enabled = (name: string) => scene.meshes.some((m) => m.name === name && m.isEnabled());
    const frames = async (n: number) => {
      for (let i = 0; i < n; i++) {
        view.tick(16);
        await new Promise((r) => setTimeout(r, 0));
      }
    };
    await frames(20);
    expect(shown()).toEqual(['coarse']);

    building.add('a');
    letThrough();
    await frames(20);
    // b is warm, a still left out: both drawn (a unseen), the coarse tile still shown.
    expect(shown()).toEqual(['coarse']);
    expect(enabled('a')).toBe(true);
    expect(enabled('coarse')).toBe(true);

    building.delete('a');
    await frames(5);
    expect(shown()).toEqual(['a', 'b']);
    view.dispose();
    engine.dispose();
  });
});
