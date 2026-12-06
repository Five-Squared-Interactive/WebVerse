// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Relief on a planet's blocks, from their own pictures: a block's face
 * shades differently across itself under a low sun, a flat picture is drawn
 * as today, `planet.block-relief="none"` draws as today, no block takes
 * relief from its neighbour in the atlas, and the relief is drawn only on a
 * chunk's ground and leaves, in both shader languages.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { StandardMaterial, Texture } from '../../src/engine/shaderImports';
import { BLOCK_LIGHT_DEFAULTS, createBlockLight, type BlockLightModule, type BlockLightState } from '../../src/scene/planet/blockLight';
import { BLOCK_RELIEF_DEFAULT, BLOCK_RELIEF_MAX, RELIEF_CELL, blockReliefAskOf, reliefNormal, type Vec3 } from '../../src/scene/planet/blockRelief';
import { HINT_DEFAULTS, HINT_SPECS } from '../../src/veml/clientHintsVocabulary';

const hints = (v: string | null) => (name: string) => (name === 'planet.block-relief' ? v : null);
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const grey = (g: number): Vec3 => [g, g, g];
// A face turned up, the atlas's x running east and y north along it, and a sun low in the east.
const UP: Vec3 = [0, 1, 0];
const EAST: Vec3 = [1, 0, 0];
const NORTH: Vec3 = [0, 0, 1];
const LOW_SUN: Vec3 = (() => {
  const v: Vec3 = [Math.cos(0.2), Math.sin(0.2), 0];
  return v;
})();
/** Stone: a speckled picture, light and dark texels mixed without a pattern. */
const stone = (x: number, y: number): Vec3 => {
  const r = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return grey((r - Math.floor(r)) * 0.8 + 0.1);
};
const flat = (): Vec3 => grey(0.4);

describe('what a world asks of its blocks’ relief', () => {
  it('is the shell’s at auto, none for none, 0 to 2 as asked, and the shell’s for anything unreadable', () => {
    expect(blockReliefAskOf(hints(null))).toBe(BLOCK_RELIEF_DEFAULT);
    expect(blockReliefAskOf(hints('auto'))).toBe(BLOCK_RELIEF_DEFAULT);
    expect(BLOCK_RELIEF_DEFAULT).toBe(1);
    expect(blockReliefAskOf(hints('none'))).toBe(0);
    expect(blockReliefAskOf(hints('0'))).toBe(0);
    expect(blockReliefAskOf(hints('1.5'))).toBe(1.5);
    expect(blockReliefAskOf(hints('9'))).toBe(BLOCK_RELIEF_MAX);
    expect(BLOCK_RELIEF_MAX).toBe(2);
    expect(blockReliefAskOf(hints('-1'))).toBe(0);
    expect(blockReliefAskOf(hints('rough'))).toBe(BLOCK_RELIEF_DEFAULT);
  });

  it('is a registered client hint, auto by default', () => {
    expect(HINT_SPECS['planet.block-relief']).toEqual({ kind: 'number', min: 0, max: 2, words: ['auto', 'none'] });
    expect(HINT_DEFAULTS['planet.block-relief']).toBe('auto');
  });
});

describe('a block’s relief from its picture', () => {
  it('shades a stone face differently across itself under a low sun', () => {
    const lights = new Set<string>();
    for (let x = 1; x < RELIEF_CELL - 1; x++) lights.add(dot(reliefNormal(stone, [x, 5], UP, EAST, NORTH, 1), LOW_SUN).toFixed(3));
    expect(lights.size).toBeGreaterThan(2);
    // A texel brighter to its east leans away from the eastern sun: its east side is the lower one.
    const rising = (x: number, y: number): Vec3 => grey(x * 0.05);
    expect(dot(reliefNormal(rising, [5, 5], UP, EAST, NORTH, 1), LOW_SUN)).toBeLessThan(dot(UP, LOW_SUN));
    expect(dot(reliefNormal((x) => grey(1 - x * 0.05), [5, 5], UP, EAST, NORTH, 1), LOW_SUN)).toBeGreaterThan(dot(UP, LOW_SUN));
  });

  it('leans further at 2 than at 1, and not at all at none', () => {
    const at1 = reliefNormal(stone, [4, 4], UP, EAST, NORTH, 1);
    const at2 = reliefNormal(stone, [4, 4], UP, EAST, NORTH, 2);
    expect(dot(at2, UP)).toBeLessThan(dot(at1, UP));
    expect(reliefNormal(stone, [4, 4], UP, EAST, NORTH, 0)).toEqual(UP);
  });

  it('leaves a face of one colour exactly as it is', () => {
    for (const at of [[0, 0], [7, 9], [15, 15]] as const) expect(reliefNormal(flat, [at[0], at[1]], UP, EAST, NORTH, 2)).toEqual(UP);
  });

  it('reads no texel of the next block in the atlas', () => {
    // Its own cell flat, every other cell bright: the edge texels stay flat.
    const lonely = (x: number, y: number): Vec3 => (Math.floor(x / RELIEF_CELL) === 1 && Math.floor(y / RELIEF_CELL) === 1 ? grey(0.3) : grey(1));
    for (const at of [[16, 16], [31, 16], [16, 31], [31, 31], [16, 20], [31, 20]] as const) {
      expect(reliefNormal(lonely, [at[0], at[1]], UP, EAST, NORTH, 2), `${at}`).toEqual(UP);
    }
  });
});

describe('the blocks’ light, driving the relief', () => {
  const fake = () => {
    const seen: BlockLightState[] = [];
    let loads = 0;
    const module: BlockLightModule = {
      createBlockLightOn: () => ({ update: (s) => void seen.push(s), dispose: () => {} }),
    };
    const load = () => {
      loads++;
      return Promise.resolve(module);
    };
    return { seen, load, loads: () => loads };
  };
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('fetches its chunk for the relief alone, and hands it the strength each frame', async () => {
    const f = fake();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const b = createBlockLight({ scene, load: f.load, ask: () => ({ ...BLOCK_LIGHT_DEFAULTS, shading: 0, glow: 0 }), track: (p) => p, warn: () => {} });
    b.frame({ day: 1, relief: 1.5 });
    await settle();
    b.frame({ day: 1, relief: 1.5 });
    expect(f.loads()).toBe(1);
    expect(f.seen.at(-1)?.relief).toBe(1.5);
    engine.dispose();
  });

  it('is not fetched on a tier that draws no block light, relief or not', async () => {
    const f = fake();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const b = createBlockLight({ scene, load: f.load, ask: () => BLOCK_LIGHT_DEFAULTS, track: (p) => p, warn: () => {}, allowed: false });
    b.frame({ day: 1, relief: 2 });
    await settle();
    expect(f.loads()).toBe(0);
    engine.dispose();
  });
});

describe('the block light’s plugin, drawing the relief', () => {
  it('is written for both languages: the texels read exactly within the block’s cell, the normal turned before the light', async () => {
    const { selectBlockLightCode } = await import('../../src/scene/planet/blockLightChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const c = selectBlockLightCode(kind);
      expect(c.uniforms, kind).toMatch(/#ifdef RELIEF[\s\S]*blockRelief/);
      expect(c.fragmentDefinitions, kind).toMatch(/#ifdef RELIEF/);
      expect(c.fragmentDefinitions, kind).toMatch(kind === 'webgpu' ? /textureLoad\(albedoSampler/ : /texelFetch\(albedoSampler/);
      // Clamped to the block's own 16-texel cell.
      expect(c.fragmentDefinitions, kind).toMatch(/\/ 16\) \* 16/);
      // Every one of the four neighbours read, clamped to it.
      expect(c.fragmentDefinitions.match(/reliefH\(/g)?.length, kind).toBe(5);
      expect(c.fragmentDefinitions.match(/reliefH\(clamp\(at [+-] (ivec2|vec2i)\([01], [01]\), lo, hi\)\)/g)?.length, kind).toBe(4);
      expect(c.pbrAlbedo, kind).toMatch(/^#ifdef RELIEF\nnormalW = reliefOn\(normalW,/);
    }
  });

  it('draws it on a chunk’s ground and leaves while the world asks, and never on the water, the plants, a far tile or a standard material', async () => {
    const { createBlockLightOn } = await import('../../src/scene/planet/blockLightChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const picture = new Texture(null, scene);
    // What the plugin reads of a chunk's loaded material: that it is PBR, and its picture. (Materials are imported
    // only through shaderImports, which carries no PBR material.)
    class Pbr extends StandardMaterial {
      albedoTexture: Texture | null = null;
      override getClassName(): string {
        return 'PBRMaterial';
      }
    }
    const pbr = (name: string, withPicture = true) => {
      const m = new Pbr(name, scene);
      if (withPicture) m.albedoTexture = picture;
      return m;
    };
    const ground = pbr('ground'), leaves = pbr('leaves'), water = pbr('water'), plants = pbr('plants');
    const bare = pbr('ground', false);
    const standard = new StandardMaterial('ground', scene);
    const h = createBlockLightOn(scene, {});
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
    type P = { prepareDefines(d: Record<string, boolean>, s: Scene, m: Mesh): void };
    const relief = (m: StandardMaterial, on: Mesh) => {
      const d: Record<string, boolean> = {};
      m.pluginManager!.getPlugin<P>('BlockLight')!.prepareDefines(d, scene, on);
      return d['RELIEF'];
    };
    h.update({ ...BLOCK_LIGHT_DEFAULTS, day: 1, relief: 1 });
    expect(relief(ground, chunk)).toBe(true);
    expect(relief(leaves, chunk)).toBe(true);
    for (const m of [water, plants, bare, standard]) expect(relief(m, chunk), m.name).toBe(false);
    expect(relief(ground, tile)).toBe(false);
    h.update({ ...BLOCK_LIGHT_DEFAULTS, day: 1, relief: 0 });
    expect(relief(ground, chunk)).toBe(false);
    h.dispose();
    engine.dispose();
  });
});
