// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The water's reflections, a material plugin on a planet's water: written
 * for both languages, with every input, on the materials named `water` (those
 * there now and those that come later, from the next frame), each kind of
 * material at its own point. The chunk is code-split, so it is imported here
 * as the planet view imports it.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { cutout, depthDefines } from './cutoutDepthFixture';
import { WATER_CONSTANTS } from '../../src/scene/planet/waterSky';
import { RIPPLE, SHORE_CONSTANTS, SNELL_WINDOW_COS, SWELL_CREST, WATER_MOTION_CONSTANTS, WATER_MOTION_DEFAULTS } from '../../src/scene/planet/waterMotion';

const state = {
  eye: [0, 2, 0] as [number, number, number],
  centre: [0, -25000, 0] as [number, number, number],
  sun: [0, 1, 0] as [number, number, number],
  sky: { zenith: [0.1, 0.3, 0.8] as [number, number, number], towardSun: [0.9, 0.7, 0.5] as [number, number, number], awaySun: [0.5, 0.6, 0.8] as [number, number, number], glint: [1, 1, 1] as [number, number, number] },
  strength: 1,
  ripple: 1,
  timeS: 0,
  motion: { ...WATER_MOTION_DEFAULTS, tidePeriod: 600 },
  waveOrigin: [0, 0, 0] as [number, number, number],
  waveEast: [-1, 0, 0] as [number, number, number],
  waveNorth: [0, 0, -1] as [number, number, number],
  tideNow: 0,
  depth: false,
  foam: 1,
  foamWidth: 0.6,
  caustics: 1,
  under: [0.1, 0.3, 0.35] as [number, number, number],
  overEye: 0,
  eyeUnder: 0,
  fogDensity: 0,
};

describe('the water’s reflections', () => {
  it('are written for both languages, with every input and the reference’s constants', async () => {
    const { selectWaterReflectCode, WATER_REFLECT_UNIFORMS } = await import('../../src/scene/planet/waterReflectChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const code = selectWaterReflectCode(kind);
      const all = code.uniforms + code.definitions + code.pbr + code.standard;
      for (const u of WATER_REFLECT_UNIFORMS) expect(all, `${kind} ${u}`).toContain(u);
      for (const c of WATER_CONSTANTS) expect(code.definitions, `${kind} ${c}`).toContain(c);
      for (const c of WATER_MOTION_CONSTANTS) expect(code.definitions, `${kind} ${c}`).toContain(c);
      // The ripple's every wave, as the reference lays it out.
      for (const [length] of RIPPLE) expect(code.definitions, `${kind} ripple ${length}`).toContain(String(length));
      // The waves move the surface itself: the world position, raised along the water's up, before it is drawn.
      expect(code.vertex, kind).toContain('waterRaiseAt');
      // The swell's lift ends at the world's wave reach, as the reference's does.
      expect(code.definitions, kind).toContain('waterWaveReach, distance))');
      expect(code.vertex, kind).toContain('worldPos');
      // ...and lowered by the swell's crest, so it never stands over the level it is drawn at.
      expect(code.definitions, kind).toMatch(/waterSwellHeight\(p\) - waterSwellCrest\(\)/);
      expect(code.definitions, kind).toContain(String(SWELL_CREST));
      // ...and shrunk as the tide falls, as the reference's is, so the two together never sink it under a lake's bed.
      expect(code.definitions, kind).toMatch(/waterSwellShare\(tide\)/);
      // Where the tier can, the water sees how deep it is from what lies behind it.
      expect(code.definitions, kind).toContain('WATERDEPTH');
      expect(code.uniforms + code.definitions, kind).toContain('waterDepthMap');
      // A physically based material's colour is `finalColor`; a standard one's is `color`.
      expect(code.pbr).toContain('finalColor');
      expect(code.standard).not.toContain('finalColor');
    }
    expect(selectWaterReflectCode('webgpu').definitions).toMatch(/fn /);
    expect(selectWaterReflectCode('webgl2').definitions).not.toMatch(/fn /);
  });

  it('go on the water, not on the ground, the water to come as well from the next frame, and stop with the reflections', async () => {
    const { createWaterReflectionsOn } = await import('../../src/scene/planet/waterReflectChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const water = new StandardMaterial('water', scene);
    const ground = new StandardMaterial('ground', scene);
    const reflections = createWaterReflectionsOn(scene, {});
    const plugin = (m: StandardMaterial) => m.pluginManager?.getPlugin<{ isEnabled: boolean }>('WaterReflect') ?? null;
    expect(plugin(water)?.isEnabled, 'water').toBe(true);
    expect(plugin(ground), 'ground').toBeNull();
    const later = new StandardMaterial('water', scene);
    reflections.update(state);
    expect(plugin(later)?.isEnabled, 'later water').toBe(true);
    reflections.dispose();
    expect(plugin(water)?.isEnabled, 'stopped').toBe(false);
    engine.dispose();
  });

  it('raise the water’s surface in its vertices and ask for the depth texture', async () => {
    const { createWaterReflectionsOn } = await import('../../src/scene/planet/waterReflectChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const water = new StandardMaterial('water', scene);
    createWaterReflectionsOn(scene, {});
    const plugin = water.pluginManager!.getPlugin('WaterReflect') as unknown as { getCustomCode(t: string, l?: number): Record<string, string> | null; getSamplers(s: string[]): void };
    const vertex = plugin.getCustomCode('vertex')!;
    expect(Object.keys(vertex)).toContain('CUSTOM_VERTEX_UPDATE_WORLDPOS');
    expect(Object.keys(vertex)).toContain('CUSTOM_VERTEX_DEFINITIONS');
    const samplers: string[] = [];
    plugin.getSamplers(samplers);
    expect(samplers).toContain('waterDepthMap');
    engine.dispose();
  });

  it('sink the surface no further than its points’ depths allow, where the planet gives them', async () => {
    const { createWaterReflectionsOn, selectWaterReflectCode } = await import('../../src/scene/planet/waterReflectChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const water = new StandardMaterial('water', scene);
    createWaterReflectionsOn(scene, {});
    const plugin = water.pluginManager!.getPlugin('WaterReflect') as unknown as {
      getAttributes(a: string[], s: Scene, m: Mesh): void;
      prepareDefines(d: Record<string, boolean>, s: Scene, m: Mesh): void;
    };
    // A chunk's water carries each point's depth to its bed in its fourth coordinates (uv4); a far tile's older water does not.
    const bedded = MeshBuilder.CreateGround('w', { width: 2, height: 2 }, scene);
    bedded.setVerticesData('uv4', new Float32Array(bedded.getTotalVertices() * 2));
    const plain = MeshBuilder.CreateGround('p', { width: 2, height: 2 }, scene);
    const attrs = (m: Mesh) => {
      const a: string[] = [];
      plugin.getAttributes(a, scene, m);
      return a;
    };
    const defines = (m: Mesh) => {
      const d: Record<string, boolean> = {};
      plugin.prepareDefines(d, scene, m);
      return d;
    };
    expect(attrs(bedded)).toContain('uv4');
    expect(defines(bedded)['WATERBED']).toBe(true);
    expect(attrs(plain)).not.toContain('uv4');
    expect(defines(plain)['WATERBED']).toBe(false);
    for (const kind of ['webgpu', 'webgl2']) {
      const code = selectWaterReflectCode(kind);
      // The depth reaches the raise, which keeps the water over the world's share of it.
      expect(code.vertex, kind).toContain('WATERBED');
      expect(code.vertex, kind).toContain('uv4');
      expect(code.definitions, kind).toMatch(/waterShallowFall \* bed/);
    }
    engine.dispose();
  });

  it('measure the water’s depth from what lies near the eye, not the water, without making every mesh’s lights be worked out again each frame', async () => {
    const { createWaterReflectionsOn } = await import('../../src/scene/planet/waterReflectChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    scene.activeCamera = camera;
    new HemisphericLight('sky', new Vector3(0, 1, 0), scene);
    const box = (name: string, material: string, x: number) => {
      const m = CreateBox(name, { size: 2 }, scene);
      m.position.set(x, 0, 10);
      m.material = new StandardMaterial(material, scene);
      return m;
    };
    const nearGround = box('near', 'ground', 0);
    const farGround = box('far', 'ground', 5000);
    const water = box('sea', 'water', 0);
    const off = box('off', 'ground', 2);
    off.setEnabled(false);
    const reflections = createWaterReflectionsOn(scene, {});
    reflections.update({ ...state, depth: true });
    scene.render();
    const map = scene.enableDepthRenderer(camera, false, false, 1, true).getDepthMap();
    const drawn = () => map.getCustomRenderList?.(0, map.renderList ?? [], map.renderList?.length ?? 0) ?? map.renderList ?? [];
    expect([...drawn()]).toEqual([nearGround]);
    expect(drawn()).not.toContain(farGround);
    expect(drawn()).not.toContain(water);
    let marked = 0;
    const original = nearGround._markSubMeshesAsLightDirty.bind(nearGround);
    nearGround._markSubMeshesAsLightDirty = (...a: Parameters<typeof original>) => {
      marked++;
      return original(...a);
    };
    for (let i = 0; i < 5; i++) {
      reflections.update({ ...state, depth: true });
      scene.render();
    }
    expect(marked).toBe(0);
    // Turned on, a mesh is drawn into it from the next frame; moved away, it is not.
    off.setEnabled(true);
    scene.render();
    expect(drawn()).toContain(off);
    nearGround.position.x = 9000;
    scene.render();
    expect(drawn()).not.toContain(nearGround);
    reflections.dispose();
    engine.dispose();
  });

  it('draw into the depth map only what the eye sees, as far as the water measures depth, and nothing while no water is in view', async () => {
    const { createWaterReflectionsOn, DEPTH_REACH_M } = await import('../../src/scene/planet/waterReflectChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    scene.activeCamera = camera;
    new HemisphericLight('sky', new Vector3(0, 1, 0), scene);
    const box = (name: string, material: string, x: number, z: number) => {
      const m = CreateBox(name, { size: 2 }, scene);
      m.position.set(x, 0, z);
      m.material = new StandardMaterial(material, scene);
      return m;
    };
    const ahead = box('ahead', 'ground', 0, 10);
    const behind = box('behind', 'ground', 0, -10);
    const far = box('far', 'ground', 0, 450);
    const water = box('sea', 'water', 0, 12);
    // The water fades its measured depth into its assumed one by 400 m: beyond that, the map is never read.
    expect(DEPTH_REACH_M).toBeLessThanOrEqual(400);
    const reflections = createWaterReflectionsOn(scene, {});
    reflections.update({ ...state, depth: true });
    scene.render();
    const map = scene.enableDepthRenderer(camera, false, false, 1, true).getDepthMap();
    const drawn = () => [...(map.getCustomRenderList?.(0, map.renderList ?? [], map.renderList?.length ?? 0) ?? map.renderList ?? [])];
    expect(drawn()).toContain(ahead);
    expect(drawn()).not.toContain(behind);
    expect(drawn()).not.toContain(far);
    // The water behind the eye: nothing in view reads the map.
    water.position.z = -12;
    scene.render();
    expect(drawn()).toEqual([]);
    water.position.z = 12;
    scene.render();
    expect(drawn()).toContain(ahead);
    reflections.dispose();
    engine.dispose();
  });

  it('measure the depth past a cut-out’s clear texels: a plant is tested by the UV set its picture is on, not the second set it carries', async () => {
    const { createWaterReflectionsOn } = await import('../../src/scene/planet/waterReflectChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
    scene.activeCamera = camera;
    new HemisphericLight('sky', new Vector3(0, 1, 0), scene);
    const water = CreateBox('sea', { size: 2 }, scene);
    water.position.set(0, 0, 12);
    water.material = new StandardMaterial('water', scene);
    const plant = cutout(scene, 'plants', 0);
    const other = cutout(scene, 'decal', 1);
    const reflections = createWaterReflectionsOn(scene, {});
    reflections.update({ ...state, depth: true });
    scene.render();
    const map = scene.enableDepthRenderer(camera, false, false, 1, true).getDepthMap();
    const plantDefines = await depthDefines(map, plant);
    expect(plantDefines).toContain('#define ALPHATEST');
    expect(plantDefines).toContain('#define UV1');
    // With the second set defined, Babylon's depth shader samples the picture there: the card is written whole.
    expect(plantDefines).not.toContain('#define UV2');
    // A cut-out whose picture is on its second set is still tested by that one.
    expect(await depthDefines(map, other)).toContain('#define UV2');
    // The mesh tells the truth about its own data afterwards.
    expect(plant.isVerticesDataPresent('uv2')).toBe(true);
    reflections.dispose();
    engine.dispose();
  });

  it('give a physically based material and a standard one each its own point', async () => {
    const { createWaterReflectionsOn } = await import('../../src/scene/planet/waterReflectChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    class Physical extends StandardMaterial {
      override getClassName(): string {
        return 'PBRMaterial';
      }
    }
    const pbr = new Physical('water', scene);
    const standard = new StandardMaterial('water', scene);
    createWaterReflectionsOn(scene, {});
    const code = (m: StandardMaterial) =>
      (m.pluginManager!.getPlugin('WaterReflect') as unknown as { getCustomCode(t: string, l?: number): Record<string, string> | null }).getCustomCode('fragment')!;
    expect(code(pbr)['CUSTOM_FRAGMENT_BEFORE_FOG']).toContain('finalColor');
    expect(code(standard)['CUSTOM_FRAGMENT_BEFORE_FOG']).not.toContain('finalColor');
    engine.dispose();
  });

  it('lay foam along the shore and the sun’s caustics on the bed seen through the water, only where the depth is measured', async () => {
    const { selectWaterReflectCode } = await import('../../src/scene/planet/waterReflectChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const d = selectWaterReflectCode(kind).definitions;
      for (const c of SHORE_CONSTANTS) expect(d, `${kind} ${c}`).toContain(c);
      // The water's colour: its foam and caustics come after the depth is measured, and only where it is.
      const body = d.slice(d.indexOf('waterReflected('));
      const measured = body.indexOf('#ifdef WATERDEPTH');
      expect(measured, kind).toBeGreaterThan(0);
      const end = body.indexOf('#endif', measured);
      for (const call of ['waterFoamAt(', 'waterCausticPattern(']) {
        const at = body.indexOf(call);
        expect(at, `${kind} ${call}`).toBeGreaterThan(measured);
        expect(at, `${kind} ${call}`).toBeLessThan(end);
      }
      // The foam follows the swell (its height here) and the ripple (its slope), and breaks up with noise.
      expect(d, kind).toMatch(/waterSwellHeight\(p\) \/ /);
      expect(d, kind).toContain('waterFoamNoise(');
      // The caustics fall on the bed: the point the eye's line meets behind the water.
      expect(body, kind).toMatch(/p - v \* thick/);
    }
  });

  it('show the surface from below as water does: the sky through a window over the eye, and the water mirrored outside it', async () => {
    const { selectWaterReflectCode } = await import('../../src/scene/planet/waterReflectChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const d = selectWaterReflectCode(kind).definitions;
      const body = d.slice(d.indexOf('waterReflected('));
      // Asked before anything else, on every tier: the eye under this surface.
      expect(body.indexOf('waterFromBelow('), kind).toBeGreaterThan(0);
      expect(body.indexOf('waterFromBelow('), kind).toBeLessThan(body.indexOf('waterThickness('));
      expect(d, kind).toContain('waterUnder');
    }
  });

  it('show the surface from below by whether the eye is under the water, the same for all of it, blended as it crosses', async () => {
    const { selectWaterReflectCode, WATER_REFLECT_UNIFORMS } = await import('../../src/scene/planet/waterReflectChunk');
    expect(WATER_REFLECT_UNIFORMS).toContain('waterEyeUnder');
    for (const kind of ['webgpu', 'webgl2']) {
      const d = selectWaterReflectCode(kind).definitions;
      const body = d.slice(d.indexOf('waterReflected('));
      // Not each fragment against its own surface: an eye between the swell near it and the level far water lies at would
      // see the near water from above and the far water from below, block by block.
      expect(body, kind).not.toMatch(/dot\(v, up\) < 0\.0/);
      expect(body, kind).toMatch(/mix\(col, below, (uniforms\.)?waterEyeUnder\)/);
      // Foam and caustics only on water the eye looks down on: level with it, the depth along the eye's line says nothing of the bed.
      expect(body, kind).toContain('smoothstep(0.0, 0.01, dot(v, up))');
      expect((body.match(/\* down;/g) ?? []).length, kind).toBe(2);
    }
  });

  it('read the water’s depth over a footprint about a metre across, so a bed in steps shows no squares', async () => {
    const { selectWaterReflectCode, WATER_REFLECT_UNIFORMS } = await import('../../src/scene/planet/waterReflectChunk');
    expect(WATER_REFLECT_UNIFORMS).toContain('waterFocal');
    for (const kind of ['webgpu', 'webgl2']) {
      const d = selectWaterReflectCode(kind).definitions;
      const fn = d.slice(d.indexOf('waterThickness('), d.indexOf('waterMirrored('));
      expect(fn, kind).toContain('waterFocal');
      // The thickness it gives is the mean of the pixel and its rings, not the pixel alone.
      const mean = fn.match(/measured = \((waterDepthAt\([^;]*)\) \/ (\d+)\.0;/);
      expect(mean, kind).not.toBeNull();
      expect((mean![1]!.match(/waterDepthAt\(/g) ?? []).length, kind).toBe(Number(mean![2]));
      expect(Number(mean![2]), kind).toBeGreaterThanOrEqual(9);
    }
  });

  it('lay the fog under the water on every lit material through its own plugin, from the position each already has, and on the water too', async () => {
    const { createWaterReflectionsOn, selectUnderwaterFogCode, UNDERWATER_FOG_UNIFORMS, selectWaterReflectCode } = await import('../../src/scene/planet/waterReflectChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const code = selectUnderwaterFogCode(kind);
      const all = code.uniforms + code.definitions + code.pbr + code.standard;
      for (const u of UNDERWATER_FOG_UNIFORMS) expect(all, `${kind} ${u}`).toContain(u);
      // From the world position the material already passes on: no new input for the fragment.
      expect(code.pbr + code.standard, kind).toContain('vPositionW');
      expect(code.uniforms + code.definitions, kind).not.toMatch(/varying/);
      // The water shows it too, by the same density.
      expect(selectWaterReflectCode(kind).definitions, kind).toContain('waterFogDensity');
    }
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const plugin = (m: StandardMaterial) => m.pluginManager?.getPlugin<{ isEnabled: boolean }>('UnderwaterFog') ?? null;
    const ground = new StandardMaterial('ground', scene);
    const leaves = new StandardMaterial('leaves', scene);
    const water = new StandardMaterial('water', scene);
    const reflections = createWaterReflectionsOn(scene, {});
    expect(plugin(ground)?.isEnabled, 'ground').toBe(true);
    expect(plugin(leaves)?.isEnabled, 'leaves').toBe(true);
    expect(plugin(water), 'water').toBeNull();
    const later = new StandardMaterial('boat', scene);
    reflections.update({ ...state, fogDensity: 0.08, eyeUnder: 1 });
    expect(plugin(later)?.isEnabled, 'later').toBe(true);
    reflections.dispose();
    expect(plugin(ground)?.isEnabled, 'stopped').toBe(false);
    engine.dispose();
  });

  it('cast caustics on the ground under the water the eye is in, where the tier asks, on the ground alone, and stop with the water', async () => {
    const { createWaterReflectionsOn, selectGroundCausticCode, GROUND_CAUSTIC_UNIFORMS } = await import('../../src/scene/planet/waterReflectChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const code = selectGroundCausticCode(kind);
      const all = code.uniforms + code.definitions + code.pbr + code.standard;
      for (const u of GROUND_CAUSTIC_UNIFORMS) expect(all, `${kind} ${u}`).toContain(u);
      // The caustics' numbers, as the water's own; the window the surface shows from below is the water's alone.
      for (const c of SHORE_CONSTANTS.filter((c) => c !== String(SNELL_WINDOW_COS))) expect(code.definitions, `${kind} ${c}`).toContain(c);
      // On the light the ground takes from the sun, so what lies in shadow takes none.
      expect(code.pbr, kind).toContain('finalDiffuse');
      expect(code.standard, kind).not.toContain('finalDiffuse');
    }
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const plugin = (m: StandardMaterial) => m.pluginManager?.getPlugin<{ isEnabled: boolean }>('WaterCaustics') ?? null;
    const ground = new StandardMaterial('ground', scene);
    const water = new StandardMaterial('water', scene);
    const leaves = new StandardMaterial('leaves', scene);
    // Not asked for: nothing on the ground.
    const without = createWaterReflectionsOn(scene, {});
    expect(plugin(ground)).toBeNull();
    without.dispose();
    const reflections = createWaterReflectionsOn(scene, { groundCaustics: true });
    expect(plugin(ground)?.isEnabled, 'ground').toBe(true);
    expect(plugin(water), 'water').toBeNull();
    expect(plugin(leaves), 'leaves').toBeNull();
    const later = new StandardMaterial('ground', scene);
    reflections.update({ ...state, overEye: 1 });
    expect(plugin(later)?.isEnabled, 'later ground').toBe(true);
    class Physical extends StandardMaterial {
      override getClassName(): string {
        return 'PBRMaterial';
      }
    }
    const pbr = new Physical('ground', scene);
    reflections.update(state);
    const points = (m: StandardMaterial) =>
      (m.pluginManager!.getPlugin('WaterCaustics') as unknown as { getCustomCode(t: string, l?: number): Record<string, string> | null }).getCustomCode('fragment')!;
    expect(points(pbr)['CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION']).toContain('finalDiffuse');
    expect(points(ground)['CUSTOM_FRAGMENT_BEFORE_FOG']).toContain('color');
    reflections.dispose();
    expect(plugin(ground)?.isEnabled, 'stopped').toBe(false);
    engine.dispose();
  });
});
