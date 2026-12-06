// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The window that hands a converted Blender world back reads what was kept and closes. It draws nothing, so it
 * starts without the engine: on a busy computer, booting one (a graphics device, a scene) is what it could wait on.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { startsWithoutEngine } from '../../src/import/blendHandback';

const page = (meta: boolean) => ({ querySelector: (q: string) => (meta && q.includes('webverse-import-frame') ? {} : null) });
const own = (href: string) => {
  const w = { location: { href }, parent: undefined as unknown };
  w.parent = w;
  return w;
};

describe('which page starts without the engine (test 1)', () => {
  it("only Blender's take window, on the page kept for a visitor's file, opened as a window of its own", () => {
    expect(startsWithoutEngine(page(true), own('https://blender.example/import.html?blend=take'))).toBe(true);
    expect(startsWithoutEngine(page(true), own('https://blender.example/import.html?blend=convert'))).toBe(false);
    expect(startsWithoutEngine(page(false), own('https://app.example/?blend=take'))).toBe(false);
    const framed = { location: { href: 'https://blender.example/import.html?blend=take' }, parent: {} };
    expect(startsWithoutEngine(page(true), framed)).toBe(false);
  });

  // A build that requires a host starts no StraightFour without one. Blender's converting window is opened by
  // the visitor's page as a window of its own, with no host: there it converts with no engine, as the take window does.
  it("in a build that requires a host, Blender's converting window too; a build that does not is as it was", () => {
    const convert = own('https://converter.example/import.html?blend=convert');
    expect(startsWithoutEngine(page(true), convert, true)).toBe(true);
    expect(startsWithoutEngine(page(true), own('https://converter.example/import.html?blend=convert&isolate=1'), true)).toBe(true);
    expect(startsWithoutEngine(page(true), convert, false)).toBe(false);
    expect(startsWithoutEngine(page(true), own('https://converter.example/import.html?blend=take'), true)).toBe(true);
    // Never a page that is not one of Blender's windows: a frame, the client's single page, or no word in the address.
    expect(startsWithoutEngine(page(true), { location: { href: 'https://converter.example/import.html?blend=convert' }, parent: {} }, true)).toBe(false);
    expect(startsWithoutEngine(page(false), own('https://app.example/?blend=convert'), true)).toBe(false);
    expect(startsWithoutEngine(page(true), own('https://converter.example/import.html'), true)).toBe(false);
  });

  it('is asked before the host is taken and the engine booted', () => {
    const main = readFileSync(new URL('../../src/main.ts', import.meta.url), 'utf8');
    const ask = main.indexOf("startsWithoutEngine(document, window, buildModeOf(import.meta.env.VITE_STRAIGHTFOUR_BUILD) === 'hosted')");
    const boot = main.indexOf('takeHost().then(boot)');
    expect(ask).toBeGreaterThan(-1);
    expect(boot).toBeGreaterThan(ask);
  });
});
