// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The planet description (`specs/veml/profiles/planet.md`, The planet
 * description): read, with unknown fields ignored, the terrain held to the
 * description's origin, and its sites read as `planet:site`s are.
 */
import { describe, expect, it } from 'vitest';
import { readPlanetDescription } from '../../src/scene/planet/planetDescription';

const URL = 'https://tiles.example/test-planet/planet.json';
const base = { format: 'planet/1', terrain: 'terrain/tileset.json' };

describe('reading a planet description', () => {
  it('resolves its terrain against itself, and keeps sea level, floor and the surface scheme', () => {
    const r = readPlanetDescription(
      { ...base, seaLevel: 0, floor: -127, surface: { scheme: 'https://schemes.example/s/1', tileBlocks: 1227 }, extra: { ignored: true } },
      URL,
    );
    if (!r.ok) throw new Error(r.reason);
    expect(r.description.terrain).toBe('https://tiles.example/test-planet/terrain/tileset.json');
    expect(r.description.seaLevel).toBe(0);
    expect(r.description.floor).toBe(-127);
    expect(r.description.surface).toEqual({ scheme: 'https://schemes.example/s/1', tileBlocks: 1227 });
    expect(r.warnings).toEqual([]);
  });

  it('refuses a format it does not know, and a document that is not one', () => {
    expect(readPlanetDescription({ ...base, format: 'planet/2' }, URL)).toMatchObject({ ok: false, reason: 'veml:planet:unknown-format' });
    expect(readPlanetDescription('nope', URL)).toMatchObject({ ok: false, reason: 'veml:planet:description-unavailable' });
    expect(readPlanetDescription({ format: 'planet/1' }, URL)).toMatchObject({ ok: false, reason: 'veml:planet:description-unavailable' });
  });

  it('holds the terrain to the description’s own origin', () => {
    const r = readPlanetDescription({ ...base, terrain: 'https://elsewhere.example/tileset.json' }, URL);
    expect(r).toMatchObject({ ok: false, reason: 'veml:planet:other-origin' });
  });

  it('reads its sites as planet:site attributes, on any origin, and drops an invalid one with a warning', () => {
    const r = readPlanetDescription(
      {
        ...base,
        sites: [
          { href: 'https://bob.example/station/world.veml', at: '40,100,30', radius: 300 },
          { href: 'https://bob.example/x.veml', at: 'nowhere', radius: 3 },
        ],
      },
      URL,
    );
    if (!r.ok) throw new Error(r.reason);
    expect(r.description.sites).toEqual([
      { href: { raw: 'https://bob.example/station/world.veml', resolved: 'https://bob.example/station/world.veml' }, at: [40, 100, 30], heading: 0, radius: 300 },
    ]);
    expect(r.warnings).toEqual(['veml:planet:invalid-site']);
  });
});
