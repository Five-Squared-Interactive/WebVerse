// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Baked light: a glb material whose extras name a picture of the light that
// falls on it gets that picture, on its second UV set, as light its own colour
// answers to. `//` line comments ONLY (the Vite block-comment trap).
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import type { LinkedPictures } from '../../src/engine/gltfChunk';

const importGltfChunk = () => import('../../src/engine/gltfChunk');

// The engine's numbers for its two shader languages.
const GLSL = 0;
const WGSL = 1;

const GLB_URL = 'https://worlds.example.com/lobby/rooms/lounge.glb';
const LIGHT_URL = 'https://worlds.example.com/lobby/rooms/lounge_light.png';

// A one-pixel PNG: the null engine decodes nothing, but the bytes are a real picture.
const PNG = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0),
);

interface TestMaterial {
  name: string;
  extras?: Record<string, unknown>;
  extensions?: Record<string, unknown>;
}

// One triangle per material, each with two UV sets, as a glb.
function glbOf(materials: TestMaterial[]): ArrayBuffer {
  const floats = new Float32Array([
    // positions
    0, 0, 0, 1, 0, 0, 0, 1, 0,
    // first UV set
    0, 0, 1, 0, 0, 1,
    // second UV set
    0, 0, 0.5, 0, 0, 0.5,
  ]);
  const bin = new Uint8Array(floats.buffer);
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: materials.map((_, i) => i) }],
    nodes: materials.map((m, i) => ({ name: m.name, mesh: i })),
    meshes: materials.map((_, i) => ({ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1, TEXCOORD_1: 2 }, material: i }] })),
    materials: materials.map((m) => ({ pbrMetallicRoughness: { baseColorFactor: [0.5, 0.4, 0.3, 1] }, ...m })),
    ...(materials.some((m) => m.extensions) ? { extensionsUsed: ['KHR_materials_unlit'] } : {}),
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
      { bufferView: 2, componentType: 5126, count: 3, type: 'VEC2' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 24 },
      { buffer: 0, byteOffset: 60, byteLength: 24 },
    ],
    buffers: [{ byteLength: bin.byteLength }],
  };
  let text = JSON.stringify(json);
  while (text.length % 4) text += ' ';
  const jsonBytes = new TextEncoder().encode(text);
  const total = 12 + 8 + jsonBytes.byteLength + 8 + bin.byteLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonBytes.byteLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  const binAt = 20 + jsonBytes.byteLength;
  view.setUint32(binAt, bin.byteLength, true);
  view.setUint32(binAt + 4, 0x004e4942, true);
  out.set(bin, binAt + 8);
  return out.buffer;
}

function recordingPictures(fail = false): { pictures: LinkedPictures; asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    pictures: {
      get(url) {
        asked.push(url);
        return fail ? Promise.reject(new Error(`${url}: HTTP 404`)) : Promise.resolve(PNG.slice());
      },
    },
  };
}

interface Lit {
  name: string;
  lightmapTexture: { coordinatesIndex: number; level: number; gammaSpace: boolean } | null;
  useLightmapAsShadowmap: boolean;
  pluginManager?: { getPlugin(name: string): { getCustomCode(type: string, language?: number): Record<string, string> | null } | null };
}

async function load(materials: TestMaterial[], fail = false) {
  const { loadGlbContainer } = await importGltfChunk();
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const { pictures, asked } = recordingPictures(fail);
  const container = await loadGlbContainer(glbOf(materials), scene, 'lounge', undefined, { baseUrl: GLB_URL, pictures });
  const byName = new Map(container.materials.map((m) => [m.name, m as unknown as Lit]));
  return { container, byName, asked, dispose: () => engine.dispose() };
}

describe('baked light named by a glb material', () => {
  it('reads the picture from beside the glb and lays it on the second UV set at the stated strength', async () => {
    const w = await load([{ name: 'wall', extras: { veml_lightmap:'lounge_light.png', veml_lightmap_intensity: 4 } }]);
    const wall = w.byName.get('wall')!;
    expect(w.asked).toEqual([LIGHT_URL]);
    expect(wall.lightmapTexture).not.toBeNull();
    expect(wall.lightmapTexture!.coordinatesIndex).toBe(1);
    expect(wall.lightmapTexture!.level).toBe(4);
    // An 8-bit picture of light is stored like any colour picture.
    expect(wall.lightmapTexture!.gammaSpace).toBe(true);
    // Light the surface answers to, never a darkening of everything it draws.
    expect(wall.useLightmapAsShadowmap).toBe(false);
    w.dispose();
  });

  it('strength is 1 when the material states none', async () => {
    const w = await load([{ name: 'wall', extras: { veml_lightmap:'lounge_light.png' } }]);
    expect(w.byName.get('wall')!.lightmapTexture!.level).toBe(1);
    w.dispose();
  });

  it('materials sharing one picture fetch it once and share one texture', async () => {
    const w = await load([
      { name: 'wall', extras: { veml_lightmap:'lounge_light.png', veml_lightmap_intensity: 4 } },
      { name: 'floor', extras: { veml_lightmap:'lounge_light.png', veml_lightmap_intensity: 4 } },
    ]);
    expect(w.asked).toEqual([LIGHT_URL]);
    expect(w.byName.get('floor')!.lightmapTexture).toBe(w.byName.get('wall')!.lightmapTexture);
    w.dispose();
  });

  it('two strengths of one picture are fetched once and keep their own strength', async () => {
    const w = await load([
      { name: 'wall', extras: { veml_lightmap:'lounge_light.png', veml_lightmap_intensity: 4 } },
      { name: 'rug', extras: { veml_lightmap:'lounge_light.png', veml_lightmap_intensity: 2 } },
    ]);
    expect(w.asked).toEqual([LIGHT_URL]);
    expect(w.byName.get('wall')!.lightmapTexture!.level).toBe(4);
    expect(w.byName.get('rug')!.lightmapTexture!.level).toBe(2);
    w.dispose();
  });

  it('a material that names no picture is left as it was, and nothing is fetched for it', async () => {
    const w = await load([{ name: 'plain' }, { name: 'odd', extras: { veml_lightmap:7 } }, { name: 'empty', extras: { veml_lightmap:'' } }]);
    expect(w.asked).toEqual([]);
    for (const name of ['plain', 'odd', 'empty']) {
      expect(w.byName.get(name)!.lightmapTexture).toBeNull();
      expect(w.byName.get(name)!.pluginManager?.getPlugin('BakedLight') ?? null).toBeNull();
    }
    w.dispose();
  });

  it('an unlit material takes no baked light', async () => {
    const w = await load([{ name: 'sign', extras: { veml_lightmap:'lounge_light.png' }, extensions: { KHR_materials_unlit: {} } }]);
    expect(w.asked).toEqual([]);
    expect(w.byName.get('sign')!.lightmapTexture).toBeNull();
    w.dispose();
  });

  it('a picture that cannot be fetched leaves the model loaded, without baked light', async () => {
    const w = await load([{ name: 'wall', extras: { veml_lightmap:'lounge_light.png' } }, { name: 'plain' }], true);
    expect(w.asked).toEqual([LIGHT_URL]);
    expect(w.container.meshes.length).toBeGreaterThan(0);
    expect(w.byName.get('wall')!.lightmapTexture).toBeNull();
    w.dispose();
  });

  it('the light is multiplied by the surface colour into its diffuse light, in both shader languages', async () => {
    const w = await load([{ name: 'wall', extras: { veml_lightmap:'lounge_light.png' } }]);
    const plugin = w.byName.get('wall')!.pluginManager!.getPlugin('BakedLight')!;
    expect(plugin.getCustomCode('vertex', GLSL)).toBeNull();
    for (const [language, zero] of [[GLSL, 'vec4(0.)'], [WGSL, 'vec4f(0.)']] as const) {
      const code = plugin.getCustomCode('fragment', language)!['CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION']!;
      expect(code).toContain('finalDiffuse += surfaceAlbedo.rgb * lightmapColor.rgb;');
      // The engine would otherwise add the picture again to the finished colour.
      expect(code).toContain(`lightmapColor = ${zero};`);
    }
    w.dispose();
  });
});

describe('declareBakedLight', () => {
  it('adds one picture per file and one texture per file and strength, and says which material uses which', async () => {
    const { declareBakedLight } = await importGltfChunk();
    const json = {
      images: [{ uri: 'tile.jpg' }],
      textures: [{ source: 0 }],
      materials: [
        { extras: { veml_lightmap:'a.png', veml_lightmap_intensity: 4 } },
        { extras: { veml_lightmap:'a.png', veml_lightmap_intensity: 4 } },
        { extras: { veml_lightmap:'a.png' } },
        { extras: { veml_lightmap:'b.jpg', veml_lightmap_intensity: -3 } },
        {},
      ],
    };
    const uses = declareBakedLight(json);
    expect(json.images).toEqual([{ uri: 'tile.jpg' }, { uri: 'a.png' }, { uri: 'b.jpg' }]);
    expect(json.textures).toEqual([{ source: 0 }, { source: 1 }, { source: 1 }, { source: 2 }]);
    expect([...uses]).toEqual([
      [0, { texture: 1, intensity: 4 }],
      [1, { texture: 1, intensity: 4 }],
      [2, { texture: 2, intensity: 1 }],
      // A strength that is not a positive number is taken as 1.
      [3, { texture: 3, intensity: 1 }],
    ]);
  });

  it('leaves a glb with no such material untouched', async () => {
    const { declareBakedLight } = await importGltfChunk();
    const json = { materials: [{ name: 'plain' }] };
    expect(declareBakedLight(json).size).toBe(0);
    expect(json).toEqual({ materials: [{ name: 'plain' }] });
  });
});
