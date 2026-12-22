// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet's pictures in its view (`specs/veml/profiles/planet.md`, Pictures
 * of the whole planet). A cloud map stands in the place of the cloud layers
 * the world's hints give and follows the planet's time, which is the world's
 * clock where the world has one; night lights are told the sun the planet is
 * lit by. A planet whose description names neither fetches nothing for them
 * and draws its clouds exactly as it did.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { createPlanetView, type AtmosphereModule, type CloudsModule } from '../../src/scene/planet/planetView';
import type { PicturesModule } from '../../src/scene/planet/picturesView';
import type { CloudHints } from '../../src/hints/planetHints';
import type { CloudLayer } from '../../src/scene/planet/clouds';
import type { Vec3 } from '../../src/scene/planet/planetFrame';
import type { VemlPlanet } from '../../src/veml/documentModel';
import { pngHeader } from './pictureBytes';

const R = 25000;
const BASE = 'https://x.example/';
const planet: VemlPlanet = { src: { raw: 'p.json', resolved: `${BASE}p.json` }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
const IDENTITY: [Vec3, Vec3, Vec3] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const NOON_MS = 1200 * 1_475_000 * 1000;
const hintsOf = (cover: CloudHints['cover'], extra: Partial<CloudHints> = {}): CloudHints => ({ cover, altitude: [], size: [], wind: [], color: [], opacity: [], shadow: [], ...extra });

type Clock = { timeS: number; rate: number } | null;
type Shown = { a: string; b: string; mix: number } | null;

interface Options {
  description?: Record<string, unknown>;
  day?: Partial<VemlPlanet>;
  hints?: CloudHints;
  worldClock?: () => Clock;
  /** Files that answer: every other address is not found. */
  files?: Record<string, Uint8Array>;
  air?: string;
  loadPicturesFails?: boolean;
}

async function viewWith(o: Options = {}) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const key = new DirectionalLight('key', new Vector3(-0.5, -1, -0.6), scene);
  key.intensity = 0.8;
  new HemisphericLight('fill', new Vector3(0, 1, 0), scene);
  const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
  const wall = { ms: NOON_MS };
  const fetched: string[] = [];
  const warnings: [string, string][] = [];
  const description = { format: 'planet/1', terrain: 'terrain/tileset.json', ...o.description };
  const fetchImpl = async (url: string) => {
    fetched.push(url);
    if (url.endsWith('p.json')) return new Response(JSON.stringify(description), { status: 200 });
    const file = o.files?.[url.slice(BASE.length)];
    return file ? new Response(file as BodyInit, { status: 200 }) : new Response(null, { status: 404 });
  };
  /** Each layer of procedural cloud made, and every update it was given. */
  const made: CloudLayer[] = [];
  /** How many of those layers are still drawn. */
  let drawnLayers = 0;
  const updates: unknown[][] = [];
  const shadowLayers: CloudLayer[][] = [];
  let cloudsLoaded = 0;
  const clouds: CloudsModule = {
    createClouds: (_s, layer) => {
      made.push(layer);
      drawnLayers++;
      return { setLayer: () => {}, dispose: () => void drawnLayers--, update: (...args) => void updates.push(args.map((a) => (a && typeof a === 'object' && 'asArray' in a ? (a as Vector3).asArray() : a))), isReady: () => true };
    },
    createCloudShadows: () => ({ setLayers: (l) => void shadowLayers.push(l), update: () => {}, dispose: () => {} }),
  };
  const sky: AtmosphereModule = { createAtmosphere: () => ({ update: () => {}, isReady: () => true, dispose: () => {} }) };
  /** The drawing of the pictures, stood in for: each picture on the card is its address. */
  let picturesLoaded = 0;
  const maps: { layer: CloudLayer; shown: Shown[]; updates: number; disposed: boolean; group?: number; outside?: boolean }[] = [];
  const nights: { made: { planetRadius: number; carrierRadius: number }; picture: string | null; suns: number[][]; eyes: number[][]; group?: number; disposed: boolean; enabled: boolean }[] = [];
  let decoding = '';
  const released: string[] = [];
  const pictures = {
    decodePicture: async (_bytes: Uint8Array, width: number, height: number) => ({ width, height, data: new Uint8Array(width * height * 4) }),
    uploadPicture: () => {
      const url = decoding;
      return { url, dispose: () => void released.push(url) };
    },
    createCloudMap: (_s: Scene, layer: CloudLayer) => {
      const m: (typeof maps)[number] = { layer, shown: [], updates: 0, disposed: false };
      maps.push(m);
      return {
        setLayer: (l: CloudLayer) => void (m.layer = l),
        setPictures: (now: { a: { url: string }; b: { url: string }; mix: number } | null) => void m.shown.push(now && { a: now.a.url, b: now.b.url, mix: now.mix }),
        update: () => void m.updates++,
        isReady: () => true,
        setGroup: (id: number) => void (m.group = id),
        setOutside: (on: boolean) => void (m.outside = on),
        setEnabled: () => {},
        dispose: () => void (m.disposed = true),
      };
    },
    createNightLights: (_s: Scene, made_: { planetRadius: number; carrierRadius: number }) => {
      const n: (typeof nights)[number] = { made: made_, picture: null, suns: [], eyes: [], disposed: false, enabled: true };
      nights.push(n);
      return {
        setPicture: (p: { url: string } | null) => void (n.picture = p?.url ?? null),
        update: (eye: Vector3, _c: Vector3, _m: unknown, sun: Vector3) => {
          n.suns.push(sun.asArray());
          n.eyes.push(eye.asArray());
        },
        setGroup: (id: number) => void (n.group = id),
        setOutside: () => {},
        setEnabled: (on: boolean) => void (n.enabled = on),
        dispose: () => void (n.disposed = true),
      };
    },
  } as unknown as PicturesModule;
  // The stand-in card names each picture by the address being read: one is read at a time.
  const tracked = async (url: string) => {
    decoding = url;
    return fetchImpl(url);
  };
  const view = await createPlanetView({
    scene, camera, planet: { ...planet, ...o.day }, fragment: '', fetchImpl: tracked, loadGlb: async () => new AssetContainer(scene), warn: (n, d) => void warnings.push([n, d]),
    atmosphere: { load: async () => sky, loadClouds: async () => (cloudsLoaded++, clouds), ...(o.air ? { air: o.air } : {}) },
    clouds: () => o.hints ?? hintsOf('auto'),
    hint: () => 'auto',
    now: () => wall.ms,
    ...(o.worldClock ? { worldClock: o.worldClock } : {}),
    loadPictures: async () => {
      picturesLoaded++;
      if (o.loadPicturesFails) throw new Error('no chunk');
      return pictures;
    },
  });
  /** Frames drawn until nothing the view started is pending, and one more. */
  const settle = async (frames = 6) => {
    for (let i = 0; i < frames; i++) {
      view.tick(16);
      await view.idle();
    }
  };
  await settle();
  return { engine, scene, view, wall, fetched, warnings, made, updates, shadowLayers, maps, nights, released, settle, drawnLayers: () => drawnLayers, cloudsLoaded: () => cloudsLoaded, picturesLoaded: () => picturesLoaded };
}
const done = (v: Awaited<ReturnType<typeof viewWith>>) => {
  v.view.dispose();
  v.engine.dispose();
};
const png = pngHeader(8, 4);
/** What a view fetched, made and handed its clouds, as one string: equal strings are the same drawing to the last bit. */
const digest = (v: Awaited<ReturnType<typeof viewWith>>) => {
  const text = JSON.stringify([v.fetched, v.made, v.updates, v.shadowLayers]);
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return `${text.length}:${h}`;
};
const PLAIN_DIGEST = '3127:-612388866';

describe('a planet whose description names no picture', () => {
  it('fetches nothing for pictures: not their drawing, not a file', async () => {
    const v = await viewWith();
    expect(v.picturesLoaded()).toBe(0);
    expect(v.fetched.filter((u) => !u.endsWith('p.json') && !u.includes('terrain/'))).toEqual([]);
    expect(v.maps).toEqual([]);
    expect(v.nights).toEqual([]);
    done(v);
  });

  it('draws its clouds exactly as a planet does whose description has other fields it does not know', async () => {
    const plain = await viewWith();
    const other = await viewWith({ description: { somethingElse: { src: 'x.png' }, nightLightz: 1 } });
    expect(plain.made.length).toBeGreaterThan(0);
    expect(other.made).toEqual(plain.made);
    expect(other.updates).toEqual(plain.updates);
    expect(other.shadowLayers).toEqual(plain.shadowLayers);
    expect(other.fetched).toEqual(plain.fetched);
    expect(other.cloudsLoaded()).toBe(plain.cloudsLoaded());
    // Every number it hands its clouds: two layers, the client's own.
    expect(plain.made.map((l) => [l.cover, l.altitude, l.wind, l.opacity])).toEqual([[0.4, 600, 8, 0.92], [0.2, 2100, 20, 0.45]]);
    expect(plain.updates.length).toBe(10);
    expect(plain.updates[0]!.slice(4)).toEqual([0.032, { beta: 0.00033007008598092633, height: 1000, planetRadius: R }, 1]);
    // Everything it fetched, made and handed its clouds, to the last bit, as one sum: what a planet with no pictures has always been given.
    expect(digest(plain)).toBe(PLAIN_DIGEST);
    done(plain);
    done(other);
  });
});

describe('a planet with a cloud map', () => {
  const one = { cloudMap: { src: 'clouds.png' } };
  const four = { cloudMap: { frames: ['c0.png', 'c1.png', 'c2.png', 'c3.png'], period: 600 } };
  const fourFiles = { 'c0.png': png, 'c1.png': png, 'c2.png': png, 'c3.png': png };

  it('has it in place of every cloud layer of its hints: one layer, and none of the hints’ own left drawn or casting shade', async () => {
    const v = await viewWith({ description: one, files: { 'clouds.png': png } });
    await v.settle(12);
    expect(v.fetched).toContain(`${BASE}clouds.png`);
    expect(v.picturesLoaded()).toBe(1);
    // A view drawn before its description is read has no way to know of the map: whatever it made of the hints' own
    // clouds by then is let go, and shades nothing.
    expect(v.drawnLayers()).toBe(0);
    for (const l of v.shadowLayers.at(-1) ?? []) expect(l.cover).toBe(0);
    expect(v.maps.length).toBe(1);
    expect(v.maps[0]!.shown.at(-1)).toEqual({ a: `${BASE}clouds.png`, b: `${BASE}clouds.png`, mix: 0 });
    expect(v.maps[0]!.updates).toBeGreaterThan(0);
    expect(v.warnings).toEqual([]);
    done(v);
  });

  it('takes the first layer’s height, colour and opacity, covers by the picture alone, and is not moved by the wind', async () => {
    const v = await viewWith({
      description: one, files: { 'clouds.png': png },
      hints: hintsOf([0.3, 0.6], { altitude: [1500, 5000], color: [[0.9, 0.8, 0.7], 'auto'], opacity: [0.5, 0.9], wind: [12, 30] }),
    });
    expect(v.maps.length).toBe(1);
    const l = v.maps[0]!.layer;
    expect([l.altitude, l.radius, l.color, l.opacity]).toEqual([1500, R + 1500, [0.9, 0.8, 0.7], 0.5]);
    expect(l.cover).toBe(1);
    expect(l.wind).toBe(0);
    done(v);
  });

  it('draws no cloud map, and fetches none, for a document that asks for no clouds', async () => {
    const v = await viewWith({ description: one, files: { 'clouds.png': png }, hints: hintsOf('none') });
    expect(v.picturesLoaded()).toBe(0);
    expect(v.fetched.some((u) => u.endsWith('clouds.png'))).toBe(false);
    expect(v.maps).toEqual([]);
    done(v);
  });

  it('draws no cloud map, and fetches none, on a planet with no air', async () => {
    const v = await viewWith({ description: one, files: { 'clouds.png': png }, air: 'none' });
    expect(v.picturesLoaded()).toBe(0);
    expect(v.fetched.some((u) => u.endsWith('clouds.png'))).toBe(false);
    done(v);
  });

  it('follows the world’s clock where the world has one, not the visitor’s', async () => {
    let clock: Clock = { timeS: 6000, rate: 1 };
    const v = await viewWith({ description: four, files: fourFiles, worldClock: () => clock });
    const now = () => v.maps[0]!.shown.at(-1);
    // 6000 is a whole multiple of 600: the first picture, passing to the second.
    expect(now()).toEqual({ a: `${BASE}c0.png`, b: `${BASE}c1.png`, mix: 0 });
    clock = { timeS: 6000 + 225, rate: 1000 };
    await v.settle();
    expect(now()).toEqual({ a: `${BASE}c1.png`, b: `${BASE}c2.png`, mix: 0.5 });
    // The visitor's own clock moving on changes nothing.
    v.wall.ms += 400_000;
    await v.settle(2);
    expect(now()).toEqual({ a: `${BASE}c1.png`, b: `${BASE}c2.png`, mix: 0.5 });
    // Backward, as the clock runs: the last picture passing to the first.
    clock = { timeS: 6000 - 75, rate: -1000 };
    await v.settle();
    expect(now()).toEqual({ a: `${BASE}c3.png`, b: `${BASE}c0.png`, mix: 0.5 });
    done(v);
  });

  it('stands still while the world’s clock does', async () => {
    const clock: Clock = { timeS: 6225, rate: 0 };
    const v = await viewWith({ description: four, files: fourFiles, worldClock: () => clock });
    const first = v.maps[0]!.shown.at(-1);
    v.wall.ms += 1_000_000;
    await v.settle(3);
    expect(v.maps[0]!.shown.at(-1)).toEqual(first);
    expect(first).toEqual({ a: `${BASE}c1.png`, b: `${BASE}c2.png`, mix: 0.5 });
    // Only the pictures the world's time falls between were fetched: not those the visitor's clock would have named.
    expect(v.fetched.filter((u) => /c\d\.png$/.test(u)).sort()).toEqual([`${BASE}c1.png`, `${BASE}c2.png`]);
    done(v);
  });

  it('follows the visitor’s clock where the world has none', async () => {
    const v = await viewWith({ description: four, files: fourFiles });
    // NOON_MS is a whole multiple of 600 seconds.
    expect(v.maps[0]!.shown.at(-1)).toEqual({ a: `${BASE}c0.png`, b: `${BASE}c1.png`, mix: 0 });
    v.wall.ms += 300_000;
    await v.settle();
    expect(v.maps[0]!.shown.at(-1)).toEqual({ a: `${BASE}c2.png`, b: `${BASE}c3.png`, mix: 0 });
    done(v);
  });

  it('takes the planet’s day for a sequence with no period, and shows only the first picture with neither', async () => {
    const frames = { cloudMap: { frames: ['c0.png', 'c1.png', 'c2.png', 'c3.png'] } };
    const day = await viewWith({ description: frames, files: fourFiles, day: { dayLength: 1200, time: 12 } });
    day.wall.ms += 600_000;
    await day.settle();
    expect(day.maps[0]!.shown.at(-1)).toEqual({ a: `${BASE}c2.png`, b: `${BASE}c3.png`, mix: 0 });
    done(day);
    const none = await viewWith({ description: frames, files: fourFiles });
    none.wall.ms += 600_000;
    await none.settle();
    expect(none.maps[0]!.shown.at(-1)).toEqual({ a: `${BASE}c0.png`, b: `${BASE}c0.png`, mix: 0 });
    expect(none.fetched.filter((u) => /c[1-3]\.png$/.test(u))).toEqual([]);
    done(none);
  });

  it('goes on without a picture of the sequence it cannot have, with a warning', async () => {
    const clock: Clock = { timeS: 6000 + 225, rate: 1 };
    const v = await viewWith({ description: four, files: { 'c0.png': png, 'c1.png': png, 'c3.png': png }, worldClock: () => clock });
    expect(v.maps[0]!.shown.at(-1)).toEqual({ a: `${BASE}c1.png`, b: `${BASE}c1.png`, mix: 0 });
    expect(v.warnings.map((w) => w[0])).toEqual(['veml:planet:picture-unavailable']);
    expect(v.warnings[0]![1]).toContain('c2.png');
    // Asked for once, not every frame.
    await v.settle(10);
    expect(v.fetched.filter((u) => u.endsWith('c2.png')).length).toBe(1);
    done(v);
  });

  it('draws the clouds its hints ask for when no picture of the map can be had', async () => {
    const v = await viewWith({ description: one });
    await v.settle(10);
    expect(v.warnings.map((w) => w[0])).toEqual(['veml:planet:picture-unavailable']);
    expect(v.maps).toEqual([]);
    expect(v.cloudsLoaded()).toBe(1);
    expect(v.made.map((l) => l.cover)).toEqual([0.4, 0.2]);
    done(v);
  });

  it('draws the clouds its hints ask for when the pictures’ drawing cannot be fetched', async () => {
    const v = await viewWith({ description: one, files: { 'clouds.png': png }, loadPicturesFails: true });
    await v.settle(10);
    expect(v.warnings.map((w) => w[0])).toEqual(['veml:planet:picture-unavailable']);
    expect(v.made.length).toBe(2);
    done(v);
  });

  it('is not fetched from another origin, and the hints’ own clouds are drawn', async () => {
    const v = await viewWith({ description: { cloudMap: { src: 'https://elsewhere.example/clouds.png' } } });
    expect(v.warnings.map((w) => w[0])).toEqual(['veml:planet:other-origin']);
    expect(v.fetched.some((u) => u.includes('elsewhere'))).toBe(false);
    expect(v.picturesLoaded()).toBe(0);
    expect(v.made.length).toBe(2);
    done(v);
  });

  it('gives back its pictures and its layer when the planet is left', async () => {
    const v = await viewWith({ description: one, files: { 'clouds.png': png } });
    v.view.dispose();
    expect(v.maps[0]!.disposed).toBe(true);
    expect(v.released).toEqual([`${BASE}clouds.png`]);
    v.engine.dispose();
  });
});

describe('a planet with night lights', () => {
  const lights = { nightLights: { src: 'night.png' } };
  const sunOf = (v: Awaited<ReturnType<typeof viewWith>>) => v.nights[0]!.suns.at(-1)!;

  it('fetches the picture and draws it, carried above the air, with the clouds of its hints as they were', async () => {
    const v = await viewWith({ description: lights, files: { 'night.png': png }, air: '9000' });
    expect(v.fetched).toContain(`${BASE}night.png`);
    expect(v.nights.length).toBe(1);
    expect(v.nights[0]!.picture).toBe(`${BASE}night.png`);
    expect(v.nights[0]!.made).toEqual({ planetRadius: R, carrierRadius: R + 9000 });
    expect(v.maps).toEqual([]);
    expect(v.made.length).toBe(2);
    done(v);
  });

  it('is carried above the ground on a planet with no air, where a cloud map would not be drawn', async () => {
    const v = await viewWith({ description: { ...lights, cloudMap: { src: 'clouds.png' } }, files: { 'night.png': png, 'clouds.png': png }, air: 'none' });
    expect(v.nights[0]!.made).toEqual({ planetRadius: R, carrierRadius: R * 1.02 });
    expect(v.fetched.some((u) => u.endsWith('clouds.png'))).toBe(false);
    done(v);
  });

  it('is told the sun of the planet’s own day, and the world’s sun while the world has one', async () => {
    const v = await viewWith({ description: lights, files: { 'night.png': png }, day: { dayLength: 1200, time: 12, sunLatitude: 0 } });
    // Noon at the arrival: the sun overhead, which in the scene there is +y.
    expect(sunOf(v)[1]).toBeCloseTo(1, 6);
    // The world's sun stands over the far side of the planet (−x in its frame): straight down at the arrival.
    v.view.setWorldSun!({ sun: [-1, 0, 0], toWorld: IDENTITY });
    await v.settle(2);
    expect(sunOf(v)[1]).toBeCloseTo(-1, 6);
    // The planet's own day moving on does not move the world's sun.
    v.wall.ms += 300_000;
    await v.settle(2);
    expect(sunOf(v)[1]).toBeCloseTo(-1, 6);
    v.view.setWorldSun!(null);
    await v.settle(2);
    expect(sunOf(v)[0]).not.toBeCloseTo(0, 1);
    done(v);
  });

  it('has no night lights when the picture cannot be had, with a warning, and does not ask again', async () => {
    const v = await viewWith({ description: lights });
    await v.settle(10);
    expect(v.nights).toEqual([]);
    expect(v.warnings.map((w) => w[0])).toEqual(['veml:planet:picture-unavailable']);
    expect(v.fetched.filter((u) => u.endsWith('night.png')).length).toBe(1);
    done(v);
  });

  it('is hidden with its planet, and given back when the planet is left', async () => {
    const v = await viewWith({ description: lights, files: { 'night.png': png } });
    v.view.setShown!(false);
    expect(v.nights[0]!.enabled).toBe(false);
    v.view.setShown!(true);
    expect(v.nights[0]!.enabled).toBe(true);
    v.view.dispose();
    expect(v.nights[0]!.disposed).toBe(true);
    expect(v.released).toEqual([`${BASE}night.png`]);
    v.engine.dispose();
  });
});
