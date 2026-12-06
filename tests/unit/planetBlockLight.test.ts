// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The light baked into a planet's block chunks, drawn: the corner shade at
 * the strength the world asks (`planet.block-shading`), and the light of its
 * light sources (lava, torches) glowing as the sky's light fades
 * (`planet.block-glow`, `planet.block-glow-color`). A material plugin on the
 * chunks' parts, written for both languages; only a mesh carrying the light
 * (its second and third coordinates) is drawn by it, so the far tiles, whose
 * materials share the chunks' names, are left as they are. The chunk is
 * code-split, so it is imported here as the planet view imports it.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { BLOCK_LIGHT_DEFAULTS, blockLightAskOf, createBlockLight, type BlockLightModule, type BlockLightState } from '../../src/scene/planet/blockLight';

type Plugin = {
  isEnabled: boolean;
  getCustomCode(t: string, l?: number): Record<string, string> | null;
  getAttributes(a: string[], s: Scene, m: Mesh): void;
  prepareDefines(d: Record<string, boolean>, s: Scene, m: Mesh): void;
};

const hints = (set: Record<string, string>) => (name: string) => set[name] ?? 'auto';

describe('what a world asks of its blocks’ light', () => {
  it('is the shell’s at auto: full corner shade, the glow at its own strength, in a warm light', () => {
    const a = blockLightAskOf(hints({}));
    expect(a).toEqual(BLOCK_LIGHT_DEFAULTS);
    expect(a.shading).toBe(1);
    expect(a.glow).toBe(1);
    // Warm: more red than blue.
    expect(a.color[0]).toBeGreaterThan(a.color[2]);
  });

  it('reads the shade 0 to 1 and the glow 0 to 2, none for none, the glow’s colour as a colour, and keeps the shell’s for anything unreadable', () => {
    expect(blockLightAskOf(hints({ 'planet.block-shading': '0.4', 'planet.block-glow': '1.5', 'planet.block-glow-color': '#ff0000' }))).toEqual({ shading: 0.4, glow: 1.5, color: [1, 0, 0] });
    expect(blockLightAskOf(hints({ 'planet.block-shading': 'none', 'planet.block-glow': 'none' }))).toMatchObject({ shading: 0, glow: 0 });
    expect(blockLightAskOf(hints({ 'planet.block-shading': '3', 'planet.block-glow': '9' }))).toMatchObject({ shading: 1, glow: 2 });
    expect(blockLightAskOf(hints({ 'planet.block-shading': 'lots', 'planet.block-glow': '', 'planet.block-glow-color': 'nope' }))).toEqual(BLOCK_LIGHT_DEFAULTS);
  });
});

describe('the blocks’ light, as the planet view drives it', () => {
  const fake = () => {
    const log = { loads: 0, states: [] as BlockLightState[], disposed: 0 };
    const module: BlockLightModule = { createBlockLightOn: () => ({ update: (s) => void log.states.push(structuredClone(s)), dispose: () => void log.disposed++ }) };
    return { log, load: async () => (log.loads++, module) };
  };
  const track = <T,>(p: Promise<T>) => p;

  it('fetches its chunk once, feeds it what the world asks and how much day there is, each frame, and lets it go', async () => {
    const f = fake();
    let ask = blockLightAskOf(hints({}));
    const bl = createBlockLight({ scene: {} as Scene, load: f.load, ask: () => ask, track, warn: () => {} });
    bl.frame({ day: 1 });
    await Promise.resolve();
    await Promise.resolve();
    bl.frame({ day: 0.25 });
    ask = { ...ask, glow: 2 };
    bl.frame({ day: 0 });
    expect(f.log.loads).toBe(1);
    expect(f.log.states.at(-2)).toMatchObject({ shading: 1, glow: 1, day: 0.25 });
    expect(f.log.states.at(-1)).toMatchObject({ glow: 2, day: 0 });
    bl.dispose();
    expect(f.log.disposed).toBe(1);
  });

  it('is never fetched where the world asks for neither, or on a tier that draws neither', async () => {
    for (const [ask, allowed] of [[{ ...BLOCK_LIGHT_DEFAULTS, shading: 0, glow: 0 }, true], [BLOCK_LIGHT_DEFAULTS, false]] as const) {
      const f = fake();
      const bl = createBlockLight({ scene: {} as Scene, load: f.load, ask: () => ask, track, warn: () => {}, allowed });
      for (let i = 0; i < 3; i++) bl.frame({ day: 1 });
      await Promise.resolve();
      expect(f.log.loads).toBe(0);
      bl.dispose();
    }
  });
});

describe('the blocks’ light chunk', () => {
  it('is written for both languages: the light read from the second and third coordinates, the shade on the albedo, the glow added as the sky’s light fades', async () => {
    const { selectBlockLightCode, BLOCK_LIGHT_UNIFORMS } = await import('../../src/scene/planet/blockLightChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const c = selectBlockLightCode(kind);
      const all = Object.values(c).join('\n');
      for (const u of BLOCK_LIGHT_UNIFORMS) expect(all, `${kind} ${u}`).toContain(u);
      expect(c.vertex, kind).toContain('uv2');
      expect(c.vertex, kind).toContain('uv3');
      expect(c.vertex, kind).toContain('vBlockLight');
      expect(c.pbrAlbedo, kind).toContain('surfaceAlbedo');
      expect(c.pbrEmissive, kind).toContain('finalEmissive');
      expect(c.standardDiffuse, kind).toContain('baseColor');
      // The glow is the block light over what the sky gives at this hour, never less than nothing.
      expect(c.fragmentDefinitions, kind).toMatch(/max\([^()]*\.x - [^()]*\.y \* (uniforms\.)?blockDay, 0\.0\)/);
    }
    expect(selectBlockLightCode('webgpu').vertex).toContain('vertexOutputs.vBlockLight');
    expect(selectBlockLightCode('webgl2').vertex).not.toContain('vertexOutputs');
  });

  it('goes on every part of the chunks, those to come too, draws only a mesh carrying the light, and stops with the view', async () => {
    const { createBlockLightOn } = await import('../../src/scene/planet/blockLightChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const ground = new StandardMaterial('ground', scene);
    const other = new StandardMaterial('sign', scene);
    const h = createBlockLightOn(scene, {});
    const plugin = (m: StandardMaterial) => m.pluginManager?.getPlugin<Plugin>('BlockLight') ?? null;
    expect(plugin(ground)?.isEnabled).toBe(true);
    expect(plugin(other)).toBeNull();
    const plants = new StandardMaterial('plants', scene);
    const water = new StandardMaterial('water', scene);
    const leaves = new StandardMaterial('leaves', scene);
    // What the far tiles stand on their ground is lit as the ground under it is, so it is the blocks' own colour.
    const standing = new StandardMaterial('standins', scene);
    h.update({ ...BLOCK_LIGHT_DEFAULTS, day: 1 });
    for (const m of [plants, water, leaves, standing]) expect(plugin(m)?.isEnabled).toBe(true);
    const mesh = (lit: boolean) => {
      const m = new Mesh('m', scene);
      const v = new VertexData();
      v.positions = [0, 0, 0, 1, 0, 0, 1, 1, 0];
      v.indices = [0, 1, 2];
      if (lit) {
        v.uvs2 = [0, 1, 0, 1, 0, 1];
        v.uvs3 = [1, 1, 1, 1, 1, 1];
      }
      v.applyToMesh(m);
      return m;
    };
    const chunk = mesh(true), tile = mesh(false);
    const p = plugin(ground)!;
    const defines = (m: Mesh) => {
      const d: Record<string, boolean> = {};
      p.prepareDefines(d, scene, m);
      return d;
    };
    expect(defines(chunk)).toMatchObject({ BLOCKLIGHT: true });
    expect(defines(tile)).toMatchObject({ BLOCKLIGHT: false });
    const attrs = (m: Mesh, start: string[] = ['position']) => {
      const a = [...start];
      p.getAttributes(a, scene, m);
      return a;
    };
    expect(attrs(chunk)).toEqual(expect.arrayContaining(['uv2', 'uv3']));
    expect(attrs(chunk, ['position', 'uv2']).filter((x) => x === 'uv2').length).toBe(1);
    expect(attrs(tile)).not.toContain('uv3');
    expect(Object.keys(p.getCustomCode('vertex')!)).toEqual(expect.arrayContaining(['CUSTOM_VERTEX_DEFINITIONS', 'CUSTOM_VERTEX_MAIN_END']));
    expect(Object.keys(p.getCustomCode('fragment')!)).toEqual(expect.arrayContaining(['CUSTOM_FRAGMENT_DEFINITIONS', 'CUSTOM_FRAGMENT_UPDATE_DIFFUSE', 'CUSTOM_FRAGMENT_BEFORE_FOG']));
    h.dispose();
    for (const m of [ground, plants, water, leaves]) expect(plugin(m)?.isEnabled).toBe(false);
    engine.dispose();
  });
});
