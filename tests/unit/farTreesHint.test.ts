// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The world's `planet.far-trees` hint: how a planet's far tiles draw their
 * trees, asked of the planet's host in the terrain's URL, which the host
 * passes on to every tile.
 */
import { describe, expect, it } from 'vitest';
import { terrainUrlOf } from '../../src/scene/planet/planetView';

describe('the terrain asked for by planet.far-trees', () => {
  const terrain = 'http://planet.example/terrain/tileset.json';

  it('asks for blocks, crowns or cut-outs as the world says', () => {
    expect(terrainUrlOf(terrain, { farTrees: 'blocks' })).toBe(`${terrain}?trees=blocks`);
    expect(terrainUrlOf(terrain, { farTrees: 'crowns' })).toBe(`${terrain}?trees=crowns`);
    expect(terrainUrlOf(terrain, { farTrees: 'cutouts' })).toBe(`${terrain}?trees=cutouts`);
  });

  it('leaves it to the host for auto, no hint, or a word it does not know', () => {
    expect(terrainUrlOf(terrain, { farTrees: 'auto' })).toBe(terrain);
    expect(terrainUrlOf(terrain, { farTrees: null })).toBe(terrain);
    expect(terrainUrlOf(terrain, {})).toBe(terrain);
    expect(terrainUrlOf(terrain, { farTrees: 'palms' })).toBe(terrain);
  });

  it('asks alongside a tier without textures, keeping the URL’s own query and fragment', () => {
    expect(terrainUrlOf(terrain, { textures: false, farTrees: 'cutouts' })).toBe(`${terrain}?textures=0&trees=cutouts`);
    expect(terrainUrlOf(`${terrain}?v=2#x`, { farTrees: 'blocks' })).toBe(`${terrain}?v=2&trees=blocks#x`);
    expect(terrainUrlOf(terrain, { textures: false })).toBe(`${terrain}?textures=0`);
  });
});
