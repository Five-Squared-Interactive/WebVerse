// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The sky's fill light on a planet, turned and coloured: a shadowed face
 * turned up takes the blue of a clear sky, a face turned down over sunlit
 * sand takes its warmth, a cave the sky never reaches is left exactly as
 * it was, and `planet.sky-fill="none"` adds nothing. The planet view reads
 * the world's hemispheric light, leaves it as set, and hands the change to
 * the block light's plugin, which draws it on the ground.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { createPlanetView, type AtmosphereModule } from '../../src/scene/planet/planetView';
import type { BlockLightModule, BlockLightState } from '../../src/scene/planet/blockLight';
import { SKY_FILL_DEFAULT, SKY_FILL_MAX, hemisphericOn, luma, skyFillAdded, skyFillAskOf, skyFillChange, type SkyFillInput, type Vec3 } from '../../src/scene/planet/skyFill';
import type { VemlPlanet } from '../../src/veml/documentModel';

const hints = (set: Record<string, string>) => (name: string) => set[name] ?? 'auto';
/** The shell's default fill: white overhead, a dim blue-grey from below (environment/defaultLighting.ts). */
const WORLD = { sky: [1, 1, 1] as Vec3, ground: [0.3, 0.3, 0.35] as Vec3 };
const CLEAR_NOON_SKY: Vec3 = [0.25, 0.45, 0.9];
const SAND: Vec3 = [0.6, 0.5, 0.35];
const GRASS: Vec3 = [0.2, 0.25, 0.12];
const NOON_SUN: Vec3 = [0.75, 0.74, 0.72];
const FILL = 0.42;
const noon = (ground: Vec3, strength = 1): SkyFillInput => ({ world: WORLD, sky: CLEAR_NOON_SKY, ground, sunOnGround: NOON_SUN, fill: FILL, strength });
const ratio = (c: Vec3, a: number, b: number) => c[a]! / c[b]!;
/** A face's fill today, and with the change added, both on an albedo of 1, open to the sky. */
const lit = (up: number, i: SkyFillInput) => {
  const today = hemisphericOn(up, WORLD.sky, WORLD.ground, FILL);
  const added = skyFillAdded([1, 1, 1], 1, up, skyFillChange(i));
  return { today, now: today.map((v, k) => v + added[k]!) as Vec3 };
};

describe('what a world asks of its sky’s fill light', () => {
  it('is the shell’s at auto, none for none, and 0 to 2 as asked', () => {
    expect(skyFillAskOf(hints({}))).toBe(SKY_FILL_DEFAULT);
    expect(SKY_FILL_DEFAULT).toBe(1);
    expect(skyFillAskOf(hints({ 'planet.sky-fill': 'none' }))).toBe(0);
    expect(skyFillAskOf(hints({ 'planet.sky-fill': '0.5' }))).toBe(0.5);
    expect(skyFillAskOf(hints({ 'planet.sky-fill': '7' }))).toBe(SKY_FILL_MAX);
    expect(skyFillAskOf(hints({ 'planet.sky-fill': 'blue' }))).toBe(SKY_FILL_DEFAULT);
  });
});

describe('the sky’s fill light', () => {
  it('turns a shadowed face turned up bluer under a clear sky than today, as bright as today', () => {
    const { today, now } = lit(1, noon(GRASS));
    expect(ratio(now, 2, 0)).toBeGreaterThan(1.5 * ratio(today, 2, 0));
    expect(luma(now)).toBeCloseTo(luma(today), 3);
  });

  it('gives a face turned down over sunlit sand a warm light from below, and a side face some of it', () => {
    const below = lit(-1, noon(SAND));
    expect(ratio(below.today, 0, 2)).toBeLessThan(1);
    expect(ratio(below.now, 0, 2)).toBeGreaterThan(1.4);
    // What sunlit sand throws back up: its colour in the sun.
    for (const k of [0, 1, 2]) expect(below.now[k]).toBeCloseTo(SAND[k]! * NOON_SUN[k]!, 5);
    const side = lit(0, noon(SAND));
    expect(side.now[0]).toBeGreaterThan(side.today[0]);
  });

  it('adds nothing at none, and more at 2 than at 1', () => {
    const none = skyFillChange(noon(SAND, 0));
    expect([...none.sky, ...none.ground].every((v) => v === 0)).toBe(true);
    expect(ratio(lit(1, noon(SAND, 2)).now, 2, 0)).toBeGreaterThan(ratio(lit(1, noon(SAND, 1)).now, 2, 0));
  });

  it('leaves a face the sky never reaches, as in a sealed cave, exactly as it was at the strongest a world may ask', () => {
    // Luanti's darkest sky light, as the chunk bakes it.
    const change = skyFillChange(noon(SAND, SKY_FILL_MAX));
    for (const up of [1, 0, -1]) expect(skyFillAdded([0.021, 0.018, 0.012], 0.035, up, change).every((v) => v === 0)).toBe(true);
    // A face half open to the sky takes some of it.
    expect(Math.abs(skyFillAdded([0.3, 0.3, 0.3], 0.2, -1, change)[0])).toBeGreaterThan(0);
  });

  it('takes nothing from below once the sun has set', () => {
    const c = skyFillChange({ ...noon(SAND), sunOnGround: [0, 0, 0] });
    const below = hemisphericOn(-1, WORLD.sky, WORLD.ground, FILL).map((v, k) => v + hemisphericOn(-1, c.sky, c.ground, 1)[k]!);
    for (const v of below) expect(v).toBeCloseTo(0, 9);
  });
});

const R = 25000;
const description = { format: 'planet/1', terrain: 'terrain/tileset.json' };
const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [], dayLength: 0, time: 12 };
const fetchImpl = async (url: string) =>
  url.endsWith('p.json') ? new Response(JSON.stringify(description), { status: 200 }) : new Response(null, { status: 404 });
const sky: AtmosphereModule = { createAtmosphere: () => ({ update: () => {}, isReady: () => true, dispose: () => {} }) };

const viewWith = async (set: Record<string, string>) => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
  const hemi = new HemisphericLight('fill', new Vector3(0, 1, 0), scene);
  hemi.groundColor = new Color3(0.3, 0.3, 0.35);
  const states: BlockLightState[] = [];
  const blockLight: BlockLightModule = { createBlockLightOn: () => ({ update: (s) => void states.push(structuredClone(s)), dispose: () => {} }) };
  const view = await createPlanetView({
    scene, camera, planet, fragment: '', fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {},
    atmosphere: { load: async () => sky },
    loadWaterReflections: async () => ({ createWaterReflectionsOn: () => ({ update: () => {}, dispose: () => {} }) }),
    loadSway: async () => ({ createSwayOn: () => ({ update: () => {}, dispose: () => {} }) }),
    loadBlockLight: async () => blockLight,
    hint: hints(set),
  });
  for (let i = 0; i < 4; i++) {
    view.tick(500);
    await view.idle();
  }
  return { engine, view, hemi, states };
};

describe('a planet view’s sky fill', () => {
  it('hands the ground a bluer light from above at noon, and leaves the world’s hemispheric light as set', async () => {
    const { engine, view, hemi, states } = await viewWith({});
    const fill = states.at(-1)!.fill!;
    expect(fill.sky[2]).toBeGreaterThan(0);
    expect(fill.sky[0]).toBeLessThan(0);
    // Straight up, in the scene.
    expect(Math.hypot(...fill.up)).toBeCloseTo(1, 6);
    expect([hemi.diffuse.r, hemi.diffuse.g, hemi.diffuse.b]).toEqual([1, 1, 1]);
    expect([hemi.groundColor.r, hemi.groundColor.g, hemi.groundColor.b]).toEqual([0.3, 0.3, 0.35]);
    view.dispose();
    engine.dispose();
  });

  it('hands the ground no change where the world asks for none', async () => {
    const { engine, view, states } = await viewWith({ 'planet.sky-fill': 'none' });
    expect(states.at(-1)!.fill).toBeNull();
    view.dispose();
    engine.dispose();
  });
});

describe('the block light’s plugin, drawing the sky fill', () => {
  it('is written for both languages: the change by how the face is turned, in its colour, none where the sky does not reach', async () => {
    const { selectBlockLightCode } = await import('../../src/scene/planet/blockLightChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const c = selectBlockLightCode(kind);
      const all = Object.values(c).join('\n');
      for (const u of ['skyFillUp', 'skyFillSky', 'skyFillGround']) expect(all, `${kind} ${u}`).toContain(u);
      expect(all, kind).toMatch(/#ifdef SKYFILL/);
      expect(c.fragmentDefinitions, kind).toMatch(/smoothstep\(0\.05, 0\.3, /);
      expect(c.pbrEmissive, kind).toContain('skyFillOn(');
      expect(c.standardEmissive, kind).toContain('skyFillOn(');
    }
  });

  it('draws it on the chunks and the far tiles alike while there is a change, and not at all without one', async () => {
    const { createBlockLightOn } = await import('../../src/scene/planet/blockLightChunk');
    const { StandardMaterial } = await import('../../src/engine/shaderImports');
    const { Mesh } = await import('@babylonjs/core/Meshes/mesh');
    const { VertexData } = await import('@babylonjs/core/Meshes/mesh.vertexData');
    const { BLOCK_LIGHT_DEFAULTS } = await import('../../src/scene/planet/blockLight');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const ground = new StandardMaterial('ground', scene);
    const h = createBlockLightOn(scene, {});
    type P = { prepareDefines(d: Record<string, boolean>, s: Scene, m: InstanceType<typeof Mesh>): void };
    const p = ground.pluginManager!.getPlugin<P>('BlockLight')!;
    const tile = new Mesh('t', scene);
    const v = new VertexData();
    v.positions = [0, 0, 0, 1, 0, 0, 1, 1, 0];
    v.indices = [0, 1, 2];
    v.applyToMesh(tile);
    const defines = () => {
      const d: Record<string, boolean> = {};
      p.prepareDefines(d, scene, tile);
      return d;
    };
    h.update({ ...BLOCK_LIGHT_DEFAULTS, day: 1, fill: null });
    expect(defines()).toMatchObject({ SKYFILL: false, BLOCKLIGHT: false });
    h.update({ ...BLOCK_LIGHT_DEFAULTS, day: 1, fill: { up: [0, 1, 0], sky: [-0.1, 0, 0.2], ground: [0.1, 0.05, 0] } });
    expect(defines()).toMatchObject({ SKYFILL: true, BLOCKLIGHT: false });
    h.dispose();
    engine.dispose();
  });
});
