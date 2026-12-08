// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */

/**
 * The converter's windows show how a conversion is going and nothing else:
 * the page is covered, under its card, before anything else is started.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BLEND_WINDOW_COVER_CSS, coverBlendWindow } from '../../src/import/blendHandback';

const windowAt = (href: string, framed = false): { parent: unknown; location: { href: string } } => {
  const win: { parent: unknown; location: { href: string } } = { parent: null, location: { href } };
  win.parent = framed ? {} : win;
  return win;
};

afterEach(() => {
  document.documentElement.removeAttribute('data-webverse-blend-window');
  for (const style of [...document.head.querySelectorAll('style')]) style.remove();
});

describe("the converter's windows", () => {
  for (const word of ['convert', 'take']) {
    it(`the ${word} window is covered, once`, () => {
      const win = windowAt(`https://files.example/import.html?blend=${word}`);
      expect(coverBlendWindow(document, win)).toBe(true);
      expect(coverBlendWindow(document, win)).toBe(true);
      expect(document.documentElement.hasAttribute('data-webverse-blend-window')).toBe(true);
      expect([...document.head.querySelectorAll('style')].filter((s) => s.textContent === BLEND_WINDOW_COVER_CSS)).toHaveLength(1);
    });
  }

  it('a page that is not one of them, or is inside another page, is left as it is', () => {
    expect(coverBlendWindow(document, windowAt('https://files.example/import.html'))).toBe(false);
    expect(coverBlendWindow(document, windowAt('https://files.example/import.html?blend=convert', true))).toBe(false);
    expect(document.documentElement.hasAttribute('data-webverse-blend-window')).toBe(false);
    expect(document.head.querySelector('style')).toBeNull();
  });

  it('the cover fills the window, and only the card is above it', () => {
    expect(BLEND_WINDOW_COVER_CSS).toContain('html[data-webverse-blend-window]::before{content:"";position:fixed;inset:0;z-index:2147483000;background:#141418}');
    expect(BLEND_WINDOW_COVER_CSS).toContain('html[data-webverse-blend-window] [data-webverse-import]{z-index:2147483001}');
  });

  it('the page covers itself before it decides whether to start the engine', () => {
    const main = readFileSync(join(process.cwd(), 'src', 'main.ts'), 'utf8');
    const cover = main.indexOf('coverBlendWindow(document, window);');
    expect(cover).toBeGreaterThan(-1);
    expect(main.indexOf('if (startsWithoutEngine(document, window')).toBeGreaterThan(cover);
  });
});
