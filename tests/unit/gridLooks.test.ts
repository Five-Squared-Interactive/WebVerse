// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What a grid shows beyond its colour and shade (script interface §2.6):
 * a second number at every point with a ramp of colours for it inside a
 * circle, and a shade map, a picture the script fills that is multiplied
 * over the surface.
 *
 * The ramp is changed by a script many times a second (a slider, a circle
 * that follows an instrument), so what these hold the host to is that a
 * ramp is a handful of numbers given to the shader and never a rewrite of
 * the points; that the numbers and the picture arrive whole and exact, or
 * change nothing; and that every bound is kept.
 */
import '@babylonjs/core/Collisions/collisionCoordinator';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { newQuickJSWASMModuleFromVariant, TestQuickJSWASMModule, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { StandardMaterial } from '../../src/engine/shaderImports';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { createScriptEntityApi } from '../../src/scene/scriptEntityApi';
import { createGridSurfaces, GRID_LIMITS } from '../../src/scene/gridSurface';
import type { FirstPersonController } from '../../src/controller/firstPersonController';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { CreateEntitySpec, PeopleScriptHost, Sandbox, WorldosScriptHost } from '../../src/sandbox/sandboxTypes';

// The chunk is fetched as the client fetches it, never imported outright.
let look: typeof import('../../src/scene/gridLookChunk');
beforeAll(async () => {
  look = await import('../../src/scene/gridLookChunk');
});

/** The engine's numbers for its two shader languages: the older one of WebGL, and WebGPU's. */
const ShaderLanguage = { GLSL: 0, WGSL: 1 } as const;

const floats = (values: ArrayLike<number>): Uint8Array => new Uint8Array(new Float32Array(values).buffer);
const flat = (columns: number, rows: number): Uint8Array => {
  const out = new Float32Array(columns * rows * 3);
  for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) out.set([c, 0, r], (r * columns + c) * 3);
  return new Uint8Array(out.buffer);
};

function world() {
  const scene = new Scene(new NullEngine());
  const camera = new FreeCamera('c', new Vector3(0, 2, -10), scene);
  const reg = createEntityRegistry();
  const api = createScriptEntityApi({ scene, registry: reg, camera, controller: { feetPosition: () => new Vector3() } as unknown as FirstPersonController, worldUrl: 'https://host/world.veml' });
  const warnings: string[] = [];
  const grids = createGridSurfaces((id) => api.entityModel!(id), (m) => warnings.push(m));
  const make = (id: string, columns = 3, rows = 2, color?: object): string | null =>
    grids.create({ columns, rows, ...(color ? { color } : {}) }, flat(columns, rows), undefined, () => api.createEntity({ kind: 'container', parentId: null, id } as unknown as CreateEntitySpec));
  const meshOf = (id: string): Mesh => (api.entityModel!(id)!.root as TransformNode).getChildMeshes(true)[0] as Mesh;
  const materialOf = (id: string): StandardMaterial => meshOf(id).material as StandardMaterial;
  return { scene, api, grids, warnings, make, meshOf, materialOf };
}
const RAMP = { low: 0, high: 10, colors: [{ r: 0, g: 0, b: 1 }, { r: 0, g: 1, b: 0 }, { r: 1, g: 0, b: 0 }], center: { x: 1, y: 0, z: 0.5 }, radius: 4 };

describe('a grid’s second number at every point', () => {
  it('is written whole and exact, and written again in the same points', () => {
    const w = world();
    w.make('g');
    expect(w.grids.bytesOf('g', 'values')).toBe(24);
    expect(w.grids.setValues('g', floats([1, 2, 3, 4, 5, 6]))).toBe(true);
    expect(Array.from(w.meshOf('g').getVerticesData(look.GRID_VALUE)!)).toEqual([1, 2, 3, 4, 5, 6]);
    const update = vi.spyOn(w.meshOf('g'), 'updateVerticesData');
    expect(w.grids.setValues('g', floats([6, 5, 4, 3, 2, 1.5]))).toBe(true);
    expect(update.mock.calls.map((c) => c[0])).toEqual([look.GRID_VALUE]);
    expect(Array.from(w.meshOf('g').getVerticesData(look.GRID_VALUE)!)).toEqual([6, 5, 4, 3, 2, 1.5]);
  });

  it('is refused at the wrong length or with a number that is not finite, and changes nothing', () => {
    const w = world();
    w.make('g');
    w.grids.setValues('g', floats([1, 2, 3, 4, 5, 6]));
    for (const wrong of [floats([1, 2, 3]), floats([1, 2, 3, 4, 5, 6, 7]), floats([1, 2, NaN, 4, 5, 6]), floats([1, 2, Infinity, 4, 5, 6]), new Uint8Array(23), null]) {
      expect(w.grids.setValues('g', wrong)).toBe(false);
    }
    expect(Array.from(w.meshOf('g').getVerticesData(look.GRID_VALUE)!)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(w.grids.setValues('nobody', floats([1, 2, 3, 4, 5, 6]))).toBe(false);
    expect(w.grids.bytesOf('nobody', 'values')).toBeNull();
  });
});

describe('a grid’s ramp', () => {
  it('is a plugin on the grid’s one material, which then supplies the surface’s colour', async () => {
    const w = world();
    w.make('g', 3, 2, { r: 0.5, g: 0.25, b: 0.125 });
    const material = w.materialOf('g');
    expect(material.pluginManager?.getPlugin('GridRamp') ?? null).toBeNull();
    expect(w.grids.setRamp('g', RAMP)).toBe(true);
    await w.grids.settled();
    expect(w.materialOf('g')).toBe(material);
    expect(material.pluginManager?.getPlugin('GridRamp')?.getClassName()).toBe('GridRampPlugin');
    expect(material.disableLighting).toBe(true);
    expect([material.emissiveColor.r, material.emissiveColor.g, material.emissiveColor.b]).toEqual([1, 1, 1]);
    expect(w.grids.rampOf('g')).toEqual({ base: [0.5, 0.25, 0.125], center: [1, 0, 0.5], radius: 4, low: 0, high: 10, opacity: 1, stops: [0, 0, 1, 0, 1, 0, 1, 0, 0], edge: 0, outside: 'clamp', shaded: true });
    // A grid that was given no numbers has them all 0 from then on: the shader is never without them.
    expect(Array.from(w.meshOf('g').getVerticesData(look.GRID_VALUE)!)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('is changed by changing a few numbers: no point is written again and no second plugin is made', async () => {
    const w = world();
    w.make('g');
    w.grids.setValues('g', floats([1, 2, 3, 4, 5, 6]));
    w.grids.setRamp('g', RAMP);
    await w.grids.settled();
    const material = w.materialOf('g');
    const plugin = material.pluginManager!.getPlugin('GridRamp');
    const state = w.grids.rampOf('g');
    const update = vi.spyOn(w.meshOf('g'), 'updateVerticesData');
    for (let i = 0; i < 50; i++) expect(w.grids.setRamp('g', { ...RAMP, low: i, high: i + 5, radius: 4 + i, center: { x: i, y: 1, z: 2 }, opacity: 0.5 })).toBe(true);
    await w.grids.settled();
    expect(update).not.toHaveBeenCalled();
    expect(material.pluginManager!.getPlugin('GridRamp')).toBe(plugin);
    // The same numbers the shader reads, changed in place.
    expect(w.grids.rampOf('g')).toBe(state);
    expect(state).toMatchObject({ center: [49, 1, 2], radius: 53, low: 49, high: 54, opacity: 0.5 });
  });

  it('puts its part on the material once, however often it is set, and fetches the code for it once', async () => {
    const w = world();
    let fetched = 0;
    let attached = 0;
    const grids = createGridSurfaces(
      (id) => w.api.entityModel!(id),
      () => {},
      async () => {
        fetched += 1;
        return { ...look, attachRamp: (material: unknown, ramp: Parameters<typeof look.attachRamp>[1]) => void ((attached += 1), look.attachRamp(material, ramp)) };
      },
    );
    for (const id of ['a', 'b']) grids.create({ columns: 2, rows: 2 }, flat(2, 2), undefined, () => w.api.createEntity({ kind: 'container', parentId: null, id } as unknown as CreateEntitySpec));
    for (let i = 0; i < 20; i++) for (const id of ['a', 'b']) grids.setRamp(id, { ...RAMP, radius: i });
    await grids.settled();
    for (let i = 0; i < 20; i++) grids.setRamp('a', { ...RAMP, radius: 100 + i });
    await grids.settled();
    expect(fetched).toBe(1);
    expect(attached).toBe(2);
  });

  it('is turned off with null, and the grid’s own colour is drawn everywhere again', async () => {
    const w = world();
    w.make('g', 3, 2, { r: 0.5, g: 0.25, b: 0.125 });
    w.grids.setRamp('g', RAMP);
    await w.grids.settled();
    expect(w.grids.setRamp('g', null)).toBe(true);
    expect(w.grids.rampOf('g')).toMatchObject({ opacity: 0, base: [0.5, 0.25, 0.125] });
    expect(look.rampUniforms(w.grids.rampOf('g')!).range[2]).toBe(0);
    // Off before it was ever on asks for nothing.
    w.make('h');
    expect(w.grids.setRamp('h', null)).toBe(true);
    await w.grids.settled();
    expect(w.materialOf('h').pluginManager?.getPlugin('GridRamp') ?? null).toBeNull();
  });

  it('gives the shader the circle, the range and eight colours, the last stop filling the rest', () => {
    const u = look.rampUniforms({ base: [1, 1, 1], center: [1, 2, 3], radius: 7, low: -5, high: 5, opacity: 0.75, stops: [0, 0, 1, 1, 0, 0], edge: 0, outside: 'clamp', shaded: true });
    expect(u.look).toEqual([0, 0, 0, 0]);
    expect(look.rampUniforms({ base: [1, 1, 1], center: [1, 2, 3], radius: 7, low: -5, high: 5, opacity: 1, stops: [0, 0, 1, 1, 0, 0], edge: 2.5, outside: 'none', shaded: false }).look).toEqual([2.5, 1, 1, 0]);
    expect(u.circle).toEqual([1, 2, 3, 7]);
    expect(u.range).toEqual([-5, 5, 0.75, 1]);
    expect(u.stops).toEqual([[0, 0, 1], [1, 0, 0], [1, 0, 0], [1, 0, 0], [1, 0, 0], [1, 0, 0], [1, 0, 0], [1, 0, 0]]);
    const eight = Array.from({ length: 8 }, (_, i) => [i / 8, 0, 0]).flat();
    expect(look.rampUniforms({ base: [1, 1, 1], center: [0, 0, 0], radius: 1, low: 0, high: 1, opacity: 1, stops: eight, edge: 0, outside: 'clamp', shaded: true }).range[3]).toBe(7);
  });

  it('is written for both shader languages, at the same points of the engine’s shader', () => {
    for (const language of [ShaderLanguage.GLSL, ShaderLanguage.WGSL]) {
      const vertex = look.gridRampCode(language, 'vertex')!;
      const fragment = look.gridRampCode(language, 'fragment')!;
      expect(Object.keys(vertex)).toEqual(['CUSTOM_VERTEX_DEFINITIONS', 'CUSTOM_VERTEX_MAIN_END']);
      expect(Object.keys(fragment)).toEqual(['CUSTOM_FRAGMENT_DEFINITIONS', 'CUSTOM_FRAGMENT_UPDATE_DIFFUSE', 'CUSTOM_FRAGMENT_BEFORE_FOG']);
      // Shown as given, the ramp is laid over the finished colour, after shade and shade map have multiplied it.
      expect(fragment.CUSTOM_FRAGMENT_BEFORE_FOG).toContain('color');
      expect(fragment.CUSTOM_FRAGMENT_DEFINITIONS).toContain('gridRampLook');
      for (const code of [...Object.values(vertex), ...Object.values(fragment)]) {
        expect(code.startsWith('#ifdef GRIDRAMP')).toBe(true);
        expect(code.trimEnd().endsWith('#endif')).toBe(true);
      }
      // Two varyings and no more: the number and the point's place.
      expect(vertex.CUSTOM_VERTEX_DEFINITIONS!.match(/varying/g)!.length).toBe(2);
      // The ramp takes the place of the surface's colour, before the point's shade multiplies it.
      expect(fragment.CUSTOM_FRAGMENT_UPDATE_DIFFUSE).toContain('gridRampBase');
      expect(fragment.CUSTOM_FRAGMENT_UPDATE_DIFFUSE).toContain('baseColor');
      for (let i = 0; i < 8; i++) expect(fragment.CUSTOM_FRAGMENT_DEFINITIONS).toContain(`gridRampStop${i}`);
    }
    const wgsl = Object.values(look.gridRampCode(ShaderLanguage.WGSL, 'fragment')!).join('\n');
    expect(wgsl).toContain('uniforms.gridRampCircle');
    expect(wgsl).toContain('fragmentInputs.vGridValue');
    expect(wgsl).not.toMatch(/\bvec[234]\(/);
    const glsl = Object.values(look.gridRampCode(ShaderLanguage.GLSL, 'fragment')!).join('\n');
    expect(glsl).not.toContain('uniforms.');
    expect(glsl).not.toMatch(/vec[234]f/);
    expect(look.gridRampCode(ShaderLanguage.GLSL, 'other')).toBeNull();
  });

  it('takes three options, each a number the shader reads: what lies outside the range, whether shade multiplies it, and a soft edge', async () => {
    const w = world();
    w.make('g');
    expect(w.grids.setRamp('g', { ...RAMP, outside: 'none', shaded: false, edge: 1.5 })).toBe(true);
    await w.grids.settled();
    expect(w.grids.rampOf('g')).toMatchObject({ outside: 'none', shaded: false, edge: 1.5 });
    const update = vi.spyOn(w.meshOf('g'), 'updateVerticesData');
    // Left out again, each is as it was before there were options.
    expect(w.grids.setRamp('g', RAMP)).toBe(true);
    expect(w.grids.rampOf('g')).toMatchObject({ outside: 'clamp', shaded: true, edge: 0 });
    expect(update).not.toHaveBeenCalled();
    const before = JSON.stringify(w.grids.rampOf('g'));
    for (const wrong of [{ outside: 'hide' }, { outside: 1 }, { shaded: 'no' }, { shaded: 0 }, { edge: -1 }, { edge: NaN }, { edge: '2' }]) {
      expect(w.grids.setRamp('g', { ...RAMP, ...wrong }), JSON.stringify(wrong)).toBe(false);
    }
    expect(JSON.stringify(w.grids.rampOf('g'))).toBe(before);
  });

  it('draws by these rules: how much of the ramp a point shows, multiplied by shade and laid over it', () => {
    const ramp = { base: [1, 1, 1] as [number, number, number], center: [0, 0, 0] as [number, number, number], radius: 10, low: 5, high: 15, opacity: 0.5, stops: [0, 0, 1, 1, 0, 0], edge: 0, outside: 'clamp' as const, shaded: true };
    // Today's behaviour: inside the circle all of the ramp's opacity, multiplied by shade; outside none; the end stops past the range.
    expect(look.rampShown(ramp, 10, 9.9)).toEqual({ shaded: 0.5, over: 0 });
    expect(look.rampShown(ramp, 10, 10.1)).toEqual({ shaded: 0, over: 0 });
    expect(look.rampShown(ramp, 0, 1)).toEqual({ shaded: 0.5, over: 0 });
    expect(look.rampShown(ramp, 99, 1)).toEqual({ shaded: 0.5, over: 0 });
    // Outside the range left alone.
    const none = { ...ramp, outside: 'none' as const };
    expect(look.rampShown(none, 4.9, 1)).toEqual({ shaded: 0, over: 0 });
    expect(look.rampShown(none, 15.1, 1)).toEqual({ shaded: 0, over: 0 });
    expect(look.rampShown(none, 5, 1)).toEqual({ shaded: 0.5, over: 0 });
    expect(look.rampShown(none, 15, 1)).toEqual({ shaded: 0.5, over: 0 });
    // Shown as given: none of it multiplied by shade, all of it laid over.
    expect(look.rampShown({ ...ramp, shaded: false }, 10, 1)).toEqual({ shaded: 0, over: 0.5 });
    // A soft edge: full at the edge's inner side, fading evenly to nothing at the circle.
    const soft = { ...ramp, opacity: 1, edge: 4 };
    expect(look.rampShown(soft, 10, 6).shaded).toBe(1);
    expect(look.rampShown(soft, 10, 8).shaded).toBeCloseTo(0.5, 6);
    expect(look.rampShown(soft, 10, 9).shaded).toBeCloseTo(0.25, 6);
    expect(look.rampShown(soft, 10, 10).shaded).toBe(0);
    expect(look.rampShown(soft, 10, 11).shaded).toBe(0);
  });

  it('is refused, with the one before it kept, when it is not a ramp', async () => {
    const w = world();
    w.make('g');
    w.grids.setRamp('g', RAMP);
    await w.grids.settled();
    const before = JSON.stringify(w.grids.rampOf('g'));
    const c = RAMP.colors;
    const wrong: unknown[] = [
      { ...RAMP, low: 5, high: 5 },
      { ...RAMP, low: 6, high: 5 },
      { ...RAMP, low: NaN },
      { ...RAMP, high: Infinity },
      { ...RAMP, colors: [c[0]] },
      { ...RAMP, colors: Array.from({ length: 9 }, () => c[0]) },
      { ...RAMP, colors: [c[0], { r: 1, g: 'x', b: 0 }] },
      { ...RAMP, colors: [c[0], { r: 1, g: NaN, b: 0 }] },
      { ...RAMP, colors: 'red' },
      { ...RAMP, center: { x: 1, y: 2 } },
      { ...RAMP, center: { x: 1, y: NaN, z: 0 } },
      { ...RAMP, radius: -1 },
      { ...RAMP, radius: NaN },
      { ...RAMP, opacity: 'half' },
      { ...RAMP, opacity: NaN },
      'ramp',
      7,
      [],
      {},
    ];
    for (const ramp of wrong) expect(w.grids.setRamp('g', ramp), JSON.stringify(ramp)).toBe(false);
    expect(JSON.stringify(w.grids.rampOf('g'))).toBe(before);
    expect(w.grids.setRamp('nobody', RAMP)).toBe(false);
    // Held to its range where it can be: colours and opacity 0 to 1.
    expect(w.grids.setRamp('g', { ...RAMP, opacity: 7, colors: [{ r: 2, g: -1, b: 0.5 }, c[1]] })).toBe(true);
    expect(w.grids.rampOf('g')).toMatchObject({ opacity: 1, stops: [1, 0, 0.5, 0, 1, 0] });
  });

  it('goes with its grid', async () => {
    const w = world();
    w.make('g');
    w.grids.setRamp('g', RAMP);
    await w.grids.settled();
    expect(w.api.delete('g')).toBe(true);
    expect(w.grids.setRamp('g', RAMP)).toBe(false);
    expect(w.grids.rampOf('g')).toBeNull();
  });
});

describe('a grid’s shade map', () => {
  const gray = (width: number, height: number, v: (i: number) => number): Uint8Array => Uint8Array.from({ length: width * height }, (_, i) => v(i));

  it('is a picture laid once across the grid, its first row along the grid’s first, and multiplied over the surface', async () => {
    const w = world();
    w.make('g', 3, 2);
    expect(w.grids.setShadeMap('g', { width: 4, height: 2 }, gray(4, 2, (i) => i * 10))).toBe(true);
    await w.grids.settled();
    const material = w.materialOf('g');
    const map = material.lightmapTexture!;
    expect(map.getSize()).toEqual({ width: 4, height: 2 });
    expect(material.useLightmapAsShadowmap).toBe(true);
    expect(material.disableLighting).toBe(true);
    // Each point of the grid has its place in the picture: 0 to 1 across the columns and down the rows.
    expect(Array.from(w.meshOf('g').getVerticesData('uv')!)).toEqual([0, 0, 0.5, 0, 1, 0, 0, 1, 0.5, 1, 1, 1]);
    // One number a pixel is drawn as a grey: the same in red, green and blue.
    expect(Array.from(w.grids.shadeMapOf('g')!.rgba.slice(0, 12))).toEqual([0, 0, 0, 255, 10, 10, 10, 255, 20, 20, 20, 255]);
  });

  it('takes four numbers a pixel as a colour, and is written again in place at the same size', async () => {
    const w = world();
    w.make('g');
    const rgba = Uint8Array.from({ length: 2 * 2 * 4 }, (_, i) => i);
    expect(w.grids.setShadeMap('g', { width: 2, height: 2 }, rgba)).toBe(true);
    await w.grids.settled();
    const map = w.materialOf('g').lightmapTexture!;
    expect(Array.from(w.grids.shadeMapOf('g')!.rgba)).toEqual(Array.from(rgba));
    const update = vi.spyOn(map as unknown as { update(data: Uint8Array): void }, 'update');
    expect(w.grids.setShadeMap('g', { width: 2, height: 2 }, gray(2, 2, () => 200))).toBe(true);
    await w.grids.settled();
    expect(w.materialOf('g').lightmapTexture).toBe(map);
    expect(update).toHaveBeenCalledTimes(1);
    expect(Array.from(update.mock.calls[0]![0].slice(0, 4))).toEqual([200, 200, 200, 255]);
    // Another size is another picture, and the old one is let go.
    const textures = w.scene.textures.length;
    expect(w.grids.setShadeMap('g', { width: 4, height: 4 }, gray(4, 4, () => 1))).toBe(true);
    await w.grids.settled();
    expect(w.materialOf('g').lightmapTexture).not.toBe(map);
    expect(w.scene.textures.length).toBe(textures);
  });

  it('is taken away with null, and goes with its grid', async () => {
    const w = world();
    w.make('g');
    w.make('h');
    for (const id of ['g', 'h']) w.grids.setShadeMap(id, { width: 2, height: 2 }, gray(2, 2, () => 9));
    await w.grids.settled();
    const textures = w.scene.textures.length;
    expect(w.grids.setShadeMap('g', null, null)).toBe(true);
    await w.grids.settled();
    expect(w.materialOf('g').lightmapTexture).toBeNull();
    expect(w.grids.shadeMapOf('g')).toBeNull();
    expect(w.scene.textures.length).toBe(textures - 1);
    w.api.delete('h');
    expect(w.scene.textures.length).toBe(textures - 2);
  });

  it('is refused at a size out of bounds or with the wrong number of bytes, and changes nothing', async () => {
    const w = world();
    w.make('g');
    w.grids.setShadeMap('g', { width: 2, height: 2 }, gray(2, 2, () => 7));
    await w.grids.settled();
    const map = w.materialOf('g').lightmapTexture;
    const most = GRID_LIMITS.mapSide;
    expect(most).toBe(2048);
    const wrong: Array<[unknown, Uint8Array | null]> = [
      [{ width: 2, height: 2 }, new Uint8Array(3)],
      [{ width: 2, height: 2 }, new Uint8Array(5)],
      [{ width: 2, height: 2 }, new Uint8Array(8)],
      [{ width: 2, height: 2 }, new Uint8Array(17)],
      [{ width: 2, height: 2 }, null],
      [{ width: 0, height: 2 }, new Uint8Array(0)],
      [{ width: 2.5, height: 2 }, new Uint8Array(5)],
      [{ width: most + 1, height: 1 }, new Uint8Array(most + 1)],
      [{ width: 1, height: most + 1 }, new Uint8Array(most + 1)],
      [{ width: '2', height: 2 }, new Uint8Array(4)],
      [{ width: 2 }, new Uint8Array(4)],
      ['map', new Uint8Array(4)],
    ];
    for (const [spec, pixels] of wrong) expect(w.grids.setShadeMap('g', spec, pixels), JSON.stringify(spec)).toBe(false);
    await w.grids.settled();
    expect(w.materialOf('g').lightmapTexture).toBe(map);
    expect(Array.from(w.grids.shadeMapOf('g')!.rgba.slice(0, 4))).toEqual([7, 7, 7, 255]);
    expect(w.grids.setShadeMap('nobody', { width: 2, height: 2 }, new Uint8Array(4))).toBe(false);
    expect(w.grids.setShadeMap('g', { width: most, height: 1 }, new Uint8Array(most))).toBe(true);
  });

  it('holds a world to a total of pixels across its shade maps, and gives a replaced or deleted one’s back', async () => {
    const w = world();
    const side = 2048;
    const fit = Math.floor(GRID_LIMITS.worldMapPixels / (side * side));
    expect(fit).toBeGreaterThanOrEqual(1);
    const big = new Uint8Array(side * side);
    for (let i = 0; i < fit; i++) {
      w.make(`g${i}`);
      expect(w.grids.setShadeMap(`g${i}`, { width: side, height: side }, big)).toBe(true);
    }
    w.make('over');
    expect(w.grids.setShadeMap('over', { width: side, height: side }, big)).toBe(false);
    expect(w.warnings.at(-1)).toContain(String(GRID_LIMITS.worldMapPixels));
    // The same grid's map again is the same pixels, not more.
    expect(w.grids.setShadeMap('g0', { width: side, height: side }, big)).toBe(true);
    expect(w.grids.setShadeMap('g0', { width: 2, height: 2 }, new Uint8Array(4))).toBe(true);
    expect(w.grids.setShadeMap('over', { width: side, height: side - 2 }, new Uint8Array(side * (side - 2)))).toBe(true);
    w.api.delete('over');
    w.make('after');
    expect(w.grids.setShadeMap('after', { width: side, height: side - 2 }, new Uint8Array(side * (side - 2)))).toBe(true);
  });
});

describe('a grid’s detail', () => {
  /** A picture as the scene hands one over, which says when it is let go. */
  function pictures() {
    const asked: string[] = [];
    const made: Array<{ file: string; disposed: boolean; ready: boolean; loaded: Array<() => void> }> = [];
    const image = (file: string) => {
      asked.push(file);
      if (file === 'missing.png') return null;
      const picture = { file, disposed: false, ready: true, loaded: [] as Array<() => void> };
      made.push(picture);
      return {
        isReady: () => picture.ready,
        onLoadObservable: { addOnce: (fn: () => void) => void picture.loaded.push(fn) },
        dispose: () => void (picture.disposed = true),
      };
    };
    return { asked, made, image };
  }
  function detailed() {
    const w = world();
    const p = pictures();
    // The code that draws a detail, with a count of how often it is put on a material.
    const put = { times: 0 };
    const load = async () => ({ ...look, attachDetail: (...args: Parameters<typeof look.attachDetail>) => (put.times++, look.attachDetail(...args)) });
    const grids = createGridSurfaces((id) => w.api.entityModel!(id), (m) => w.warnings.push(m), load, p.image as never);
    grids.create({ columns: 2, rows: 2 }, flat(2, 2), undefined, () => w.api.createEntity({ kind: 'container', parentId: null, id: 'g' } as unknown as CreateEntitySpec));
    return { ...w, grids, ...p, put };
  }
  const DETAIL = { image: 'stones.png', tile: 4 };

  it('is a picture named as a script names any image, repeated every tile across the entity’s own x and z', async () => {
    const w = detailed();
    expect(w.grids.setDetail('g', DETAIL)).toBe(true);
    await w.grids.settled();
    expect(w.asked).toEqual(['stones.png']);
    expect(w.materialOf('g').pluginManager?.getPlugin('GridDetail')?.getClassName()).toBe('GridDetailPlugin');
    expect(w.grids.detailOf('g')).toMatchObject({ image: 'stones.png', tile: 4, strength: 1, offset: [0, 0, 0] });
    // One repeat a tile, counted from the entity's own origin, at full strength.
    expect(look.detailUniforms(w.grids.detailOf('g')!)).toEqual([0.25, 0, 0, 1]);
    // The rule the shader follows: a point's place in the picture is its x and z over the tile.
    expect(look.detailAt(w.grids.detailOf('g')!, [6, 99, 10])).toEqual([1.5, 2.5]);
  });

  it('stays where it is on the ground when the script says where the entity has moved to', async () => {
    const w = detailed();
    w.grids.setDetail('g', { ...DETAIL, offset: { x: 1_737_401, y: 5, z: -3 } });
    await w.grids.settled();
    // Only what is left over after whole tiles reaches the shader, worked out before the numbers are cut short.
    const u = look.detailUniforms(w.grids.detailOf('g')!);
    expect(u[1]).toBeCloseTo(0.25, 9);
    expect(u[2]).toBeCloseTo(0.25, 9);
    // A point of the ground keeps its place in the picture when the entity moves and its points are rewritten to match.
    const frac = (v: number): number => v - Math.floor(v);
    const before = look.detailAt(w.grids.detailOf('g')!, [10, 0, 10]).map(frac);
    w.grids.setDetail('g', { ...DETAIL, offset: { x: 1_737_401 + 7, y: 5, z: -3 - 2 } });
    const after = look.detailAt(w.grids.detailOf('g')!, [10 - 7, 0, 10 + 2]).map(frac);
    expect(after[0]).toBeCloseTo(before[0]!, 6);
    expect(after[1]).toBeCloseTo(before[1]!, 6);
  });

  it('is moved, resized and weakened by numbers alone: the picture is asked for once and no point is written', async () => {
    const w = detailed();
    w.grids.setDetail('g', DETAIL);
    await w.grids.settled();
    const plugin = w.materialOf('g').pluginManager!.getPlugin('GridDetail');
    const update = vi.spyOn(w.meshOf('g'), 'updateVerticesData');
    for (let i = 0; i < 50; i++) expect(w.grids.setDetail('g', { ...DETAIL, tile: 2 + i, strength: 0.5, offset: { x: i, y: 0, z: i } })).toBe(true);
    await w.grids.settled();
    expect(w.asked).toEqual(['stones.png']);
    expect(update).not.toHaveBeenCalled();
    expect(w.materialOf('g').pluginManager!.getPlugin('GridDetail')).toBe(plugin);
    expect(w.put.times).toBe(1);
    expect(w.grids.detailOf('g')).toMatchObject({ tile: 51, strength: 0.5, offset: [49, 0, 49] });
    expect(w.made[0]!.disposed).toBe(false);
  });

  it('lets the old picture go for a new one, and for none', async () => {
    const w = detailed();
    w.grids.setDetail('g', DETAIL);
    w.grids.setDetail('g', { ...DETAIL, image: 'gravel.png' });
    await w.grids.settled();
    expect(w.asked).toEqual(['stones.png', 'gravel.png']);
    expect(w.made.map((m) => m.disposed)).toEqual([true, false]);
    expect(w.grids.setDetail('g', null)).toBe(true);
    expect(w.made[1]!.disposed).toBe(true);
    expect(w.grids.detailOf('g')).toBeNull();
    expect(look.detailUniforms(null)).toEqual([0, 0, 0, 0]);
    // And with its grid.
    w.grids.setDetail('g', DETAIL);
    w.api.delete('g');
    expect(w.made[2]!.disposed).toBe(true);
  });

  it('multiplies about a middle grey: a grey of a half leaves the surface as it is, and strength 0 leaves all of it', () => {
    expect(look.detailTimes(0.5, 1)).toBe(1);
    expect(look.detailTimes(1, 1)).toBe(2);
    expect(look.detailTimes(0, 1)).toBe(0);
    expect(look.detailTimes(0.75, 1)).toBe(1.5);
    expect(look.detailTimes(0, 0)).toBe(1);
    expect(look.detailTimes(1, 0.5)).toBe(1.5);
  });

  it('is written for both shader languages, with one varying and one picture', () => {
    for (const language of [ShaderLanguage.GLSL, ShaderLanguage.WGSL]) {
      const vertex = look.gridDetailCode(language, 'vertex')!;
      const fragment = look.gridDetailCode(language, 'fragment')!;
      expect(Object.keys(vertex)).toEqual(['CUSTOM_VERTEX_DEFINITIONS', 'CUSTOM_VERTEX_MAIN_END']);
      expect(Object.keys(fragment)).toEqual(['CUSTOM_FRAGMENT_DEFINITIONS', 'CUSTOM_FRAGMENT_UPDATE_DIFFUSE']);
      for (const code of [...Object.values(vertex), ...Object.values(fragment)]) expect(code.startsWith('#ifdef GRIDDETAIL')).toBe(true);
      expect(vertex.CUSTOM_VERTEX_DEFINITIONS!.match(/varying/g)!.length).toBe(1);
      expect(fragment.CUSTOM_FRAGMENT_UPDATE_DIFFUSE).toContain('baseColor');
      expect(Object.values(fragment).join('\n')).toContain('gridDetailSampler');
    }
    const wgsl = [...Object.values(look.gridDetailCode(ShaderLanguage.WGSL, 'vertex')!), ...Object.values(look.gridDetailCode(ShaderLanguage.WGSL, 'fragment')!)].join('\n');
    expect(wgsl).toContain('2.0 * textureSample(gridDetailSampler, gridDetailSamplerSampler');
    expect(wgsl).toContain('uniforms.gridDetailLook');
    expect(wgsl).toContain('vertexInputs.position');
    expect(wgsl).not.toMatch(/\bvec[234]\(|texture2D/);
    const glsl = [...Object.values(look.gridDetailCode(ShaderLanguage.GLSL, 'vertex')!), ...Object.values(look.gridDetailCode(ShaderLanguage.GLSL, 'fragment')!)].join('\n');
    expect(glsl).toContain('2.0 * texture2D(gridDetailSampler');
    // Down the picture is less in the engine's count of its rows, in both.
    expect(glsl).toContain('* vec2(1.0, -1.0)');
    expect(wgsl).toContain('* vec2f(1.0, -1.0)');
    expect(glsl).not.toMatch(/uniforms\.|vec[234]f|textureSample/);
  });

  it('is refused, with the detail it had kept, when it is not one', async () => {
    const w = detailed();
    w.grids.setDetail('g', DETAIL);
    await w.grids.settled();
    const before = JSON.stringify(w.grids.detailOf('g'));
    const wrong: unknown[] = [
      { ...DETAIL, tile: 0 },
      { ...DETAIL, tile: -1 },
      { ...DETAIL, tile: NaN },
      { ...DETAIL, tile: '4' },
      { tile: 4 },
      { ...DETAIL, image: '' },
      { ...DETAIL, image: 7 },
      { ...DETAIL, image: 'x'.repeat(2049) },
      { ...DETAIL, strength: 'full' },
      { ...DETAIL, strength: NaN },
      { ...DETAIL, offset: { x: 1, y: NaN, z: 0 } },
      { ...DETAIL, offset: 'here' },
      'stones.png',
      [],
      7,
    ];
    for (const detail of wrong) expect(w.grids.setDetail('g', detail), JSON.stringify(detail)).toBe(false);
    expect(JSON.stringify(w.grids.detailOf('g'))).toBe(before);
    expect(w.asked).toEqual(['stones.png']);
    expect(w.grids.setDetail('nobody', DETAIL)).toBe(false);
    // A picture the scene will not hand over is no detail, and the one it had stays.
    expect(w.grids.setDetail('g', { ...DETAIL, image: 'missing.png' })).toBe(false);
    expect(w.grids.detailOf('g')).toMatchObject({ image: 'stones.png' });
    expect(w.made[0]!.disposed).toBe(false);
    // Strength is held to 0 to 1.
    expect(w.grids.setDetail('g', { ...DETAIL, strength: 7 })).toBe(true);
    expect(w.grids.detailOf('g')).toMatchObject({ strength: 1 });
  });

  it('shows nothing until its picture has arrived, and the surface is drawn meanwhile', async () => {
    const w = detailed();
    w.grids.setDetail('g', DETAIL);
    w.made[0]!.ready = false;
    await w.grids.settled();
    expect(look.detailShown(w.grids.detailOf('g'))).toBe(false);
    // The shader is told when it arrives: it is made again, with the picture in it.
    const told = vi.spyOn(w.materialOf('g').pluginManager!.getPlugin('GridDetail')!, 'markAllDefinesAsDirty');
    w.made[0]!.ready = true;
    for (const fn of w.made[0]!.loaded) fn();
    expect(told).toHaveBeenCalledTimes(1);
    expect(look.detailShown(w.grids.detailOf('g'))).toBe(true);
    expect(look.detailShown(null)).toBe(false);
  });
});

describe('the scene hands over a picture a script names', () => {
  it('as a texture loaded under the world’s rules, leaving nothing else in the scene', () => {
    const w = world();
    const meshes = w.scene.meshes.length;
    const materials = w.scene.materials.filter((m) => m !== w.scene.defaultMaterial).length;
    const picture = w.api.imageTexture!('pictures/stones.png') as { getClassName(): string; dispose(): void } | null;
    expect(picture?.getClassName()).toBe('Texture');
    expect(w.scene.meshes.length).toBe(meshes);
    expect(w.scene.materials.filter((m) => m !== w.scene.defaultMaterial).length).toBe(materials);
    expect(w.api.imageTexture!('')).toBeNull();
    picture!.dispose();
  });
});

describe('from a script', () => {
  let baseModule: QuickJSWASMModule;
  beforeAll(async () => {
    baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
  });
  interface Asked {
    plugin: string;
    name: string;
    bytes: number;
    stop: AbortSignal | undefined;
    answer: (bytes: Uint8Array | null) => void;
  }
  async function scripted(body: (w: { value: (code: string) => unknown; asked: Asked[]; mesh: () => Mesh; material: () => StandardMaterial; turn: () => Promise<void> }) => Promise<void>): Promise<void> {
    const scene = new Scene(new NullEngine());
    const camera = new FreeCamera('c', new Vector3(0, 2, -10), scene);
    const api = createScriptEntityApi({ scene, registry: createEntityRegistry(), camera, controller: { feetPosition: () => new Vector3() } as unknown as FirstPersonController, worldUrl: 'https://host/world.veml' });
    const asked: Asked[] = [];
    const host: WorldosScriptHost = {
      request: async () => null,
      subscribe: () => null,
      unsubscribe: () => false,
      data: (plugin, name, bytes, stop) => new Promise<Uint8Array | null>((resolve) => void asked.push({ plugin, name, bytes, stop, answer: resolve })),
    };
    const people = { hintsGet: (key: string) => (key === 'placements.src' ? 'https://worlds.example/p.json' : null), worldos: () => host } as unknown as PeopleScriptHost;
    const sandbox: Sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), { entityApi: api, peopleHost: people });
    const mesh = (): Mesh => (api.entityModel!('g')!.root as TransformNode).getChildMeshes(true)[0] as Mesh;
    const value = (code: string): unknown => {
      const r = sandbox.evaluate(code);
      expect(r.ok, `${code}: ${JSON.stringify(r)}`).toBe(true);
      return (r as { value: unknown }).value;
    };
    const turn = async (): Promise<void> => {
      for (let i = 0; i < 4; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        sandbox.tick(16);
      }
    };
    try {
      value(`var g = MeshEntity.CreateGrid(null, { columns: 2, rows: 2, positions: new Float32Array(12) }, new Vector3(0, 0, 0), Quaternion.identity, 'g');
             var box = ContainerEntity.Create(null, new Vector3(0, 0, 0), Quaternion.identity, null, false, null, 'box');
             var results = {};
             function later(key, promise) { results[key] = 'waiting'; promise.then(function (ok) { results[key] = ok; }, function () { results[key] = 'rejected'; }); }
             0`);
      await body({ value, asked, mesh, material: () => mesh().material as StandardMaterial, turn });
    } finally {
      sandbox.dispose();
    }
  }

  it('SetGridValues writes the array’s own numbers, and refuses what is not a Float32Array of that length', async () => {
    await scripted(async (w) => {
      expect(w.value('g.SetGridValues(new Float32Array([1, 2, 3, 4.5]))')).toBe(true);
      expect(Array.from(w.mesh().getVerticesData('gridValue')!)).toEqual([1, 2, 3, 4.5]);
      for (const wrong of ['new Float32Array(3)', '[1, 2, 3, 4]', 'new Float64Array(4)', 'null', 'undefined']) expect(w.value(`g.SetGridValues(${wrong})`), wrong).toBe(false);
      expect(w.value('box.SetGridValues(new Float32Array(4))')).toBe(false);
      expect(Array.from(w.mesh().getVerticesData('gridValue')!)).toEqual([1, 2, 3, 4.5]);
    });
  });

  it('SetGridValuesFrom asks the store for one number a point, and the last call wins against values the script writes', async () => {
    await scripted(async (w) => {
      w.value(`later('a', g.SetGridValuesFrom('terrain', 'near-slope')); 0`);
      expect(w.asked.map((a) => [a.plugin, a.name, a.bytes])).toEqual([['terrain', 'near-slope', 16]]);
      w.asked[0]!.answer(floats([9, 8, 7, 6]));
      await w.turn();
      expect(w.value('results.a')).toBe(true);
      expect(Array.from(w.mesh().getVerticesData('gridValue')!)).toEqual([9, 8, 7, 6]);
      // A fill still being read is overtaken by values of the script's own, and by nothing else.
      w.value(`later('b', g.SetGridValuesFrom('terrain', 'near-slope')); g.SetGridShade(new Float32Array(4)); 0`);
      expect(w.asked[1]!.stop?.aborted).toBe(false);
      w.value('g.SetGridValues(new Float32Array([1, 1, 1, 1])); 0');
      expect(w.asked[1]!.stop?.aborted).toBe(true);
      w.asked[1]!.answer(floats([5, 5, 5, 5]));
      await w.turn();
      expect(w.value('results.b')).toBe(false);
      expect(Array.from(w.mesh().getVerticesData('gridValue')!)).toEqual([1, 1, 1, 1]);
      w.value(`later('c', g.SetGridValuesFrom('terrain', 'near-slope')); 0`);
      w.asked[2]!.answer(floats([5, 5, 5]));
      await w.turn();
      expect(w.value('results.c')).toBe(false);
    });
  });

  it('a grid is not drawn as copies: SetCopies answers false, and SetCopiesFrom asks the store nothing', async () => {
    await scripted(async (w) => {
      expect(w.value('g.SetCopies(new Float32Array([1,0,0, 0,0,0,1, 1, 1,1,1]))')).toBe(false);
      expect(w.value('g.SetCopies(null)')).toBe(false);
      w.value(`later('c', g.SetCopiesFrom('terrain', 'rocks', 1)); 0`);
      await w.turn();
      expect(w.asked).toEqual([]);
      expect(w.value('results.c')).toBe(false);
      expect(w.mesh().thinInstanceCount ?? 0).toBe(0);
    });
  });

  it('SetGridDetail takes an image’s address, a tile and an offset; null takes it away', async () => {
    await scripted(async (w) => {
      expect(w.value(`g.SetGridDetail({ image: 'pictures/stones.png', tile: 2, strength: 0.5, offset: new Vector3(10, 0, 20) })`)).toBe(true);
      await w.turn();
      const part = w.material().pluginManager?.getPlugin('GridDetail') as unknown as { getClassName(): string; detail(): unknown };
      expect(part.getClassName()).toBe('GridDetailPlugin');
      expect(part.detail()).toMatchObject({ image: 'pictures/stones.png', tile: 2, strength: 0.5, offset: [10, 0, 20] });
      expect(w.value(`g.SetGridDetail({ image: 'pictures/stones.png', tile: 0 })`)).toBe(false);
      expect(w.value(`g.SetGridDetail({ tile: 2 })`)).toBe(false);
      expect(w.value('g.SetGridDetail("stones")')).toBe(false);
      expect(w.value('g.SetGridDetail()')).toBe(false);
      expect(w.value('box.SetGridDetail(null)')).toBe(false);
      expect(w.value('g.SetGridDetail(null)')).toBe(true);
    });
  });

  it('SetGridRamp takes colours and a centre as the interface’s own values, and null turns it off', async () => {
    await scripted(async (w) => {
      expect(w.value(`g.SetGridRamp({ low: 5, high: 25, colors: [new Color(0, 0, 1, 1), new Color(1, 0, 0, 1)], center: new Vector3(1, 2, 3), radius: 50, opacity: 0.5 })`)).toBe(true);
      await w.turn();
      expect(w.material().pluginManager?.getPlugin('GridRamp')?.getClassName()).toBe('GridRampPlugin');
      expect(w.value(`g.SetGridRamp({ low: 5, high: 25, colors: [new Color(0, 0, 1, 1)], center: new Vector3(1, 2, 3), radius: 50 })`)).toBe(false);
      const ramp = 'low: 5, high: 25, colors: [new Color(0, 0, 1, 1), new Color(1, 0, 0, 1)], center: new Vector3(1, 2, 3), radius: 50';
      expect(w.value(`g.SetGridRamp({ ${ramp}, outside: 'none', shaded: false, edge: 3 })`)).toBe(true);
      expect(w.value(`g.SetGridRamp({ ${ramp}, outside: 'other' })`)).toBe(false);
      expect(w.value(`g.SetGridRamp({ ${ramp}, shaded: 1 })`)).toBe(false);
      expect(w.value(`g.SetGridRamp({ ${ramp}, edge: -2 })`)).toBe(false);
      expect(w.value('g.SetGridRamp("blue")')).toBe(false);
      expect(w.value('g.SetGridRamp()')).toBe(false);
      expect(w.value('box.SetGridRamp(null)')).toBe(false);
      expect(w.value('g.SetGridRamp(null)')).toBe(true);
    });
  });

  it('SetGridShadeMap takes a Uint8Array of one or four numbers a pixel, and SetGridShadeMapFrom one a pixel from the store', async () => {
    await scripted(async (w) => {
      expect(w.value('g.SetGridShadeMap({ width: 2, height: 2, pixels: new Uint8Array([0, 85, 170, 255]) })')).toBe(true);
      await w.turn();
      expect(w.material().lightmapTexture!.getSize()).toEqual({ width: 2, height: 2 });
      expect(w.value('g.SetGridShadeMap({ width: 2, height: 2, pixels: new Uint8Array(new ArrayBuffer(32), 8, 16) })')).toBe(true);
      for (const wrong of ['{ width: 2, height: 2, pixels: new Uint8Array(5) }', '{ width: 2, height: 2, pixels: [0, 1, 2, 3] }', '{ width: 2, height: 2, pixels: new Float32Array(4) }', '{ width: 2, height: 2 }', '"map"', 'undefined']) {
        expect(w.value(`g.SetGridShadeMap(${wrong})`), wrong).toBe(false);
      }
      w.value(`later('m', g.SetGridShadeMapFrom('terrain', 'rock-shadows', 4, 2)); later('bad', g.SetGridShadeMapFrom('terrain', 'rock-shadows', 0, 2)); later('big', g.SetGridShadeMapFrom('terrain', 'rock-shadows', 4096, 2)); 0`);
      expect(w.asked.map((a) => [a.plugin, a.name, a.bytes])).toEqual([['terrain', 'rock-shadows', 8]]);
      w.asked[0]!.answer(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]));
      await w.turn();
      expect([w.value('results.m'), w.value('results.bad'), w.value('results.big')]).toEqual([true, false, false]);
      expect(w.material().lightmapTexture!.getSize()).toEqual({ width: 4, height: 2 });
      // Four bytes a pixel from the store when the script says so; any other number of channels is no map.
      w.value(`later('rgba', g.SetGridShadeMapFrom('terrain', 'hue', 2, 2, 4)); later('three', g.SetGridShadeMapFrom('terrain', 'hue', 2, 2, 3)); 0`);
      expect(w.asked.slice(1).map((a) => [a.name, a.bytes])).toEqual([['hue', 16]]);
      w.asked[1]!.answer(Uint8Array.from({ length: 16 }, (_, i) => i * 10));
      await w.turn();
      expect([w.value('results.rgba'), w.value('results.three')]).toEqual([true, false]);
      expect(w.material().lightmapTexture!.getSize()).toEqual({ width: 2, height: 2 });
      w.value(`later('one', g.SetGridShadeMapFrom('terrain', 'grey', 2, 2, 1)); 0`);
      expect(w.asked.slice(2).map((a) => [a.name, a.bytes])).toEqual([['grey', 4]]);
      w.asked[2]!.answer(Uint8Array.from([1, 2, 3, 4]));
      await w.turn();
      expect(w.value('results.one')).toBe(true);
      expect(w.value('g.SetGridShadeMap(null)')).toBe(true);
      await w.turn();
      expect(w.material().lightmapTexture).toBeNull();
    });
  });
});
