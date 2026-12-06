// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet's clouds as the world asks for them (the client-hints profile's
 * `hints:planet`), read from the hints in force into the values the planet
 * view draws with: a list of entries for each attribute, one per layer,
 * lowest first, each a number (or a colour as red, green and blue), or
 * `auto` where the world leaves it to the shell.
 */
import { describe, expect, it } from 'vitest';
import { createClientHints } from '../../src/hints/clientHints';
import { cloudHintsOf } from '../../src/hints/planetHints';

describe('a planet’s clouds from its hints', () => {
  it('are all the shell’s for a world that says nothing', () => {
    const h = createClientHints();
    expect(cloudHintsOf((n) => h.get(n))).toEqual({ cover: 'auto', altitude: [], size: [], wind: [], color: [], opacity: [], shadow: [] });
  });

  it('carry what the world set, layer by layer, and follow a script’s change', () => {
    const h = createClientHints({
      world: {
        'planet.clouds': '0.4 0.2',
        'planet.cloud-altitude': 'auto 6000',
        'planet.cloud-size': '3000',
        'planet.wind': '-6 20',
        'planet.cloud-color': '#ff8000 auto',
        'planet.cloud-opacity': '0.9 0.4',
        'planet.cloud-shadow': '0.5 0',
      },
    });
    const get = (n: string) => h.get(n);
    const c = cloudHintsOf(get);
    expect(c).toMatchObject({ cover: [0.4, 0.2], altitude: ['auto', 6000], size: [3000], wind: [-6, 20], opacity: [0.9, 0.4], shadow: [0.5, 0] });
    expect(c.color).toHaveLength(2);
    expect(c.color[1]).toBe('auto');
    const [r, g, b] = c.color[0] as [number, number, number];
    expect(r).toBeCloseTo(1, 6);
    expect(g).toBeCloseTo(128 / 255, 6);
    expect(b).toBeCloseTo(0, 6);
    expect(h.set('planet.clouds', 'none')).toBe(true);
    expect(cloudHintsOf(get).cover).toBe('none');
    expect(h.set('planet.clouds', '0.7')).toBe(true);
    expect(cloudHintsOf(get).cover).toEqual([0.7]);
  });
});
