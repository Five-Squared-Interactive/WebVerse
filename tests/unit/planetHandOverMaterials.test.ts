// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The planet that holds the visitor draws their surroundings on the scene's
 * materials: its air's veil, its clouds' shadows, its water, the sway of its
 * plants and its blocks' light, each a plugin on the materials it takes.
 * When another planet comes to hold the visitor, that planet's take the same
 * materials up again (the first planet's, turned off, are still on them),
 * and none of them go on the ground of a planet that does not hold the
 * visitor, which is outside the air that veils it.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { atmosphereOf } from '../../src/scene/planet/atmosphere';
import { isAway, setAway } from '../../src/scene/planet/awayMaterials';
import { createPlanetView } from '../../src/scene/planet/planetView';
import type { VemlPlanet } from '../../src/veml/documentModel';

const enabled = (m: StandardMaterial, name: string): boolean | undefined =>
  (m.pluginManager?.getPlugin(name) as { isEnabled?: boolean } | null | undefined)?.isEnabled;

/** Each planet's surroundings: a handle a kind, made on the scene from its code-split chunk, disposed when it lets go. */
const kinds: { name: string; material: string; make: (s: Scene) => Promise<{ dispose(): void }> }[] = [
  { name: 'AirVeil', material: 'ground', make: async (s) => (await import('../../src/scene/planet/atmosphereChunk')).createAirVeil(s, atmosphereOf(25000), {}) },
  { name: 'CloudShadow', material: 'ground', make: async (s) => (await import('../../src/scene/planet/cloudChunk')).createCloudShadows(s, {}) },
  { name: 'Sway', material: 'leaves', make: async (s) => (await import('../../src/scene/planet/swayChunk')).createSwayOn(s, {}) },
  { name: 'BlockLight', material: 'ground', make: async (s) => (await import('../../src/scene/planet/blockLightChunk')).createBlockLightOn(s, {}) },
  { name: 'WaterReflect', material: 'water', make: async (s) => (await import('../../src/scene/planet/waterReflectChunk')).createWaterReflectionsOn(s, {}) },
];

describe('a planet’s surroundings on the scene’s materials', () => {
  for (const k of kinds) {
    it(`${k.name}: taken up again by the next planet, and kept off the ground of a planet that does not hold the visitor`, async () => {
      const engine = new NullEngine();
      const scene = new Scene(engine);
      new FreeCamera('c', new Vector3(0, 0, 0), scene);
      const mine = new StandardMaterial(k.material, scene);
      const away = new StandardMaterial(k.material, scene);
      setAway(away, true);
      const first = await k.make(scene);
      expect(enabled(mine, k.name)).toBe(true);
      expect(enabled(away, k.name)).toBeUndefined();
      first.dispose();
      expect(enabled(mine, k.name)).toBe(false);
      // The next planet to hold the visitor: its own on the same material.
      const second = await k.make(scene);
      expect(enabled(mine, k.name)).toBe(true);
      expect(enabled(away, k.name)).toBeUndefined();
      second.dispose();
      // That planet's ground, once it holds the visitor, is no longer away.
      setAway(away, false);
      const third = await k.make(scene);
      expect(enabled(away, k.name)).toBe(true);
      third.dispose();
      engine.dispose();
    });
  }
});

describe('a planet view’s ground', () => {
  it('is away while the planet does not hold the visitor, and its own again while it does', async () => {
    const R = 25000;
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    const tileset = { asset: { version: '1.1' }, geometricError: 100, root: { boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 0, refine: 'REPLACE', content: { uri: 'tile.glb' } } };
    const fetchImpl = async (url: string) => {
      const body = url.endsWith('p.json') ? { format: 'planet/1', terrain: 'tileset.json' } : url.endsWith('tileset.json') ? tileset : null;
      return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response(new Uint8Array([1]), { status: 200 });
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
    const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
    const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {}, body: true });
    for (let i = 0; i < 10; i++) {
      view.tick(16);
      await view.idle();
    }
    const ground = scene.materials.find((m) => m.name === 'ground')!;
    expect(ground).toBeDefined();
    expect(isAway(ground)).toBe(true);
    view.setHeld(true);
    expect(isAway(ground)).toBe(false);
    view.setHeld(false);
    expect(isAway(ground)).toBe(true);
    view.dispose();
    engine.dispose();
  });
});
