// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet view draws the light its block chunks carry: the corner shade and
 * its light sources' glow, as the world's hints ask, the glow told how much
 * day there is from the planet's own sun, so it shows at night; never fetched
 * on a tier that draws neither, and let go with the view.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { createPlanetView, type AtmosphereModule } from '../../src/scene/planet/planetView';
import type { BlockLightModule, BlockLightState } from '../../src/scene/planet/blockLight';
import type { VemlPlanet } from '../../src/veml/documentModel';

const R = 25000;
const description = { format: 'planet/1', terrain: 'terrain/tileset.json' };
const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
/** The planet's sun held still at noon over the arrival. */
const stillNoon: VemlPlanet = { ...planet, dayLength: 0, time: 12 };
const fetchImpl = async (url: string) =>
  url.endsWith('p.json') ? new Response(JSON.stringify(description), { status: 200 }) : new Response(null, { status: 404 });
const sky: AtmosphereModule = { createAtmosphere: () => ({ update: () => {}, isReady: () => true, dispose: () => {} }) };

const fakeChunk = () => {
  const log = { loads: 0, states: [] as BlockLightState[], disposed: 0 };
  const module: BlockLightModule = {
    createBlockLightOn: () => ({ update: (s) => void log.states.push(structuredClone(s)), dispose: () => void log.disposed++ }),
  };
  return { log, load: async () => (log.loads++, module) };
};

const viewWith = async (set: Record<string, string> = {}, opts: Partial<Parameters<typeof createPlanetView>[0]> = {}) => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
  const chunk = fakeChunk();
  const view = await createPlanetView({
    scene, camera, planet: stillNoon, fragment: '', fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {},
    atmosphere: { load: async () => sky },
    loadWaterReflections: async () => ({ createWaterReflectionsOn: () => ({ update: () => {}, dispose: () => {} }) }),
    loadSway: async () => ({ createSwayOn: () => ({ update: () => {}, dispose: () => {} }) }),
    loadBlockLight: chunk.load,
    hint: (name) => set[name] ?? 'auto',
    ...opts,
  });
  for (let i = 0; i < 3; i++) {
    view.tick(500);
    await view.idle();
  }
  return { engine, view, chunk };
};

describe('a planet view’s block light', () => {
  it('is drawn by default, at full day at noon, with the world’s shade and glow, and stops with the view', async () => {
    const { engine, view, chunk } = await viewWith({ 'planet.block-shading': '0.5', 'planet.block-glow': '2' });
    expect(chunk.log.loads).toBe(1);
    const s = chunk.log.states.at(-1)!;
    expect(s.day).toBeGreaterThan(0.95);
    expect(s.shading).toBe(0.5);
    expect(s.glow).toBe(2);
    view.dispose();
    expect(chunk.log.disposed).toBe(1);
    engine.dispose();
  });

  it('is told there is no day at midnight, so the glow shows', async () => {
    const { engine, view, chunk } = await viewWith({}, { planet: { ...stillNoon, time: 0 } });
    expect(chunk.log.states.at(-1)!.day).toBeLessThan(0.05);
    view.dispose();
    engine.dispose();
  });

  it('hands on the relief the world asks for: the shell’s at auto, its own when set, none for none', async () => {
    for (const [asked, relief] of [['auto', 1], ['1.5', 1.5], ['none', 0]] as const) {
      const { engine, view, chunk } = await viewWith({ 'planet.block-relief': asked });
      expect(chunk.log.states.at(-1)!.relief, asked).toBe(relief);
      view.dispose();
      engine.dispose();
    }
  });

  it('hands on the visitor’s relief over the world’s: none at off, some at on, read live', async () => {
    let choice = 'off';
    const quality = { chunkRadius: 2, maxScreenError: 32, keepTiles: 16, relief: () => choice };
    const { engine, view, chunk } = await viewWith({ 'planet.block-relief': '1.5' }, { quality });
    expect(chunk.log.states.at(-1)!.relief).toBe(0);
    choice = 'auto';
    view.tick(16);
    expect(chunk.log.states.at(-1)!.relief).toBe(1.5);
    view.dispose();
    engine.dispose();
    const none = await viewWith({ 'planet.block-relief': 'none' }, { quality: { ...quality, relief: () => 'on' } });
    expect(none.chunk.log.states.at(-1)!.relief).toBe(1);
    none.view.dispose();
    none.engine.dispose();
  });

  it('is never fetched on a tier that draws it not', async () => {
    const low = await viewWith({}, { quality: { chunkRadius: 2, maxScreenError: 32, keepTiles: 16, textures: false, waterReflections: false, waterDepth: false, sway: false, blockLight: false } });
    expect(low.chunk.log.loads).toBe(0);
    low.view.dispose();
    low.engine.dispose();
  });
});
