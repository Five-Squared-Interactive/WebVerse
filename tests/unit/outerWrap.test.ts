// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The outer page's words do not break where they should not.
 *
 * The Menu's Style row holds a picture, the word, and three choices. At
 * the widths the Menu is shown at, the word never breaks: it keeps its own
 * width, and when the choices do not fit beside it they go to a line of
 * their own, in equal thirds, each wide enough for its word. Elsewhere in
 * a panel a word breaks only when it is longer than a whole line (a long
 * address), and a heading, a row's words or a line that has to wrap does
 * so between words, without leaving one word alone on its last line.
 *
 * Widths are worked out from the stylesheet's own numbers, with each
 * character taken as wide as Inter's widest common letters, so the sums
 * err on the side of not fitting.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STRINGS } from '../../src/outer/outerStrings';

const css = readFileSync(join(__dirname, '../../src/outer/outer.css'), 'utf8');

/** The declarations of the first rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const start = css.indexOf(`\n${selector} {`);
  if (start < 0) throw new Error(`no rule for ${selector}`);
  return css.slice(start, css.indexOf('}', start));
}

/** A generous width for `text` in Inter at `px`, in px: wider than it renders. */
const textWidth = (text: string, px: number): number => text.length * px * 0.66;

/** The Menu panel's width and padding at each width it is shipped at, from outer.css. */
const PANELS = [
  { window: 'desktop', width: 420, padding: 24 },
  // On a phone the panel runs from 12 px in on each side, padded 22 px.
  { window: '390', width: 390 - 24, padding: 22 },
  { window: '360', width: 360 - 24, padding: 22 },
];
const ROW_PADDING = 10;
/** The choice's own padding (3 px a side) and its two gaps of 2 px. */
const CHOICE_FRAME = 3 * 2 + 2 * 2;
/** A choice's padding, a side, as the stylesheet has it. */
const CHOICE_BUTTON_PADDING = Number(/padding: 8px (\d+)px;/.exec(rule('#outer #outer-look-choice button'))?.[1] ?? NaN);

describe('the Menu\'s Style row', () => {
  it('the word Style keeps its width and never breaks', () => {
    const label = rule('#outer #outer-look > span');
    expect(label).toMatch(/flex: none;/);
    expect(label).toMatch(/white-space: nowrap;/);
  });

  it('the choices go to a line of their own when they do not fit beside the word, in equal thirds', () => {
    expect(rule('#outer #outer-look')).toMatch(/flex-wrap: wrap;/);
    const choice = rule('#outer #outer-look-choice');
    expect(choice).toMatch(/display: grid;/);
    expect(choice).toMatch(/grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/);
    // It fills whatever is left of its line, or the whole of a line of its own.
    expect(choice).toMatch(/flex: 1 0 auto;/);
    expect(choice).toMatch(/margin-left: 0;/);
  });

  it('each choice\'s word fits its third on a line of its own, at every width the Menu is shown at', () => {
    for (const panel of PANELS) {
      const line = panel.width - 2 * panel.padding - 2 * ROW_PADDING;
      const third = (line - CHOICE_FRAME) / 3;
      for (const word of [STRINGS.lookLight, STRINGS.lookDark, STRINGS.lookAuto]) {
        expect(textWidth(word, 14) + 2 * CHOICE_BUTTON_PADDING, `${word} at ${panel.window}`).toBeLessThanOrEqual(third);
      }
      expect(textWidth(STRINGS.look, 17) + 22 + 12, `Style at ${panel.window}`).toBeLessThanOrEqual(line);
    }
  });

  it('the third choice says Auto, and what it does in full when the pointer rests on it', () => {
    expect(STRINGS.lookAuto).toBe('Auto');
    expect(STRINGS.lookAutoTitle).toBe('Match my device');
  });
});

describe('words in a panel', () => {
  it('break inside a word only when it is longer than a whole line', () => {
    expect(rule('.outer-panel')).toMatch(/overflow-wrap: break-word;/);
    expect(rule('.outer-panel')).not.toMatch(/overflow-wrap: anywhere/);
  });

  it('a heading, a row\'s words, a label or a button that wraps does so in balanced lines; a paragraph keeps no one word on its last line', () => {
    expect(rule('#outer .outer-panel :is(h2, h3, label, button, a, .outer-row > span, #outer-services-heading)')).toMatch(/text-wrap: balance;/);
    expect(rule('#outer .outer-panel p')).toMatch(/text-wrap: pretty;/);
  });
});
