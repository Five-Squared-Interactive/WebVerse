// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The planet view's look as numbers (gradeFocus.ts): the world's `.cube`
 * table read and laid out for the pass, the hints read, and the focus that
 * softens only the far ground, and only from high up.
 */
import { describe, expect, it } from 'vitest';
import { FOCUS, blurShare, cubeStrip, focusAt, focusOf, gradeColour, gradeOf, maxBlurPx, parseCube, type Vec3 } from '../../src/scene/planet/gradeFocus';

/** A `.cube` table of `size`, each colour mapped by `fn`, red changing fastest. */
const cube = (size: number, fn: (c: Vec3) => Vec3, head = '') => {
  const lines = [head, `LUT_3D_SIZE ${size}`];
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) lines.push(fn([r / (size - 1), g / (size - 1), b / (size - 1)]).map((x) => x.toFixed(6)).join(' '));
  return lines.join('\n');
};
const identity = (c: Vec3): Vec3 => c;
const warm = (c: Vec3): Vec3 => [Math.min(1, c[0] * 1.1), c[1], c[2] * 0.8];

describe('a world’s .cube table', () => {
  it('is read with its size, its domain and its entries in order, red fastest', () => {
    const read = parseCube(cube(3, warm, '# a warm evening\nTITLE "warm"\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1'));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.lut.size).toBe(3);
    expect(read.lut.domainMin).toEqual([0, 0, 0]);
    expect(read.lut.domainMax).toEqual([1, 1, 1]);
    // The second entry is red one step up, green and blue at none.
    expect([...read.lut.data.slice(3, 6)]).toEqual([0.55, 0, 0].map((x) => Math.fround(x)));
    // The last is white, warmed.
    expect([...read.lut.data.slice(-3)].map((x) => +x.toFixed(5))).toEqual([1, 1, 0.8]);
  });

  it('is refused, with a reason, when it is not a 3D table of the size it says', () => {
    for (const bad of [
      'LUT_1D_SIZE 4\n0 0 0',
      'LUT_3D_SIZE 2\n0 0 0',
      'LUT_3D_SIZE 99\n0 0 0',
      '0 0 0',
      cube(2, identity) + '\n1 1 1',
      cube(2, identity).replace('1.000000 1.000000 1.000000', '1 x 1'),
      'LUT_3D_SIZE 2\nDOMAIN_MIN 1 1 1\nDOMAIN_MAX 0 0 0\n' + cube(2, identity).split('\n').slice(2).join('\n'),
      '<!doctype html><title>Not found</title>',
      '',
    ]) {
      const read = parseCube(bad);
      expect(read.ok, bad.slice(0, 40)).toBe(false);
      if (!read.ok) expect(read.reason.length).toBeGreaterThan(0);
    }
  });

  it('is laid out as a strip of its blue slices, red across and green down', () => {
    const read = parseCube(cube(4, identity));
    if (!read.ok) throw new Error(read.reason);
    const strip = cubeStrip(read.lut);
    expect([strip.width, strip.height]).toEqual([16, 4]);
    const px = (x: number, y: number) => [...strip.pixels.slice((y * 16 + x) * 4, (y * 16 + x) * 4 + 4)];
    // Slice b = 2 begins at x = 8; at r = 1, g = 3 it holds (1/3, 1, 2/3).
    expect(px(8 + 1, 3)).toEqual([85, 255, 170, 255]);
    expect(px(0, 0)).toEqual([0, 0, 0, 255]);
    expect(px(15, 3)).toEqual([255, 255, 255, 255]);
  });

  it('maps a colour between its entries: the identity leaves it, a warm table warms it', () => {
    const id = parseCube(cube(5, identity));
    const w = parseCube(cube(17, warm));
    if (!id.ok || !w.ok) throw new Error('unread');
    const c: Vec3 = [0.3, 0.55, 0.71];
    gradeColour(id.lut, c).forEach((x, i) => expect(x).toBeCloseTo(c[i]!, 6));
    const g = gradeColour(w.lut, c);
    expect(g[0]).toBeCloseTo(0.33, 6);
    expect(g[1]).toBeCloseTo(0.55, 6);
    expect(g[2]).toBeCloseTo(0.568, 6);
  });
});

describe('the world’s look as its hints ask', () => {
  const hints = (h: Record<string, string>) => (name: string) => h[name] ?? 'auto';
  const base = 'https://worlds.example/a/world.veml';

  it('grades nothing by default, or when the world says none, or on a tier that does not grade', () => {
    expect(gradeOf(hints({}), true, base)).toBeNull();
    expect(gradeOf(hints({ 'planet.grade': 'none' }), true, base)).toBeNull();
    expect(gradeOf(hints({ 'planet.grade': 'looks/warm.cube' }), false, base)).toBeNull();
  });

  it('grades with the world’s own table, its URL taken from beside the world', () => {
    expect(gradeOf(hints({ 'planet.grade': 'looks/warm.cube' }), true, base)).toBe('https://worlds.example/a/looks/warm.cube');
    expect(gradeOf(hints({ 'planet.grade': 'https://cdn.example/x.cube' }), true, base)).toBe('https://cdn.example/x.cube');
  });

  it('takes a table only over http(s), or beside a world served some other way', () => {
    for (const v of ['data:text/plain,LUT_3D_SIZE%202', 'javascript:alert(1)', 'file:///C:/looks/warm.cube', 'blob:https://worlds.example/0f3c', 'ftp://worlds.example/warm.cube']) {
      expect(gradeOf(hints({ 'planet.grade': v }), true, base), v).toBeNull();
    }
    expect(gradeOf(hints({ 'planet.grade': 'http://cdn.example/x.cube' }), true, base)).toBe('http://cdn.example/x.cube');
    expect(gradeOf(hints({ 'planet.grade': '//cdn.example/x.cube' }), true, base)).toBe('https://cdn.example/x.cube');
    // A world opened from a folder takes its table from beside it, as every VEML URL does.
    expect(gradeOf(hints({ 'planet.grade': 'looks/warm.cube' }), true, 'file:///C:/worlds/a/world.veml')).toBe('file:///C:/worlds/a/looks/warm.cube');
  });

  it('softens the far ground only where the world asks, and not on a tier that does not', () => {
    // Off by default: a visitor gets no blur the world did not ask for.
    expect(focusOf(hints({}), true)).toBe(false);
    expect(focusOf(hints({ 'planet.focus': 'auto' }), true)).toBe(false);
    expect(focusOf(hints({ 'planet.focus': 'none' }), true)).toBe(false);
    expect(focusOf(hints({ 'planet.focus': 'on' }), true)).toBe(true);
    expect(focusOf(hints({ 'planet.focus': 'on' }), false)).toBe(false);
  });

  it('follows the visitor’s own choice over the world’s: off never softens, on always does where the tier can', () => {
    // The visitor's `auto` is the world's choice.
    expect(focusOf(hints({ 'planet.focus': 'on' }), true, 'auto')).toBe(true);
    expect(focusOf(hints({}), true, 'auto')).toBe(false);
    // Off wins over a world that asks.
    expect(focusOf(hints({ 'planet.focus': 'on' }), true, 'off')).toBe(false);
    // On draws it where the world did not ask, and even where it said none: the visitor's eyes are theirs.
    expect(focusOf(hints({}), true, 'on')).toBe(true);
    expect(focusOf(hints({ 'planet.focus': 'none' }), true, 'on')).toBe(true);
    // A tier that cannot draw it never does.
    expect(focusOf(hints({}), false, 'on')).toBe(false);
  });
});

describe('the focus', () => {
  it('is nothing at all while the visitor stands, walks or jumps', () => {
    for (const h of [0, 1.7, 5, 12, FOCUS.fromM]) expect(focusAt(h)).toBeNull();
  });

  it('grows as the eye rises, whole from high up, its focus a few times the eye’s height off', () => {
    const low = focusAt(40)!;
    const high = focusAt(500)!;
    expect(low.strength).toBeGreaterThan(0);
    expect(low.strength).toBeLessThan(0.2);
    expect(high.strength).toBe(1);
    expect(high.distanceM).toBe(500 * FOCUS.perHeight);
  });

  it('never blurs what is nearer than the focus, and blurs the far ground the further it lies', () => {
    const { distanceM } = focusAt(300)!;
    expect(blurShare(2, distanceM)).toBe(0);
    expect(blurShare(distanceM, distanceM)).toBe(0);
    expect(blurShare(distanceM * 2, distanceM)).toBeCloseTo(0.5, 9);
    expect(blurShare(distanceM * 10, distanceM)).toBeCloseTo(0.9, 9);
    expect(blurShare(Infinity, distanceM)).toBe(1);
  });

  it('is a few pixels across at its widest, wider on a taller view', () => {
    expect(maxBlurPx(1080)).toBeCloseTo(FOCUS.maxPx, 9);
    expect(maxBlurPx(720)).toBeLessThan(maxBlurPx(1440));
    expect(maxBlurPx(2160)).toBeLessThan(10);
  });
});
