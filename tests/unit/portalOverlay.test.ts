// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The card a visitor sees when they aim at a door: its name, the site it
 * leads to, and what to do. The site is the one line the world's author
 * does not write.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PORTAL_CARD_ATTR, PORTAL_LABEL_ATTR, cardCorner, createPortalOverlay, doorSite, type PortalOverlay } from '../../src/interaction/portalOverlay';

let overlay: PortalOverlay | undefined;
const card = (): HTMLElement => document.querySelector<HTMLElement>(`[${PORTAL_CARD_ATTR}]`)!;
const lines = (): string[] => [...card().children].map((line) => line.textContent ?? '');

afterEach(() => {
  overlay?.dispose();
  overlay = undefined;
});

describe('the site a door leads to', () => {
  it('is the host of the address the client resolved', () => {
    expect(doorSite('https://worlds.example/station/index.veml')).toBe('worlds.example');
    expect(doorSite('http://localhost:4173/worlds/overlook/index.veml')).toBe('localhost:4173');
  });

  it('is nothing for an address that names no site', () => {
    expect(doorSite('not an address')).toBe('');
    expect(doorSite('data:text/plain,x')).toBe('');
    expect(doorSite('')).toBe('');
  });
});

describe('the door card', () => {
  it('says the door\'s name, the site it leads to, and what to do', () => {
    overlay = createPortalOverlay(document);
    expect(card().style.display).toBe('none');
    overlay.showFocus('Subway station', 'https://worlds.example/station/index.veml', null);
    expect(card().style.display).not.toBe('none');
    expect(lines()).toEqual(['Subway station', 'On worlds.example', 'Click to go through']);
    overlay.hideFocus();
    expect(card().style.display).toBe('none');
  });

  it('put up by a tap, it says to tap again; by the pointer again, to click', () => {
    overlay = createPortalOverlay(document);
    overlay.showFocus('Subway station', 'https://worlds.example/station/index.veml', { x: 10, y: 10 }, 'tap');
    expect(lines()).toEqual(['Subway station', 'On worlds.example', 'Tap again to go through']);
    overlay.showFocus('Subway station', 'https://worlds.example/station/index.veml', { x: 10, y: 10 });
    expect(lines()).toEqual(['Subway station', 'On worlds.example', 'Click to go through']);
  });

  it('the name is the one line the author writes: a door called for another site still says where it really leads', () => {
    overlay = createPortalOverlay(document);
    overlay.showFocus('Back to the lobby, on bank.example', 'https://elsewhere.example/x.veml', null);
    expect(lines()[1]).toBe('On elsewhere.example');
    // The author's text is in the one element other code reads as the label, as text.
    const label = document.querySelector(`[${PORTAL_LABEL_ATTR}]`)!;
    expect(label.textContent).toBe('Back to the lobby, on bank.example');
    overlay.showFocus('<b>x</b>', 'https://elsewhere.example/x.veml', null);
    expect(label.querySelector('b')).toBeNull();
    expect(label.textContent).toBe('<b>x</b>');
  });

  it('with no site to name, says none sooner than repeat the author', () => {
    overlay = createPortalOverlay(document);
    overlay.showFocus('Somewhere', 'not an address', null);
    expect(lines()).toEqual(['Somewhere', '', 'Click to go through']);
    expect((card().children[1] as HTMLElement).style.display).toBe('none');
  });

  it('sits at the pointer while the pointer is free, and in the middle when the world holds it', () => {
    overlay = createPortalOverlay(document);
    overlay.showFocus('Overlook', 'https://worlds.example/o.veml', { x: 120, y: 80 });
    expect(card().style.left).toBe('136px');
    expect(card().style.top).toBe('96px');
    expect(card().style.transform).toBe('none');
    overlay.placeFocus({ x: 300, y: 200 });
    expect(card().style.left).toBe('316px');
    overlay.placeFocus(null);
    expect(card().style.left).toBe('50%');
    expect(card().style.transform).toContain('translateX(-50%)');
  });

  describe('stays inside the window', () => {
    const view = { width: 1128, height: 617 };
    const size = { width: 240, height: 96 };

    it('down and to the right of the pointer where there is room', () => {
      expect(cardCorner({ x: 120, y: 80 }, size, view)).toEqual({ left: 136, top: 96 });
    });

    it('to the left of the pointer when it would run off the right edge', () => {
      const at = cardCorner({ x: 1100, y: 80 }, size, view);
      expect(at.left).toBe(1100 - 16 - 240);
      expect(at.left + size.width).toBeLessThanOrEqual(view.width - 12);
    });

    it('above the pointer when it would run into the bottom, where the page around it floats its bar on a wide window', () => {
      const at = cardCorner({ x: 400, y: 500 }, size, view);
      expect(at.top).toBe(500 - 16 - 96);
      expect(at.top + size.height).toBeLessThanOrEqual(view.height - 80);
    });

    it('on a narrow window the bar is at the top, and only a small margin is kept at the bottom', () => {
      const narrow = { width: 390, height: 844 };
      expect(cardCorner({ x: 40, y: 700 }, size, narrow).top).toBe(716);
    });

    it('never off any edge, even where it fits nowhere well', () => {
      const tiny = { width: 200, height: 150 };
      const at = cardCorner({ x: 190, y: 140 }, size, tiny);
      expect(at.left).toBeGreaterThanOrEqual(12);
      expect(at.top).toBeGreaterThanOrEqual(12);
    });
  });

  it('takes no click from the world, and is announced', () => {
    overlay = createPortalOverlay(document);
    expect(card().style.pointerEvents).toBe('none');
    expect(card().getAttribute('role')).toBe('status');
  });
});

describe('where the door card\'s code is', () => {
  it('is not in the first paint: the code that aims at doors asks for it when a world has one', () => {
    const source = readFileSync(join(__dirname, '../../src/interaction/portalInteraction.ts'), 'utf8');
    expect(source).toMatch(/import\(['"]\.\/portalOverlay['"]\)/);
    expect(source).not.toMatch(/^import \{[^}]*\} from ['"]\.\/portalOverlay['"]/m);
    expect(source).toMatch(/^import type \{[^}]*\} from ['"]\.\/portalOverlay['"]/m);
  });
});
