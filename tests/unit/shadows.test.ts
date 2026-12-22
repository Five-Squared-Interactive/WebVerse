// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The shadow rig: which lights get a shadow generator, which meshes cast and
 * receive, and what it costs. Under the headless engine (no cascaded support
 * there, so a directional light gets the plain generator; the cascaded kind is
 * asserted in the browser by the e2e).
 *
 *  1  A directional light attached with cast-shadows gets one generator, and
 *     a tracked mesh is in its render list and receives shadows.
 *  2  Nothing attached: no generator, and the shadow chunk is never loaded.
 *  3  A second directional light: still one generator, a diagnostic names it.
 *  4  A spot light gets its own generator; a point light is declined.
 *  5  The map size comes from the setting, capped at the ceiling; zero turns
 *     shadows off.
 *  6  Meshes tracked after the light attached join the render list; a
 *     disposed mesh leaves it; dispose empties the rig.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { SpotLight } from '@babylonjs/core/Lights/spotLight';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import type { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import {
  clampShadowMapSize,
  createShadowRig,
  DEFAULT_SHADOW_MAP_SIZE,
  SHADOW_MAP_SIZE_MAX,
  PLAIN_SUN_BIAS,
  type ShadowRig,
} from '../../src/scene/shadows';

const engines: NullEngine[] = [];
afterEach(() => {
  for (const e of engines.splice(0)) e.dispose();
  vi.restoreAllMocks();
});

function makeScene(): Scene {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  scene.activeCamera = new FreeCamera('cam', new Vector3(0, 2, -5), scene);
  return scene;
}

const chunk = (): Promise<typeof import('../../src/scene/shadowChunk')> => import('../../src/scene/shadowChunk');

function rigFor(scene: Scene, mapSize = DEFAULT_SHADOW_MAP_SIZE, loader = chunk): ShadowRig {
  return createShadowRig(scene, { mapSize, loader });
}

describe('shadow rig', () => {
  it('1 — a directional light gets one generator; a tracked mesh casts and receives', async () => {
    const scene = makeScene();
    const rig = rigFor(scene);
    const floor = CreateBox('floor', {}, scene);
    rig.track([floor]);
    const sun = new DirectionalLight('light:sun', new Vector3(-1, -2, -1), scene);
    await rig.attach(sun, 'sun');

    const generator = sun.getShadowGenerator();
    expect(generator).not.toBeNull();
    expect(generator!.getShadowMap()!.renderList).toContain(floor);
    expect(floor.receiveShadows).toBe(true);
    const report = rig.report();
    expect(report.generators).toHaveLength(1);
    expect(report.generators[0]).toMatchObject({ tag: 'sun', casters: 1 });
    expect(['cascaded', 'directional']).toContain(report.generators[0]!.kind);
    expect(report.mapSize).toBe(DEFAULT_SHADOW_MAP_SIZE);
  });

  it('1b — under the default look a mesh drawn unlit neither casts nor receives; otherwise it casts as it always has', async () => {
    const scene = makeScene();
    const rig = rigFor(scene);
    const { StandardMaterial } = await import('../../src/engine/shaderImports');
    const painted = CreateBox('painted-wall', {}, scene);
    const material = new StandardMaterial('painted', scene);
    material.disableLighting = true;
    painted.material = material;
    const crate = CreateBox('crate', {}, scene);
    rig.setDefaultLook(true);
    rig.track([painted, crate]);
    const sun = new DirectionalLight('light:sun', new Vector3(-1, -2, -1), scene);
    await rig.attach(sun, 'sun');
    const list = (): readonly unknown[] => {
      rig.report(); // applies the casters
      return sun.getShadowGenerator()!.getShadowMap()!.renderList!;
    };
    expect(list()).toContain(crate);
    expect(list()).not.toContain(painted);
    expect(painted.receiveShadows).toBe(false);
    // The default look stands down: the painted wall casts and receives, as in any world with a look of its own.
    rig.setDefaultLook(false);
    expect(list()).toContain(painted);
    expect(painted.receiveShadows).toBe(true);
  });

  it('1b2 — a world with a look of its own: its unlit meshes cast (the rig default)', async () => {
    const scene = makeScene();
    const rig = rigFor(scene);
    const { StandardMaterial } = await import('../../src/engine/shaderImports');
    const painted = CreateBox('painted-wall', {}, scene);
    const material = new StandardMaterial('painted', scene);
    material.disableLighting = true;
    painted.material = material;
    rig.track([painted]);
    const sun = new DirectionalLight('light:sun', new Vector3(-1, -2, -1), scene);
    await rig.attach(sun, 'sun');
    rig.report();
    expect(sun.getShadowGenerator()!.getShadowMap()!.renderList).toContain(painted);
  });

  it("1c — a light the author did not ask about is declined quietly; spot lights from models cast one per world", async () => {
    const scene = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rig = rigFor(scene, 0);
    const shellSun = new DirectionalLight('defaultSun', new Vector3(-1, -2, -1), scene);
    await rig.attach(shellSun, 'default-sun', { quiet: true });
    expect(rig.report().declined.map((d) => d.tag)).toEqual(['default-sun']);
    expect(warn).not.toHaveBeenCalled();
    // Shadows on again: the shell's sun gets its generator, still without a word.
    await rig.setMapSize(1024);
    expect(shellSun.getShadowGenerator()).not.toBeNull();

    const a = new SpotLight('a', new Vector3(0, 5, 0), new Vector3(0, -1, 0), 1, 1, scene);
    const b = new SpotLight('b', new Vector3(3, 5, 0), new Vector3(0, -1, 0), 1, 1, scene);
    await rig.attach(a, 'a', { fromAsset: true, quiet: true });
    await rig.attach(b, 'b', { fromAsset: true, quiet: true });
    expect(a.getShadowGenerator()).not.toBeNull();
    expect(b.getShadowGenerator()).toBeNull();
    expect(rig.report().declined.map((d) => d.tag)).toEqual(['b']);
    expect(warn).not.toHaveBeenCalled();
    // The first model spot removed, the next one offered casts.
    a.dispose();
    await rig.attach(b, 'b', { fromAsset: true, quiet: true });
    expect(b.getShadowGenerator()).not.toBeNull();
  });

  it('1e — a spot light keeps its shadow on its caster at 5, 7 and 10 meters, ranged or not, at every map size', async () => {
    const { SPOT_SHADOW_GAP_M, spotShadowGap } = await chunk();
    for (const mapSize of [512, 1024, 2048]) {
      for (const range of [12, Number.MAX_VALUE]) {
        const scene = makeScene();
        const rig = rigFor(scene, mapSize);
        rig.track([CreateBox('box', {}, scene)]);
        const spot = new SpotLight('light:lamp', new Vector3(0, 10, 0), new Vector3(0, -1, 0), 1, 1, scene);
        spot.range = range;
        await rig.attach(spot, 'lamp');
        const generator = spot.getShadowGenerator() as ShadowGenerator;
        const near = spot.getDepthMinZ(scene.activeCamera!);
        const far = spot.getDepthMaxZ(scene.activeCamera!);
        expect(far).toBeGreaterThanOrEqual(Math.min(range, 10));
        for (const distance of [5, 7, 10]) {
          const gap = spotShadowGap(generator.bias, near, far, distance);
          expect(gap, `range ${range}, map ${mapSize}, ${distance} m`).toBeGreaterThan(0);
          expect(gap, `range ${range}, map ${mapSize}, ${distance} m`).toBeLessThanOrEqual(SPOT_SHADOW_GAP_M + 1e-6);
        }
        // A directional light's bias moves with the map; the spot's does not.
        const before = generator.bias;
        await rig.setMapSize(mapSize === 512 ? 1024 : 512);
        expect(generator.bias).toBe(before);
      }
    }
  });

  it('1d — under the default look the bias grows as the map shrinks, so a floor the sun meets at a slant does not shade itself in stripes', async () => {
    const scene = makeScene();
    const rig = rigFor(scene, 512);
    rig.setDefaultLook(true);
    rig.track([CreateBox('floor', {}, scene)]);
    const sun = new DirectionalLight('light:sun', new Vector3(-1, -2, -1), scene);
    await rig.attach(sun, 'sun');
    const generator = sun.getShadowGenerator() as ShadowGenerator;
    const atHalf = generator.bias;
    await rig.setMapSize(1024);
    expect(atHalf).toBeCloseTo(generator.bias * 2, 6);
    await rig.setMapSize(2048);
    expect(generator.bias).toBeGreaterThan(0);
    expect(generator.bias).toBeLessThanOrEqual(atHalf / 2);
    // The default look stands down: the sun's bias is a world's own sun's, which at this size is the plain one.
    rig.setDefaultLook(false);
    expect(generator.bias).toBe(PLAIN_SUN_BIAS);
  });

  it("1d2 — a world's own sun keeps its bias at the default map size and above, and below it the bias grows with the texels, as the default sun's does", async () => {
    const scene = makeScene();
    const rig = rigFor(scene, 512);
    rig.track([CreateBox('floor', {}, scene)]);
    const sun = new DirectionalLight('light:sun', new Vector3(-1, -2, -1), scene);
    await rig.attach(sun, 'sun');
    const generator = sun.getShadowGenerator() as ShadowGenerator;
    // Half the map, texels twice as wide: twice the bias, which is the same number of texels.
    expect(generator.bias).toBeCloseTo(PLAIN_SUN_BIAS * 2, 9);
    for (const [size, bias] of [[1024, PLAIN_SUN_BIAS], [2048, PLAIN_SUN_BIAS], [512, PLAIN_SUN_BIAS * 2], [256, PLAIN_SUN_BIAS * 4]] as const) {
      await rig.setMapSize(size);
      expect(generator.bias, `at ${size}`).toBeCloseTo(bias, 9);
    }
  });

  it('2 — nothing attached: no generator and the chunk is never loaded', async () => {
    const scene = makeScene();
    const loader = vi.fn(chunk);
    const rig = rigFor(scene, DEFAULT_SHADOW_MAP_SIZE, loader);
    rig.track([CreateBox('floor', {}, scene)]);
    new DirectionalLight('light:sun', new Vector3(-1, -2, -1), scene);
    expect(scene.lights[0]!.getShadowGenerator()).toBeNull();
    expect(loader).not.toHaveBeenCalled();
    expect(rig.report().generators).toEqual([]);
  });

  it('3 — a second directional light keeps one generator and is named in a diagnostic', async () => {
    const scene = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rig = rigFor(scene);
    const sun = new DirectionalLight('light:sun', new Vector3(-1, -2, -1), scene);
    const moon = new DirectionalLight('light:moon', new Vector3(1, -2, 1), scene);
    await rig.attach(sun, 'sun');
    await rig.attach(moon, 'moon');
    expect(sun.getShadowGenerator()).not.toBeNull();
    expect(moon.getShadowGenerator()).toBeNull();
    expect(rig.report().generators.map((g) => g.tag)).toEqual(['sun']);
    expect(rig.report().declined).toEqual([{ tag: 'moon', reason: expect.stringContaining('sun') }]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("'moon'"));
  });

  it('4 — a spot light gets its own generator; a point light is declined', async () => {
    const scene = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rig = rigFor(scene);
    const box = CreateBox('box', {}, scene);
    rig.track([box]);
    const spot = new SpotLight('light:lamp', new Vector3(0, 5, 0), new Vector3(0, -1, 0), 1, 1, scene);
    const bulb = new PointLight('light:bulb', new Vector3(2, 2, 2), scene);
    await rig.attach(spot, 'lamp');
    await rig.attach(bulb, 'bulb');
    expect(spot.getShadowGenerator()!.getShadowMap()!.renderList).toContain(box);
    expect(bulb.getShadowGenerator()).toBeNull();
    expect(rig.report().generators).toEqual([{ tag: 'lamp', kind: 'spot', casters: 1 }]);
    expect(rig.report().declined).toEqual([{ tag: 'bulb', reason: expect.stringMatching(/point/i) }]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("'bulb'"));
  });

  it('5 — the map size follows the setting under the ceiling; zero disables', async () => {
    expect(SHADOW_MAP_SIZE_MAX).toBe(2048);
    expect(clampShadowMapSize(4096)).toBe(2048);
    expect(clampShadowMapSize(512)).toBe(512);
    expect(clampShadowMapSize(-5)).toBe(0);
    expect(clampShadowMapSize(Number.NaN)).toBe(DEFAULT_SHADOW_MAP_SIZE);

    const scene = makeScene();
    const rig = rigFor(scene, 4096);
    const sun = new DirectionalLight('light:sun', new Vector3(-1, -2, -1), scene);
    await rig.attach(sun, 'sun');
    expect((sun.getShadowGenerator() as ShadowGenerator).mapSize).toBe(2048);
    expect(rig.report().mapSize).toBe(2048);

    const off = makeScene();
    const loader = vi.fn(chunk);
    const offRig = createShadowRig(off, { mapSize: 0, loader });
    const sun2 = new DirectionalLight('light:sun', new Vector3(-1, -2, -1), off);
    await offRig.attach(sun2, 'sun');
    expect(sun2.getShadowGenerator()).toBeNull();
    expect(loader).not.toHaveBeenCalled();
    expect(offRig.report().declined).toEqual([{ tag: 'sun', reason: expect.stringMatching(/off/) }]);
  });

  it('6 — later meshes join, disposed meshes leave, dispose empties the rig', async () => {
    const scene = makeScene();
    const rig = rigFor(scene);
    const sun = new DirectionalLight('light:sun', new Vector3(-1, -2, -1), scene);
    await rig.attach(sun, 'sun');
    const late = CreateBox('late', {}, scene);
    rig.track([late]);
    // The casters are worked out before the next frame is drawn.
    scene.render();
    const list = (): readonly unknown[] => sun.getShadowGenerator()!.getShadowMap()!.renderList ?? [];
    expect(list()).toContain(late);
    expect(late.receiveShadows).toBe(true);
    expect(rig.report().generators[0]!.casters).toBe(1);
    late.dispose();
    scene.render();
    expect(list()).not.toContain(late);
    expect(rig.report().generators[0]!.casters).toBe(0);
    rig.dispose();
    expect(sun.getShadowGenerator()).toBeNull();
    expect(rig.report().generators).toEqual([]);
  });
  it('7 — two directional lights attached at the same time still make one generator; the second is declined', async () => {
    const scene = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rig = rigFor(scene);
    const sun = new DirectionalLight('light:sun', new Vector3(-1, -2, -1), scene);
    const moon = new DirectionalLight('light:moon', new Vector3(1, -2, 1), scene);
    // Both are in flight before either has its generator: two glbs loading
    // together, each with a sun, is the ordinary published case.
    await Promise.all([rig.attach(sun, 'sun'), rig.attach(moon, 'moon')]);
    expect(rig.report().generators.map((g) => g.tag)).toEqual(['sun']);
    expect(rig.report().declined).toEqual([{ tag: 'moon', reason: expect.stringContaining('sun') }]);
    expect(moon.getShadowGenerator()).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("'moon'"));
  });

  it('a sun removed while its shadow is still coming gives the slot up at once: the sun offered next casts, unnamed in any warning', async () => {
    const scene = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let arrive: () => void = () => {};
    const slow = (): Promise<typeof import('../../src/scene/shadowChunk')> =>
      new Promise((resolve) => {
        arrive = () => void chunk().then(resolve);
      });
    const rig = rigFor(scene, DEFAULT_SHADOW_MAP_SIZE, slow);
    const shellSun = new DirectionalLight('defaultLightingKey', new Vector3(-1, -2, -1), scene);
    const first = rig.attach(shellSun, 'default-sun', { quiet: true });
    shellSun.dispose();
    const worldSun = new DirectionalLight('light:late-sun', new Vector3(1, -2, 1), scene);
    const second = rig.attach(worldSun, 'late-sun');
    arrive();
    await Promise.all([first, second]);
    expect(worldSun.getShadowGenerator()).not.toBeNull();
    expect(rig.report().generators.map((g) => g.tag)).toEqual(['late-sun']);
    expect(rig.report().declined).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('a light detached gives up its generator, or its place while the generator is still coming', async () => {
    const scene = makeScene();
    const rig = rigFor(scene);
    const sun = new DirectionalLight('defaultLightingKey', new Vector3(-1, -2, -1), scene);
    await rig.attach(sun, 'default-sun', { quiet: true });
    expect(sun.getShadowGenerator()).not.toBeNull();
    rig.detach(sun);
    expect(rig.report().generators).toEqual([]);
    // Detached before its generator exists: none is made, and the slot is free for the next sun.
    const pendingAttach = rig.attach(sun, 'default-sun', { quiet: true });
    rig.detach(sun);
    await pendingAttach;
    expect(rig.report().generators).toEqual([]);
    const other = new DirectionalLight('light:sun', new Vector3(1, -2, 1), scene);
    await rig.attach(other, 'sun');
    expect(rig.report().generators.map((g) => g.tag)).toEqual(['sun']);
    // Attached again after a detach, the light casts once more.
    other.dispose();
    await rig.attach(sun, 'default-sun', { quiet: true });
    expect(rig.report().generators.map((g) => g.tag)).toEqual(['default-sun']);
  });

  it('a sun that is removed gives up the world’s one generator, so the sun that takes its place casts shadows', async () => {
    const scene = makeScene();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rig = rigFor(scene);
    const floor = CreateBox('floor', {}, scene);
    rig.track([floor]);
    const first = new DirectionalLight('light:sun', new Vector3(-1, -2, -1), scene);
    await rig.attach(first, 'Sun');
    expect(rig.report().generators.map((g) => g.tag)).toEqual(['Sun']);

    // The model that carried the sun is replaced by another file with a sun of its own.
    first.dispose();
    expect(rig.report().generators).toEqual([]);
    const second = new DirectionalLight('light:sun', new Vector3(-1, -2, -1), scene);
    await rig.attach(second, 'Sun');
    expect(second.getShadowGenerator()).not.toBeNull();
    expect(second.getShadowGenerator()!.getShadowMap()!.renderList).toContain(floor);
    expect(rig.report().generators.map((g) => g.tag)).toEqual(['Sun']);
    expect(rig.report().declined).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });
});

// A tier step changes the shadows while the world is open: the map's size, shadows off at 0 and back after, a
// light declined while they were off given its generator once they are on, and the casters capped, largest first.
describe('shadows that follow the tier', () => {
  it('the map takes a new size, and at 0 the shadows stop and come back', async () => {
    const scene = makeScene();
    const rig = rigFor(scene, 1024);
    const sun = new DirectionalLight('light:sun', new Vector3(-1, -2, -1), scene);
    rig.track([CreateBox('floor', {}, scene)]);
    await rig.attach(sun, 'sun');
    await rig.setMapSize(512);
    expect(rig.report().mapSize).toBe(512);
    expect(sun.getShadowGenerator()!.getShadowMap()!.getSize().width).toBe(512);
    await rig.setMapSize(0);
    expect(rig.report().mapSize).toBe(0);
    expect(sun.shadowEnabled).toBe(false);
    await rig.setMapSize(1024);
    expect(sun.shadowEnabled).toBe(true);
    expect(sun.getShadowGenerator()!.getShadowMap()!.getSize().width).toBe(1024);
  });

  it('a light declined while shadows were off gets its generator once they are on', async () => {
    const scene = makeScene();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rig = rigFor(scene, 0);
    const sun = new DirectionalLight('light:sun', new Vector3(-1, -2, -1), scene);
    await rig.attach(sun, 'sun');
    expect(sun.getShadowGenerator()).toBeNull();
    await rig.setMapSize(512);
    expect(sun.getShadowGenerator()).not.toBeNull();
    expect(rig.report().generators.map((g) => g.tag)).toEqual(['sun']);
  });

  it('the casters are capped, the largest kept', async () => {
    const scene = makeScene();
    const rig = rigFor(scene, 1024);
    const small = CreateBox('small', { size: 1 }, scene);
    const big = CreateBox('big', { size: 8 }, scene);
    rig.track([small, big]);
    const sun = new DirectionalLight('light:sun', new Vector3(-1, -2, -1), scene);
    await rig.attach(sun, 'sun');
    rig.setCasterCap(1);
    // Read from the frame after each change, when the casters are worked out.
    const list = (): string[] => {
      scene.render();
      return (sun.getShadowGenerator()!.getShadowMap()!.renderList ?? []).map((m) => m.name);
    };
    expect(list()).toEqual(['big']);
    rig.setCasterCap(Infinity);
    expect(list().sort()).toEqual(['big', 'small']);
    rig.setCasterCap(0);
    expect(list()).toEqual([]);
  });
});

// The map is drawn again only when what it shows can have changed: the sun turned, the eye moved or turned past a
// little, a caster moved, or the map's size, detail or casters changed. A still world is drawn into it once.
describe('a shadow map drawn only when it must be', () => {
  async function lit() {
    const scene = makeScene();
    const rig = rigFor(scene, 1024);
    const crate = CreateBox('crate', { size: 2 }, scene);
    rig.track([crate]);
    const sun = new DirectionalLight('light:sun', new Vector3(-1, -2, -1), scene);
    await rig.attach(sun, 'sun');
    const map = sun.getShadowGenerator()!.getShadowMap()!;
    const resets = vi.spyOn(map, 'resetRefreshCounter');
    const frame = () => scene.onBeforeRenderObservable.notifyObservers(scene);
    frame();
    resets.mockClear();
    return { scene, rig, sun, crate, map, resets, frame };
  }

  it('is drawn once and kept while nothing moves', async () => {
    const t = await lit();
    expect(t.map.refreshRate).toBe(0);
    for (let i = 0; i < 10; i++) t.frame();
    expect(t.resets).not.toHaveBeenCalled();
  });

  it('is drawn again when the eye moves past a little, not for a step', async () => {
    const t = await lit();
    t.scene.activeCamera!.position.x += 0.1;
    t.frame();
    expect(t.resets).not.toHaveBeenCalled();
    t.scene.activeCamera!.position.x += 1;
    t.frame();
    expect(t.resets).toHaveBeenCalled();
  });

  it('is drawn again when a caster moves, or the sun turns', async () => {
    const t = await lit();
    t.crate.position.y += 1;
    t.crate.computeWorldMatrix(true);
    t.frame();
    expect(t.resets).toHaveBeenCalledTimes(1);
    t.sun.direction = new Vector3(1, -2, -1);
    t.frame();
    expect(t.resets).toHaveBeenCalledTimes(2);
  });
});

describe('the shadow’s detail', () => {
  it('sets the cascades and the distance, and small meshes cast nothing', async () => {
    const scene = makeScene();
    const rig = rigFor(scene, 1024);
    const pebble = CreateBox('pebble', { size: 0.4 }, scene);
    const house = CreateBox('house', { size: 6 }, scene);
    rig.track([pebble, house]);
    const sun = new DirectionalLight('light:sun', new Vector3(-1, -2, -1), scene);
    await rig.attach(sun, 'sun');
    rig.setDetail({ distance: 60, cascades: 2, minCasterRadius: 0.5 });
    const g = sun.getShadowGenerator() as ShadowGenerator & { numCascades?: number; shadowMaxZ?: number };
    if (g.numCascades !== undefined) {
      expect(g.numCascades).toBe(2);
      expect(g.shadowMaxZ).toBe(60);
    }
    scene.render();
    expect((g.getShadowMap()!.renderList ?? []).map((m) => m.name)).toEqual(['house']);
  });
});

// A world's meshes are tracked as each entity is built, one entity at a time. Taking each one in costs about the
// same however many came before: the casters are worked out once a frame, not again for every entity.
describe('taking in a large world (test 9)', () => {
  it('two thousand entities tracked one at a time take well under a second, not seconds', async () => {
    for (const mapSize of [0, 1024]) {
      const scene = makeScene();
      const rig = rigFor(scene, mapSize);
      if (mapSize > 0) {
        const sun = new DirectionalLight('sun', new Vector3(-1, -2, -1), scene);
        await rig.attach(sun, 'sun');
      }
      rig.setDetail({ distance: 100, cascades: 3, minCasterRadius: 0.25 });
      rig.setCasterCap(256);
      const meshes = Array.from({ length: 2000 }, (_, i) => {
        const m = CreateBox(`b${i}`, { size: 1 }, scene);
        m.position.set(i % 50, 0, Math.floor(i / 50));
        return m;
      });
      const t0 = performance.now();
      for (let i = 0; i < 200; i++) rig.track([meshes[i]!]);
      const first = performance.now() - t0;
      const t1 = performance.now();
      for (let i = 1800; i < 2000; i++) rig.track([meshes[i]!]);
      for (let i = 200; i < 1800; i++) rig.track([meshes[i]!]);
      const rest = performance.now() - t1;
      // The other 1800 take well under a second; worked out again for every entity, they took over seven.
      expect(rest, `mapSize ${mapSize}: first 200 ${first.toFixed(1)} ms, the other 1800 ${rest.toFixed(1)} ms`).toBeLessThan(1000);
      scene.render();
      // And the casters are right once a frame has been drawn: the largest 256, small ones skipped.
      if (mapSize > 0) expect(rig.report().generators[0]!.casters).toBe(256);
      rig.dispose();
      scene.dispose();
    }
  });
});
