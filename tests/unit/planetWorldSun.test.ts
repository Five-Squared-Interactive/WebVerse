// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A world's sun and clock on its planets (`specs/veml/profiles/planet.md`,
 * A world's sun and clock). A planet given the world's sun is lit from it,
 * whatever its own day says, and its stars stand still in the world's
 * coordinates; a planet in a world with a clock reads its hour off the
 * world's time, and its clouds drift at the clock's rate. A planet given
 * neither keeps its own day exactly.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { createPlanetView, type AtmosphereModule, type CloudsModule, type SkyFrame } from '../../src/scene/planet/planetView';
import type { CloudHints } from '../../src/hints/planetHints';
import type { Vec3 } from '../../src/scene/planet/planetFrame';
import type { VemlPlanet } from '../../src/veml/documentModel';

const R = 25000;
const close = (a: readonly number[], b: readonly number[], tol = 1e-6) => {
  for (let i = 0; i < 3; i++) expect(Math.abs(a[i]! - b[i]!), `component ${i} of ${JSON.stringify(a)} vs ${JSON.stringify(b)}`).toBeLessThan(tol);
};
const description = { format: 'planet/1', terrain: 'terrain/tileset.json' };
const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
const fetchImpl = async (url: string) =>
  url.endsWith('p.json') ? new Response(JSON.stringify(description), { status: 200 }) : new Response(null, { status: 404 });
const IDENTITY: [Vec3, Vec3, Vec3] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
/** The direction the sun's light travels in the scene at the arrival (latitude 0, longitude 0), for a sun direction in the planet's frame. */
const lightAtArrival = (s: Vec3): number[] => [s[2], -s[0], s[1]];
/** Whole days of a twenty-minute day since the epoch: noon at longitude 0 for a planet declaring `time="12"`. */
const NOON_MS = 1200 * 1_475_000 * 1000;
const autoClouds: CloudHints = { cover: 'auto', altitude: [], size: [], wind: [], color: [], opacity: [], shadow: [] };

type Clock = { timeS: number; rate: number } | null;

async function viewWith(day: Partial<VemlPlanet>, o: { worldClock?: () => Clock; wallMs?: number; clouds?: boolean; tide?: boolean } = {}) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const sun = new DirectionalLight('key', new Vector3(-0.5, -1, -0.6), scene);
  sun.intensity = 0.8;
  new HemisphericLight('fill', new Vector3(0, 1, 0), scene);
  const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
  const wall = { ms: o.wallMs ?? NOON_MS };
  const skies: SkyFrame[] = [];
  const cloudTimes: number[] = [];
  /** How far below high water the sea stands, each frame the water is drawn. */
  const tides: number[] = [];
  const sky: AtmosphereModule = { createAtmosphere: () => ({ update: (_e, _c, _s, frame) => void (frame && skies.push(frame)), isReady: () => true, dispose: () => {} }) };
  const clouds: CloudsModule = {
    createClouds: () => ({ setLayer: () => {}, update: (_eye, _centre, _toPlanet, _sun, timeS) => void cloudTimes.push(timeS), isReady: () => true, dispose: () => {} }),
    createCloudShadows: () => ({ setLayers: () => {}, update: () => {}, dispose: () => {} }),
  };
  const view = await createPlanetView({
    scene, camera, planet: { ...planet, ...day }, fragment: '', fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {},
    atmosphere: { load: async () => sky, ...(o.clouds ? { loadClouds: async () => clouds } : {}) },
    ...(o.clouds ? { clouds: () => autoClouds } : {}),
    ...(o.tide ? { loadWaterReflections: async () => ({ createWaterReflectionsOn: () => ({ update: (state: { tideNow: number }) => void tides.push(state.tideNow), dispose: () => {} }) }) } : {}),
    hint: (name) => (o.tide && name === 'planet.tide' ? '2' : 'auto'),
    now: () => wall.ms,
    ...(o.worldClock ? { worldClock: o.worldClock } : {}),
  });
  view.tick(16);
  await view.idle();
  view.tick(16);
  await view.idle();
  const light = () => (scene.lights.find((l) => l.getClassName() === 'DirectionalLight') as DirectionalLight).direction.normalizeToNew().asArray();
  return { engine, view, light, wall, skies, cloudTimes, tides };
}

describe('a planet given the world’s sun', () => {
  it('is lit from the world’s direction, whatever hour its own day makes it', async () => {
    // By its own day it is noon at the arrival: the sun overhead.
    const v = await viewWith({ dayLength: 1200, time: 12, sunLatitude: 0 });
    close(v.light(), [0, -1, 0]);
    // The world's sun stands over the planet's east (+z, longitude 90).
    v.view.setWorldSun!({ sun: [0, 0, 1], toWorld: IDENTITY });
    v.view.tick(16);
    close(v.light(), lightAtArrival([0, 0, 1]));
    // A quarter of its own day on, the world's sun has not moved: the planet's day places no sun.
    v.wall.ms += 300_000;
    v.view.tick(16);
    close(v.light(), lightAtArrival([0, 0, 1]));
    // Set again each frame, it is followed each frame.
    const s = Math.SQRT1_2;
    v.view.setWorldSun!({ sun: [s, s, 0], toWorld: IDENTITY });
    v.view.tick(16);
    close(v.light(), lightAtArrival([s, s, 0]));
    v.view.dispose();
    v.engine.dispose();
  });

  it('has its own day back when the world has no sun of its own again', async () => {
    const v = await viewWith({ dayLength: 1200, time: 12, sunLatitude: 0 });
    v.view.setWorldSun!({ sun: [0, 0, 1], toWorld: IDENTITY });
    v.view.tick(16);
    v.view.setWorldSun!(null);
    v.view.tick(16);
    close(v.light(), [0, -1, 0]);
    v.view.dispose();
    v.engine.dispose();
  });

  it('hangs its stars still in the world’s coordinates, not turning with its own day', async () => {
    const v = await viewWith({ dayLength: 86_400, time: 12, sunLatitude: 0 }, { wallMs: 0 });
    // The planet's frame is the world's turned a quarter about +y: the planet's +x is the world's −z.
    const toWorld: [Vec3, Vec3, Vec3] = [[0, 0, 1], [0, 1, 0], [-1, 0, 0]];
    v.view.setWorldSun!({ sun: [1, 0, 0], toWorld });
    v.view.tick(16);
    // The scene's up at the arrival is the planet's +x.
    const up = () => Vector3.TransformNormal(new Vector3(0, 1, 0), v.skies.at(-1)!.toStars).asArray();
    close(up(), [0, 0, -1], 1e-9);
    // Six hours of its own day on, they have not turned.
    v.wall.ms = 6 * 3_600_000;
    v.view.tick(16);
    close(up(), [0, 0, -1], 1e-9);
    v.view.dispose();
    v.engine.dispose();
  });
});

describe('a planet in a world with a clock', () => {
  it('reads its hour off the world’s time, not the visitor’s clock', async () => {
    let clock: Clock = { timeS: NOON_MS / 1000, rate: 1 };
    // The visitor's own clock says a quarter of a day later: evening. The world says noon.
    const v = await viewWith({ dayLength: 1200, time: 12, sunLatitude: 0 }, { worldClock: () => clock, wallMs: NOON_MS + 300_000 });
    close(v.light(), [0, -1, 0]);
    // The world's time a quarter of a day on: six in the evening, the sun in the west, its light travelling east (−x).
    clock = { timeS: NOON_MS / 1000 + 300, rate: 1000 };
    v.view.tick(16);
    expect(v.light()[0]).toBeLessThan(-0.9);
    // Run backward to the morning: the sun in the east.
    clock = { timeS: NOON_MS / 1000 - 300, rate: -1000 };
    v.view.tick(16);
    expect(v.light()[0]).toBeGreaterThan(0.9);
    // The world has no clock again: the visitor's own, evening.
    clock = null;
    v.view.tick(16);
    expect(v.light()[0]).toBeLessThan(-0.9);
    v.view.dispose();
    v.engine.dispose();
  });

  it('passes the hour of a planet that declares no day at the clock’s rate, and holds it at a rate of 0', async () => {
    let clock: Clock = null;
    const warped = await viewWith({}, { worldClock: () => clock });
    const plain = await viewWith({});
    close(warped.light(), plain.light(), 1e-9);
    // Thirty times as fast for ten seconds is the same hour as five minutes at the visitor's pace.
    clock = { timeS: 0, rate: 30 };
    warped.view.tick(10_000);
    for (let i = 0; i < 30; i++) plain.view.tick(10_000);
    close(warped.light(), plain.light(), 1e-9);
    const held = warped.light();
    clock = { timeS: 0, rate: 0 };
    for (let i = 0; i < 30; i++) warped.view.tick(10_000);
    close(warped.light(), held, 1e-12);
    for (const each of [warped, plain]) {
      each.view.dispose();
      each.engine.dispose();
    }
  });

  it('reads its tide off the world’s time: high at each whole period of it, low half a period on, whatever the visitor’s clock says', async () => {
    // A tide of 2 m every ten minutes. The world says a whole number of periods; the visitor’s clock is half a period off.
    const whole = 600 * 2_950_000;
    let clock: Clock = { timeS: whole, rate: 0 };
    const v = await viewWith({ dayLength: 0, time: 12, tidePeriod: 600 }, { worldClock: () => clock, wallMs: whole * 1000 + 300_000, tide: true });
    const settle = async () => {
      for (let i = 0; i < 3; i++) {
        v.view.tick(500);
        await v.view.idle();
      }
    };
    await settle();
    expect(v.tides.length).toBeGreaterThan(0);
    expect(v.tides.at(-1)).toBeCloseTo(0, 6);
    clock = { timeS: whole + 300, rate: 0 };
    await settle();
    expect(v.tides.at(-1)).toBeCloseTo(-2, 6);
    // No world clock: the visitor’s own, a quarter of a period past high water.
    clock = null;
    v.wall.ms = whole * 1000 + 150_000;
    await settle();
    expect(v.tides.at(-1)).toBeCloseTo(-1, 6);
    v.view.dispose();
    v.engine.dispose();
  });

  it('drifts its clouds at the clock’s rate: faster, still, and backward', async () => {
    let clock: Clock = null;
    const v = await viewWith({ dayLength: 0, time: 12 }, { worldClock: () => clock, clouds: true });
    const step = async (ms: number) => {
      const before = v.cloudTimes.at(-1)!;
      v.view.tick(ms);
      await v.view.idle();
      return v.cloudTimes.at(-1)! - before;
    };
    expect(v.cloudTimes.length).toBeGreaterThan(0);
    expect(await step(500)).toBeCloseTo(0.5, 9);
    clock = { timeS: 0, rate: 1000 };
    expect(await step(500)).toBeCloseTo(500, 6);
    clock = { timeS: 0, rate: 0 };
    expect(await step(500)).toBe(0);
    clock = { timeS: 0, rate: -4 };
    expect(await step(500)).toBeCloseTo(-2, 9);
    v.view.dispose();
    v.engine.dispose();
  });
});

describe('a planet in a world that sets neither', () => {
  it('keeps its own day exactly: the same light, frame for frame, as a view never offered a clock or a sun', async () => {
    const day = { dayLength: 5400, time: 3, sunLatitude: 12 };
    const offered = await viewWith(day, { worldClock: () => null });
    const never = await viewWith(day);
    for (const ms of [0, 400_000, 1_234_000, 5_000_000]) {
      offered.wall.ms = never.wall.ms = NOON_MS + ms;
      offered.view.tick(16);
      never.view.tick(16);
      expect(offered.light()).toEqual(never.light());
    }
    // And the hour moved between those instants: its own day is running.
    offered.wall.ms = NOON_MS;
    offered.view.tick(16);
    const first = offered.light();
    offered.wall.ms = NOON_MS + 1_350_000;
    offered.view.tick(16);
    expect(Math.abs(offered.light()[0]! - first[0]!)).toBeGreaterThan(0.5);
    for (const each of [offered, never]) {
      each.view.dispose();
      each.engine.dispose();
    }
  });
});
