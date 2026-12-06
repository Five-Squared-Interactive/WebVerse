// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet's far terrain from high up: the on-screen error a tile may show
 * eases from the tier's own near the ground to the tier's far value as the eye
 * rises, so the planet is drawn in detail from space while the ground costs
 * what it did; and a tile wholly behind the planet, from the eye, is not
 * refined, since none of it can be seen.
 */
import { describe, expect, it } from 'vitest';
import { createTileTree } from '../../src/scene/planet/tiles3d';
import { FAR_DETAIL_FROM_M, FAR_DETAIL_AT_M, screenErrorAt } from '../../src/scene/planet/farDetail';
import { qualityProfile, type QualityTier } from '../../src/settings/quality';

const BASE = 'https://tiles.example/p/terrain/';
const R = 1000;

/** A planet of radius R: a root over all of it, and two tiles, one on its top (+z) and one on its bottom (-z), each with a finer tile under it. */
function planetTiles(): Record<string, unknown> {
  const box = (cz: number, h: number, t: number) => [0, 0, cz, h, 0, 0, 0, h, 0, 0, 0, t];
  const side = (name: string, cz: number) => ({
    boundingVolume: { box: box(cz, 300, 40) },
    geometricError: 50,
    content: { uri: `${name}.glb` },
    children: [{ boundingVolume: { box: box(cz, 300, 40) }, geometricError: 0, content: { uri: `${name}1.glb` } }],
  });
  return {
    'tileset.json': {
      asset: { version: '1.1' },
      geometricError: 500,
      root: { boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 200, refine: 'REPLACE', content: { uri: 'root.glb' }, children: [side('top', R + 20), side('bottom', -(R + 20))] },
    },
  };
}

const settle = async (occluder: number | undefined, at: [number, number, number]) => {
  const f = planetTiles();
  const tree = createTileTree({ url: BASE + 'tileset.json', fetchJson: async (u) => f[u.slice(BASE.length)] });
  await tree.idle();
  const ready = new Set<string>();
  const cam = { position: at, screenHeight: 1000, fovY: Math.PI / 3 };
  const opts = () => ({ maxScreenError: 0.01, ready: (u: string) => ready.has(u), ...(occluder !== undefined ? { occluder } : {}) });
  for (let i = 0; i < 6; i++) {
    for (const u of tree.select(cam, opts()).request) ready.add(u);
    await tree.idle();
  }
  return tree.select(cam, opts()).show.map((u) => u.slice(BASE.length)).sort();
};

describe('a planet’s tiles behind its horizon', () => {
  it('refines the tiles in view and not a tile wholly behind the planet', async () => {
    const above: [number, number, number] = [0, 0, 5 * R];
    // Without the planet in the way, both sides refine; with it, the far side stays as it is.
    expect(await settle(undefined, above)).toEqual(['bottom1.glb', 'top1.glb']);
    expect(await settle(R, above)).toEqual(['bottom.glb', 'top1.glb']);
  });

  it('refines a tile the eye sees over the horizon, and every tile when the eye is inside the planet’s sphere', async () => {
    // From far out to the side, both the top and the bottom tile peek over the limb.
    expect(await settle(R, [20 * R, 0, 0])).toEqual(['bottom1.glb', 'top1.glb']);
    expect(await settle(R, [0, 0, 0.5 * R])).toEqual(['bottom1.glb', 'top1.glb']);
  });
});

describe('detail from high up', () => {
  it('is the tier’s own near the ground, the far value from high up, and eases between', () => {
    expect(screenErrorAt(0, 12, 2)).toBe(12);
    expect(screenErrorAt(FAR_DETAIL_FROM_M, 12, 2)).toBe(12);
    expect(screenErrorAt(FAR_DETAIL_AT_M, 12, 2)).toBe(2);
    expect(screenErrorAt(1e7, 12, 2)).toBe(2);
    const mid = screenErrorAt((FAR_DETAIL_FROM_M + FAR_DETAIL_AT_M) / 2, 12, 2);
    expect(mid).toBeLessThan(12);
    expect(mid).toBeGreaterThan(2);
    // Never coarser than the tier's own.
    expect(screenErrorAt(1e7, 12, 20)).toBe(12);
  });

  it('is finer from space on high and ultra, a little on medium, and as today on low', () => {
    const p = (t: QualityTier) => qualityProfile(t).planet;
    expect(p('low').farScreenError).toBe(p('low').maxScreenError);
    for (const t of ['medium', 'high', 'ultra'] as const) expect(p(t).farScreenError, t).toBeLessThan(p(t).maxScreenError);
    expect(p('high').farScreenError).toBeLessThanOrEqual(2);
    expect(p('ultra').farScreenError).toBeLessThanOrEqual(p('high').farScreenError);
  });
});
