// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The FIDELITY CORE. Exhaustive coverage of the background
// color-value parser: every form (#rrggbb, #rrggbbaa, color(r g b a),
// color(r,g,b,a) with 0..1 AND >1 HDR, all 9 named colors case-insensitive),
// plus malformed input (→ gray fallback, never throws). This is where
// "it looked wrong" starts, so each named constant is pinned exactly.
//
// PURE parser — plain node, no Babylon/DOM.
import { describe, expect, it, vi } from 'vitest';
import { parseVemlColorValue } from '../../src/scene/environment/vemlColorValue';

describe('parseVemlColorValue — hex forms (FromHex, 6/8 digits only)', () => {
  it('#rrggbb → r/g/b /255, alpha 1', () => {
    expect(parseVemlColorValue('#ff0000')).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    expect(parseVemlColorValue('#00ff00')).toEqual({ r: 0, g: 1, b: 0, a: 1 });
    const half = parseVemlColorValue('#808080');
    expect(half.r).toBeCloseTo(128 / 255, 6);
    expect(half.a).toBe(1);
  });

  it('#rrggbbaa → includes alpha /255', () => {
    const c = parseVemlColorValue('#12151cff');
    expect(c.r).toBeCloseTo(0x12 / 255, 6);
    expect(c.g).toBeCloseTo(0x15 / 255, 6);
    expect(c.b).toBeCloseTo(0x1c / 255, 6);
    expect(c.a).toBe(1);
    expect(parseVemlColorValue('#00000080').a).toBeCloseTo(128 / 255, 6);
  });

  it('is case-insensitive on hex digits', () => {
    expect(parseVemlColorValue('#FF0000')).toEqual(parseVemlColorValue('#ff0000'));
  });

  it('rejects 3/4-digit short form (primitives leniency, NOT background) → gray fallback', () => {
    // Hex accepts only 6 or 8 digits; #f00 is neither.
    const c = parseVemlColorValue('#f00');
    expect(c).toEqual({ r: 0.5, g: 0.5, b: 0.5, a: 0.5 });
  });
});

describe('parseVemlColorValue — color(r g b a) (FromColorValue; 1==FF, >1==HDR)', () => {
  it('space-separated, 4 components, 0..1', () => {
    expect(parseVemlColorValue('color(1 1 1 1)')).toEqual({ r: 1, g: 1, b: 1, a: 1 });
    expect(parseVemlColorValue('color(0 0 0 1)')).toEqual({ r: 0, g: 0, b: 0, a: 1 });
  });

  it('comma-separated (v4 leniency) parses identically', () => {
    expect(parseVemlColorValue('color(1,1,1,1)')).toEqual(parseVemlColorValue('color(1 1 1 1)'));
    expect(parseVemlColorValue('color(1, 0, 0, 1)')).toEqual({ r: 1, g: 0, b: 0, a: 1 });
  });

  it('3 components → alpha defaults to 1', () => {
    expect(parseVemlColorValue('color(1 0 0)')).toEqual({ r: 1, g: 0, b: 0, a: 1 });
  });

  it('HDR: values > 1 are PRESERVED (not clamped) — the intensity semantics', () => {
    expect(parseVemlColorValue('color(2 0 0 1)')).toEqual({ r: 2, g: 0, b: 0, a: 1 });
    expect(parseVemlColorValue('color(4 4 4 1)')).toEqual({ r: 4, g: 4, b: 4, a: 1 });
    expect(parseVemlColorValue('color(155 72 33 1)')).toEqual({ r: 155, g: 72, b: 33, a: 1 });
  });

  it('float components tolerated (v4 leniency over Unity Convert.ToInt32)', () => {
    expect(parseVemlColorValue('color(0.5 0.25 0.75 1)')).toEqual({
      r: 0.5,
      g: 0.25,
      b: 0.75,
      a: 1,
    });
  });

  it('is case-insensitive on the color( keyword', () => {
    expect(parseVemlColorValue('COLOR(1 0 0)')).toEqual({ r: 1, g: 0, b: 0, a: 1 });
  });

  it('wrong component count → gray fallback', () => {
    expect(parseVemlColorValue('color(1 2)')).toEqual({ r: 0.5, g: 0.5, b: 0.5, a: 0.5 });
    expect(parseVemlColorValue('color()')).toEqual({ r: 0.5, g: 0.5, b: 0.5, a: 0.5 });
    expect(parseVemlColorValue('color(1 2 3 4 5)')).toEqual({ r: 0.5, g: 0.5, b: 0.5, a: 0.5 });
  });

  it('non-numeric component → gray fallback', () => {
    expect(parseVemlColorValue('color(a b c)')).toEqual({ r: 0.5, g: 0.5, b: 0.5, a: 0.5 });
  });
});

describe('parseVemlColorValue — named colors (Unity constants, case-insensitive)', () => {
  // The EXACT 9 VEML color names + values (NOT HTML CSS).
  const cases: Array<[string, { r: number; g: number; b: number; a: number }]> = [
    ['white', { r: 1, g: 1, b: 1, a: 1 }],
    ['black', { r: 0, g: 0, b: 0, a: 1 }],
    ['gray', { r: 0.5, g: 0.5, b: 0.5, a: 1 }],
    ['grey', { r: 0.5, g: 0.5, b: 0.5, a: 1 }],
    ['red', { r: 1, g: 0, b: 0, a: 1 }],
    ['blue', { r: 0, g: 0, b: 1, a: 1 }],
    ['cyan', { r: 0, g: 1, b: 1, a: 1 }],
    ['magenta', { r: 1, g: 0, b: 1, a: 1 }],
    ['green', { r: 0, g: 1, b: 0, a: 1 }], // green = (0,1,0), NOT HTML (0,0.5,0)
  ];
  it.each(cases)('%s → the Unity constant', (name, expected) => {
    expect(parseVemlColorValue(name)).toEqual(expected);
  });

  it('yellow → Unity (1, 0.921569, 0.015686, 1)', () => {
    const c = parseVemlColorValue('yellow');
    expect(c.r).toBe(1);
    expect(c.g).toBeCloseTo(0.921569, 5);
    expect(c.b).toBeCloseTo(0.015686, 5);
    expect(c.a).toBe(1);
  });

  it('is case-insensitive (WHITE, Red, GrEeN)', () => {
    expect(parseVemlColorValue('WHITE')).toEqual({ r: 1, g: 1, b: 1, a: 1 });
    expect(parseVemlColorValue('Red')).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    expect(parseVemlColorValue('GrEeN')).toEqual({ r: 0, g: 1, b: 0, a: 1 });
  });

  it('an HTML name NOT in Unity`s 9 (e.g. orange) → gray fallback (conformance-bearing set is the 9)', () => {
    expect(parseVemlColorValue('orange')).toEqual({ r: 0.5, g: 0.5, b: 0.5, a: 0.5 });
  });
});

describe('parseVemlColorValue — malformed / absent (never throws → gray fallback)', () => {
  it('undefined → gray fallback (no warn — absence is not an error path)', () => {
    expect(parseVemlColorValue(undefined)).toEqual({ r: 0.5, g: 0.5, b: 0.5, a: 0.5 });
  });

  it('empty / whitespace → gray fallback', () => {
    expect(parseVemlColorValue('')).toEqual({ r: 0.5, g: 0.5, b: 0.5, a: 0.5 });
    expect(parseVemlColorValue('   ')).toEqual({ r: 0.5, g: 0.5, b: 0.5, a: 0.5 });
  });

  it('garbage strings → gray fallback, never throw', () => {
    for (const bad of ['#zzz', '#gggggg', 'notacolor', '#12', 'rgb(1,2,3)', '###']) {
      expect(() => parseVemlColorValue(bad)).not.toThrow();
      expect(parseVemlColorValue(bad)).toEqual({ r: 0.5, g: 0.5, b: 0.5, a: 0.5 });
    }
  });

  it('Object-prototype key names (constructor, __proto__, toString) → gray fallback, never a malformed {}', () => {
    // The named-color table is a plain object; without an own-property guard,
    // `constructor`/`__proto__` would resolve to Object.prototype members and
    // spread to an all-undefined rgba (→ a NaN clear color downstream).
    for (const bad of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
      expect(parseVemlColorValue(bad)).toEqual({ r: 0.5, g: 0.5, b: 0.5, a: 0.5 });
    }
  });

  it('warns on a malformed value (follows the codebase tolerance pattern)', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    parseVemlColorValue('notacolor');
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
