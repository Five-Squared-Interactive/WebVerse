// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A world made from a visitor's file, kept in memory by a StraightFour with
 * no rights. It has no service worker and no cache: its files are kept
 * here, under the same addresses the import worker answered for
 * (`<page folder>__import/<id>/<path>`), and the world's own fetches for
 * them are answered from here. Anything else goes on to the network as
 * before. One world at a time: staging another forgets the last.
 */
import { describe, expect, it } from 'vitest';
import { createMemoryStage } from '../../src/import/memoryStage';

const PAGE = 'https://frames.example/v/import.html';
const enc = (s: string) => new TextEncoder().encode(s);

describe('a world kept in memory', () => {
  it('is given addresses beside the page, its document at index.veml, and its files are answered from memory', async () => {
    const asked: string[] = [];
    const stage = createMemoryStage(PAGE);
    const doc = stage.stage([
      { path: 'index.veml', bytes: enc('<veml/>') },
      { path: 'models/house.glb', bytes: new Uint8Array([1, 2, 3]) },
    ]);
    expect(doc).toMatch(/^https:\/\/frames\.example\/v\/__import\/[A-Za-z0-9_-]+\/index\.veml$/);
    const fetchImpl = stage.fetch((async (u: RequestInfo | URL) => (asked.push(String(u)), new Response('net'))) as typeof fetch);
    const d = await fetchImpl(doc);
    expect(await d.text()).toBe('<veml/>');
    expect(d.headers.get('content-type')).toMatch(/xml/);
    const m = await fetchImpl(new URL('models/house.glb', doc).href);
    expect([...new Uint8Array(await m.arrayBuffer())]).toEqual([1, 2, 3]);
    expect(m.headers.get('content-type')).toBe('model/gltf-binary');
    expect(asked).toEqual([]);
  });

  it('answers a file it does not hold under its folder as not found, and sends every other address to the network', async () => {
    const asked: string[] = [];
    const stage = createMemoryStage(PAGE);
    const doc = stage.stage([{ path: 'index.veml', bytes: enc('<veml/>') }]);
    const fetchImpl = stage.fetch((async (u: RequestInfo | URL) => (asked.push(String(u)), new Response('net'))) as typeof fetch);
    expect((await fetchImpl(new URL('missing.glb', doc).href)).status).toBe(404);
    expect(await (await fetchImpl('https://worlds.example/a.glb')).text()).toBe('net');
    expect(asked).toEqual(['https://worlds.example/a.glb']);
  });

  it('keeps one world at a time: staging another forgets the last', async () => {
    const stage = createMemoryStage(PAGE);
    const first = stage.stage([{ path: 'index.veml', bytes: enc('one') }]);
    const second = stage.stage([{ path: 'index.veml', bytes: enc('two') }]);
    expect(second).not.toBe(first);
    const fetchImpl = stage.fetch((async () => new Response('net')) as typeof fetch);
    expect((await fetchImpl(first)).status).toBe(404);
    expect(await (await fetchImpl(second)).text()).toBe('two');
  });
});
