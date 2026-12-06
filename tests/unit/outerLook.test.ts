// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The outer page's glass can be read over any world.
 *
 * The bar and panels are translucent, so what is behind their words is
 * partly the world, and a world can be all white or all black. The colours
 * are read out of the stylesheet and the worst cases worked out: each kind
 * of text over each glass over each of those two worlds has to keep the
 * 4.5 to 1 that small text needs.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

type Rgb = [number, number, number];

const css = readFileSync(join(__dirname, '../../src/outer/outer.css'), 'utf8');

/** The custom properties of the first rule block that opens with `selector`. */
function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no rule for ${selector}`);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/(--[a-z-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
}
const hex = (value: string): Rgb => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16)) as Rgb;
/** `rgb(r g b / a)` laid over `under`. */
function over(value: string, under: Rgb): Rgb {
  const m = /rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)/.exec(value);
  if (!m) throw new Error(`not a colour with alpha: ${value}`);
  const a = Number(m[4]);
  return [1, 2, 3].map((i) => Number(m[i]) * a + under[i - 1]! * (1 - a)) as Rgb;
}
const luminance = (c: Rgb): number => {
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

describe.each([
  ['light', tokens('#outer')],
  ['dark', tokens("#outer[data-theme='dark']")],
])('the %s glass', (_, theme) => {
  it.each([
    ['a white world', WHITE],
    ['a black world', BLACK],
  ])('keeps its words readable over %s', (_world, world) => {
    const glass = over(theme['--glass']!, world);
    expect(contrast(hex(theme['--fg']!), glass)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(hex(theme['--fg-soft']!), glass)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(hex(theme['--link']!), glass)).toBeGreaterThanOrEqual(4.5);
    // The focus ring is a shape, not text: 3 to 1.
    expect(contrast(hex(theme['--focus']!), glass)).toBeGreaterThanOrEqual(3);
  });

  it('keeps the words on its filled buttons readable', () => {
    expect(contrast(hex(theme['--on-primary'] ?? '#ffffff'), hex(theme['--primary']!))).toBeGreaterThanOrEqual(4.5);
  });
});

describe('the two dark rules', () => {
  it('say the same thing: the device asking for dark and the visitor asking for it look alike', () => {
    const start = css.indexOf("#outer:not([data-theme='light']) {");
    const byDevice = Object.fromEntries([...css.slice(start, css.indexOf('}', start)).matchAll(/(--[a-z-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
    expect(byDevice).toEqual(tokens("#outer[data-theme='dark']"));
  });
});

// The address field has no edge of its own: the rounded section around it
// shows the focus. The ring every other field gets is square, and drawn on
// the address field as well it cuts across that section's rounded ends.
describe('the address field shows one focus ring, its section\'s', () => {
  /** [ids, classes and pseudo-classes, elements] of a selector without commas. */
  const specificity = (selector: string): [number, number, number] => [
    (selector.match(/#[\w-]+/g) ?? []).length,
    (selector.match(/\.[\w-]+|:(?!:)[\w-]+|\[[^\]]+\]/g) ?? []).length,
    (selector.replace(/#[\w-]+|\.[\w-]+|:{1,2}[\w-]+|\[[^\]]+\]/g, ' ').match(/[a-z][\w-]*/gi) ?? []).length,
  ];
  const outranks = (a: string, b: string): boolean => {
    const [x, y] = [specificity(a), specificity(b)];
    for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i]! > y[i]!;
    return css.indexOf(a) > css.indexOf(b);
  };
  /** Every rule whose selector list has a selector ending in `ending`, as [selector, body]. */
  const rulesFor = (ending: string): Array<[string, string]> =>
    [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap((m) =>
      m[1]!
        .split(',')
        .map((s) => s.replace(/\/\*[\s\S]*?\*\//g, '').trim())
        .filter((s) => s.endsWith(ending))
        .map((s): [string, string] => [s, m[2]!]),
    );

  it('the ring every field gets is still there to be taken off', () => {
    const [general] = rulesFor('input:focus-visible');
    expect(general?.[1]).toMatch(/outline:\s*2px solid/);
    expect(general?.[1]).toMatch(/box-shadow:/);
  });

  it('takes the square ring and its halo off the address field, with a rule the general one does not override', () => {
    const general = rulesFor('input:focus-visible')[0]![0];
    const own = rulesFor('#outer-address:focus-visible');
    expect(own).toHaveLength(1);
    const [selector, body] = own[0]!;
    expect(outranks(selector, general)).toBe(true);
    expect(body).toMatch(/outline:\s*(0|none)\b/);
    expect(body).toMatch(/box-shadow:\s*none\b/);
  });

  it('and the section around it carries the ring, rounded', () => {
    const [section] = rulesFor(':has(#outer-address:focus-visible)');
    expect(section?.[1]).toMatch(/outline:\s*2px solid var\(--focus\)/);
    expect(section?.[1]).toMatch(/border-radius:\s*22px/);
  });
});
