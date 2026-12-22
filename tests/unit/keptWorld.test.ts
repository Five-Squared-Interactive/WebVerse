// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A visitor's world kept while the tab is away at a service (handoffChunk.ts):
 * where it is kept, how long it may be given back, and that keeping it
 * registers no worker on the page's origin.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KEPT_FOR_MS, forgetKept, keepForService, takeFromService } from '../../src/outer/handoffChunk';

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
const WORLD = { title: 'Loft', files: [{ path: 'index.veml', bytes: bytes('<veml/>') }, { path: 'assets/model.glb', bytes: bytes('glTF') }] };

/** A window with the browser's caches, as one map of maps, and nothing else of a browser's. */
function fakeWindow() {
  const all = new Map<string, Map<string, Response>>();
  const caches = {
    open: async (name: string) => {
      const cache = all.get(name) ?? new Map<string, Response>();
      all.set(name, cache);
      return {
        put: async (url: string, res: Response) => void cache.set(url, res),
        match: async (url: string) => cache.get(url)?.clone(),
        delete: async (url: string) => cache.delete(url),
      };
    },
    delete: async (name: string) => all.delete(name),
  };
  const win = { location: { href: 'https://site.example/app/app.html#world-url=x' }, caches } as unknown as Window;
  return { win, all };
}

describe('a world kept for a hand-over', () => {
  it('comes back whole to the tab that returns for it, and is gone once taken', async () => {
    const { win, all } = fakeWindow();
    expect(await keepForService(win, WORLD, 1_000)).toBe(true);
    const back = await takeFromService(win, 2_000);
    expect(back?.title).toBe('Loft');
    expect(back?.files.map((f) => f.path)).toEqual(['index.veml', 'assets/model.glb']);
    expect([...all.keys()]).toEqual([]);
    expect(await takeFromService(win, 3_000)).toBeNull();
  });

  it('keeps the picture taken of it beside it, not among its files, and gives it back with it, once', async () => {
    const { win, all } = fakeWindow();
    const shot = new Uint8Array([0xff, 0xd8, 0xff, 9]);
    expect(await keepForService(win, { ...WORLD, picture: shot }, 1_000)).toBe(true);
    expect([...all.keys()]).toEqual(['webverse-kept']);
    const back = await takeFromService(win, 2_000);
    expect(back?.files.map((f) => f.path)).toEqual(['index.veml', 'assets/model.glb']);
    expect(back?.picture).toEqual(shot);
    expect([...all.keys()]).toEqual([]);
    // A world kept after it, with none, comes back with none.
    await keepForService(win, { ...WORLD, picture: shot }, 1_000);
    await keepForService(win, WORLD, 1_000);
    expect((await takeFromService(win, 2_000))?.picture).toBeUndefined();
    // And a picture is not given back any longer than the world it is of.
    await keepForService(win, { ...WORLD, picture: shot }, 1_000);
    expect(await takeFromService(win, 1_000 + KEPT_FOR_MS + 1)).toBeNull();
    expect([...all.keys()]).toEqual([]);
  });

  it('is in a cache of its own, apart from the one a worker answers from, and under no address a worker serves', async () => {
    const { win, all } = fakeWindow();
    await keepForService(win, WORLD, 1_000);
    expect([...all.keys()]).toEqual(['webverse-kept']);
    expect(all.has('webverse-import')).toBe(false);
    for (const url of all.get('webverse-kept')!.keys()) expect(new URL(url).pathname.startsWith('/app/__import/'), url).toBe(false);
  });

  it('is not given back after an hour: there is nothing left to come back from, and it is forgotten', async () => {
    const { win, all } = fakeWindow();
    await keepForService(win, WORLD, 1_000);
    expect(KEPT_FOR_MS).toBe(60 * 60 * 1000);
    expect(await takeFromService(win, 1_000 + KEPT_FOR_MS + 1)).toBeNull();
    expect([...all.keys()]).toEqual([]);
  });

  it('nor when it does not say when it was kept, or says a time yet to come', async () => {
    const one = fakeWindow();
    await keepForService(one.win, WORLD, 5_000);
    expect(await takeFromService(one.win, 1_000)).toBeNull();
    const two = fakeWindow();
    await keepForService(two.win, WORLD, 1_000);
    for (const url of [...two.all.get('webverse-kept')!.keys()]) if (url.endsWith('/at')) two.all.get('webverse-kept')!.delete(url);
    expect(await takeFromService(two.win, 2_000)).toBeNull();
  });

  it('can be forgotten outright, and forgetting when nothing is kept is no error', async () => {
    const { win, all } = fakeWindow();
    await forgetKept(win);
    await keepForService(win, WORLD, 1_000);
    await forgetKept(win);
    expect([...all.keys()]).toEqual([]);
    expect(await takeFromService(win, 2_000)).toBeNull();
  });

  it('in a browser that gives the page no cache, nothing is kept and nothing breaks', async () => {
    const win = { location: { href: 'https://site.example/app.html' } } as unknown as Window;
    expect(await keepForService(win, WORLD)).toBe(false);
    expect(await takeFromService(win)).toBeNull();
    await expect(forgetKept(win)).resolves.toBeUndefined();
  });

  it('registers no worker: keeping a world needs none, and the page\'s origin is to have none for it', () => {
    const source = readFileSync(join(__dirname, '../../src/outer/handoffChunk.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(source).not.toMatch(/serviceWorker|importServer|ensureImportServer|import-sw/);
  });
});
