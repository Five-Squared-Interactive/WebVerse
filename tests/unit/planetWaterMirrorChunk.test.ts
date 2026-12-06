// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The water's mirror of what stands over it, as the water's shader draws it
 * and the planet view drives it: written for both languages with the
 * reference's constants; traced only where the world and the visitor's tier
 * ask and the water's depth is measured; from the temporal anti-aliasing's
 * last picture where it runs, and from a picture of its own kept where it
 * does not.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { MIRROR_CONSTANTS } from '../../src/scene/planet/waterMirror';
import { WATER_MOTION_DEFAULTS } from '../../src/scene/planet/waterMotion';
import { createPlanetView, type AtmosphereModule, type TemporalModule } from '../../src/scene/planet/planetView';
import type { WaterReflectModule, WaterReflectState } from '../../src/scene/planet/waterSky';
import type { VemlPlanet } from '../../src/veml/documentModel';

const state: WaterReflectState = {
  eye: [0, 2, 0],
  centre: [0, -25000, 0],
  sun: [0, 1, 0],
  sky: { zenith: [0.1, 0.3, 0.8], towardSun: [0.9, 0.7, 0.5], awaySun: [0.5, 0.6, 0.8], glint: [1, 1, 1] },
  strength: 1,
  ripple: 1,
  timeS: 0,
  motion: { ...WATER_MOTION_DEFAULTS, tidePeriod: 600 },
  waveOrigin: [0, 0, 0],
  waveEast: [-1, 0, 0],
  waveNorth: [0, 0, -1],
  tideNow: 0,
  depth: true,
  foam: 1,
  foamWidth: 0.6,
  caustics: 1,
  under: [0.1, 0.3, 0.35],
  overEye: 0,
  eyeUnder: 0,
  fogDensity: 0,
  mirror: 1,
  mirrorDetail: 1,
};

type Plugin = { prepareDefines(d: Record<string, boolean>): void; getSamplers(s: string[]): void };

describe('the water’s mirror, in the water’s shader', () => {
  it('is written for both languages, with its inputs and the reference’s constants, in place of the sky where it meets something', async () => {
    const { selectWaterReflectCode, WATER_REFLECT_UNIFORMS } = await import('../../src/scene/planet/waterReflectChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const code = selectWaterReflectCode(kind);
      const all = code.uniforms + code.definitions;
      expect(code.definitions, kind).toContain('WATERMIRROR');
      expect(all, kind).toContain('waterMirrorFrame');
      for (const u of ['mirrorNow', 'mirrorBefore', 'mirrorStrength', 'mirrorSteps', 'mirrorGrowth', 'mirrorFirst']) {
        expect(WATER_REFLECT_UNIFORMS as readonly string[], u).toContain(u);
        expect(all, `${kind} ${u}`).toContain(u);
      }
      for (const c of MIRROR_CONSTANTS) expect(code.definitions, `${kind} ${c}`).toContain(c);
      // The sky mirrored gives way to what the trace met, by how much of it the trace keeps; the sun's glint is hidden behind it.
      expect(code.definitions, kind).toMatch(/sky = mix\(sky, /);
      expect(code.definitions, kind).toMatch(/glint \*= 1\.0 - /);
    }
  });

  it('is traced only where the world asks, the tier measures the water’s depth, and there is a frame before to take it from', async () => {
    const { createWaterReflectionsOn } = await import('../../src/scene/planet/waterReflectChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    scene.activeCamera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const water = new StandardMaterial('water', scene);
    let frame: unknown = null;
    const handle = createWaterReflectionsOn(scene, { previousFrame: () => frame as never });
    const plugin = water.pluginManager!.getPlugin('WaterReflect') as unknown as Plugin;
    const defines = () => {
      const d: Record<string, boolean> = {};
      plugin.prepareDefines(d);
      return d;
    };
    const samplers: string[] = [];
    plugin.getSamplers(samplers);
    expect(samplers).toContain('waterMirrorFrame');
    handle.update(state);
    // No frame drawn yet: nothing to mirror from.
    expect(defines()['WATERMIRROR']).toBe(false);
    frame = engine.createRenderTargetTexture(4, { generateDepthBuffer: false }).texture;
    handle.update(state);
    // Nor a camera's frame drawn, which says where the picture before was taken from.
    expect(defines()['WATERMIRROR']).toBe(false);
    scene.render();
    handle.update(state);
    expect(defines()['WATERMIRROR']).toBe(true);
    // The world's `none`, or a tier that traces none, comes as no strength.
    handle.update({ ...state, mirror: 0 });
    expect(defines()['WATERMIRROR']).toBe(false);
    handle.update({ ...state, mirrorDetail: 0 });
    expect(defines()['WATERMIRROR']).toBe(false);
    // Without the water's depth, there is nothing to trace across.
    handle.update({ ...state, depth: false });
    expect(defines()['WATERMIRROR']).toBe(false);
    handle.dispose();
    engine.dispose();
  });

  it('keeps a picture of its own on the camera, first, only where no temporal anti-aliasing gives one and only while it mirrors', async () => {
    const { createWaterReflectionsOn } = await import('../../src/scene/planet/waterReflectChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    scene.activeCamera = camera;
    new StandardMaterial('water', scene);
    const passes = () => camera._postProcesses.filter((p) => p !== null).map((p) => p!.name);
    const own = createWaterReflectionsOn(scene, {});
    own.update({ ...state, mirror: 0 });
    expect(passes()).not.toContain('planetMirrorKeep');
    own.update(state);
    expect(passes()[0]).toBe('planetMirrorKeep');
    own.dispose();
    expect(passes()).not.toContain('planetMirrorKeep');
    const given = createWaterReflectionsOn(scene, { previousFrame: () => null });
    given.update(state);
    expect(passes()).not.toContain('planetMirrorKeep');
    given.dispose();
    engine.dispose();
  });
});

describe('a planet view’s water mirror', () => {
  const R = 25000;
  const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [], dayLength: 0, time: 12, sunLatitude: 0 };
  const description = { format: 'planet/1', terrain: 'terrain/tileset.json' };
  const fetchImpl = async (url: string) => (url.endsWith('p.json') ? new Response(JSON.stringify(description), { status: 200 }) : new Response(null, { status: 404 }));
  const sky: AtmosphereModule = { createAtmosphere: () => ({ update: () => {}, isReady: () => true, dispose: () => {} }) };
  const high = { chunkRadius: 6, maxScreenError: 12, keepTiles: 96, textures: true, waterReflections: true, waterDepth: true, waterMirror: 0.5 };

  const viewWith = async (opts: Partial<Parameters<typeof createPlanetView>[0]>) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const log = { states: [] as WaterReflectState[], opts: [] as { previousFrame?: unknown }[] };
    const module: WaterReflectModule = {
      createWaterReflectionsOn(_scene, o) {
        log.opts.push(o);
        return { update: (s) => void log.states.push(structuredClone(s)), dispose: () => {} };
      },
    };
    const view = await createPlanetView({
      scene, camera, fragment: '', fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {},
      atmosphere: { load: async () => sky },
      loadWaterReflections: async () => module,
      planet,
      hint: () => 'auto',
      ...opts,
    });
    for (let i = 0; i < 3; i++) {
      view.tick(500);
      await view.idle();
    }
    return { engine, view, log };
  };

  it('mirrors at the tier’s detail by default, and as much as the world’s `water-mirror` asks, none for `none`', async () => {
    const set: Record<string, string> = {};
    const a = await viewWith({ quality: high, hint: (n) => set[n] ?? 'auto' });
    expect(a.log.states.at(-1)).toMatchObject({ mirror: 1, mirrorDetail: 0.5 });
    set['planet.water-mirror'] = '0.3';
    a.view.tick(16);
    await a.view.idle();
    expect(a.log.states.at(-1)!.mirror).toBeCloseTo(0.3, 6);
    set['planet.water-mirror'] = 'none';
    a.view.tick(16);
    await a.view.idle();
    expect(a.log.states.at(-1)!.mirror).toBe(0);
    a.view.dispose();
    a.engine.dispose();
  });

  it('mirrors nothing on a tier that traces none (low and medium), nor where the water’s depth is not measured', async () => {
    for (const quality of [{ ...high, waterMirror: 0 }, { ...high, waterDepth: false }]) {
      const v = await viewWith({ quality });
      expect(v.log.states.at(-1)!.mirror).toBe(0);
      v.view.dispose();
      v.engine.dispose();
    }
  });

  it('takes the frame before from the temporal anti-aliasing where it runs, and leaves the water to keep its own where it does not', async () => {
    const temporal: TemporalModule = { createTemporal: () => ({ dispose: () => {}, latest: () => null }) };
    const on = await viewWith({ quality: { ...high, temporal: { antialias: true, upscale: 0.67 } }, atmosphere: { load: async () => sky, loadTemporal: async () => temporal } });
    expect(typeof on.log.opts[0]!.previousFrame).toBe('function');
    on.view.dispose();
    on.engine.dispose();
    const off = await viewWith({ quality: { ...high, temporal: { antialias: false, upscale: 1 } }, atmosphere: { load: async () => sky, loadTemporal: async () => temporal } });
    expect(off.log.opts[0]!.previousFrame).toBeUndefined();
    off.view.dispose();
    off.engine.dispose();
  });
});
