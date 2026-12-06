// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Finer terrain eases in over the coarser it replaces, and coarser over finer:
 * for a moment both are drawn, each through a pattern of the screen's pixels
 * the other leaves, so the swap is a dissolve, never a pop and never a gap.
 */
import { describe, expect, it } from 'vitest';
import { createTileFades, selectTileFadeCode, TILE_FADE_MS } from '../../src/scene/planet/tileFade';

describe('tiles easing in over the tiles they replace', () => {
  it('draws both through complementary halves of the screen while they swap, then only the new', () => {
    const fades = createTileFades();
    // The coarse tile alone: nothing to ease, nothing faded.
    let f = fades.update(new Set(['coarse']), 0);
    expect([...f.drawn]).toEqual(['coarse']);
    expect(f.fadeOf('coarse')).toBeUndefined();
    // Its four children come: all five are drawn, the children easing in, the parent out, on one threshold.
    const kids = ['k0', 'k1', 'k2', 'k3'];
    f = fades.update(new Set(kids), 1000);
    expect([...f.drawn].sort()).toEqual(['coarse', ...kids].sort());
    const half = TILE_FADE_MS / 2;
    f = fades.update(new Set(kids), 1000 + half);
    const into = f.fadeOf('k0')!;
    const outOf = f.fadeOf('coarse')!;
    expect(into.side).toBe(1);
    expect(outOf.side).toBe(-1);
    expect(into.threshold).toBeCloseTo(0.5, 6);
    expect(outOf.threshold).toBeCloseTo(into.threshold, 9);
    // The old tile is held, so it is not let go while it still draws.
    expect(f.holding('coarse')).toBe(true);
    // Done: only the new, unfaded.
    f = fades.update(new Set(kids), 1000 + TILE_FADE_MS + 1);
    expect([...f.drawn].sort()).toEqual([...kids].sort());
    expect(f.fadeOf('k0')).toBeUndefined();
    expect(f.holding('coarse')).toBe(false);
  });

  it('does not ease in what arrives where nothing was drawn, or what leaves with nothing in its place', () => {
    const fades = createTileFades();
    let f = fades.update(new Set(['a']), 0);
    expect(f.fadeOf('a')).toBeUndefined();
    f = fades.update(new Set(['a', 'b']), 100);
    expect(f.fadeOf('b')).toBeUndefined();
    f = fades.update(new Set(['a']), 200);
    expect([...f.drawn]).toEqual(['a']);
    expect(f.fadeOf('b')).toBeUndefined();
  });

  it('keeps the pattern the same in both languages: one threshold, the side, the screen pixel', () => {
    for (const kind of ['webgpu', 'webgl2']) {
      const code = selectTileFadeCode(kind);
      expect(code.fragment, kind).toContain('tileFadeThreshold');
      expect(code.fragment, kind).toContain('tileFadeSide');
      expect(code.fragment, kind).toContain('discard');
      expect(code.fragment, kind).toContain('52.9829189');
    }
  });
});
