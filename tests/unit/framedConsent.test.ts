// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A world's question for the visitor (may it remember things, may it read
 * where they stand), asked inside the page the outer page frames.
 *
 * On the client's own page the card is at the bottom centre. Framed, that is
 * where the outer page floats its bar, and above the bar its cue to click the
 * world; its messages are at the top centre. None of those are in the frame,
 * so the frame's stylesheet keeps the card clear of where they are drawn,
 * from the outer stylesheet's own numbers.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '../..');
const framed = readFileSync(join(root, 'src/frame/framedPage.css'), 'utf8');
const outer = readFileSync(join(root, 'src/outer/outer.css'), 'utf8');

/** The declarations of the first rule in `css` that `opens` matches. */
const rule = (css: string, opens: RegExp): string => {
  const at = css.search(opens);
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};
/** A length in pixels read from a rule; NaN when the rule does not give it. */
const px = (text: string, property: string): number => Number(new RegExp(`(?:^|[\\s;{])${property}:\\s*(?:max\\()?(\\d+)px`).exec(text)?.[1] ?? NaN);

const bar = rule(outer, /^#outer-bar \{/m);
const cue = rule(outer, /^#outer-cue \{/m);
const message = rule(outer, /^\.outer-message \{/m);
const narrowOuter = outer.slice(outer.indexOf('@media (max-width: 720px), (pointer: coarse)'));
const narrowFramed = framed.slice(framed.indexOf('@media (max-width: 720px), (pointer: coarse)'));
/** The card's rule at a mouse's width, and the one that replaces it on a narrow window. */
const wide = rule(framed, /^\[data-webverse-consent\] \{/m);
const narrow = rule(narrowFramed, /^ {2}\[data-webverse-consent\] \{/m);

/** How far the card's bottom edge is above the window's, and how much of the window's height it never takes. */
const placed = (text: string): { bottom: number; less: number; floor: number } => {
  const height = /max-height: max\((\d+)px, calc\(100dvh - (\d+)px\)\) !important/.exec(text);
  return { bottom: Number(/bottom: (\d+)px !important/.exec(text)?.[1] ?? NaN), floor: Number(height?.[1] ?? NaN), less: Number(height?.[2] ?? NaN) };
};

/** The cue's height at `lines` lines, from its own rule: its padding and its 17 px words at 1.2. */
const cueHeight = (lines: number): number => 2 * px(cue, 'padding') + lines * 17 * 1.2;
/** A message's height with two lines of words and its row of buttons: its padding, 16 px words, a gap, a 44 px button. */
const MESSAGE_PX = 2 * px(message, 'padding') + 2 * 22 + 10 + 44;

describe('the outer page’s own numbers, which the frame’s stylesheet is written against', () => {
  it('are where this test reads them', () => {
    expect(px(bar, 'bottom')).toBe(20);
    expect(px(bar, 'min-height')).toBe(56);
    expect(px(cue, 'bottom')).toBe(104);
    expect(px(message, 'top')).toBe(20);
    expect(narrowOuter).toMatch(/\.outer-message \{\s*top: calc\(82px/);
    expect(narrowOuter).toMatch(/#outer-bar \{\s*top: max\(12px/);
  });
});

describe('a world’s question in a framed page', () => {
  it('sits above the bar and above the cue to click the world, with a mouse on a wide window', () => {
    const card = placed(wide);
    // The bar's top edge, and the cue's: on a window this wide the cue is one line.
    expect(card.bottom).toBeGreaterThanOrEqual(px(bar, 'bottom') + px(bar, 'min-height') + 8);
    expect(card.bottom).toBeGreaterThanOrEqual(px(cue, 'bottom') + cueHeight(1) + 8);
  });

  it('stops short of the outer page’s message at the top, and scrolls inside when it is long', () => {
    const card = placed(wide);
    expect(card.less).toBeGreaterThanOrEqual(card.bottom + px(message, 'top') + MESSAGE_PX + 8);
    expect(wide).toMatch(/overflow-y: auto/);
    // Never so short that a row's Allow and Block cannot be reached.
    expect(card.floor).toBeGreaterThanOrEqual(120);
  });

  it('on a narrow window sits above the cue at two lines, and stops short of the message under the bar', () => {
    const card = placed(narrow);
    expect(card.bottom).toBeGreaterThanOrEqual(px(cue, 'bottom') + cueHeight(2) + 8);
    expect(card.less).toBeGreaterThanOrEqual(card.bottom + 82 + MESSAGE_PX + 8);
    expect(card.floor).toBeGreaterThanOrEqual(120);
  });

  it('is clear of all three at the sizes people have', () => {
    type Box = { top: number; bottom: number };
    const overlaps = (a: Box, b: Box): boolean => a.top < b.bottom && b.top < a.bottom;
    for (const [w, h] of [
      [1920, 1080],
      [1280, 720],
      [1024, 600],
      [721, 560],
      [720, 800],
      [360, 640],
    ] as const) {
      const isNarrow = w <= 720;
      const card = placed(isNarrow ? narrow : wide);
      // The card at its tallest: every part of the page is centred, so only heights can meet.
      const box: Box = { top: h - card.bottom - Math.max(card.floor, h - card.less), bottom: h - card.bottom };
      const barBox: Box = isNarrow ? { top: 12, bottom: 12 + 56 } : { top: h - 20 - 56, bottom: h - 20 };
      const cueBox: Box = { top: h - 104 - cueHeight(w < 356 ? 2 : 1), bottom: h - 104 };
      const messageTop = isNarrow ? 82 : 20;
      const messageBox: Box = { top: messageTop, bottom: messageTop + MESSAGE_PX };
      expect(overlaps(box, barBox), `${w}x${h}: the bar`).toBe(false);
      expect(overlaps(box, cueBox), `${w}x${h}: the cue`).toBe(false);
      expect(overlaps(box, messageBox), `${w}x${h}: the message`).toBe(false);
    }
  });

  it('with the sticks shown keeps its place under the bar, whatever the rules above say', () => {
    const touch = rule(framed, /^\[data-webverse-touch\] \[data-webverse-consent\] \{/m);
    expect(touch).toMatch(/top: 82px !important/);
    expect(touch).toMatch(/bottom: auto !important/);
    expect(touch).toMatch(/max-height: calc\(100dvh - 400px\) !important/);
    // Two attributes outrank one, so the order of the rules does not decide it.
    expect(framed.indexOf('[data-webverse-touch] [data-webverse-consent] {')).toBeGreaterThan(-1);
  });
});
