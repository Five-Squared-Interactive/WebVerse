// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * WebVerse refuses to run inside another page. It is StraightFour's host and
 * keeps what every world keeps; a page that put WebVerse in a frame of its
 * own could lay its own controls over WebVerse's bar. A page's policy cannot
 * say `frame-ancestors` from markup, so WebVerse looks for itself when it
 * starts: in a frame, it says so in plain words and builds nothing.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { framedByAnother, refuseFramed } from '../../src/outer/outerFramed';

describe('WebVerse inside another page', () => {
  it('knows when it is the top page, and when it is not, or cannot tell', () => {
    const own = {} as { top: unknown; self: unknown };
    own.top = own;
    own.self = own;
    expect(framedByAnother(own)).toBe(false);
    expect(framedByAnother({ top: {}, self: {} })).toBe(true);
    const hidden = { self: {} } as { top: unknown; self: unknown };
    Object.defineProperty(hidden, 'top', { get: () => { throw new DOMException('denied', 'SecurityError'); } });
    expect(framedByAnother(hidden)).toBe(true);
  });

  it('says so in plain words, as text, and builds nothing', () => {
    document.body.innerHTML = '<div id="x"></div>';
    refuseFramed(document);
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
    expect(document.body.textContent).toMatch(/WebVerse/);
    expect(document.body.children).toHaveLength(1);
    expect(document.body.firstElementChild!.children).toHaveLength(0);
  });

  it('is what the page does first, after narrowing its policy, before it builds anything', () => {
    const main = readFileSync(join(__dirname, '../../src/outer/outerMain.ts'), 'utf8');
    const narrow = main.indexOf('narrowFormAction(document');
    const check = main.indexOf('framedByAnother(window)');
    // Mounted with or without the options the address gave it (a world pass taken off the address).
    const mount = main.indexOf('mountOuterPage(window, document');
    expect(narrow).toBeGreaterThan(-1);
    expect(check).toBeGreaterThan(narrow);
    expect(mount).toBeGreaterThan(check);
  });
});
