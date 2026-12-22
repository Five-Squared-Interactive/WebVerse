// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The world pass, wired: the page around the world keeps it in the tab and renews it (net/passKeeping.ts), and
 * hands each renewed pass to the world's frame on the port, which sends whichever pass is current from then on. The
 * keeping and renewing are fetched when a world has a pass, never on the page's first paint.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { onPassRenewed } from '../../src/host/portHost';

const src = join(__dirname, '../../src');
const code = (path: string): string => readFileSync(join(src, path), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

describe('the frame takes a renewed pass from its host', () => {
  it('hears a pass on the port, and nothing else as one', () => {
    let listener: ((e: { data: unknown }) => void) | undefined;
    const port = { postMessage: () => {}, addEventListener: (_t: 'message', l: (e: { data: unknown }) => void) => void (listener = l), removeEventListener: () => {} };
    const heard: string[] = [];
    onPassRenewed(port, (p) => heard.push(p));
    for (const data of [{ type: 'pass', pass: 'p1' }, { type: 'pass', pass: '' }, { type: 'pass', pass: 7 }, { type: 'store', pass: 'x' }, null, 'pass']) listener!({ data });
    expect(heard).toEqual(['p1']);
  });

  it('sends the pass it holds now with each request and its room ticket, and takes each renewed one', () => {
    const main = code('main.ts');
    expect(main).toMatch(/withWorldPass\(f, folder, \(\) => worldPass/);
    expect(main).toMatch(/onPassRenewed\(port, \(p\) => \{?\s*worldPass = p/);
  });
});

describe('the page holds the pass', () => {
  it('takes a kept pass back after a reload, fetching the keeping only when the tab has one', () => {
    const entry = code('outer/outerMain.ts');
    expect(entry).toMatch(/getItem\(WORLD_PASS_KEY\)/);
    expect(entry).toMatch(/import\('\.\.\/net\/passKeeping'\)/);
    expect(entry).toMatch(/keptPass\(/);
  });

  it('holds the pass of the world it opens, and hands each renewed one to that world’s frame alone', () => {
    const page = code('outer/outerPage.ts');
    expect(page).toMatch(/holdPass\(/);
    expect(page).toMatch(/post\(\{ type: 'pass', pass/);
  });

  it('stops holding a pass when its world’s frame closes, and when the visitor asks the page to forget', () => {
    const page = code('outer/outerPage.ts');
    expect(page).toMatch(/stopHolding = m\.holdPass\(/);
    const close = page.slice(page.indexOf('const closeFrame = '), page.indexOf('\n  };', page.indexOf('const closeFrame = ')));
    expect(close).toMatch(/stopHolding\(\)/);
    const forget = page.slice(page.lastIndexOf('\n', page.indexOf('m.forgetEverything(')) - 400, page.indexOf('m.forgetEverything('));
    expect(forget).toMatch(/stopHolding\(\)/);
  });

  it('refused by the host it signs in at, goes there once for a pass before it says the world is private', () => {
    const page = code('outer/outerPage.ts');
    expect(page).toMatch(/mayHandOff\(/);
  });

  it('never carries the keeping on its first paint: no module of the page imports it but by import()', () => {
    for (const file of readdirSync(join(src, 'outer')).filter((f) => f.endsWith('.ts'))) {
      expect(code(`outer/${file}`), file).not.toMatch(/from '\.\.\/net\/passKeeping'/);
    }
  });
});
