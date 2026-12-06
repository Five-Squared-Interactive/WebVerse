// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet view's water reflections: on unless the world or the visitor's
 * quality tier turns them off, fetched only then, fed each frame with the sky
 * the air makes and the world's strength and ripple, and let go with the view.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { createPlanetView, type AtmosphereModule } from '../../src/scene/planet/planetView';
import type { WaterReflectModule, WaterReflectState } from '../../src/scene/planet/waterSky';
import { SHORE_DEFAULTS, WATER_MOTION_DEFAULTS } from '../../src/scene/planet/waterMotion';
import type { VemlPlanet } from '../../src/veml/documentModel';

const R = 25000;
const description = { format: 'planet/1', terrain: 'terrain/tileset.json' };
const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
/** The planet's sun held still at noon over the arrival. */
const stillNoon: VemlPlanet = { ...planet, dayLength: 0, time: 12, sunLatitude: 0 };
const fetchImpl = async (url: string) =>
  url.endsWith('p.json') ? new Response(JSON.stringify(description), { status: 200 }) : new Response(null, { status: 404 });
const sky: AtmosphereModule = { createAtmosphere: () => ({ update: () => {}, isReady: () => true, dispose: () => {} }) };

const fakeChunk = () => {
  const log = { loads: 0, created: 0, states: [] as WaterReflectState[], disposed: 0, opts: [] as unknown[] };
  const module: WaterReflectModule = {
    createWaterReflectionsOn(_scene, opts) {
      log.created++;
      log.opts.push(opts);
      return { update: (s) => void log.states.push(structuredClone(s)), dispose: () => void log.disposed++ };
    },
  };
  return { log, load: async () => (log.loads++, module) };
};

const viewWith = async (opts: Partial<Parameters<typeof createPlanetView>[0]> = {}) => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
  const chunk = fakeChunk();
  const view = await createPlanetView({
    scene, camera, fragment: '', fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {},
    atmosphere: { load: async () => sky },
    loadWaterReflections: chunk.load,
    planet: stillNoon,
    hint: () => 'auto',
    ...opts,
  });
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      view.tick(500);
      await view.idle();
    }
  };
  await settle();
  return { engine, view, chunk, settle };
};

describe('a planet view’s water reflections', () => {
  it('reflect the air’s sky on the water by default, fed each frame, and stop with the view', async () => {
    const { engine, view, chunk } = await viewWith();
    expect(chunk.log.loads).toBe(1);
    expect(chunk.log.created).toBe(1);
    const s = chunk.log.states.at(-1)!;
    // Noon at the arrival: the sun overhead, the planet's centre straight down, a blue sky with a glint.
    expect(s.sun[1]).toBeCloseTo(1, 6);
    expect(s.centre[1]).toBeCloseTo(-R, 3);
    expect(s.sky.zenith[2]).toBeGreaterThan(s.sky.zenith[0]);
    expect(Math.max(...s.sky.glint)).toBeGreaterThan(0.5);
    expect(s.strength).toBe(1);
    expect(s.ripple).toBe(1);
    expect(chunk.log.states.at(-1)!.timeS).toBeGreaterThan(chunk.log.states[0]!.timeS);
    view.dispose();
    expect(chunk.log.disposed).toBe(1);
    engine.dispose();
  });

  it('take the world’s strength and ripple as they change', async () => {
    let asked = { on: true, strength: 0.4, ripple: 0 };
    const { engine, view, chunk, settle } = await viewWith({ waterReflections: () => asked });
    expect(chunk.log.states.at(-1)).toMatchObject({ strength: 0.4, ripple: 0 });
    asked = { on: true, strength: 0.9, ripple: 2 };
    await settle();
    expect(chunk.log.states.at(-1)).toMatchObject({ strength: 0.9, ripple: 2 });
    // Turned off by a script: drawn with no strength.
    asked = { ...asked, on: false };
    await settle();
    expect(chunk.log.states.at(-1)!.strength).toBe(0);
    view.dispose();
    engine.dispose();
  });

  it('are never fetched for a world that wants its water still and unreflecting', async () => {
    const off = await viewWith({
      hint: (name) => ({ 'planet.water-reflections': 'none', 'planet.waves': 'none', 'planet.tide': 'none' })[name] ?? 'auto',
    });
    expect(off.chunk.log.loads).toBe(0);
    off.view.dispose();
    off.engine.dispose();
  });

  it('keep the water’s waves and tide on a quality tier without reflections, mirroring nothing, and see its depth where the tier can', async () => {
    const low = await viewWith({ quality: { chunkRadius: 2, maxScreenError: 32, keepTiles: 16, textures: false, waterReflections: false, waterDepth: false } });
    expect(low.chunk.log.loads).toBe(1);
    const s = low.chunk.log.states.at(-1)!;
    expect(s.strength).toBe(0);
    expect(s.ripple).toBe(0);
    expect(s.motion.waves).toBeGreaterThan(0);
    expect(s.motion.tide).toBeGreaterThan(0);
    expect(s.depth).toBe(false);
    low.view.dispose();
    low.engine.dispose();
    const high = await viewWith({ quality: { chunkRadius: 6, maxScreenError: 12, keepTiles: 96, textures: true, waterReflections: true, waterDepth: true } });
    expect(high.chunk.log.states.at(-1)!.depth).toBe(true);
    high.view.dispose();
    high.engine.dispose();
  });

  it('move as the world asks: its swell, the swell’s bearing and length, its tide and the tide’s period, and how clear it is', async () => {
    const set: Record<string, string> = {
      'planet.waves': '2',
      'planet.wave-length': '30',
      'planet.wave-direction': '180',
      'planet.tide': '1.5',
      'planet.water-clarity': '8',
      'planet.wave-speed': '0.5',
      'planet.wave-reach': '25',
      'planet.shallow-fall': '0.4',
    };
    const { engine, view, chunk, settle } = await viewWith({ planet: { ...stillNoon, tidePeriod: 300 }, hint: (n) => set[n] ?? 'auto' });
    expect(chunk.log.states.at(-1)!.motion).toEqual({ waves: 2, waveLength: 30, waveBearing: 180, tide: 1.5, tidePeriod: 300, clarity: 8, waveSpeed: 0.5, waveReach: 25, shallowFall: 0.4 });
    set['planet.waves'] = 'none';
    set['planet.tide'] = 'none';
    await settle();
    expect(chunk.log.states.at(-1)!.motion).toMatchObject({ waves: 0, tide: 0 });
    view.dispose();
    engine.dispose();
    // The shell's, for a world that says nothing: a light swell, a tide twice a day (or every ten minutes where the sun stands still), clear water.
    const auto = await viewWith({ planet: { ...planet, dayLength: 1200 }, hint: () => 'auto' });
    expect(auto.chunk.log.states.at(-1)!.motion).toEqual({ ...WATER_MOTION_DEFAULTS, tidePeriod: 600 });
    auto.view.dispose();
    auto.engine.dispose();
  });

  it('run their waves at the speed the world asks, slower than deep water carries them by default, while the tide keeps the clock', async () => {
    const step = (states: WaterReflectState[]) => states.at(-1)!.timeS - states.at(-2)!.timeS;
    // Each tick is half a second.
    const half = await viewWith({ hint: (n) => ({ 'planet.wave-speed': '0.5' })[n] ?? 'auto' });
    expect(step(half.chunk.log.states)).toBeCloseTo(0.25, 6);
    half.view.dispose();
    half.engine.dispose();
    const auto = await viewWith({ hint: () => 'auto' });
    expect(WATER_MOTION_DEFAULTS.waveSpeed).toBeLessThan(1);
    expect(WATER_MOTION_DEFAULTS.waveSpeed).toBeGreaterThan(0);
    expect(step(auto.chunk.log.states)).toBeCloseTo(0.5 * WATER_MOTION_DEFAULTS.waveSpeed, 6);
    auto.view.dispose();
    auto.engine.dispose();
  });

  it('lay the waves out east and north of the visitor, in the scene, with the tide as it is now', async () => {
    const { engine, view, chunk } = await viewWith();
    const s = chunk.log.states.at(-1)!;
    // At the arrival (latitude 0, longitude 0) the scene's east is −x and its north −z.
    for (const [got, want] of [[s.waveEast, [-1, 0, 0]], [s.waveNorth, [0, 0, -1]]] as const) for (let k = 0; k < 3; k++) expect(got[k]).toBeCloseTo(want[k]!, 6);
    expect(s.tideNow).toBeLessThanOrEqual(0);
    expect(s.tideNow).toBeGreaterThanOrEqual(-WATER_MOTION_DEFAULTS.tide);
    view.dispose();
    engine.dispose();
  });

  it('lay foam on the shores and caustics on the beds where the tier can measure the water’s depth, as strong as the world asks', async () => {
    const tier = { chunkRadius: 6, maxScreenError: 12, keepTiles: 96, textures: true, waterReflections: true, waterDepth: true, waterFoam: true, caustics: true };
    const set: Record<string, string> = { 'planet.foam': '0.5', 'planet.foam-width': '1.2', 'planet.caustics': '2' };
    const { engine, view, chunk, settle } = await viewWith({ quality: tier, hint: (n) => set[n] ?? 'auto' });
    expect(chunk.log.states.at(-1)).toMatchObject({ foam: 0.5, foamWidth: 1.2, caustics: 2 });
    set['planet.foam'] = 'none';
    set['planet.caustics'] = 'none';
    await settle();
    expect(chunk.log.states.at(-1)).toMatchObject({ foam: 0, caustics: 0 });
    view.dispose();
    engine.dispose();
    // The shell's, for a world that says nothing.
    const auto = await viewWith({ quality: tier, hint: () => 'auto' });
    expect(auto.chunk.log.states.at(-1)).toMatchObject({ foam: SHORE_DEFAULTS.foam, foamWidth: SHORE_DEFAULTS.foamWidth, caustics: SHORE_DEFAULTS.caustics });
    auto.view.dispose();
    auto.engine.dispose();
    // A tier without them: none, whatever the world asks; and the ground's caustics are not asked of the chunk.
    const low = await viewWith({ quality: { ...tier, waterDepth: false, waterFoam: false, caustics: false }, hint: (n) => set[n] ?? 'auto' });
    set['planet.foam'] = '1';
    set['planet.caustics'] = '1';
    await low.settle();
    expect(low.chunk.log.states.at(-1)).toMatchObject({ foam: 0, caustics: 0 });
    expect(low.chunk.log.opts.at(-1)).toMatchObject({ groundCaustics: false });
    low.view.dispose();
    low.engine.dispose();
    const high = await viewWith({ quality: tier });
    expect(high.chunk.log.opts.at(-1)).toMatchObject({ groundCaustics: true });
    high.view.dispose();
    high.engine.dispose();
  });

  it('take the world’s hints: none for none, a strength, and a ripple', async () => {
    const set: Record<string, string> = { 'planet.water-reflections': '0.3', 'planet.water-ripple': '2.5' };
    const { engine, view, chunk, settle } = await viewWith({ hint: (n) => set[n] ?? 'auto' });
    expect(chunk.log.states.at(-1)).toMatchObject({ strength: 0.3, ripple: 2.5 });
    set['planet.water-reflections'] = 'none';
    await settle();
    expect(chunk.log.states.at(-1)!.strength).toBe(0);
    view.dispose();
    engine.dispose();
    const none = await viewWith({ hint: (n) => ({ 'planet.water-reflections': 'none' })[n] ?? 'auto' });
    // Its waves and tide still move it: the chunk comes, and mirrors nothing.
    expect(none.chunk.log.loads).toBe(1);
    expect(none.chunk.log.states.at(-1)!.strength).toBe(0);
    none.view.dispose();
    none.engine.dispose();
  });
});

describe('a planet’s tide, by the visitor’s own clock', () => {
  const tideNow = (v: Awaited<ReturnType<typeof viewWith>>) => v.chunk.log.states.at(-1)!.tideNow;
  const tide = (n: string) => ({ 'planet.tide': '2' })[n] ?? 'auto';

  it('stands highest at each whole period since the epoch and lowest half a period after, however long the view has been open', async () => {
    const clock = { ms: 600 * 2_950_000 * 1000 };
    const v = await viewWith({ planet: { ...stillNoon, tidePeriod: 600 }, hint: tide, now: () => clock.ms });
    expect(v.chunk.log.states.at(-1)!.motion.tidePeriod).toBe(600);
    expect(tideNow(v)).toBeCloseTo(0, 6);
    // The view's own frames do not move the tide.
    for (let i = 0; i < 20; i++) v.view.tick(10_000);
    expect(tideNow(v)).toBeCloseTo(0, 6);
    clock.ms += 300_000;
    await v.settle();
    expect(tideNow(v)).toBeCloseTo(-2, 6);
    clock.ms += 150_000;
    await v.settle();
    expect(tideNow(v)).toBeCloseTo(-1, 6);
    v.view.dispose();
    v.engine.dispose();
  });

  it('stands still on a still day with no period, at every instant, and runs on the planet’s clock where the still day gives one', async () => {
    const clock = { ms: Date.parse('2026-10-14T09:13:00Z') };
    const v = await viewWith({ planet: { ...planet, dayLength: 0 }, hint: tide, now: () => clock.ms });
    for (const step of [0, 150_000, 300_000, 450_000, 7_777_777]) {
      clock.ms += step;
      for (let i = 0; i < 5; i++) v.view.tick(10_000);
      await v.settle();
      expect(tideNow(v), `${step}`).toBe(0);
    }
    v.view.dispose();
    v.engine.dispose();
    const given = { ms: 600 * 2_950_000 * 1000 + 300_000 };
    const g = await viewWith({ planet: { ...planet, dayLength: 0, tidePeriod: 600 }, hint: tide, now: () => given.ms });
    expect(tideNow(g)).toBeCloseTo(-2, 6);
    g.view.dispose();
    g.engine.dispose();
  });

  it('turns twice in the day the planet declares, where it gives no period', async () => {
    const clock = { ms: 500 * 3_540_000 * 1000 };
    const v = await viewWith({ planet: { ...planet, dayLength: 1000 }, hint: tide, now: () => clock.ms });
    expect(v.chunk.log.states.at(-1)!.motion.tidePeriod).toBe(500);
    expect(tideNow(v)).toBeCloseTo(0, 6);
    clock.ms += 250_000;
    await v.settle();
    expect(tideNow(v)).toBeCloseTo(-2, 6);
    v.view.dispose();
    v.engine.dispose();
  });

  it('shows two visitors the same water at the same instant', async () => {
    const start = Date.parse('2026-10-14T09:13:00Z');
    const day = { planet: { ...planet, dayLength: 5400, tidePeriod: 777 }, hint: tide };
    const a = { ms: start };
    const early = await viewWith({ ...day, now: () => a.ms });
    for (let i = 0; i < 30; i++) early.view.tick(10_000);
    const b = { ms: start + 400_000 };
    const late = await viewWith({ ...day, now: () => b.ms });
    a.ms = b.ms = start + 1_234_567;
    await early.settle();
    await late.settle();
    expect(tideNow(early)).toBeCloseTo(tideNow(late), 9);
    // Neither high nor low water, so the agreement is not a coincidence of the ends.
    expect(tideNow(early)).toBeLessThan(-0.1);
    expect(tideNow(early)).toBeGreaterThan(-1.9);
    for (const v of [early, late]) {
      v.view.dispose();
      v.engine.dispose();
    }
  });

  it('keeps the shell’s own tide, from when the view opened, on a planet that declares neither a day nor a period', async () => {
    // Half a shell's period past a whole number of them since the epoch: low water, were the epoch the tide's clock.
    const clock = { ms: (600 * 2_950_000 + 300) * 1000 };
    const v = await viewWith({ planet, hint: tide, now: () => clock.ms });
    expect(v.chunk.log.states.at(-1)!.motion.tidePeriod).toBe(600);
    expect(tideNow(v)).toBeGreaterThan(-0.01);
    v.view.dispose();
    v.engine.dispose();
  });
});
