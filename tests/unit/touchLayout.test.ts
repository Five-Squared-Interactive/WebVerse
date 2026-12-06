// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * Touch: nothing of the client's own sits over the sticks and their
 * buttons, the page says when it is showing them, and a device that
 * switches between touch and a mouse after the page loaded is offered a
 * reload to get the controls it now needs.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TOUCH_MARK, createTouchInput } from '../../src/input/touchInput';
import { STICK_BASE_PX, STICK_INSET_PX, TOUCH_BUTTON_BOTTOM_PX, TOUCH_BUTTON_PX } from '../../src/input/touchButtons';
import { SWITCH_LINE_ID, SWITCH_WORDS, offerReloadOnSwitch, watchTouchPrimary } from '../../src/input/touchSwitch';

const root = join(__dirname, '../..');
const W = 390;
const H = 844;
type Box = { left: number; top: number; right: number; bottom: number };
const overlaps = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
/** The two sticks and the three round buttons, at 390 by 844, from the client's own numbers. */
const controls = (): Record<string, Box> => {
  const stickTop = H - STICK_INSET_PX - STICK_BASE_PX;
  const buttonOffset = STICK_INSET_PX + (STICK_BASE_PX - TOUCH_BUTTON_PX) / 2;
  const button = (side: 'left' | 'right', bottom: number): Box => {
    const left = side === 'left' ? buttonOffset : W - buttonOffset - TOUCH_BUTTON_PX;
    return { left, right: left + TOUCH_BUTTON_PX, top: H - bottom - TOUCH_BUTTON_PX, bottom: H - bottom };
  };
  return {
    move: { left: STICK_INSET_PX, right: STICK_INSET_PX + STICK_BASE_PX, top: stickTop, bottom: H - STICK_INSET_PX },
    look: { left: W - STICK_INSET_PX - STICK_BASE_PX, right: W - STICK_INSET_PX, top: stickTop, bottom: H - STICK_INSET_PX },
    jump: button('right', TOUCH_BUTTON_BOTTOM_PX),
    fly: button('right', TOUCH_BUTTON_BOTTOM_PX + TOUCH_BUTTON_PX + 12),
    left: button('left', TOUCH_BUTTON_BOTTOM_PX),
  };
};

afterEach(() => {
  document.body.innerHTML = '';
  document.documentElement.removeAttribute(TOUCH_MARK);
});

describe('the page says when it shows the sticks', () => {
  it('marks its root while touch input is mounted, and takes the mark off when it goes', () => {
    const input = createTouchInput(document as never, {});
    expect(document.documentElement.hasAttribute(TOUCH_MARK)).toBe(true);
    expect(TOUCH_MARK).toBe('data-webverse-touch');
    input.dispose();
    expect(document.documentElement.hasAttribute(TOUCH_MARK)).toBe(false);
  });
});

describe('nothing of the client\'s own is over the sticks and buttons', () => {
  const framed = readFileSync(join(root, 'src/frame/framedPage.css'), 'utf8');
  const importMode = readFileSync(join(root, 'src/import/importMode.ts'), 'utf8');

  /** The declarations of `selector`'s one rule in `css`, or '' when it has none. */
  const rule = (css: string, selector: string): string => {
    const at = css.indexOf(`${selector} {`);
    return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
  };

  it('in a framed page with the sticks shown, the Enter VR button and its line, the import card, a passing notice and a world\'s question are under the bar, above every control', () => {
    const vrRule = rule(framed, '[data-webverse-touch] [data-webverse-xr-button]');
    expect(vrRule).toMatch(/top: 82px !important/);
    expect(vrRule).toMatch(/bottom: auto !important/);
    const noteRule = rule(framed, '[data-webverse-touch] #webverse-xr-note');
    expect(noteRule).toMatch(/top: 134px !important/);
    expect(noteRule).toMatch(/bottom: auto !important/);
    const vr: Box = { left: W - 12 - 44, right: W - 12, top: 82, bottom: 126 };
    for (const [name, box] of Object.entries(controls())) expect(overlaps(vr, box), `vr over ${name}`).toBe(false);
    for (const [selector, top, less] of [
      ['[data-webverse-touch] [data-webverse-import]', 82, 400],
      // A passing notice keeps clear of the menu and Enter VR buttons at the ends of the row under the bar.
      ['[data-webverse-touch] [data-webverse-feedback-toast]', 140, 460],
      ['[data-webverse-touch] [data-webverse-consent]', 82, 400],
    ] as const) {
      const r = rule(framed, selector);
      expect(r, selector).toMatch(new RegExp(`top: ${top}px !important`));
      expect(r, selector).toMatch(/bottom: auto !important/);
      expect(r, selector).toMatch(new RegExp(`max-height: calc\\(100dvh - ${less}px\\) !important`));
      expect(r, selector).toMatch(/overflow-y: auto/);
      // At its tallest, from its top down: it ends 318 px above the bottom, above the highest button.
      const card: Box = { left: 12, right: W - 12, top, bottom: top + H - less };
      for (const [name, box] of Object.entries(controls())) expect(overlaps(card, box), `${selector} over ${name}`).toBe(false);
    }
  });

  it('on the client\'s own page with the sticks shown, the import card is at the top, under the menu button, above every control', () => {
    expect(importMode).toMatch(/\[data-webverse-touch\] \[data-webverse-import\]\{top:64px;bottom:auto;max-height:calc\(100vh - 400px\);overflow-y:auto\}/);
    const card: Box = { left: 12, right: W - 12, top: 64, bottom: 64 + H - 400 };
    for (const [name, box] of Object.entries(controls())) expect(overlaps(card, box), name).toBe(false);
  });
});

describe('a device that switches between touch and a mouse after the page loaded', () => {
  /** A window whose touch answer the test flips, as a device switching modes does. */
  function switchingWindow(coarse: boolean, touchPoints = 5) {
    const listeners = new Set<() => void>();
    const query = { matches: coarse, addEventListener: (_: string, fn: () => void) => void listeners.add(fn) };
    const win = { matchMedia: () => query, navigator: { maxTouchPoints: touchPoints } };
    return { win, flip: (to: boolean) => ((query.matches = to), listeners.forEach((fn) => fn())) };
  }

  it('is told only when the answer flips', () => {
    const { win, flip } = switchingWindow(false);
    const told: boolean[] = [];
    watchTouchPrimary(win, (touch) => told.push(touch));
    flip(false);
    expect(told).toEqual([]);
    flip(true);
    flip(true);
    flip(false);
    expect(told).toEqual([true, false]);
  });

  it('never throws where the browser cannot watch', () => {
    expect(() => watchTouchPrimary({}, () => undefined)).not.toThrow();
    expect(() => watchTouchPrimary({ matchMedia: () => ({ matches: false }) }, () => undefined)).not.toThrow();
    expect(() =>
      watchTouchPrimary(
        {
          matchMedia: () => {
            throw new Error('no');
          },
        },
        () => undefined,
      ),
    ).not.toThrow();
  });

  it('is offered a reload, by a press of its own, to get the controls it now needs; nothing reloads by itself', () => {
    const { win, flip } = switchingWindow(false);
    const reload = vi.fn();
    offerReloadOnSwitch(document, { ...win, location: { reload } }, false);
    expect(document.getElementById(SWITCH_LINE_ID)).toBeNull();
    flip(true);
    const line = document.getElementById(SWITCH_LINE_ID)!;
    expect(line.querySelector('button')!.textContent).toBe(SWITCH_WORDS.toTouch);
    expect(reload).not.toHaveBeenCalled();
    flip(false);
    // Back as it was: nothing to offer.
    expect(document.getElementById(SWITCH_LINE_ID)).toBeNull();
    const fromTouch = switchingWindow(true);
    offerReloadOnSwitch(document, { ...fromTouch.win, location: { reload } }, true);
    fromTouch.flip(false);
    const button = document.getElementById(SWITCH_LINE_ID)!.querySelector('button')!;
    expect(button.textContent).toBe(SWITCH_WORDS.toMouse);
    button.click();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(SWITCH_WORDS).toEqual({ toTouch: 'Reload for touch controls', toMouse: 'Reload for mouse and keyboard' });
  });

  it('the client\'s page watches from code it loads after it has started, not at first paint', () => {
    const main = readFileSync(join(root, 'src/main.ts'), 'utf8');
    expect(main).toMatch(/import\('\.\/input\/touchSwitch'\)\.then\(\(m\) => m\.offerReloadOnSwitch\(document, window, touchPrimary\)\)/);
    expect(main).not.toMatch(/import \{[^}]*\} from '\.\/input\/touchSwitch'/);
  });
});
