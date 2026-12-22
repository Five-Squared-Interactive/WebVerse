// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Under the WebVerse app the outer page floats its bar over the world frame. On a wide window with a mouse that bar
 * is at the bottom, where the frame's editing sits: the dock (the bar's slots and the Build button), the "Sign in to
 * edit" notice, and the Build panel. Those sit above the outer bar there. On a narrow window, or with a finger, the
 * outer bar is at the top, and the dock keeps its own place at the bottom (between the sticks, or above them).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '../..');
const framed = readFileSync(join(root, 'src/frame/framedPage.css'), 'utf8');
const outer = readFileSync(join(root, 'src/outer/outer.css'), 'utf8');

/** The text of the first `@media <query> {` block in `css` that mentions `marker`, or ''. */
function mediaBlock(css: string, query: string, marker: string): string {
  let from = 0;
  for (;;) {
    const at = css.indexOf(`@media ${query} {`, from);
    if (at < 0) return '';
    let depth = 0;
    let end = at;
    for (let i = css.indexOf('{', at); i < css.length; i++) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}' && --depth === 0) {
        end = i;
        break;
      }
    }
    const block = css.slice(at, end + 1);
    if (block.includes(marker)) return block;
    from = end + 1;
  }
}
/** The declarations of the rule whose selector list includes `selector`, in `css`. */
function ruleWith(css: string, selector: string): string {
  const at = css.indexOf(selector);
  if (at < 0) return '';
  return css.slice(css.indexOf('{', at), css.indexOf('}', at));
}

describe('the frame’s editing, under the outer page’s bar', () => {
  // The outer bar at the bottom of a wide window: its distance from the bottom and its height, from outer.css.
  const bar = ruleWith(outer, '#outer-bar {');
  const barBottom = Number(/bottom: max\((\d+)px, env\(safe-area-inset-bottom\)\)/.exec(bar)?.[1]);
  const barHeight = Number(/min-height: (\d+)px/.exec(bar)?.[1]);
  const wide = mediaBlock(framed, '(min-width: 721px) and (pointer: fine)', '[data-placements-dock]');

  it('reads the outer bar where outer.css puts it', () => {
    expect([barBottom, barHeight]).toEqual([20, 56]);
  });

  it('on a wide window with a mouse, the dock and the sign-in notice sit above the bar, with a gap', () => {
    for (const selector of ['[data-placements-dock]', '[data-placements-sign-in]']) {
      const r = ruleWith(wide, selector);
      const bottom = Number(/bottom: (\d+)px !important/.exec(r)?.[1]);
      expect(bottom, selector).toBeGreaterThanOrEqual(barBottom + barHeight + 12);
    }
  });

  it('there, the Build panel stops short of the bar', () => {
    const r = ruleWith(wide, '[data-build-panel]');
    const less = Number(/max-height: calc\(100dvh - (\d+)px\) !important/.exec(r)?.[1]);
    // Centred, it leaves half of `less` below it: enough for the bar and a gap.
    expect(less / 2, '[data-build-panel]').toBeGreaterThanOrEqual(barBottom + barHeight + 12);
  });

  it('on a narrow window or with a finger, where the outer bar is at the top, nothing moves the dock or the notice', () => {
    const narrow = mediaBlock(framed, '(max-width: 720px), (pointer: coarse)', '[data-webverse-menu-button]');
    expect(narrow).not.toBe('');
    for (const css of [narrow, framed.replace(wide, '')])
      for (const selector of ['[data-placements-dock]', '[data-placements-sign-in]']) expect(css.includes(selector), selector).toBe(false);
  });

  it('there, the Build panel, centred, starts below the bar at the top, even on a short phone', () => {
    // The outer bar at the top of a narrow window: its distance from the top, from outer.css; its height is the same.
    const narrowOuter = mediaBlock(outer, '(max-width: 720px), (pointer: coarse)', '#outer-bar');
    const barTop = Number(/top: max\((\d+)px, env\(safe-area-inset-top\)\)/.exec(ruleWith(narrowOuter, '#outer-bar {'))?.[1]);
    expect(barTop).toBe(12);
    const narrow = mediaBlock(framed, '(max-width: 720px), (pointer: coarse)', '[data-build-panel]');
    const less = Number(/max-height: calc\(100dvh - (\d+)px\) !important/.exec(ruleWith(narrow, '[data-build-panel]'))?.[1]);
    expect(less / 2, '[data-build-panel]').toBeGreaterThanOrEqual(barTop + barHeight + 12);
  });
});
