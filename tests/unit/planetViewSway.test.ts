// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet view's plants and leaves sway in the planet's wind: as strongly and
 * as fast as the world's hints ask, leaning the way its clouds drift, fetched
 * only when the world wants any and the visitor's tier draws it, and let go
 * with the view.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { createPlanetView, type AtmosphereModule } from '../../src/scene/planet/planetView';
import type { SwayModule, SwayState } from '../../src/scene/planet/sway';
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
  const log = { loads: 0, states: [] as SwayState[], disposed: 0 };
  const module: SwayModule = {
    createSwayOn: () => ({ update: (s) => void log.states.push(structuredClone(s)), dispose: () => void log.disposed++ }),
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
    loadSway: chunk.load,
    hint: (name) => set[name] ?? 'auto',
    ...opts,
  });
  for (let i = 0; i < 3; i++) {
    view.tick(500);
    await view.idle();
  }
  return { engine, view, chunk };
};

describe('a planet view’s swaying plants', () => {
  it('sway by default, leaning along the ground the way the clouds drift, fed each frame, and stop with the view', async () => {
    const { engine, view, chunk } = await viewWith();
    expect(chunk.log.loads).toBe(1);
    const s = chunk.log.states.at(-1)!;
    expect(s.strength).toBeGreaterThan(0);
    // Along the ground at the arrival: square to up, which is +y in the scene here.
    expect(Math.abs(s.wind[1])).toBeLessThan(1e-6);
    expect(Math.hypot(...s.wind)).toBeCloseTo(1, 6);
    expect(chunk.log.states.at(-1)!.phase[0]).toBeGreaterThan(chunk.log.states[0]!.phase[0]);
    view.dispose();
    expect(chunk.log.disposed).toBe(1);
    engine.dispose();
  });

  it('lean the other way when the world’s wind blows west, and harder as the world asks', async () => {
    const eastward = await viewWith({ 'planet.wind': '8' });
    const westward = await viewWith({ 'planet.wind': '-8', 'planet.sway': '2' });
    const a = eastward.chunk.log.states.at(-1)!, b = westward.chunk.log.states.at(-1)!;
    for (let k = 0; k < 3; k++) expect(b.wind[k]).toBeCloseTo(-a.wind[k]!, 6);
    expect(b.strength).toBeCloseTo(2 * a.strength, 6);
    for (const v of [eastward, westward]) {
      v.view.dispose();
      v.engine.dispose();
    }
  });

  it('are never fetched where the world asks for none, or on a tier that draws no sway', async () => {
    const none = await viewWith({ 'planet.sway': 'none' });
    expect(none.chunk.log.loads).toBe(0);
    none.view.dispose();
    none.engine.dispose();
    const low = await viewWith({}, { quality: { chunkRadius: 2, maxScreenError: 32, keepTiles: 16, textures: false, waterReflections: false, waterDepth: false, sway: false } });
    expect(low.chunk.log.loads).toBe(0);
    low.view.dispose();
    low.engine.dispose();
  });
});
