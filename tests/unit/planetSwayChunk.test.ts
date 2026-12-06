// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The sway, a material plugin on a planet's leaves and plants: written for
 * both languages, each calling the one sway function in its vertices on the
 * world position, with every input and the reference's numbers; on the
 * materials named `leaves` and `plants` (those there now and those that come
 * later), never on the ground or the water; a plant's foot told from its top
 * by the weight its chunk carries in its second set of coordinates. The chunk
 * is code-split, so it is imported here as the planet view imports it.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { SWAY_CONSTANTS, type SwayState } from '../../src/scene/planet/sway';

const state: SwayState = { origin: [0, 0, 0], wind: [1, 0, 0], side: [0, 0, 1], strength: 1, phase: [0.1, 0.2, 0.3, 0.4], gust: [0.5, 0.6] };

type Plugin = {
  isEnabled: boolean;
  getCustomCode(t: string, l?: number): Record<string, string> | null;
  getAttributes(a: string[], s: Scene, m: Mesh): void;
  prepareDefines(d: Record<string, boolean>, s: Scene, m: Mesh): void;
};

describe('the sway', () => {
  it('is written for both languages, each calling the sway function on the world position in its vertices, with every input and the reference’s numbers', async () => {
    const { selectSwayCode, SWAY_UNIFORMS } = await import('../../src/scene/planet/swayChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const code = selectSwayCode(kind);
      for (const u of SWAY_UNIFORMS) expect(code.uniforms + code.definitions, `${kind} ${u}`).toContain(u);
      for (const c of SWAY_CONSTANTS) expect(code.definitions, `${kind} ${c}`).toContain(c);
      expect(code.definitions, kind).toContain('swayOffset(');
      expect(code.vertex, kind).toMatch(/worldPos[^\n]*swayOffset\(worldPos\.xyz/);
      // A plant's weight comes from its second coordinates; leaves sway whole.
      expect(code.vertex, kind).toContain('SWAYWEIGHT');
      expect(code.vertex, kind).toContain('uv2');
    }
    expect(selectSwayCode('webgpu').definitions).toMatch(/fn swayOffset/);
    expect(selectSwayCode('webgl2').definitions).not.toMatch(/fn /);
  });

  it('goes on the leaves and the plants, not the ground or the water, those to come as well from the next frame, and stops with the sway', async () => {
    const { createSwayOn } = await import('../../src/scene/planet/swayChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const leaves = new StandardMaterial('leaves', scene);
    const ground = new StandardMaterial('ground', scene);
    const water = new StandardMaterial('water', scene);
    const sway = createSwayOn(scene, {});
    const plugin = (m: StandardMaterial) => m.pluginManager?.getPlugin<Plugin>('Sway') ?? null;
    expect(plugin(leaves)?.isEnabled).toBe(true);
    expect(plugin(ground)).toBeNull();
    expect(plugin(water)).toBeNull();
    const plants = new StandardMaterial('plants', scene);
    sway.update(state);
    expect(plugin(plants)?.isEnabled).toBe(true);
    sway.dispose();
    expect(plugin(leaves)?.isEnabled).toBe(false);
    expect(plugin(plants)?.isEnabled).toBe(false);
    engine.dispose();
  });

  it('sways the shadows with the plants: a swaying material draws its own moved vertices into the shadow map, and gives that back with the sway', async () => {
    const { createSwayOn } = await import('../../src/scene/planet/swayChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const leaves = new StandardMaterial('leaves', scene);
    const ground = new StandardMaterial('ground', scene);
    // A material whose world already draws its own shadow keeps it.
    const theirs = new StandardMaterial('plants', scene);
    const own = { standalone: false } as unknown as NonNullable<StandardMaterial['shadowDepthWrapper']>;
    theirs.shadowDepthWrapper = own;
    const sway = createSwayOn(scene, {});
    const plants = new StandardMaterial('plants', scene);
    sway.update(state);
    // Each wraps the material itself, its sway and all, not a stand-in.
    expect(leaves.shadowDepthWrapper?.baseMaterial).toBe(leaves);
    expect(plants.shadowDepthWrapper?.baseMaterial).toBe(plants);
    expect(leaves.shadowDepthWrapper?.standalone).toBe(false);
    expect(ground.shadowDepthWrapper ?? null).toBeNull();
    expect(theirs.shadowDepthWrapper).toBe(own);
    sway.dispose();
    expect(leaves.shadowDepthWrapper ?? null).toBeNull();
    expect(plants.shadowDepthWrapper ?? null).toBeNull();
    expect(theirs.shadowDepthWrapper).toBe(own);
    engine.dispose();
  });

  it('draws the shadows of every chunk’s plants drawn with the same shader with one shadow shader, so a chunk that arrives compiles none', async () => {
    const { createSwayOn } = await import('../../src/scene/planet/swayChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    // Two chunks' leaves and a chunk's plants: separate materials, as each chunk loads its own.
    const a = new StandardMaterial('leaves', scene);
    const b = new StandardMaterial('leaves', scene);
    const c = new StandardMaterial('plants', scene);
    const sway = createSwayOn(scene, {});
    sway.update(state);
    type Inside = {
      _subMeshToEffect: Map<unknown, [object, number]>;
      _subMeshToDepthWrapper: { set(s: unknown, g: unknown, p: { token: string }): void; get(s: unknown, g: unknown): { token: string } | undefined };
    };
    const inside = (m: StandardMaterial) => m.shadowDepthWrapper as unknown as Inside;
    // The material's own effects, as the engine shares them: the leaves' one, the plants' another.
    const leavesEffect = {}, plantsEffect = {};
    const generator = {};
    const tokenFor = (m: StandardMaterial, effect: object) => {
      const subMesh = {};
      inside(m)._subMeshToEffect.set(subMesh, [effect, 0]);
      inside(m)._subMeshToDepthWrapper.set(subMesh, generator, { token: `random-${Math.random()}` });
      return inside(m)._subMeshToDepthWrapper.get(subMesh, generator)!.token;
    };
    const ta = tokenFor(a, leavesEffect);
    const tb = tokenFor(b, leavesEffect);
    const tc = tokenFor(c, plantsEffect);
    expect(ta).toBe(tb);
    expect(ta).not.toBe(tc);
    expect(ta).not.toMatch(/^random-/);
    sway.dispose();
    engine.dispose();
  });

  it('relies on Babylon naming a shadow shader by a token it sets before compiling (an upgrade that changes this fails here)', async () => {
    // Read as text: Babylon's material code is imported only through the registered chunks (the shader-imports check).
    const file = readFileSync(createRequire(import.meta.url).resolve('@babylonjs/core/Materials/shadowDepthWrapper.js'), 'utf8');
    expect(file).toContain('this._subMeshToEffect = new Map();');
    expect(file).toContain('this._subMeshToDepthWrapper = new MapMap();');
    const src = file.slice(file.indexOf('    _makeEffect('));
    const made = src.indexOf('token:');
    const stored = src.indexOf('_subMeshToDepthWrapper.set(');
    const named = src.indexOf('vertexToken: params.token');
    expect(made).toBeGreaterThan(-1);
    expect(stored).toBeGreaterThan(made);
    expect(named).toBeGreaterThan(stored);
  });

  it('tells the shadow map, on WebGPU, where the WGSL vertex keeps its world normal; on WebGL the names are the shadow code’s own', async () => {
    // Babylon's WGSL lit materials keep the normal in vertexOutputs; the shadow code's normal bias names a bare vNormalW, which WGSL cannot resolve.
    const { createSwayOn } = await import('../../src/scene/planet/swayChunk');
    const remapped = (engineKind: string) => {
      const engine = new NullEngine();
      const scene = new Scene(engine);
      const leaves = new StandardMaterial('leaves', scene);
      const sway = createSwayOn(scene, { engineKind });
      const names = (leaves.shadowDepthWrapper as unknown as { _options?: { remappedVariables?: string[] } } | null)?._options?.remappedVariables;
      sway.dispose();
      engine.dispose();
      return names;
    };
    expect(remapped('webgpu')).toEqual(['worldPos', 'worldPos', 'vNormalW', 'vertexOutputs.vNormalW']);
    expect(remapped('webgl2')).toBeUndefined();
  });

  it('weighs a plant by its second coordinates where its chunk carries them, and asks for them only then', async () => {
    const { createSwayOn } = await import('../../src/scene/planet/swayChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const plants = new StandardMaterial('plants', scene);
    const leaves = new StandardMaterial('leaves', scene);
    createSwayOn(scene, {});
    const quad = (name: string, uv2: boolean) => {
      const m = new Mesh(name, scene);
      const v = new VertexData();
      v.positions = [0, 0, 0, 1, 0, 0, 1, 1, 0];
      v.indices = [0, 1, 2];
      if (uv2) v.uvs2 = [0, 0, 0, 0, 1, 0];
      v.applyToMesh(m);
      return m;
    };
    const weighed = quad('a', true), bare = quad('b', false);
    const p = plants.pluginManager!.getPlugin<Plugin>('Sway')!;
    const l = leaves.pluginManager!.getPlugin<Plugin>('Sway')!;
    const defines = (pl: Plugin, m: Mesh) => {
      const d: Record<string, boolean> = {};
      pl.prepareDefines(d, scene, m);
      return d;
    };
    expect(defines(p, weighed)).toMatchObject({ SWAY: true, SWAYPLANT: true, SWAYWEIGHT: true });
    expect(defines(p, bare)).toMatchObject({ SWAY: true, SWAYPLANT: true, SWAYWEIGHT: false });
    expect(defines(l, weighed)).toMatchObject({ SWAY: true, SWAYPLANT: false, SWAYWEIGHT: false });
    const attrs = (pl: Plugin, m: Mesh, start: string[] = ['position']) => {
      const a = [...start];
      pl.getAttributes(a, scene, m);
      return a;
    };
    expect(attrs(p, weighed)).toContain('uv2');
    expect(attrs(p, weighed, ['position', 'uv2']).filter((x) => x === 'uv2').length).toBe(1);
    expect(attrs(p, bare)).not.toContain('uv2');
    expect(attrs(l, weighed)).not.toContain('uv2');
    const vertex = p.getCustomCode('vertex')!;
    expect(Object.keys(vertex)).toEqual(expect.arrayContaining(['CUSTOM_VERTEX_DEFINITIONS', 'CUSTOM_VERTEX_UPDATE_WORLDPOS']));
    expect(p.getCustomCode('fragment')).toBeNull();
    engine.dispose();
  });
});
