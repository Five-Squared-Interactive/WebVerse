// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The style a planet's ground is drawn in: smoothed, or whole blocks. The
 * host lists the styles it serves in the planet description and names its
 * terrain and chunks with a `{style}` template; the world picks one with its
 * `planet.terrain-style` hint, which a script may change while it runs.
 */
import { describe, expect, it } from 'vitest';
import { readPlanetDescription, terrainStyleOf } from '../../src/scene/planet/planetDescription';
import { chunkUrl, readCubeSphere, slotOfGrid } from '../../src/scene/planet/cubeSphere';
import { terrainUrlOf } from '../../src/scene/planet/planetView';
import { HINT_DEFAULTS, validateHint } from '../../src/veml/clientHintsVocabulary';

const URL_ = 'https://planet.example/p/planet.json';

describe('the styles a planet is served in', () => {
  it('reads the styles a description lists, in its order, leaving out what is not a style’s name', () => {
    const read = readPlanetDescription({ format: 'planet/1', terrain: 'terrain/tileset.json?style={style}', styles: ['blocks', 'smooth', 7, '', 'Not A Name', 'smooth'] }, URL_);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.description.styles).toEqual(['blocks', 'smooth']);
  });

  it('reads no styles from a description that lists none', () => {
    const read = readPlanetDescription({ format: 'planet/1', terrain: 'terrain/tileset.json' }, URL_);
    expect(read.ok && read.description.styles).toEqual([]);
  });

  it('draws the style the world asks for when the host serves it, and the host’s first otherwise', () => {
    expect(terrainStyleOf('blocks', ['smooth', 'blocks'])).toBe('blocks');
    expect(terrainStyleOf('smooth', ['smooth', 'blocks'])).toBe('smooth');
    expect(terrainStyleOf('auto', ['blocks', 'smooth'])).toBe('blocks');
    expect(terrainStyleOf(null, ['smooth', 'blocks'])).toBe('smooth');
    expect(terrainStyleOf('blocks', ['smooth'])).toBe('smooth');
    expect(terrainStyleOf('blocks', [])).toBeUndefined();
  });

  it('puts the style in the terrain’s URL, in a query or in a path, beside the tier’s and the world’s other asks', () => {
    const query = 'https://planet.example/p/terrain/tileset.json?style={style}';
    expect(terrainUrlOf(query, { style: 'blocks' })).toBe('https://planet.example/p/terrain/tileset.json?style=blocks');
    expect(terrainUrlOf(query, { style: 'smooth', textures: false, farTrees: 'cutouts' })).toBe('https://planet.example/p/terrain/tileset.json?style=smooth&textures=0&trees=cutouts');
    // A template in a path, which the description's URL resolution escapes.
    const read = readPlanetDescription({ format: 'planet/1', terrain: 'terrain/{style}/tileset.json' }, URL_);
    expect(read.ok && terrainUrlOf(read.description.terrain, { style: 'blocks' })).toBe('https://planet.example/p/terrain/blocks/tileset.json');
    // No style: the template names none.
    expect(terrainUrlOf(query, {})).toBe('https://planet.example/p/terrain/tileset.json?style=');
  });

  it('puts the style in a chunk’s URL from the area’s template', () => {
    const cs = readCubeSphere(
      {
        tilesPerFaceEdge: 32,
        tileBlocks: 1227,
        areasPerFaceEdge: 2,
        altitudeZeroY: -0.5,
        areas: [{ slot: 'pz,0,1', chunks: 'area/a/chunk/{x}_{y}_{z}.glb?style={style}' }],
      },
      URL_,
    ).surface!;
    const slot = slotOfGrid(cs, 'pz', 9816.5, 29448.5)!;
    expect(chunkUrl(cs, slot, 16, 128, -32, 'blocks')).toBe('https://planet.example/p/area/a/chunk/16_128_-32.glb?style=blocks');
    expect(chunkUrl(cs, slot, 16, 128, -32)).toBe('https://planet.example/p/area/a/chunk/16_128_-32.glb?style=');
  });
});

describe('the world’s planet.terrain-style hint', () => {
  it('takes auto, smooth or blocks, auto by default', () => {
    expect(HINT_DEFAULTS['planet.terrain-style']).toBe('auto');
    for (const v of ['auto', 'smooth', 'blocks']) expect(validateHint('planet.terrain-style', v)).toEqual({ ok: true, value: v });
    expect(validateHint('planet.terrain-style', 'voxels')).toEqual({ ok: false, reason: 'unknown-value' });
  });
});
