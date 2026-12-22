// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT
// @vitest-environment jsdom

/**
 * The world's canvas takes the keyboard from the start, so the keys move the visitor without a click first. Inside
 * another page (the WebVerse app's frame), that page does not let a frame take focus before the visitor has done
 * anything in it, and the browser reports each try. There the canvas takes it at the visitor's first press instead.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { focusWhenActive } from '../../src/input/focusWhenActive';

function rig(o: { framed: boolean; active?: boolean }) {
  const listeners = new Map<string, Set<() => void>>();
  const win = {
    parent: null as unknown,
    navigator: o.active === undefined ? {} : { userActivation: { hasBeenActive: o.active } },
    addEventListener: (t: string, l: () => void) => void (listeners.get(t) ?? listeners.set(t, new Set()).get(t)!).add(l),
    removeEventListener: (t: string, l: () => void) => void listeners.get(t)?.delete(l),
  };
  win.parent = o.framed ? {} : win;
  let focused = 0;
  const el = { focus: () => void focused++ } as unknown as HTMLElement;
  return { win: win as unknown as Window, el, focused: () => focused, fire: (t: string) => [...(listeners.get(t) ?? [])].forEach((l) => l()), count: () => [...listeners.values()].reduce((n, s) => n + s.size, 0) };
}

describe('the canvas takes the keyboard', () => {
  it('at once on a page of its own', () => {
    const r = rig({ framed: false, active: false });
    focusWhenActive(r.el, r.win);
    expect(r.focused()).toBe(1);
  });

  it('at once in a frame the visitor has already used, or where the browser cannot say', () => {
    for (const active of [true, undefined]) {
      const r = rig({ framed: true, active });
      focusWhenActive(r.el, r.win);
      expect(r.focused()).toBe(1);
    }
  });

  it('in a frame not yet used, at the first press and only then, and it stops listening', () => {
    for (const first of ['pointerdown', 'keydown']) {
      const r = rig({ framed: true, active: false });
      focusWhenActive(r.el, r.win);
      expect(r.focused()).toBe(0);
      r.fire(first);
      expect(r.focused()).toBe(1);
      expect(r.count()).toBe(0);
    }
  });

  it('is how StraightFour focuses its canvas as it starts, everywhere it does', () => {
    for (const file of ['main.ts', 'engine/bootstrap.ts', 'boot/selfBootCore.ts']) {
      const text = readFileSync(join(__dirname, '../../src', file), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect(text, file).toMatch(/focusWhenActive\(/);
      expect(text, file).not.toMatch(/(canvas|fresh)\.focus\(\)/);
    }
  });
});
