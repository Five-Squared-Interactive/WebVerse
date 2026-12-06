// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What the bar of the page around a world frame reads and shows: what the
 * visitor typed, which world a link to the page names, what a world's title
 * may look like, and the list of worlds the page offers.
 */
import { describe, expect, it } from 'vitest';
import { barAddress, linkedWorld, readBarInput, shownTitle, type FramesDomain, type PageAddress } from '../../src/outer/outerCore';
import { matchWorlds, readLobby, readSampleWorlds, MAX_SAMPLE_WORLDS } from '../../src/outer/lobby';
import { formatWorldUrlHash } from '../../src/navigation/worldUrlHash';

const SITE: PageAddress = { protocol: 'https:', port: '', href: 'https://site.example/app.html' };
const LOCAL: PageAddress = { protocol: 'http:', port: '4173', href: 'http://localhost:4173/app.html' };
const FRAMES: FramesDomain = { host: 'frames.example', port: '', path: '/' };

describe('readBarInput: one box, an address or words', () => {
  it('an address with its scheme is an address, as typed', () => {
    expect(readBarInput('  https://worlds.example/a/world.veml ')).toEqual({ kind: 'address', address: 'https://worlds.example/a/world.veml' });
  });

  it('a host and path with no scheme is an https address', () => {
    expect(readBarInput('worlds.example/a/world.veml')).toEqual({ kind: 'address', address: 'https://worlds.example/a/world.veml' });
    expect(readBarInput('worlds.example')).toEqual({ kind: 'address', address: 'https://worlds.example' });
  });

  it("this machine's own names with no scheme are read in clear", () => {
    expect(readBarInput('localhost:4173/worlds/a.veml')).toEqual({ kind: 'address', address: 'http://localhost:4173/worlds/a.veml' });
    expect(readBarInput('127.0.0.1:8080/a.veml')).toEqual({ kind: 'address', address: 'http://127.0.0.1:8080/a.veml' });
  });

  it("a path is an address on the page's own site", () => {
    expect(readBarInput('worlds/overlook/index.veml')).toEqual({ kind: 'address', address: 'worlds/overlook/index.veml' });
    expect(readBarInput('/worlds/overlook/index.veml')).toEqual({ kind: 'address', address: '/worlds/overlook/index.veml' });
    expect(readBarInput('index.veml')).toEqual({ kind: 'address', address: 'index.veml' });
  });

  it('anything with a scheme is an address, for the page to open or refuse', () => {
    expect(readBarInput('javascript:alert(1)')).toEqual({ kind: 'address', address: 'javascript:alert(1)' });
    expect(readBarInput('worlds.example:8443/a.veml')).toEqual({ kind: 'address', address: 'https://worlds.example:8443/a.veml' });
  });

  it('anything else is words', () => {
    expect(readBarInput('harbor town')).toEqual({ kind: 'words', words: 'harbor town' });
    expect(readBarInput('overlook')).toEqual({ kind: 'words', words: 'overlook' });
    expect(readBarInput('   ')).toEqual({ kind: 'words', words: '' });
  });
});

describe('barAddress: the address as the bar shows it at rest', () => {
  it('an https address loses its scheme, so the site is the first thing read', () => {
    expect(barAddress('https://worlds.example/a/world.veml')).toBe('worlds.example/a/world.veml');
    expect(barAddress('https://worlds.example:8443/a.veml?x=1')).toBe('worlds.example:8443/a.veml?x=1');
  });

  it('an address in the clear keeps its http, since that is the case worth seeing', () => {
    expect(barAddress('http://localhost:4173/app.html')).toBe('http://localhost:4173/app.html');
    expect(barAddress('http://worlds.example/a.veml')).toBe('http://worlds.example/a.veml');
  });

  it('a site\'s front page is its name alone', () => {
    expect(barAddress('https://worlds.example/')).toBe('worlds.example');
  });

  it('read back as typed, what the bar shows of an https address is that address again', () => {
    for (const url of ['https://worlds.example/a/world.veml', 'http://localhost:4173/a.veml', 'http://worlds.example/a.veml']) {
      expect(readBarInput(barAddress(url))).toEqual({ kind: 'address', address: url });
    }
  });

  it('what is not an address is left as it is', () => {
    expect(barAddress('not an address')).toBe('not an address');
  });
});

describe('linkedWorld: the world a link to the page names', () => {
  it('reads the fragment the page itself writes', () => {
    expect(linkedWorld('', formatWorldUrlHash('https://worlds.example/a.veml'))).toBe('https://worlds.example/a.veml');
  });

  it('reads ?world= when the fragment names none', () => {
    expect(linkedWorld('?world=https%3A%2F%2Fworlds.example%2Fa.veml', '')).toBe('https://worlds.example/a.veml');
  });

  it('the fragment wins: it is where the visitor is now', () => {
    expect(linkedWorld('?world=https%3A%2F%2Fone.example%2Fa.veml', formatWorldUrlHash('https://two.example/b.veml'))).toBe('https://two.example/b.veml');
  });

  it('nothing named is null', () => {
    expect(linkedWorld('', '')).toBeNull();
    expect(linkedWorld('?world=', '')).toBeNull();
    expect(linkedWorld('?other=1', '#x')).toBeNull();
  });
});

describe("shownTitle: a world's title never reads as an address", () => {
  it('a title that is an address, or holds one, is not shown at all', () => {
    expect(shownTitle('https://bank.example/login')).toBe('');
    expect(shownTitle('Sign in at bank.example')).toBe('');
    expect(shownTitle('www.bank.example')).toBe('');
    expect(shownTitle('bank.example/account')).toBe('');
    expect(shownTitle('localhost:4173')).toBe('');
  });

  it('an ordinary title is shown', () => {
    expect(shownTitle('Harbor Town')).toBe('Harbor Town');
    expect(shownTitle('Loft, version 2.0')).toBe('Loft, version 2.0');
    expect(shownTitle('The end. A beginning')).toBe('The end. A beginning');
  });
});

describe('readSampleWorlds: the worlds a page offers', () => {
  const list = (value: unknown, page = SITE) => readSampleWorlds(JSON.stringify(value), page, FRAMES);

  it('reads title, address and picture', () => {
    expect(list([{ title: 'Harbor Town', url: 'https://worlds.example/harbor/world.veml', picture: 'https://worlds.example/harbor/thumb.jpg' }])).toEqual([
      { title: 'Harbor Town', url: 'https://worlds.example/harbor/world.veml', host: 'worlds.example', picture: 'https://worlds.example/harbor/thumb.jpg' },
    ]);
  });

  it("an address may be written against the page's own", () => {
    expect(list([{ title: 'Overlook', url: 'worlds/overlook/index.veml' }], LOCAL)).toEqual([
      { title: 'Overlook', url: 'http://localhost:4173/worlds/overlook/index.veml', host: 'localhost:4173', picture: null },
    ]);
  });

  it('an entry the page would not open is left out, and the rest stay', () => {
    const worlds = list([
      { title: 'In clear', url: 'http://worlds.example/a.veml' },
      { title: 'Script', url: 'javascript:alert(1)' },
      { title: 'No address' },
      'not an entry',
      null,
      { title: 'Good', url: 'https://worlds.example/b.veml' },
    ]);
    expect(worlds.map((w) => w.title)).toEqual(['Good']);
  });

  it('a world with no title is named by its host', () => {
    expect(list([{ url: 'https://worlds.example/b.veml' }])[0]!.title).toBe('worlds.example');
  });

  it('a title is one short line of text', () => {
    const [world] = list([{ title: `  Harbor\n${'x'.repeat(500)}`, url: 'https://worlds.example/b.veml' }]);
    expect(world!.title.length).toBeLessThanOrEqual(80);
    expect(world!.title).not.toMatch(/\n/);
  });

  it("a picture is kept only from https or the page's own site", () => {
    const pictureOf = (picture: unknown, page = SITE) => list([{ title: 'A', url: 'https://worlds.example/b.veml', picture }], page)[0]!.picture;
    expect(pictureOf('http://worlds.example/t.jpg')).toBeNull();
    expect(pictureOf('javascript:alert(1)')).toBeNull();
    expect(pictureOf('data:image/png;base64,AAAA')).toBeNull();
    expect(pictureOf(7)).toBeNull();
    expect(pictureOf('pictures/t.jpg', LOCAL)).toBe('http://localhost:4173/pictures/t.jpg');
  });

  it('text that is not a list is no worlds, never an error', () => {
    expect(readSampleWorlds('{not json', SITE, FRAMES)).toEqual([]);
    expect(readSampleWorlds('{"a":1}', SITE, FRAMES)).toEqual([]);
    expect(readSampleWorlds(null, SITE, FRAMES)).toEqual([]);
    expect(readSampleWorlds('', SITE, FRAMES)).toEqual([]);
  });

  it('a long list is cut', () => {
    const many = Array.from({ length: MAX_SAMPLE_WORLDS + 10 }, (_, i) => ({ title: `W${i}`, url: `https://worlds.example/${i}.veml` }));
    expect(list(many)).toHaveLength(MAX_SAMPLE_WORLDS);
  });
});

describe('readLobby: the world a visitor lands in', () => {
  it("is the address the page names, read against the page's own", () => {
    const lobby = readLobby('worlds/lobby/index.veml', LOCAL, { host: 'frame.localhost', port: '', path: '/' });
    expect(lobby?.url).toBe('http://localhost:4173/worlds/lobby/index.veml');
  });

  it('is nothing when the page names none, or names one it would not open', () => {
    expect(readLobby(null, SITE, FRAMES)).toBeNull();
    expect(readLobby('  ', SITE, FRAMES)).toBeNull();
    expect(readLobby('http://worlds.example/lobby.veml', SITE, FRAMES)).toBeNull();
  });
});

describe('matchWorlds: words typed in the bar', () => {
  const worlds = readSampleWorlds(
    JSON.stringify([
      { title: 'Harbor Town', url: 'https://worlds.example/harbor.veml' },
      { title: 'Overlook', url: 'https://hills.example/overlook.veml' },
    ]),
    SITE,
    FRAMES,
  );

  it('finds worlds by a word of their title, whatever its case', () => {
    expect(matchWorlds(worlds, 'harbor').map((w) => w.title)).toEqual(['Harbor Town']);
    expect(matchWorlds(worlds, 'TOWN harbor').map((w) => w.title)).toEqual(['Harbor Town']);
  });

  it('finds worlds by their host', () => {
    expect(matchWorlds(worlds, 'hills').map((w) => w.title)).toEqual(['Overlook']);
  });

  it('no words is every world; words that match none is none', () => {
    expect(matchWorlds(worlds, '')).toHaveLength(2);
    expect(matchWorlds(worlds, 'castle')).toEqual([]);
  });
});
