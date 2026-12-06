// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The planet's start-up stages, marked in the page's performance timeline
 * (`webverse:` marks) and nowhere else: when its description and tileset
 * were read, the first frame it held the visitor, the first far tile asked
 * for and the first drawn. Read in a tab with one line, they show where a
 * slow start spent its time. Each is marked once a view.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { createPlanetView } from '../../src/scene/planet/planetView';
import type { VemlPlanet } from '../../src/veml/documentModel';

const R = 25000;
// The first tick comes before the description is read here: the test ticks at once, and the fetch answers a turn later.
const STAGES = ['planet-first-tick', 'planet-description', 'planet-tileset', 'planet-held-frame', 'planet-first-tile-asked', 'planet-first-tile-drawn'];

async function aPlanet() {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const tileset = { asset: { version: '1.1' }, geometricError: 1000, root: { boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 0, refine: 'REPLACE', content: { uri: 'far.glb' } } };
    const fetchImpl = async (url: string) => {
      if (url.endsWith('p.json')) return new Response(JSON.stringify({ format: 'planet/1', terrain: 'terrain/tileset.json' }), { status: 200 });
      if (url.endsWith('tileset.json')) return new Response(JSON.stringify(tileset), { status: 200 });
      return new Response(new Uint8Array([1]), { status: 200 });
    };
    const loadGlb = async () => {
      const c = new AssetContainer(scene);
      const m = CreateBox('far', { size: 10 }, scene);
      scene.removeMesh(m);
      const mat = new StandardMaterial('ground', scene);
      scene.removeMaterial(mat);
      m.material = mat;
      m.isReady = () => true;
      c.meshes.push(m);
      c.materials.push(mat);
      return c;
    };
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {} });
    return { view, engine };
}

describe('the planet’s start-up', () => {
  it('marks each stage once in the page’s timeline, in order', async () => {
    performance.clearMarks();
    const { view, engine } = await aPlanet();
    for (let i = 0; i < 60; i++) {
      view.tick(16);
      await new Promise((r) => setTimeout(r, 0));
    }
    const marks = performance.getEntriesByType('mark').filter((m) => m.name.startsWith('webverse:'));
    expect(marks.map((m) => m.name)).toEqual(STAGES.map((s) => `webverse:${s}`));
    for (let i = 1; i < marks.length; i++) expect(marks[i]!.startTime).toBeGreaterThanOrEqual(marks[i - 1]!.startTime);
    view.dispose();
    engine.dispose();
  });

  // Read by hand in a tab that may draw a frame a second: by the clock, so it comes round in a few seconds however slow.
  it('marks what the far tiles hold every two seconds of time, however few frames that is', async () => {
    performance.clearMarks();
    const { view, engine } = await aPlanet();
    for (let i = 0; i < 5; i++) {
      view.tick(1000);
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(performance.getEntriesByName('webverse:planet-held')).toHaveLength(1);
    view.dispose();
    engine.dispose();
  });
});
