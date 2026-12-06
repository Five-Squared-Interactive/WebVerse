// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The planet view's look (planetView.ts with gradeFocus.ts): the world's
 * colour grade and the focus, as the world's hints and the visitor's tier
 * ask. The pass's chunk is fetched only when one of them is wanted, so a
 * world that grades nothing, seen from the ground, is drawn exactly as before.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { createPlanetView, type GradeFocusFrame, type GradeFocusModule } from '../../src/scene/planet/planetView';
import type { VemlPlanet } from '../../src/veml/documentModel';

const R = 25000;
const tileset = {
  asset: { version: '1.1' },
  geometricError: 100,
  root: { boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 0, refine: 'REPLACE', content: { uri: 'tile.glb' } },
};
const description = { format: 'planet/1', terrain: 'terrain/tileset.json' };
const still: Record<string, string> = { 'planet.waves': 'none', 'planet.tide': 'none' };

/** A stand-in for the code-split chunk that records what the view asks of it. */
const fakeLook = () => {
  const log = { loads: 0, frames: [] as GradeFocusFrame[], disposed: 0 };
  const module: GradeFocusModule = {
    createGradeFocus: () => ({ update: (f) => void log.frames.push(f), dispose: () => void log.disposed++ }),
  };
  return { log, load: async () => (log.loads++, module) };
};

/** A planet whose one tile holds a slab of ground, its top 125 m over the arrival. */
const planetWith = async (hints: Record<string, string>, quality?: Parameters<typeof createPlanetView>[0]['quality']) => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('c', new Vector3(0, 127, 0), scene);
  const fetchImpl = async (url: string) => {
    const body = url.endsWith('p.json') ? description : url.endsWith('tileset.json') ? tileset : null;
    return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response(new Uint8Array([1]), { status: 200 });
  };
  const loadGlb = async () => {
    const c = new AssetContainer(scene);
    const mat = new StandardMaterial('ground', scene);
    scene.removeMaterial(mat);
    c.materials.push(mat);
    const m = CreateBox('ground', { width: 10, depth: 4000, height: 4000 }, scene);
    scene.removeMesh(m);
    m.position.set(R + 120, 0, 0);
    m.material = mat;
    c.meshes.push(m);
    return c;
  };
  const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/planets/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
  const look = fakeLook();
  const all = { ...still, ...hints };
  const view = await createPlanetView({
    scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {},
    worldUrl: 'https://worlds.example/w/world.veml#at=1,2',
    hint: (n) => all[n] ?? 'auto',
    loadGradeFocus: look.load,
    ...(quality ? { quality } : {}),
  });
  for (let i = 0; i < 20 && view.walkableMeshes().length === 0; i++) {
    view.tick(16);
    await view.idle();
  }
  const settle = async () => {
    for (let i = 0; i < 12; i++) {
      view.tick(16);
      await view.idle();
    }
  };
  return { engine, camera, view, look, settle };
};
// The grade is drawn where the eye adapts, the focus where the water's depth is measured.
const tier = (grade: boolean, focus: boolean) => ({ chunkRadius: 2, maxScreenError: 32, keepTiles: 16, eyeAdaptation: grade, waterDepth: focus });

describe('the planet view’s look', () => {
  it('fetches nothing for a world that grades nothing, seen from the ground', async () => {
    const { engine, view, look, settle } = await planetWith({});
    await settle();
    expect(look.log.loads).toBe(0);
    view.dispose();
    engine.dispose();
  });

  it('grades with the world’s own table, its URL resolved against the world document, as every VEML URL is', async () => {
    const { engine, view, look, settle } = await planetWith({ 'planet.grade': 'looks/warm.cube' });
    await settle();
    expect(look.log.loads).toBe(1);
    expect(look.log.frames.at(-1)!.grade).toBe('https://worlds.example/w/looks/warm.cube');
    // Standing on the ground: nothing softened.
    expect(look.log.frames.at(-1)!.focus).toBeNull();
    view.dispose();
    expect(look.log.disposed).toBe(1);
    engine.dispose();
  });

  it('softens nothing by default, even from high up, and fetches nothing', async () => {
    const { engine, camera, view, look, settle } = await planetWith({});
    camera.position.set(0, 125 + 600, 0);
    await settle();
    expect(look.log.loads).toBe(0);
    view.dispose();
    engine.dispose();
  });

  it('follows the visitor’s settings choice, read live: on softens a world that did not ask, off keeps one that did sharp', async () => {
    let choice = 'on';
    const asked = await planetWith({}, { ...tier(true, true), focus: () => choice });
    asked.camera.position.set(0, 125 + 600, 0);
    await asked.settle();
    expect(asked.look.log.frames.at(-1)!.focus!.strength).toBe(1);
    // Turned off in the menu while flying: the next frames soften nothing.
    choice = 'off';
    await asked.settle();
    expect(asked.look.log.frames.at(-1)!.focus).toBeNull();
    asked.view.dispose();
    asked.engine.dispose();

    const refused = await planetWith({ 'planet.focus': 'on' }, { ...tier(true, true), focus: () => 'off' });
    refused.camera.position.set(0, 125 + 600, 0);
    await refused.settle();
    expect(refused.look.log.loads).toBe(0);
    refused.view.dispose();
    refused.engine.dispose();
  });

  it('softens the far ground from high up where the world asks, and nothing once back on the ground', async () => {
    const { engine, camera, view, look, settle } = await planetWith({ 'planet.focus': 'on' });
    camera.position.set(0, 125 + 600, 0);
    await settle();
    expect(look.log.loads).toBe(1);
    const high = look.log.frames.at(-1)!.focus!;
    expect(high.strength).toBe(1);
    expect(high.distanceM).toBeCloseTo(600 * 2, 0);
    expect(look.log.frames.at(-1)!.grade).toBeNull();
    camera.position.set(0, 127, 0);
    await settle();
    expect(look.log.frames.at(-1)!.focus).toBeNull();
    view.dispose();
    engine.dispose();
  });

  it('draws neither where the world says none', async () => {
    const { engine, camera, view, look, settle } = await planetWith({ 'planet.grade': 'none', 'planet.focus': 'none' });
    camera.position.set(0, 125 + 600, 0);
    await settle();
    expect(look.log.loads).toBe(0);
    view.dispose();
    engine.dispose();
  });

  it('draws neither on a tier that leaves them out, whatever the world asks', async () => {
    const { engine, camera, view, look, settle } = await planetWith({ 'planet.grade': 'looks/warm.cube', 'planet.focus': 'on' }, tier(false, false));
    camera.position.set(0, 125 + 600, 0);
    await settle();
    expect(look.log.loads).toBe(0);
    view.dispose();
    engine.dispose();
  });

  it('grades but does not soften on a tier that adapts the eye and measures no depth', async () => {
    const { engine, camera, view, look, settle } = await planetWith({ 'planet.grade': 'looks/warm.cube', 'planet.focus': 'on' }, tier(true, false));
    camera.position.set(0, 125 + 600, 0);
    await settle();
    expect(look.log.frames.at(-1)!.grade).toBe('https://worlds.example/w/looks/warm.cube');
    expect(look.log.frames.at(-1)!.focus).toBeNull();
    view.dispose();
    engine.dispose();
  });
});
