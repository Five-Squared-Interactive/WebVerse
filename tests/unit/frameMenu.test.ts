// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The one thing the page around a frame may ask of it: to show the
 * client's own settings menu. The request is fixed and carries nothing; the
 * frame takes it only from the window around it, and only exactly as it is.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SHOW_MENU, isShowMenu, listenForShowMenu } from '../../src/frame/frameMenu';

const root = join(__dirname, '../..');

type Listener = (event: { source: unknown; data: unknown }) => void;
/** A frame's window, with a page around it, and the menu as the client draws it. */
function framed(options: { parent?: 'other' | 'self'; button?: boolean } = {}) {
  const listeners: Listener[] = [];
  const outer = { name: 'the page around' };
  const win = {
    parent: undefined as unknown,
    addEventListener: (_: 'message', fn: Listener) => void listeners.push(fn),
  };
  win.parent = options.parent === 'self' ? win : outer;
  document.body.innerHTML = '';
  if (options.button !== false) {
    const button = document.createElement('div');
    button.setAttribute('data-webverse-menu-button', '');
    document.body.appendChild(button);
  }
  const panel = document.createElement('div');
  panel.setAttribute('data-webverse-menu', '');
  panel.hidden = true;
  document.body.appendChild(panel);
  let shown = false;
  const menu = {
    open: vi.fn(() => {
      shown = true;
      panel.hidden = false;
    }),
    isOpen: () => shown,
  };
  listenForShowMenu(win, document, menu);
  const send = (source: unknown, data: unknown) => listeners.forEach((fn) => fn({ source, data }));
  return { win, outer, menu, panel, send };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the request to show the client\'s menu', () => {
  it('is exactly one field, its type, and nothing else is one', () => {
    expect(SHOW_MENU).toEqual({ type: 'webverse-show-menu' });
    expect(isShowMenu({ type: 'webverse-show-menu' })).toBe(true);
    for (const other of [
      { type: 'webverse-show-menu', url: 'https://elsewhere.example/' },
      { type: 'webverse-show-menu', worldFrame: 1 },
      { type: 'show-menu' },
      { type: 'WEBVERSE-SHOW-MENU' },
      'webverse-show-menu',
      ['webverse-show-menu'],
      null,
      undefined,
      {},
      Object.assign(Object.create({ extra: 1 }), { type: 'webverse-show-menu', more: true }),
    ]) {
      expect(isShowMenu(other), JSON.stringify(other)).toBe(false);
    }
    // A getter that throws is not one either, and does not throw here.
    const hostile = { get type(): string {
      throw new Error('no');
    } };
    expect(isShowMenu(hostile)).toBe(false);
  });

  it('opens the menu, as the round button does, and puts the keyboard in it', () => {
    const { outer, menu, panel, send } = framed();
    send(outer, { type: 'webverse-show-menu' });
    expect(menu.open).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(panel);
    // Already open: asked again, nothing changes (what the visitor was typing is kept).
    send(outer, { type: 'webverse-show-menu' });
    expect(menu.open).toHaveBeenCalledTimes(1);
  });

  it('is ignored from any window but the one around the frame: an embedded page, the frame itself, a stranger', () => {
    const { win, menu, send } = framed();
    send({ name: 'a page the world embedded' }, { type: 'webverse-show-menu' });
    send(win, { type: 'webverse-show-menu' });
    send(null, { type: 'webverse-show-menu' });
    expect(menu.open).not.toHaveBeenCalled();
  });

  it('is ignored with any field more, or in any other shape, even from the window around', () => {
    const { outer, menu, send } = framed();
    send(outer, { type: 'webverse-show-menu', url: 'https://elsewhere.example/' });
    send(outer, { type: 'show-menu' });
    send(outer, 'webverse-show-menu');
    expect(menu.open).not.toHaveBeenCalled();
  });

  it('is not listened for on a page with nothing around it', () => {
    const { win, menu, send } = framed({ parent: 'self' });
    send(win, { type: 'webverse-show-menu' });
    expect(menu.open).not.toHaveBeenCalled();
  });

  it('opens nothing where the world has taken the menu away', () => {
    const { outer, menu, send } = framed({ button: false });
    send(outer, { type: 'webverse-show-menu' });
    expect(menu.open).not.toHaveBeenCalled();
  });

  it('is listened for only by a page the bar wraps, from code loaded after the start', () => {
    const main = readFileSync(join(root, 'src/main.ts'), 'utf8');
    expect(main).toMatch(/import\('\.\/frame\/frameMenu'\)\.then\(\(m\) => m\.listenForShowMenu\(window, document, menu\)\)/);
    expect(main).not.toMatch(/from '\.\/frame\/frameMenu'/);
  });
});

describe('a page the bar wraps', () => {
  const main = readFileSync(join(root, 'src/main.ts'), 'utf8');
  const framedCss = readFileSync(join(root, 'src/frame/framedPage.css'), 'utf8');
  /** main.ts's own test of whether the page is wrapped, run against `win`. */
  const wrapsTest = (): ((win: { parent: unknown; location: { search: string } }) => boolean) => {
    const m = /if \((window\.parent !== window && new URLSearchParams\(window\.location\.search\)\.get\('bar'\) === '1')\) \{/.exec(main);
    expect(m, 'main.ts tests for the bar in one expression').not.toBeNull();
    return (win) => new Function('window', `return ${m![1]};`)(win) as boolean;
  };

  it('is one embedded, whose address the page with the bar marked: only then is the round button hidden, by a mark on its root', () => {
    const wrapped = wrapsTest();
    const outer = {};
    expect(wrapped({ parent: outer, location: { search: '?bar=1' } })).toBe(true);
    // Opened by itself, with the word: the round button shows, as on any page of its own.
    const alone = { parent: undefined as unknown, location: { search: '?bar=1' } };
    alone.parent = alone;
    expect(wrapped(alone)).toBe(false);
    // Embedded by a page with no bar, which did not mark it: the round button shows.
    expect(wrapped({ parent: outer, location: { search: '' } })).toBe(false);
    expect(wrapped({ parent: outer, location: { search: '?bar=0' } })).toBe(false);
    expect(main).toMatch(/document\.documentElement\.setAttribute\('data-webverse-wrapped', ''\)/);
    expect(framedCss).toMatch(/\[data-webverse-wrapped\] \[data-webverse-menu-button\]\s*\{\s*display:\s*none !important;\s*\}/);
    // Nothing else hides it: the framed page shows it wherever the bar does not wrap the client.
    expect(framedCss).not.toMatch(/\n\[data-webverse-menu-button\]\s*\{[^}]*display:\s*none/);
  });

  it('a published world\'s own page never reads the word', () => {
    const selfBoot = readFileSync(join(root, 'src/boot/selfBootCore.ts'), 'utf8');
    expect(selfBoot).not.toMatch(/data-webverse-wrapped|get\('bar'\)|frameMenu/);
  });

  it('keeps the word through the load for VR, with its place', async () => {
    const { vrAgainAddress, withoutVrAgain } = await import('../../src/xr/vrReload');
    const framed = 'https://l-abc.frames.example/frame.html?bar=1#world-url=https%3A%2F%2Fworlds.example%2Fa.veml';
    const again = new URL(vrAgainAddress(framed));
    expect(again.searchParams.get('bar')).toBe('1');
    expect(again.searchParams.get('vr')).toBe('again');
    expect(again.hash).toBe(new URL(framed).hash);
    expect(new URL(withoutVrAgain(again.href)).searchParams.get('bar')).toBe('1');
  });
});
