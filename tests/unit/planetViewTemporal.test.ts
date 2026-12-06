// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The planet view and the temporal anti-aliasing: the view fetches the
 * code-split passes only where the visitor's tier or choice wants them, hands
 * them the share of the screen to draw, and gives them back with itself. With
 * it off, nothing is fetched or added, so the picture is today's.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { createPlanetView, type AtmosphereModule, type TemporalModule } from '../../src/scene/planet/planetView';
import type { VemlPlanet } from '../../src/veml/documentModel';

const R = 25000;

const fakeTemporal = () => {
  const log = { loads: 0, created: [] as { upscale: number; engineKind?: string }[], disposed: 0 };
  const module: TemporalModule = {
    createTemporal(_scene, _camera, opts) {
      log.created.push({ upscale: opts.upscale, ...(opts.engineKind ? { engineKind: opts.engineKind } : {}) });
      return { dispose: () => void log.disposed++ };
    },
  };
  return { log, load: async () => (log.loads++, module) };
};

const viewWith = async (quality: Parameters<typeof createPlanetView>[0]['quality'] | undefined, engineKind?: string) => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('c', new Vector3(0, 130, 0), scene);
  const tileset = {
    asset: { version: '1.1' },
    geometricError: 100,
    root: { boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 0, refine: 'REPLACE', content: { uri: 'tile.glb' } },
  };
  const description = { format: 'planet/1', terrain: 'terrain/tileset.json' };
  const fetchImpl = async (url: string) => {
    const body = url.endsWith('p.json') ? description : url.endsWith('tileset.json') ? tileset : null;
    return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response(new Uint8Array([1]), { status: 200 });
  };
  const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [], dayLength: 0, time: 12, sunLatitude: 0 };
  const temporal = fakeTemporal();
  const sky: AtmosphereModule = {
    createAtmosphere: () => ({ update: () => {}, isReady: () => true, dispose: () => {} }),
    createAirVeil: () => ({ update: () => {}, dispose: () => {} }),
  };
  const view = await createPlanetView({
    scene, camera, planet, fragment: '', fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {},
    atmosphere: { load: async () => sky, loadTemporal: temporal.load, ...(engineKind ? { engineKind } : {}) },
    hint: () => 'auto',
    ...(quality ? { quality } : {}),
  });
  for (let i = 0; i < 10; i++) {
    view.tick(16);
    await view.idle();
  }
  return { engine, view, temporal };
};

const tier = (temporal?: { antialias: boolean; upscale: number }) => ({ chunkRadius: 2, maxScreenError: 32, keepTiles: 16, ...(temporal ? { temporal } : {}) });

describe('temporal anti-aliasing on a planet', () => {
  it('is fetched once where the tier smooths edges, with the share of the screen to draw and the engine, and given back with the view', async () => {
    const { engine, view, temporal } = await viewWith(tier({ antialias: true, upscale: 0.67 }), 'webgpu');
    expect(temporal.log.loads).toBe(1);
    expect(temporal.log.created).toEqual([{ upscale: 0.67, engineKind: 'webgpu' }]);
    view.dispose();
    expect(temporal.log.disposed).toBe(1);
    engine.dispose();
  });

  it('is never fetched where it is off, nor where the tier says nothing of it', async () => {
    for (const quality of [tier({ antialias: false, upscale: 1 }), tier(), undefined]) {
      const { engine, view, temporal } = await viewWith(quality);
      expect(temporal.log.loads).toBe(0);
      view.dispose();
      engine.dispose();
    }
  });
});
