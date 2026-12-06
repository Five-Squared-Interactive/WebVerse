// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet's blocks drawn with their real normal and shine maps, where the
 * chunk carries them (glTF's normalTexture and metallicRoughnessTexture):
 * a block with a map shades by its map, so light mortar sinks where the
 * relief read from brightness raised it; a block without one is drawn as the
 * derived relief draws it; the world's relief scales the map's tilt, and
 * `none` draws every block flat and dull, as before maps.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { StandardMaterial, Texture } from '../../src/engine/shaderImports';
import { BLOCK_LIGHT_DEFAULTS } from '../../src/scene/planet/blockLight';
import { reliefNormal, type Vec3 } from '../../src/scene/planet/blockRelief';

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const grey = (g: number): Vec3 => [g, g, g];
const UP: Vec3 = [0, 1, 0];
// The atlas's x runs east along the face, its y (down the picture) north.
const EAST: Vec3 = [1, 0, 0];
const NORTH: Vec3 = [0, 0, 1];
/** Dark bricks with a light mortar line along row 8 of the cell. */
const bricks = (_x: number, y: number): Vec3 => grey(y % 16 === 8 ? 0.85 : 0.3);
/** A map texel, as the shader reads it: the normal's components 0 to 1 (as stored), and whether there is one. */
type MapTexel = [number, number, number, number];
const stored = (n: Vec3, has = 1): MapTexel => [(n[0] + 1) / 2, (n[1] + 1) / 2, (n[2] + 1) / 2, has];
// The brick just above the mortar, bevelled down toward it: its normal leans down the picture (−Y in the map's terms).
const bevelled: Vec3 = [0, -0.6, 0.8];

describe('a block’s real maps', () => {
  it('shades a block by its map: the mortar sinks where the brightness raised it', () => {
    const map = () => stored(bevelled);
    // The derived relief leans the brick above the mortar away from it (the light mortar reads as high) ...
    expect(dot(reliefNormal(bricks, [4, 7], UP, EAST, NORTH, 1), NORTH)).toBeLessThan(0);
    // ... the map leans it toward the mortar (the mortar is a joint, sunk).
    const n = reliefNormal(bricks, [4, 7], UP, EAST, NORTH, 1, map);
    expect(dot(n, NORTH)).toBeGreaterThan(0.3);
    expect(dot(n, EAST)).toBeCloseTo(0, 5);
  });

  it('draws a texel the map marks as having none as the derived relief draws it', () => {
    const none = () => stored([0, 0, 1], 0);
    expect(reliefNormal(bricks, [4, 7], UP, EAST, NORTH, 1, none)).toEqual(reliefNormal(bricks, [4, 7], UP, EAST, NORTH, 1));
  });

  it('scales the map’s tilt by the world’s relief, and draws it flat at none', () => {
    const map = () => stored(bevelled);
    const at1 = reliefNormal(bricks, [4, 7], UP, EAST, NORTH, 1, map);
    const at2 = reliefNormal(bricks, [4, 7], UP, EAST, NORTH, 2, map);
    expect(dot(at2, NORTH)).toBeGreaterThan(dot(at1, NORTH));
    expect(reliefNormal(bricks, [4, 7], UP, EAST, NORTH, 0, map)).toEqual(UP);
  });

  it('turns a map straight out of the face into the face’s own normal', () => {
    const out = reliefNormal(bricks, [4, 7], UP, EAST, NORTH, 1, () => stored([0, 0, 1]));
    for (let k = 0; k < 3; k++) expect(out[k]).toBeCloseTo(UP[k]!, 5);
  });
});

describe('the block light’s plugin, drawing the real maps', () => {
  it('is written for both languages: the map read exactly at the albedo’s texel, where it has one', async () => {
    const { selectBlockLightCode } = await import('../../src/scene/planet/blockLightChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const c = selectBlockLightCode(kind);
      expect(c.fragmentDefinitions, kind).toMatch(/#ifdef BLOCKMAPS/);
      expect(c.fragmentDefinitions, kind).toMatch(kind === 'webgpu' ? /textureLoad\(blockNormalSampler, at, 0\)/ : /texelFetch\(blockNormalSampler, at, 0\)/);
      expect(c.fragmentDefinitions, kind).toMatch(/\.a > 0\.5/);
    }
  });

  const setup = async () => {
    const { createBlockLightOn } = await import('../../src/scene/planet/blockLightChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const picture = new Texture(null, scene);
    // What the plugin reads of a chunk's loaded material: PBR, its picture, its normal map and its shine (roughness).
    class Pbr extends StandardMaterial {
      albedoTexture: Texture | null = null;
      metallicTexture: Texture | null = null;
      override getClassName(): string {
        return 'PBRMaterial';
      }
    }
    const normals = new Texture(null, scene);
    const shine = new Texture(null, scene);
    const pbr = (name: string, maps: boolean) => {
      const m = new Pbr(name, scene);
      m.albedoTexture = picture;
      if (maps) {
        m.bumpTexture = normals;
        m.metallicTexture = shine;
      }
      return m;
    };
    const ground = pbr('ground', true);
    const plain = pbr('leaves', false);
    const h = createBlockLightOn(scene, {});
    const chunk = new Mesh('chunk', scene);
    const v = new VertexData();
    v.positions = [0, 0, 0, 1, 0, 0, 1, 1, 0];
    v.indices = [0, 1, 2];
    v.uvs2 = [0, 1, 0, 1, 0, 1];
    v.uvs3 = [1, 1, 1, 1, 1, 1];
    v.applyToMesh(chunk);
    type P = { prepareDefines(d: Record<string, boolean>, s: Scene, m: Mesh): void; getSamplers(s: string[]): void };
    const plugin = (m: StandardMaterial) => m.pluginManager!.getPlugin<P>('BlockLight')!;
    const defines = (m: StandardMaterial) => {
      const d: Record<string, boolean> = {};
      plugin(m).prepareDefines(d, scene, chunk);
      return d;
    };
    return { h, engine, ground, plain, normals, shine, defines, plugin };
  };

  it('takes a chunk’s normal map to draw itself, so the material draws no normal map of its own as well', async () => {
    const s = await setup();
    s.h.update({ ...BLOCK_LIGHT_DEFAULTS, day: 1, relief: 1 });
    expect(s.ground.bumpTexture).toBeNull();
    expect(s.defines(s.ground)['BLOCKMAPS']).toBe(true);
    expect(s.defines(s.plain)['BLOCKMAPS']).toBe(false);
    const samplers: string[] = [];
    s.plugin(s.ground).getSamplers(samplers);
    expect(samplers).toContain('blockNormalSampler');
    s.h.dispose();
    s.engine.dispose();
  });

  it('keeps the shine while the world asks for relief, and draws every block dull at none, as before maps', async () => {
    const s = await setup();
    s.h.update({ ...BLOCK_LIGHT_DEFAULTS, day: 1, relief: 1 });
    expect((s.ground as unknown as { metallicTexture: unknown }).metallicTexture).toBe(s.shine);
    s.h.update({ ...BLOCK_LIGHT_DEFAULTS, day: 1, relief: 0 });
    expect((s.ground as unknown as { metallicTexture: unknown }).metallicTexture).toBeNull();
    expect(s.defines(s.ground)['BLOCKMAPS']).toBe(false);
    s.h.update({ ...BLOCK_LIGHT_DEFAULTS, day: 1, relief: 2 });
    expect((s.ground as unknown as { metallicTexture: unknown }).metallicTexture).toBe(s.shine);
    s.h.dispose();
    s.engine.dispose();
  });
});
