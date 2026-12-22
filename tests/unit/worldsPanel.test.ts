// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */

/**
 * What the Worlds panel offers, besides the page's own list:
 *
 *  - Places to walk into: a list of worlds read from an address the page's deployment names
 *    (`<meta name="webverse-worlds-feed">`), newest first, ahead of the page's own list and without repeats.
 *    The app names no service of its own: no meta, no feed.
 *  - Recently visited: the last worlds opened in this browser, kept only in this browser's storage.
 */
import { describe, expect, it } from 'vitest';
import { MAX_SAMPLE_WORLDS, readSampleWorlds, type SampleWorld } from '../../src/outer/lobby';
import { MAX_RECENT_WORLDS, RECENT_WORLDS_KEY, mergeWorlds, readFeed, readRecentWorlds, rememberVisit, worldsFeedAddress } from '../../src/outer/worldsPanel';
import type { FramesDomain, PageAddress } from '../../src/outer/outerCore';

const SITE: PageAddress = { protocol: 'https:', port: '', href: 'https://site.example/app.html' };
const FRAMES: FramesDomain = { host: 'frames.example', port: '', path: '/' };

/** A storage that keeps what it is given, as a browser's would. */
function memory(): Storage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
}

const world = (n: number): SampleWorld => ({ title: `World ${n}`, url: `https://worlds.example/w/${n}/index.veml`, host: 'worlds.example', picture: null });

describe('the feed of worlds', () => {
  it('is read from the address the page names, and not at all when it names none', () => {
    const doc = (meta: string): Document => new DOMParser().parseFromString(`<!doctype html><head>${meta}</head>`, 'text/html');
    expect(worldsFeedAddress(doc('<meta name="webverse-worlds-feed" content="https://worlds.example/worlds.json">'), SITE)).toBe('https://worlds.example/worlds.json');
    expect(worldsFeedAddress(doc(''), SITE)).toBeNull();
    // Only https, or the page's own site.
    expect(worldsFeedAddress(doc('<meta name="webverse-worlds-feed" content="http://elsewhere.example/w.json">'), SITE)).toBeNull();
    expect(worldsFeedAddress(doc('<meta name="webverse-worlds-feed" content="javascript:alert(1)">'), SITE)).toBeNull();
  });

  it('reads the service\'s list as the page\'s own list is read: titles, addresses the page would open, pictures', () => {
    const body = JSON.stringify({
      worlds: [
        { title: 'City block at dusk', url: 'https://worlds.example/w/w_city/index.veml', picture: 'https://worlds.example/w/w_city/picture.png' },
        { title: 'Not a world', url: 'javascript:alert(1)', picture: null },
      ],
    });
    const read = readFeed(body, SITE, FRAMES);
    expect(read.map((w) => w.title)).toEqual(['City block at dusk']);
    expect(read[0]!.picture).toBe('https://worlds.example/w/w_city/picture.png');
    expect(readFeed('{not json', SITE, FRAMES)).toEqual([]);
    expect(readFeed('[]', SITE, FRAMES)).toEqual([]);
  });

  it("goes ahead of the page's own list, without repeating a world, and no longer than the panel holds", () => {
    const own = readSampleWorlds(JSON.stringify([world(1), world(2)]), SITE, FRAMES);
    const feed = [world(3), world(1)];
    expect(mergeWorlds(feed, own).map((w) => w.title)).toEqual(['World 3', 'World 1', 'World 2']);
    const many = Array.from({ length: MAX_SAMPLE_WORLDS + 5 }, (_, i) => world(i));
    expect(mergeWorlds(many, own)).toHaveLength(MAX_SAMPLE_WORLDS);
  });
});

describe('recently visited', () => {
  it('keeps the last worlds opened, newest first, once each, and no more than the panel shows', () => {
    const store = memory();
    for (let i = 0; i < MAX_RECENT_WORLDS + 3; i++) rememberVisit(store, world(i), 1000 + i);
    rememberVisit(store, world(MAX_RECENT_WORLDS + 1), 5000);
    const recent = readRecentWorlds(store);
    expect(recent).toHaveLength(MAX_RECENT_WORLDS);
    expect(recent[0]!.title).toBe(`World ${MAX_RECENT_WORLDS + 1}`);
    expect(recent.filter((w) => w.title === `World ${MAX_RECENT_WORLDS + 1}`)).toHaveLength(1);
    expect(recent[1]!.title).toBe(`World ${MAX_RECENT_WORLDS + 2}`);
  });

  it('is kept only in this browser\'s storage under its own key, and a spoiled or missing entry reads as none', () => {
    const store = memory();
    rememberVisit(store, world(1), 1000);
    expect([...store.data.keys()]).toEqual([RECENT_WORLDS_KEY]);
    store.setItem(RECENT_WORLDS_KEY, '{spoiled');
    expect(readRecentWorlds(store)).toEqual([]);
    expect(readRecentWorlds(null)).toEqual([]);
    expect(() => rememberVisit(null, world(1), 1)).not.toThrow();
  });

  it('keeps only what it was given to show: never a world address that is not http(s)', () => {
    const store = memory();
    rememberVisit(store, { ...world(1), url: 'javascript:alert(1)' }, 1000);
    expect(readRecentWorlds(store)).toEqual([]);
  });
});
