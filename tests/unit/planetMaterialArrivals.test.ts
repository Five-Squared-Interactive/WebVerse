// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet's material plugins go on each material as it joins the scene, so
 * none goes on a material that has already drawn. A material that arrives as
 * another goes, between two frames, leaves the scene's count of materials as
 * it was: one found by that count was missed, drew without its plugins, and
 * took them a frame or more later. On WebGPU a plugin added then threw away
 * the material's draw state, and a swaying material's shadow, drawn from that
 * state, bound nothing and stopped the view drawing. The sway's shadow waits
 * out a material that has lost its draw state, whatever took it.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { BLOCK_LIGHT_DEFAULTS } from '../../src/scene/planet/blockLight';
import type { SwayState } from '../../src/scene/planet/sway';
import type { WaterReflectState } from '../../src/scene/planet/waterSky';
import { WATER_MOTION_DEFAULTS } from '../../src/scene/planet/waterMotion';

const sway: SwayState = { origin: [0, 0, 0], wind: [1, 0, 0], side: [0, 0, 1], strength: 1, phase: [0.1, 0.2, 0.3, 0.4], gust: [0.5, 0.6] };

/** One material let go and another of the same kind come, between two frames, as a chunk drawn again does. */
function swapOne(scene: Scene, gone: StandardMaterial, name: string): StandardMaterial {
  gone.dispose();
  return new StandardMaterial(name, scene);
}

const WATER_FRAME: WaterReflectState = {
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

const pluginOn = (m: StandardMaterial, name: string) => m.pluginManager?.getPlugin<{ isEnabled: boolean }>(name) ?? null;

describe('the materials as they join the scene', () => {
  it('hands over those there now, then each one added, once each, even one that comes as another goes', async () => {
    const { materialArrivals } = await import('../../src/scene/planet/materialArrivals');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const a = new StandardMaterial('a', scene);
    const arrivals = materialArrivals(scene);
    const got: string[] = [];
    const take = () => arrivals.take((m) => got.push(m.name));
    take();
    expect(got).toEqual(['a']);
    take();
    expect(got).toEqual(['a']);
    swapOne(scene, a, 'b');
    take();
    expect(got).toEqual(['a', 'b']);
    // One that comes and goes before it is taken is not handed over.
    new StandardMaterial('c', scene).dispose();
    take();
    expect(got).toEqual(['a', 'b']);
    arrivals.dispose();
    new StandardMaterial('d', scene);
    take();
    expect(got).toEqual(['a', 'b']);
    engine.dispose();
  });

  it('hands over again, at each later look, one that was declined for now, until it is taken', async () => {
    const { materialArrivals } = await import('../../src/scene/planet/materialArrivals');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    new StandardMaterial('a', scene);
    const arrivals = materialArrivals(scene);
    let ready = false;
    const got: string[] = [];
    const take = () => arrivals.take((m) => (ready ? void got.push(m.name) : false));
    take();
    take();
    expect(got).toEqual([]);
    ready = true;
    take();
    expect(got).toEqual(['a']);
    take();
    expect(got).toEqual(['a']);
    engine.dispose();
  });

  it('puts the water’s look on a water material that came while its planet held no one, once it does', async () => {
    // Tiles loaded while the planet was a far body kept their water without it after it came to hold the visitor:
    // a sea that glinted on some tiles and not on others, with square edges between them.
    const { createWaterReflectionsOn } = await import('../../src/scene/planet/waterReflectChunk');
    const { setAway } = await import('../../src/scene/planet/awayMaterials');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    new FreeCamera('c', new Vector3(0, 0, 0), scene);
    const water = new StandardMaterial('water', scene);
    setAway(water, true);
    const handle = createWaterReflectionsOn(scene, {});
    expect(pluginOn(water, 'WaterReflect')).toBeNull();
    setAway(water, false);
    handle.update(WATER_FRAME);
    expect(pluginOn(water, 'WaterReflect')?.isEnabled).toBe(true);
    handle.dispose();
    engine.dispose();
  });

  it('gives a chunk’s material that comes as another goes its plugins at the next update: the sway, the block light, the cloud shadows', async () => {
    const { createSwayOn } = await import('../../src/scene/planet/swayChunk');
    const { createBlockLightOn } = await import('../../src/scene/planet/blockLightChunk');
    const { createCloudShadows } = await import('../../src/scene/planet/cloudChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const first = new StandardMaterial('leaves', scene);
    const swaying = createSwayOn(scene, {});
    const blocks = createBlockLightOn(scene, {});
    const clouds = createCloudShadows(scene, {});
    const update = () => {
      swaying.update(sway);
      blocks.update({ ...BLOCK_LIGHT_DEFAULTS, day: 1 });
      clouds.update(new Vector3(0, 0, 0), Matrix.Identity(), new Vector3(0, 1, 0), 0);
    };
    update();
    for (const name of ['Sway', 'BlockLight', 'CloudShadow']) expect(pluginOn(first, name)?.isEnabled, name).toBe(true);
    const next = swapOne(scene, first, 'leaves');
    update();
    for (const name of ['Sway', 'BlockLight', 'CloudShadow']) expect(pluginOn(next, name)?.isEnabled, `${name}, the one that came`).toBe(true);
    expect(next.shadowDepthWrapper, 'the sway’s shadow').toBeTruthy();
    engine.dispose();
  });

  it('is never found by counting the scene’s materials alone, in any of the planet’s plugins: only the arrivals count them, and watch them go', () => {
    const dir = join(__dirname, '../../src/scene/planet');
    const counting = readdirSync(dir)
      .filter((f) => f.endsWith('.ts') && f !== 'materialArrivals.ts')
      .filter((f) => /scene\.materials\.length/.test(readFileSync(join(dir, f), 'utf8')));
    expect(counting).toEqual([]);
  });
});

describe('the sway’s shadow', () => {
  it('is not drawn from a material that has lost its draw state, and is again once the material has drawn', async () => {
    // The shadow maps' shaders, which a material's own shadow is made with.
    await import('../../src/scene/shadowChunk');
    const { createSwayOn } = await import('../../src/scene/planet/swayChunk');
    const { createCloudShadows } = await import('../../src/scene/planet/cloudChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    new FreeCamera('eye', new Vector3(0, 0, -5), scene);
    const leaves = new StandardMaterial('leaves', scene);
    const mesh = new Mesh('leaves', scene);
    const v = new VertexData();
    v.positions = [0, 0, 0, 1, 0, 0, 1, 1, 0];
    v.normals = [0, 0, -1, 0, 0, -1, 0, 0, -1];
    v.indices = [0, 1, 2];
    v.applyToMesh(mesh);
    mesh.material = leaves;
    const swaying = createSwayOn(scene, {});
    swaying.update(sway);
    const sub = mesh.subMeshes[0]!;
    // The engine compiles a shader over a few turns: draw, and ask again, until it is ready or the time is up.
    const until = async (done: () => boolean) => {
      for (let i = 0; i < 200 && !done(); i++) {
        scene.render();
        await new Promise((r) => setTimeout(r, 10));
      }
      return done();
    };
    expect(await until(() => leaves.isReadyForSubMesh(mesh, sub)), 'the material drawn').toBe(true);
    scene.render();
    const wrapper = leaves.shadowDepthWrapper!;
    const PASS = 9;
    // Each shadow map asks as a generator of its own, in its own pass, and its shadow is made from the material's draw
    // state in the pass the material drew in.
    const ready = (generator: object) => {
      const drawing = engine.currentRenderPassId;
      engine.currentRenderPassId = PASS;
      try {
        return wrapper.isReadyForSubMesh(sub, [], generator as never, false, PASS);
      } finally {
        engine.currentRenderPassId = drawing;
      }
    };
    const definesOf = (generator: object) => (wrapper.getEffect(sub, generator as never, PASS) as { defines?: unknown } | null)?.defines;
    const before = {};
    expect(await until(() => ready(before)), 'its shadow, drawn').toBe(true);
    expect(definesOf(before), 'from its draw state').toBeTruthy();

    // A plugin that comes late, as one whose code loads after the chunks have drawn does, throws that state away.
    createCloudShadows(scene, {});
    const after = {};
    for (let i = 0; i < 5; i++) {
      expect(ready(after), 'with its draw state gone').toBe(false);
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(wrapper.getEffect(sub, after as never, PASS), 'no shadow made without it').toBeNull();

    expect(await until(() => ready(after)), 'drawn again').toBe(true);
    expect(definesOf(after), 'from its new draw state').toBeTruthy();
    engine.dispose();
  });
});
