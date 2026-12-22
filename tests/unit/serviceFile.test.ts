// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A service's file, read as a stranger's: what is kept of it, what is
 * dropped, and which worlds it may speak for.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MAX_LINK_LABEL,
  MAX_SERVICE_FILE_BYTES,
  MAX_SERVICE_FILES,
  MAX_SERVICE_NAME,
  MAX_SIGNED_IN_LINKS,
  namedServiceFiles,
  readServiceFile,
  serviceOfWorld,
  signedInLinks,
  worldLink,
} from '../../src/outer/serviceFile';

const AT = 'https://worlds.harbor.example/.well-known/webverse-service.json';
const ORIGIN = 'https://worlds.harbor.example';
const WHOLE = {
  name: 'Harbor',
  home: 'https://www.harbor.example/',
  worlds: [ORIGIN],
  worldPage: 'https://www.harbor.example/world.html?id={id}',
  worldPath: '/w/{id}/',
  feed: `${ORIGIN}/worlds.json`,
  signedIn: [
    { label: 'My worlds', href: 'https://www.harbor.example/mine.html' },
    { label: 'Account', href: 'https://id.harbor.example/account.html' },
  ],
  privacy: 'https://www.harbor.example/privacy.html',
  terms: 'https://www.harbor.example/terms.html',
};
const read = (over: Record<string, unknown> = {}, at = AT) => readServiceFile(JSON.stringify({ ...WHOLE, ...over }), at);

describe('the files a build names', () => {
  it('are https addresses apart by commas, each once, and no more than a few', () => {
    expect(namedServiceFiles(`${AT}, https://b.example/s.json,${AT}`)).toEqual([AT, 'https://b.example/s.json']);
    expect(namedServiceFiles(Array.from({ length: 9 }, (_, i) => `https://s${i}.example/s.json`).join(','))).toHaveLength(MAX_SERVICE_FILES);
  });

  it('none when the page names none', () => {
    for (const none of [null, undefined, '', '  ', ',']) expect(namedServiceFiles(none)).toEqual([]);
  });

  it('never one in the clear, with a name or password in it, or that is not an address', () => {
    for (const bad of ['http://worlds.harbor.example/s.json', 'https://me:pw@worlds.harbor.example/s.json', 'javascript:alert(1)', 'data:application/json,{}', 'worlds.harbor.example/s.json', '//worlds.harbor.example/s.json']) {
      expect(namedServiceFiles(bad), bad).toEqual([]);
    }
  });
});

describe('a service file, read', () => {
  it('keeps its name, its links, its feed and that it speaks for its own worlds', () => {
    expect(read()).toEqual({
      origin: ORIGIN,
      name: 'Harbor',
      home: WHOLE.home,
      ownsWorlds: true,
      worldPage: WHOLE.worldPage,
      worldPrefix: '/w/',
      feed: WHOLE.feed,
      signedIn: WHOLE.signedIn,
      privacy: WHOLE.privacy,
      terms: WHOLE.terms,
    });
  });

  it('needs only a name', () => {
    expect(readServiceFile('{"name":"Harbor"}', AT)).toEqual({ origin: ORIGIN, name: 'Harbor', home: null, ownsWorlds: false, worldPage: null, worldPrefix: null, feed: null, signedIn: [], privacy: null, terms: null });
  });

  it('is nothing when it is not a JSON object with a name, or is too long', () => {
    for (const bad of ['', 'not json', '[]', 'null', '"Harbor"', '{}', '{"name":7}', '{"name":""}', '{"name":"   "}', '<html><body>Harbor</body></html>']) {
      expect(readServiceFile(bad, AT), bad).toBeNull();
    }
    expect(readServiceFile(JSON.stringify({ name: 'Harbor', pad: 'x'.repeat(MAX_SERVICE_FILE_BYTES) }), AT)).toBeNull();
  });

  it('refuses a name that is too long, or that holds a control or direction-turning character', () => {
    expect(read({ name: 'x'.repeat(MAX_SERVICE_NAME) })?.name).toBe('x'.repeat(MAX_SERVICE_NAME));
    for (const bad of ['x'.repeat(MAX_SERVICE_NAME + 1), 'Har\nbor', 'Har\u0000bor', 'Harbor\u202Egnp.exe', '\u2066Harbor\u2069', 'Har\u200Fbor', 'Har\u2028bor', 'Har\u061Cbor']) {
      expect(read({ name: bad }), JSON.stringify(bad)).toBeNull();
    }
  });

  it('keeps markup in a name as the text it is', () => {
    expect(read({ name: '<img src=x onerror=alert(1)>' })?.name).toBe('<img src=x onerror=alert(1)>');
  });

  it('keeps only https links, with no name or password in them', () => {
    for (const bad of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'http://www.harbor.example/', 'https://me:pw@www.harbor.example/', '/relative', 'www.harbor.example', 7, null, `https://www.harbor.example/${'x'.repeat(2100)}`]) {
      const got = read({ home: bad, privacy: bad, terms: bad, signedIn: [{ label: 'My worlds', href: bad }], worldPage: bad });
      expect([got?.home, got?.privacy, got?.terms, got?.signedIn, got?.worldPage], String(bad)).toEqual([null, null, null, [], null]);
    }
  });

  it('keeps at most a few signed-in links, each with a short plain label', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ label: `Link ${i}`, href: `https://www.harbor.example/${i}` }));
    expect(read({ signedIn: many })?.signedIn).toHaveLength(MAX_SIGNED_IN_LINKS);
    const odd = [
      { label: 'x'.repeat(MAX_LINK_LABEL + 1), href: 'https://www.harbor.example/a' },
      { label: 'Tur\u202Ened', href: 'https://www.harbor.example/b' },
      { label: '', href: 'https://www.harbor.example/c' },
      { href: 'https://www.harbor.example/d' },
      'https://www.harbor.example/e',
      { label: '<b>My worlds</b>', href: 'https://www.harbor.example/f' },
    ];
    expect(read({ signedIn: odd })?.signedIn).toEqual([{ label: '<b>My worlds</b>', href: 'https://www.harbor.example/f' }]);
    expect(read({ signedIn: 'https://www.harbor.example/' })?.signedIn).toEqual([]);
  });

  it('speaks only for worlds on the origin it is served from: any other origin it claims is dropped', () => {
    expect(read({ worlds: ['https://worlds.other.example', 'https://www.harbor.example'] })?.ownsWorlds).toBe(false);
    expect(read({ worlds: ['https://worlds.other.example', ORIGIN] })?.ownsWorlds).toBe(true);
    // An origin is written bare: with a path, a slash or a wildcard it is not one.
    for (const notBare of [`${ORIGIN}/`, `${ORIGIN}/w/`, 'https://*.harbor.example', 'worlds.harbor.example', ORIGIN.toUpperCase()]) {
      expect(read({ worlds: [notBare] })?.ownsWorlds, notBare).toBe(false);
    }
    expect(read({ worlds: ORIGIN })?.ownsWorlds).toBe(false);
  });

  it('keeps a feed only on its own origin, so the page asks nothing of a site its build did not name', () => {
    expect(read({ feed: 'https://feeds.other.example/worlds.json' })?.feed).toBeNull();
    expect(read({ feed: 'http://worlds.harbor.example/worlds.json' })?.feed).toBeNull();
    expect(read({ feed: `https://me:pw@worlds.harbor.example/worlds.json` })?.feed).toBeNull();
    expect(read()?.feed).toBe(WHOLE.feed);
  });

  it('keeps a world page only as a template with one {id}, never in its site', () => {
    for (const bad of ['https://www.harbor.example/world.html', 'https://www.harbor.example/{id}/{id}', 'https://{id}.harbor.example/', 'https://www.harbor.example:{id}/', 'javascript:alert("{id}")']) {
      expect(read({ worldPage: bad })?.worldPage, bad).toBeNull();
    }
  });

  it('takes where the id is in a world address from worldPath, or from a world page on its own origin', () => {
    expect(read({ worldPath: undefined, worldPage: `${ORIGIN}/w/{id}` })?.worldPrefix).toBe('/w/');
    expect(read({ worldPath: undefined })?.worldPrefix).toBeNull();
    expect(read({ worldPath: '/places/by/{id}' })?.worldPrefix).toBe('/places/by/');
    for (const bad of ['w/{id}', '/w/x{id}', '/w/{id}{id}', '/w/../{id}/', '/w/', 7]) expect(read({ worldPath: bad })?.worldPrefix, String(bad)).toBeNull();
  });
});

describe('which service a world is on', () => {
  const harbor = read()!;
  it('the one whose origin its address is on, exactly', () => {
    expect(serviceOfWorld([harbor], `${ORIGIN}/w/w_city/index.veml`)).toBe(harbor);
    expect(serviceOfWorld([harbor], `${ORIGIN}/anything/else.veml`)).toBe(harbor);
  });

  it('never a look-alike: a longer host, a name before an @, another port, or the same host in the clear', () => {
    for (const not of [
      'https://worlds.harbor.example.evil.example/w/w_city/index.veml',
      'https://worlds.harbor.example@evil.example/w/w_city/index.veml',
      'https://worlds.harbor.example:pw@evil.example/w/w_city/index.veml',
      'https://worlds.harbor.example:8443/w/w_city/index.veml',
      'http://worlds.harbor.example/w/w_city/index.veml',
      'https://evil.example/https://worlds.harbor.example/w/w_city/index.veml',
      'https://evil.example/?u=https://worlds.harbor.example/w/w_city/index.veml#https://worlds.harbor.example',
      'https://harbor.example/w/w_city/index.veml',
      'https://xworlds.harbor.example/w/w_city/index.veml',
      'not an address',
      '',
      null,
    ]) {
      expect(serviceOfWorld([harbor], not), String(not)).toBeNull();
    }
  });

  it('none for a file that does not claim its own worlds', () => {
    expect(serviceOfWorld([read({ worlds: [] })!], `${ORIGIN}/w/w_city/index.veml`)).toBeNull();
  });
});

describe('where the chip goes', () => {
  it("to the world's page, the id from the world's address put where the template says", () => {
    expect(worldLink(read()!, `${ORIGIN}/w/w_city/index.veml`)).toBe('https://www.harbor.example/world.html?id=w_city');
    expect(worldLink(read({ worldPath: undefined, worldPage: `${ORIGIN}/w/{id}` })!, `${ORIGIN}/w/w_city/index.veml`)).toBe(`${ORIGIN}/w/w_city`);
  });

  it('home when the address has no id where one should be, or the file names no page', () => {
    for (const none of [`${ORIGIN}/elsewhere/w_city/index.veml`, `${ORIGIN}/w/w_city`, `${ORIGIN}/w/`, `${ORIGIN}/w/has%20space/index.veml`, `${ORIGIN}/w/${'x'.repeat(65)}/index.veml`, `${ORIGIN}/w/a.b/index.veml`]) {
      expect(worldLink(read()!, none), none).toBe(WHOLE.home);
    }
    expect(worldLink(read({ worldPage: undefined })!, `${ORIGIN}/w/w_city/index.veml`)).toBe(WHOLE.home);
    expect(worldLink(read({ worldPage: undefined, home: undefined })!, `${ORIGIN}/w/w_city/index.veml`)).toBeNull();
  });

  it("carries nothing of the world's address but the id: no query, no fragment, no pass", () => {
    const link = worldLink(read()!, `${ORIGIN}/w/w_city/index.veml?world-pass=SECRET&token=T#world-pass=SECRET`);
    expect(link).toBe('https://www.harbor.example/world.html?id=w_city');
  });
});

describe('the signed-in links', () => {
  const harbor = read()!;
  it('are shown only for the service the build signs the visitor in at: the same origin as the file', () => {
    expect(signedInLinks(harbor, `${ORIGIN}/auth/who`)).toEqual(WHOLE.signedIn);
  });

  it('never for a sign-in anywhere else, or for none', () => {
    for (const elsewhere of ['https://id.other.example/auth/who', 'https://worlds.harbor.example.evil.example/auth/who', 'https://www.harbor.example/auth/who', 'http://worlds.harbor.example/auth/who', '', null]) {
      expect(signedInLinks(harbor, elsewhere), String(elsewhere)).toEqual([]);
    }
  });
});

describe('the app names no service', () => {
  it('its page around a world says no service by name anywhere in its source', () => {
    const dir = join(__dirname, '../../src/outer');
    // Put together here so that this file does not say it either.
    const ours = new RegExp(['world', 'hub'].join(''), 'i');
    for (const file of readdirSync(dir).filter((f) => /\.(ts|css)$/.test(f))) expect(ours.test(readFileSync(join(dir, file), 'utf8')), file).toBe(false);
  });
});
