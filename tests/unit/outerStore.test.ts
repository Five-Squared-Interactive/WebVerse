// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What the page around a world frame keeps in the browser between visits:
 * three things, none of them secret, each read back as a stranger's.
 */
import { describe, expect, it } from 'vitest';
import { STORED_KEYS, createOuterStore, type OuterStorage } from '../../src/outer/outerStore';
import type { FramesDomain, PageAddress } from '../../src/outer/outerCore';

const SITE: PageAddress = { protocol: 'https:', port: '', href: 'https://site.example/app.html' };
const FRAMES: FramesDomain = { host: 'frames.example', port: '', path: '/' };
const WORLD = 'https://worlds.example/a/world.veml';

function memory(seed: Record<string, string> = {}) {
  const map = new Map(Object.entries(seed));
  const written: string[] = [];
  const storage: OuterStorage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      written.push(k);
      map.set(k, v);
    },
    removeItem: (k) => void map.delete(k),
  };
  return { storage, map, written };
}
const broken: OuterStorage = {
  getItem: () => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('blocked');
  },
  removeItem: () => {
    throw new Error('blocked');
  },
};

describe('the keys', () => {
  it('the services a visitor added are kept as text for whoever reads them to check, under a key of their own', () => {
    const m = memory();
    const store = createOuterStore(m.storage);
    expect(store.added()).toBeNull();
    store.setAdded('[{"address":"https://mine.example/handoff","name":"Mine","confirmed":false}]');
    expect(m.map.get('webverse.outer.added')).toBe('[{"address":"https://mine.example/handoff","name":"Mine","confirmed":false}]');
    expect(createOuterStore(m.storage).added()).toBe(m.map.get('webverse.outer.added'));
    expect(createOuterStore(broken).added()).toBeNull();
  });

  it('are five, and nothing else is ever written', () => {
    expect([...STORED_KEYS].sort()).toEqual(['webverse.outer.added', 'webverse.outer.last', 'webverse.outer.look', 'webverse.outer.service', 'webverse.outer.welcomed']);
    const m = memory();
    const store = createOuterStore(m.storage);
    store.setLook('dark');
    store.setLook('auto');
    store.setWelcomed();
    store.setLast(WORLD, 'Harbor Town');
    store.forgetLast();
    store.setService('https://publish.example');
    expect(m.written.every((k) => (STORED_KEYS as readonly string[]).includes(k))).toBe(true);
  });
});

describe('the service the visitor chose', () => {
  const KNOWN = ['https://publish.example', 'https://other.example'];

  it('is remembered by its origin, and read back only as one of the services the page was built with', () => {
    const m = memory();
    const store = createOuterStore(m.storage);
    expect(store.service(KNOWN)).toBeNull();
    store.setService('https://other.example');
    expect(m.map.get('webverse.outer.service')).toBe('https://other.example');
    expect(createOuterStore(m.storage).service(KNOWN)).toBe('https://other.example');
  });

  it('a kept choice the page does not know is no choice: a page built with other services, or a value put there by hand', () => {
    for (const kept of ['https://evil.example', 'javascript:alert(1)', '', '{"origin":"https://publish.example"}', 'https://publish.example/']) {
      expect(createOuterStore(memory({ 'webverse.outer.service': kept }).storage).service(KNOWN), kept).toBeNull();
    }
    expect(createOuterStore(memory({ 'webverse.outer.service': 'https://publish.example' }).storage).service([])).toBeNull();
  });

  it('with storage that refuses, nothing is chosen and nothing breaks', () => {
    const store = createOuterStore(broken);
    expect(() => store.setService('https://publish.example')).not.toThrow();
    expect(store.service(KNOWN)).toBeNull();
  });
});

describe('the look', () => {
  it('is remembered, and matching the device is remembered as nothing at all', () => {
    const m = memory();
    const store = createOuterStore(m.storage);
    expect(store.look()).toBe('auto');
    store.setLook('dark');
    expect(createOuterStore(m.storage).look()).toBe('dark');
    store.setLook('light');
    expect(createOuterStore(m.storage).look()).toBe('light');
    store.setLook('auto');
    expect(m.map.has('webverse.outer.look')).toBe(false);
  });

  it('anything else found there is matching the device', () => {
    for (const value of ['', 'blue', '<script>', '{"look":"dark"}']) {
      expect(createOuterStore(memory({ 'webverse.outer.look': value }).storage).look(), value).toBe('auto');
    }
  });
});

describe('the first-visit card', () => {
  it('is remembered as dismissed', () => {
    const m = memory();
    expect(createOuterStore(m.storage).welcomed()).toBe(false);
    createOuterStore(m.storage).setWelcomed();
    expect(createOuterStore(m.storage).welcomed()).toBe(true);
  });
});

describe('the last place', () => {
  it('is its address, and its name as one short line of text', () => {
    const m = memory();
    createOuterStore(m.storage).setLast(WORLD, `  Harbor\nTown ${'x'.repeat(300)}`);
    const kept = JSON.parse(m.map.get('webverse.outer.last')!) as Record<string, unknown>;
    expect(Object.keys(kept).sort()).toEqual(['title', 'url']);
    expect(kept.url).toBe(WORLD);
    expect((kept.title as string).length).toBeLessThanOrEqual(80);
    expect(kept.title).not.toMatch(/\n/);
  });

  it('comes back as a place the page would open, with the site worked out from the address', () => {
    const m = memory();
    createOuterStore(m.storage).setLast(WORLD, 'Harbor Town');
    const last = createOuterStore(m.storage).last(SITE, FRAMES);
    expect(last?.place.url).toBe(WORLD);
    expect(last?.host).toBe('worlds.example');
    expect(last?.title).toBe('Harbor Town');
  });

  it('a kept address goes through the checks a typed one does, and one that fails is forgotten', () => {
    for (const url of ['http://worlds.example/a.veml', 'javascript:alert(1)', 'https://user:pw@worlds.example/a.veml', 'worlds/a.veml', '']) {
      const m = memory({ 'webverse.outer.last': JSON.stringify({ url, title: 'x' }) });
      expect(createOuterStore(m.storage).last(SITE, FRAMES), url).toBeNull();
      expect(m.map.has('webverse.outer.last'), url).toBe(false);
    }
  });

  it('a kept name that reads as an address is not shown, and the place still comes back', () => {
    const m = memory({ 'webverse.outer.last': JSON.stringify({ url: WORLD, title: 'bank.example' }) });
    const last = createOuterStore(m.storage).last(SITE, FRAMES);
    expect(last?.title).toBe('');
    expect(last?.host).toBe('worlds.example');
  });

  it('anything that is not what the page wrote is nothing', () => {
    for (const value of ['', 'not json', '[]', '"x"', '{"url":7}', '{"title":"x"}', `{"url":"${WORLD}","title":7}`]) {
      const store = createOuterStore(memory({ 'webverse.outer.last': value }).storage);
      const last = store.last(SITE, FRAMES);
      if (value.includes('"title":7')) expect(last?.title).toBe('');
      else expect(last, value).toBeNull();
    }
  });

  it('is forgotten when asked', () => {
    const m = memory();
    const store = createOuterStore(m.storage);
    store.setLast(WORLD, 'Harbor Town');
    store.forgetLast();
    expect(store.last(SITE, FRAMES)).toBeNull();
  });
});

describe('a browser that keeps nothing for the page', () => {
  it('is a page that remembers nothing, and still works', () => {
    for (const storage of [null, broken]) {
      const store = createOuterStore(storage);
      expect(() => {
        store.setLook('dark');
        store.setWelcomed();
        store.setLast(WORLD, 'x');
        store.forgetLast();
      }).not.toThrow();
      expect(store.look()).toBe('auto');
      expect(store.welcomed()).toBe(false);
      expect(store.last(SITE, FRAMES)).toBeNull();
    }
  });
});
