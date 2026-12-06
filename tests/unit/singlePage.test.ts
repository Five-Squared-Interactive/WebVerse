// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The client's own page as a deployment builds it: which origins it opens
 * worlds from, and the world it opens when its address names none. Both are
 * build settings written into the built page, so a deployment that replaces
 * the page wholesale can still give them; the open client names no host.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HOME_WORLD_META, singlePageSettings, withSinglePageSettings } from '../../tooling/single-page.mjs';import { WORLD_ORIGINS_META, createWorldRules, readWorldOrigins, pageWorldRules } from '../../src/net/worldRequests';
import { readHomeWorld } from '../../src/navigation/homeWorld';
import { createHashNavigationController } from '../../src/navigation/navigationController';
import { formatWorldUrlHash } from '../../src/navigation/worldUrlHash';

const root = join(__dirname, '../..');
const PAGE = '<!doctype html><html><head>\n<title>WebVerse</title></head><body></body></html>';
const asDoc = (html: string): Document => new DOMParser().parseFromString(html, 'text/html');

describe('the settings, read from the build', () => {
  it('unset, nothing is written, and the page is as it is today', () => {
    expect(singlePageSettings({})).toEqual({ origins: null, home: null, warnings: [] });
    expect(withSinglePageSettings(PAGE, {})).toBe(PAGE);
  });

  it('* is allowed, for a page on an origin with nothing to steal, and the build says what it means', () => {
    const { warnings } = singlePageSettings({ WEBVERSE_WORLD_ORIGINS: '*' });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/WEBVERSE_WORLD_ORIGINS is \*: this page opens a world from any site/);
    expect(warnings[0]).toMatch(/must not be used for a page whose origin has a sign-in, cookies or account pages/);
    expect(singlePageSettings({ WEBVERSE_WORLD_ORIGINS: 'https://a.example' }).warnings).toEqual([]);
    const config = readFileSync(join(root, 'vite.config.ts'), 'utf8');
    expect(config).toMatch(/for \(const warning of singlePageSettings\(process\.env\)\.warnings\) this\.warn\(warning\)/);
  });

  it('origins are separated by spaces or commas, and * opens any', () => {
    expect(singlePageSettings({ WEBVERSE_WORLD_ORIGINS: 'https://a.example, https://b.example:8443  https://c.example' }).origins).toEqual([
      'https://a.example',
      'https://b.example:8443',
      'https://c.example',
    ]);
    expect(singlePageSettings({ WEBVERSE_WORLD_ORIGINS: '*' }).origins).toEqual(['*']);
  });

  it('a list with anything that is not an origin fails the build, naming it', () => {
    for (const bad of ['https://a.example/worlds', 'a.example', 'javascript:alert(1)', 'https://a.example https://b.example/x', 'ftp://a.example']) {
      expect(() => singlePageSettings({ WEBVERSE_WORLD_ORIGINS: bad }), bad).toThrow(/WEBVERSE_WORLD_ORIGINS/);
    }
  });

  it('a home world is an https address, or a path on the page\'s own site', () => {
    expect(singlePageSettings({ WEBVERSE_HOME_WORLD: '/worlds/lobby/index.veml' }).home).toBe('/worlds/lobby/index.veml');
    expect(singlePageSettings({ WEBVERSE_HOME_WORLD: 'worlds/lobby/index.veml' }).home).toBe('worlds/lobby/index.veml');
    expect(singlePageSettings({ WEBVERSE_WORLD_ORIGINS: 'https://worlds.example', WEBVERSE_HOME_WORLD: 'https://worlds.example/lobby/index.veml' }).home).toBe(
      'https://worlds.example/lobby/index.veml',
    );
    for (const bad of ['http://worlds.example/lobby.veml', 'javascript:alert(1)', 'data:text/xml,<veml/>', '//worlds.example/lobby.veml']) {
      expect(() => singlePageSettings({ WEBVERSE_WORLD_ORIGINS: '*', WEBVERSE_HOME_WORLD: bad }), bad).toThrow(/WEBVERSE_HOME_WORLD/);
    }
  });

  it('a home world on another site that the page does not list fails the build, saying which origin to add', () => {
    expect(() => singlePageSettings({ WEBVERSE_HOME_WORLD: 'https://worlds.example/lobby/index.veml' })).toThrow(
      /add https:\/\/worlds\.example to WEBVERSE_WORLD_ORIGINS/,
    );
    expect(() => singlePageSettings({ WEBVERSE_WORLD_ORIGINS: 'https://other.example', WEBVERSE_HOME_WORLD: 'https://worlds.example/lobby/index.veml' })).toThrow(
      /add https:\/\/worlds\.example/,
    );
    expect(singlePageSettings({ WEBVERSE_WORLD_ORIGINS: '*', WEBVERSE_HOME_WORLD: 'https://worlds.example/lobby/index.veml' }).home).toBe(
      'https://worlds.example/lobby/index.veml',
    );
  });
});

describe('the page they are written into', () => {
  const env = { WEBVERSE_WORLD_ORIGINS: 'https://worlds.example', WEBVERSE_HOME_WORLD: 'https://worlds.example/lobby/index.veml' };
  const built = asDoc(withSinglePageSettings(PAGE, env));

  it('carries the origins where the client already reads them', () => {
    expect(readWorldOrigins(built)).toEqual(['https://worlds.example']);
    expect(built.querySelector(`meta[name="${WORLD_ORIGINS_META}"]`)).not.toBeNull();
    const rules = createWorldRules(pageWorldRules({ origin: 'https://webverse.example' }, built));
    expect(rules.refusal('https://worlds.example/lobby/index.veml')).toBeNull();
    expect(rules.refusal('https://elsewhere.example/a.veml')).not.toBeNull();
  });

  it('carries the home world, read by the page as an address of its own', () => {
    expect(built.querySelector(`meta[name="${HOME_WORLD_META}"]`)?.getAttribute('content')).toBe('https://worlds.example/lobby/index.veml');
    expect(readHomeWorld(built, 'https://webverse.example/app/index.html')).toBe('https://worlds.example/lobby/index.veml');
    const pathOnly = asDoc(withSinglePageSettings(PAGE, { WEBVERSE_HOME_WORLD: 'worlds/lobby/index.veml' }));
    expect(readHomeWorld(pathOnly, 'https://webverse.example/app/index.html')).toBe('https://webverse.example/app/worlds/lobby/index.veml');
    expect(readHomeWorld(asDoc(PAGE), 'https://webverse.example/app/index.html')).toBeNull();
  });

  it('what is written is the setting and nothing more: no markup rides in on it', () => {
    expect(() => withSinglePageSettings(PAGE, { WEBVERSE_WORLD_ORIGINS: 'https://a.example"><script>' })).toThrow();
    expect(() => withSinglePageSettings(PAGE, { WEBVERSE_HOME_WORLD: '/a.veml"><script>alert(1)</script>' })).toThrow(/WEBVERSE_HOME_WORLD/);
  });
});

describe('the home world, as the page opens', () => {
  /** A page's address and history, and the loads asked of the session. */
  function host(hash = '') {
    const listeners = new Set<() => void>();
    const loaded: string[] = [];
    const location = { hash, pathname: '/index.html', search: '' };
    const h = {
      location,
      history: { pushState: () => undefined },
      addEventListener: (_: string, fn: () => void) => void listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => void listeners.delete(fn),
      go: (next: string) => {
        location.hash = next;
        listeners.forEach((fn) => fn());
      },
    };
    const session = { loadWorld: async (url: string) => void loaded.push(url) as never, unloadWorld: () => undefined };
    return { h, session, loaded, location };
  }
  const HOME = 'https://worlds.example/lobby/index.veml';
  const DOOR = 'https://worlds.example/station/index.veml';

  it('opens with no world in the address, without writing one, and Back from a door returns to it', async () => {
    const { h, session, loaded, location } = host();
    const nav = createHashNavigationController(h as never, session as never, { home: HOME });
    await nav.syncFromHash();
    expect(loaded).toEqual([HOME]);
    expect(location.hash).toBe('');
    await nav.navigate(DOOR);
    h.go('');
    expect(loaded).toEqual([HOME, DOOR, HOME]);
  });

  it('the client\'s page passes it, and starts the sync when the address names a world or a home is set', () => {
    const main = readFileSync(join(root, 'src/main.ts'), 'utf8');
    expect(main).toMatch(/const home = readHomeWorld\(document, window\.location\.href\);/);
    expect(main).toMatch(/createHashNavigationController\(window, session, home === null \? \{\} : \{ home \}\)/);
    expect(main).toMatch(/if \(parseWorldUrlHash\(window\.location\.hash\) !== null \|\| home !== null\) \{/);
  });

  it('the build writes the settings into the client\'s own page and into no framed one', () => {
    const config = readFileSync(join(root, 'vite.config.ts'), 'utf8');
    // Frames are made from the page before the settings go in, so they have only their own label rule.
    expect(config).toMatch(/page\.source = withSinglePageSettings\(html, process\.env\)/);
    const at = config.indexOf('page.source = withSinglePageSettings');
    expect(at).toBeGreaterThan(config.indexOf("fileName: 'import.html'"));
  });
});
