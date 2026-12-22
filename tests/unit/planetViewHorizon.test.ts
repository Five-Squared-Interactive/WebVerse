// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet view and horizon data: the chunk that draws it is fetched only by
 * a planet whose description names it, is on the tiles' materials before a
 * tile first draws, and goes with the view. The sample planet beside the
 * tests is baked and read back here, so the baker, the tile and the shader's
 * arithmetic are held to one convention.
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
import { horizonClearanceSingle, type HorizonShadowsModule } from '../../src/scene/planet/horizonShadows';
import { planetDay, sunDirection } from '../../src/scene/planet/sun';
import type { VemlPlanet } from '../../src/veml/documentModel';
// A plain script beside the fixtures: what it gives is typed where it is used.
import { buildSample, SAMPLE as sampleScript } from '../fixtures/horizon-shadows/make.mjs';

type Vec3 = [number, number, number];
const SAMPLE = sampleScript as unknown as {
  time: number;
  up(east: number, north: number): Vec3;
  eastNorth(direction: Vec3): [number, number];
  shadowed(direction: Vec3, toSun: readonly number[]): boolean;
};

const R = 25000;
const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
const tileset = {
  asset: { version: '1.1' },
  geometricError: 100,
  root: { boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 0, refine: 'REPLACE', content: { uri: 'tile.glb' } },
};

const viewOf = async (description: object, gate?: Promise<void>) => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
  const log = { loads: 0, made: [] as { directions: number; root: string }[], updates: 0, disposed: 0, adoptedBeforeMade: false };
  const module: HorizonShadowsModule = {
    createHorizonShadowsOn: (_scene, o) => {
      log.adoptedBeforeMade = scene.meshes.some((m) => m.name === 'tile');
      log.made.push({ directions: o.directions, root: o.root.name });
      return { update: () => void log.updates++, dispose: () => void log.disposed++ };
    },
  };
  const fetchImpl = async (url: string) => {
    const body = url.endsWith('p.json') ? description : url.endsWith('tileset.json') ? tileset : null;
    return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response(new Uint8Array([1, 2, 3]), { status: 200 });
  };
  const loadGlb = async () => {
    const c = new AssetContainer(scene);
    const m = CreateBox('tile', { size: 10 }, scene);
    scene.removeMesh(m);
    const mat = new StandardMaterial('ground', scene);
    scene.removeMaterial(mat);
    m.material = mat;
    c.meshes.push(m);
    c.materials.push(mat);
    return c;
  };
  const warned: string[] = [];
  const view = await createPlanetView({
    scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: (n) => warned.push(n),
    loadHorizonShadows: async () => {
      log.loads++;
      await gate;
      return module;
    },
  });
  const settle = async (frames = 20) => {
    for (let i = 0; i < frames && view.walkableMeshes().length === 0; i++) {
      view.tick(16);
      await new Promise((r) => setTimeout(r, 0));
    }
  };
  return { engine, scene, view, log, settle, warned };
};

describe('a planet view and horizon data', () => {
  it('fetches the chunk once for a planet that names it, puts it on each tile as it arrives, and lets it go with the view', async () => {
    const { engine, view, log, settle } = await viewOf({ format: 'planet/1', terrain: 'terrain/tileset.json', horizon: { directions: 16 } });
    await settle();
    await view.idle();
    expect(log.loads).toBe(1);
    expect(log.made).toEqual([{ directions: 16, root: 'planet' }]);
    expect(view.walkableMeshes()).toHaveLength(1);
    expect(log.updates).toBeGreaterThan(0);
    view.dispose();
    expect(log.disposed).toBe(1);
    engine.dispose();
  });

  it('never fetches it for a planet that names none, or names one it cannot use', async () => {
    for (const description of [{ format: 'planet/1', terrain: 'terrain/tileset.json' }, { format: 'planet/1', terrain: 'terrain/tileset.json', horizon: { directions: 5 } }]) {
      const { engine, view, log, settle, warned } = await viewOf(description);
      await settle();
      await view.idle();
      expect(log.loads).toBe(0);
      expect(view.walkableMeshes()).toHaveLength(1);
      expect(warned.includes('veml:planet:horizon-invalid')).toBe('horizon' in description);
      view.dispose();
      engine.dispose();
    }
  });

  it('holds a tile back until the chunk is there, so its material never draws without it', async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const { engine, view, log, settle } = await viewOf({ format: 'planet/1', terrain: 'terrain/tileset.json', horizon: { directions: 8 } }, gate);
    await settle(8);
    expect(log.loads).toBe(1);
    expect(view.walkableMeshes()).toHaveLength(0);
    open();
    await settle();
    await view.idle();
    expect(view.walkableMeshes()).toHaveLength(1);
    expect(log.adoptedBeforeMade).toBe(false);
    view.dispose();
    engine.dispose();
  });

  it('draws the terrain as it always did when the chunk cannot be fetched, and says so', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const warned: string[] = [];
    const fetchImpl = async (url: string) => {
      const body = url.endsWith('p.json') ? { format: 'planet/1', terrain: 'terrain/tileset.json', horizon: { directions: 16 } } : url.endsWith('tileset.json') ? tileset : null;
      return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    };
    const loadGlb = async () => {
      const c = new AssetContainer(scene);
      const m = CreateBox('tile', { size: 10 }, scene);
      scene.removeMesh(m);
      const mat = new StandardMaterial('ground', scene);
      scene.removeMaterial(mat);
      m.material = mat;
      c.meshes.push(m);
      c.materials.push(mat);
      return c;
    };
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: (n) => warned.push(n), loadHorizonShadows: () => Promise.reject(new Error('offline')) });
    for (let i = 0; i < 20 && view.walkableMeshes().length === 0; i++) {
      view.tick(16);
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(view.walkableMeshes()).toHaveLength(1);
    expect(warned).toContain('veml:planet:horizon-unavailable');
    view.dispose();
    engine.dispose();
  });
});

describe('the sample planet with one ridge and a low sun', () => {
  /** A glb's JSON and binary chunk. */
  const parse = (glb: Uint8Array) => {
    const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    const jsonLength = view.getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength)));
    const bin = glb.subarray(20 + jsonLength + 8);
    return { json, bin };
  };

  it('is baked with sixteen directions into its one tile, and the ridge’s shadow falls east of it, as a march through its ground has it', () => {
    const files = buildSample() as Record<string, Uint8Array | string>;
    const description = JSON.parse(files['planet.json'] as string);
    expect(description.horizon).toEqual({ directions: 16 });
    const { json, bin } = parse(files['terrain/tile.glb'] as Uint8Array);
    const primitive = json.meshes[0].primitives[0];
    const count = json.accessors[primitive.attributes.POSITION].count;
    const read = (name: string, Kind: typeof Float32Array | typeof Uint16Array, width: number) => {
      const a = json.accessors[primitive.attributes[name]];
      const v = json.bufferViews[a.bufferView];
      expect(a.count, name).toBe(count);
      return new Kind(bin.buffer.slice(bin.byteOffset + v.byteOffset, bin.byteOffset + v.byteOffset + count * width * Kind.BYTES_PER_ELEMENT));
    };
    const sets = [0, 1, 2, 3].map((k) => {
      const a = json.accessors[primitive.attributes[`_HORIZON_${k}`]];
      expect(a).toMatchObject({ type: 'VEC4', componentType: 5123, normalized: true });
      return read(`_HORIZON_${k}`, Uint16Array, 4);
    });
    expect(primitive.attributes['_HORIZON_4']).toBeUndefined();
    const positions = read('POSITION', Float32Array, 3);
    // The sun the sample's own day gives, held still: two degrees up at the ridge.
    const day = planetDay({ dayLength: 0, time: SAMPLE.time, sunLatitude: 0 }, 0).day;
    const toSun = sunDirection(day, 0);
    const ridge = SAMPLE.up(0, 0);
    expect(Math.asin(ridge[0] * toSun[0] + ridge[1] * toSun[1] + ridge[2] * toSun[2]) * (180 / Math.PI)).toBeCloseTo(2, 3);
    // A glTF position (x, y, z) lands at (-x, y, z) in the planet's frame.
    const toPlanet = Float32Array.from([-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    let checked = 0, same = 0, dark = 0;
    for (let i = 0; i < count; i++) {
      const p: [number, number, number] = [positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!];
      const up: [number, number, number] = [-p[0], p[1], p[2]];
      const r = Math.hypot(...up);
      const [east, north] = SAMPLE.eastNorth([up[0] / r, up[1] / r, up[2] / r]);
      // The fine patch about the ridge, where the tile's points are close enough to show a shadow's edge.
      if (Math.abs(east) > 3200 || Math.abs(north) > 2500) continue;
      const stored = Array.from({ length: 16 }, (_, k) => sets[k >> 2]![i * 4 + (k & 3)]! / 65535);
      const shadow = horizonClearanceSingle(stored, 16, toPlanet, p, toSun) < 0;
      const truth = SAMPLE.shadowed([up[0] / r, up[1] / r, up[2] / r], toSun);
      checked++;
      if (shadow === truth) same++;
      if (shadow) dark++;
      // East of the crest by a ridge's width and inside its length, the sun is behind it; west of it, it is not.
      if (Math.abs(north) < 1200 && east > 250 && east < 1200) expect(shadow, `east ${east.toFixed(0)}, north ${north.toFixed(0)}`).toBe(true);
      if (Math.abs(north) < 1200 && east < -1000) expect(shadow, `east ${east.toFixed(0)}, north ${north.toFixed(0)}`).toBe(false);
    }
    expect(checked).toBeGreaterThan(2000);
    expect(same / checked).toBeGreaterThan(0.97);
    expect(dark / checked).toBeGreaterThan(0.1);
    expect(dark / checked).toBeLessThan(0.6);
  }, 120_000);
});
