// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Your worlds in the Worlds panel (One WebVerse). The sign-in's answer can list the visitor's own worlds on the host
 * they signed in at. The page reads that list strictly (a world's link on that host, a title, a picture on https or
 * none, whether it is restricted), keeps it for the tab in its own storage and never in an area StraightFour is
 * handed, so no world's frame can read who owns what. A world anyone may see opens in the page; a restricted one goes
 * to its own link, which opens it here with a pass for it.
 */
import { describe, expect, it } from 'vitest';
import { tradeTicket } from '../../src/outer/visitorSignIn';
import { keepYourWorlds, readYourWorlds, YOUR_WORLDS_KEY } from '../../src/outer/worldsPanel';

const answer = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

describe("the sign-in's answer", () => {
  it('reads the visitor\'s worlds strictly: each one\'s link on the host, title, picture and whether it is restricted', async () => {
    const got = await tradeTicket('https://worlds.example/auth/who', 't', answer({
      name: 'Dylan',
      worlds: [
        { id: 'loft1', title: 'The Loft', url: 'https://worlds.example/w/loft1', restricted: false, picture: 'https://worlds.example/w/loft1/pic.jpg' },
        { id: 'priv2', title: 'Private', url: 'https://worlds.example/w/priv2', restricted: true, picture: null },
        { id: 'bad', title: 'Elsewhere', url: 'https://evil.example/w/bad', restricted: false, picture: null },
        { id: 'bad2', title: 'Script', url: 'javascript:alert(1)', restricted: false, picture: null },
        { title: 42 },
      ],
    }));
    expect(got?.worlds).toEqual([
      { title: 'The Loft', url: 'https://worlds.example/w/loft1', restricted: false, picture: 'https://worlds.example/w/loft1/pic.jpg' },
      { title: 'Private', url: 'https://worlds.example/w/priv2', restricted: true, picture: null },
    ]);
    expect(got?.name).toBe('Dylan');
  });

  it('is no list when the answer has none', async () => {
    expect((await tradeTicket('https://worlds.example/auth/who', 't', answer({ name: 'Dylan' })))?.worlds).toBeUndefined();
  });
});

describe('Your worlds, kept for the tab', () => {
  it('a world anyone may see opens in the page by its document; a restricted one by its own link', () => {
    const s = memory();
    keepYourWorlds(s, [
      { title: 'The Loft', url: 'https://worlds.example/w/loft1', restricted: false, picture: null },
      { title: 'Private', url: 'https://worlds.example/w/priv2', restricted: true, picture: null },
    ]);
    expect(s.m.has(YOUR_WORLDS_KEY)).toBe(true);
    expect(readYourWorlds(s)).toEqual([
      { world: { title: 'The Loft', url: 'https://worlds.example/w/loft1/index.veml', host: 'worlds.example', picture: null }, link: null },
      { world: { title: 'Private', url: 'https://worlds.example/w/priv2/index.veml', host: 'worlds.example', picture: null }, link: 'https://worlds.example/w/priv2' },
    ]);
  });

  it('reads nothing from empty or spoiled storage, or storage that throws', () => {
    expect(readYourWorlds(memory())).toEqual([]);
    const spoiled = memory();
    spoiled.setItem(YOUR_WORLDS_KEY, '{not json');
    expect(readYourWorlds(spoiled)).toEqual([]);
    expect(readYourWorlds({ getItem: () => { throw new Error('blocked'); }, setItem: () => undefined })).toEqual([]);
    expect(readYourWorlds(null)).toEqual([]);
  });
});
