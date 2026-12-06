// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The planet view and its contact shadows and motion blur: the view hands
 * the tier's contact shadows, the visitor's motion blur and whether they are
 * presenting in VR to the passes' driver, which fetches each chunk only when
 * it is wanted. By default the motion blur's chunk is never fetched.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { createPlanetView, type AtmosphereModule } from '../../src/scene/planet/planetView';
import type { ContactShadowsModule, MotionBlurModule } from '../../src/scene/planet/contactAndBlur';
import type { VemlPlanet } from '../../src/veml/documentModel';

const R = 25000;

const viewWith = async (extra: Partial<Parameters<typeof createPlanetView>[0]>) => {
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
  const sky: AtmosphereModule = {
    createAtmosphere: () => ({ update: () => {}, isReady: () => true, dispose: () => {} }),
    createAirVeil: () => ({ update: () => {}, dispose: () => {} }),
  };
  const log = { contact: 0, blur: 0, blurMade: 0 };
  const contact: ContactShadowsModule = { createContactShadows: () => ({ update: () => {}, dispose: () => {} }) };
  const blur: MotionBlurModule = { createMotionBlur: () => (log.blurMade++, { update: () => {}, dispose: () => {} }) };
  const view = await createPlanetView({
    scene, camera, planet, fragment: '', fetchImpl, loadGlb: async () => new AssetContainer(scene), warn: () => {},
    atmosphere: { load: async () => sky },
    hint: () => 'auto',
    loadContactShadows: async () => (log.contact++, contact),
    loadMotionBlur: async () => (log.blur++, blur),
    ...extra,
  });
  for (let i = 0; i < 6; i++) {
    view.tick(16);
    await view.idle();
  }
  return { engine, view, log };
};

describe('motion blur through the planet view', () => {
  it('is never fetched by default', async () => {
    const { engine, view, log } = await viewWith({});
    expect(log.blur).toBe(0);
    view.dispose();
    engine.dispose();
  });

  it('is fetched and drawn where the visitor turned it on, and never while presenting in VR', async () => {
    const on = await viewWith({ quality: { chunkRadius: 2, maxScreenError: 32, keepTiles: 16, motionBlur: () => true } });
    expect(on.log.blur).toBe(1);
    expect(on.log.blurMade).toBe(1);
    on.view.dispose();
    on.engine.dispose();
    const vr = await viewWith({ quality: { chunkRadius: 2, maxScreenError: 32, keepTiles: 16, motionBlur: () => true }, presenting: () => true });
    expect(vr.log.blurMade).toBe(0);
    vr.view.dispose();
    vr.engine.dispose();
  });
});

describe('contact shadows through the planet view', () => {
  it('are never fetched where the tier leaves them out, nor while the sun casts no shadows', async () => {
    const off = await viewWith({ quality: { chunkRadius: 2, maxScreenError: 32, keepTiles: 16, contactShadows: false } });
    expect(off.log.contact).toBe(0);
    off.view.dispose();
    off.engine.dispose();
    // On in the tier, but the visitor's device draws no sun shadows here: nothing to refine.
    const noSun = await viewWith({ quality: { chunkRadius: 2, maxScreenError: 32, keepTiles: 16, contactShadows: true } });
    expect(noSun.log.contact).toBe(0);
    noSun.view.dispose();
    noSun.engine.dispose();
  });
});
