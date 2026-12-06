// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The page around a world frame as a deployment builds it: its frames
 * domain and its lobby, as build settings written into app.html, since a
 * publish replaces the page wholesale. Unset, the page is as it is written:
 * this machine's frames domain and the lobby beside it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { policyProblems as problems, withOuterSettings } from '../../tooling/outer-page.mjs';

const root = join(__dirname, '../..');
const APP = readFileSync(join(root, 'app.html'), 'utf8');
const metaOf = (html: string, name: string): string | null => new RegExp(`<meta name="${name}" content="([^"]*)"`).exec(html)?.[1] ?? null;
/** A published page's lobby, which a page with a frames domain must name. */
const LOBBY = { WEBVERSE_LOBBY: 'https://worlds.example/w/abc/index.veml' };
const framedAt = (domain: string) => ({ WEBVERSE_STRAIGHTFOUR_DOMAIN: domain, ...LOBBY });

describe('the outer page\'s frames domain and lobby, from the build', () => {
  it('unset, the page is as it is written', () => {
    expect(withOuterSettings(APP, {})).toBe(APP);
    expect(metaOf(APP, 'webverse-frames-domain')).toBe('frame.localhost');
    expect(metaOf(APP, 'webverse-lobby')).toBe('worlds/lobby/index.veml');
  });

  it('a frames domain is a host, with a path when the pages are under a folder, and replaces the written one', () => {
    expect(metaOf(withOuterSettings(APP, framedAt('frames.example')), 'webverse-frames-domain')).toBe('frames.example');
    expect(metaOf(withOuterSettings(APP, framedAt('frames.example/app/')), 'webverse-frames-domain')).toBe('frames.example/app/');
  });

  it('the page\'s policy then frames that one host and no other, with no wildcard: this machine\'s is taken out', () => {
    const csp = (html: string): string => /http-equiv="Content-Security-Policy"\s+content="([^"]*)"/.exec(html)?.[1] ?? '';
    expect(csp(APP)).toMatch(/frame-src http:\/\/frame\.localhost:\* https:\/\/frame\.localhost:\*;/);
    expect(csp(withOuterSettings(APP, framedAt('frames.example/app/')))).toMatch(/frame-src https:\/\/frames\.example;/);
    expect(csp(withOuterSettings(APP, framedAt('frames.example:8443')))).toMatch(/frame-src https:\/\/frames\.example:8443;/);
    expect(csp(withOuterSettings(APP, framedAt('frames.example')))).not.toMatch(/localhost/);
    // A published page fetches a world's start document from any https site, and never this machine in the clear.
    expect(csp(withOuterSettings(APP, framedAt('frames.example')))).toMatch(/connect-src 'self' https:;/);
    expect(problems(withOuterSettings(APP, framedAt('frames.example')))).toEqual([]);
    // One address for every world: no page under the frame host, and no other host, may be framed.
    for (const html of [APP, withOuterSettings(APP, framedAt('frames.example'))]) expect(/frame-src [^;]*\*\./.test(csp(html))).toBe(false);
  });

  it('a frames domain with a scheme, a wildcard, or anything that is not a host fails the build, naming the setting', () => {
    for (const bad of ['https://frames.example', '*.frames.example', 'frames example', 'frames.example?x=1', 'user@frames.example', '"><script>', '127.0.0.1']) {
      expect(() => withOuterSettings(APP, { WEBVERSE_STRAIGHTFOUR_DOMAIN: bad }), bad).toThrow(/WEBVERSE_STRAIGHTFOUR_DOMAIN/);
    }
  });

  it('a lobby is an https address or a path on the page\'s own site, and replaces the written one', () => {
    expect(metaOf(withOuterSettings(APP, { WEBVERSE_LOBBY: 'https://worlds.example/w/abc/index.veml' }), 'webverse-lobby')).toBe('https://worlds.example/w/abc/index.veml');
    expect(metaOf(withOuterSettings(APP, { WEBVERSE_LOBBY: 'worlds/lobby/index.veml' }), 'webverse-lobby')).toBe('worlds/lobby/index.veml');
    for (const bad of ['http://worlds.example/a.veml', 'javascript:alert(1)', '//worlds.example/a.veml', 'a.veml"><script>']) {
      expect(() => withOuterSettings(APP, { WEBVERSE_LOBBY: bad }), bad).toThrow(/WEBVERSE_LOBBY/);
    }
  });

  it('the outer build writes them, after the hand-over', () => {
    const config = readFileSync(join(root, 'vite.outer.config.ts'), 'utf8');
    expect(config).toMatch(/withOuterSettings\(withHandoffService\(html, process\.env\.WEBVERSE_HANDOFF\), process\.env\)/);
  });

  it('a published page names worlds only where worlds are: its lobby must be set, and its list is the setting or nothing', () => {
    const published = { WEBVERSE_STRAIGHTFOUR_DOMAIN: 'frames.example' };
    const listOf = (html: string): unknown => JSON.parse(/<script type="application\/json" id="webverse-worlds">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? 'null');
    // The worlds beside the page are this machine's; a published page is not given them, so it may not name them.
    expect(() => withOuterSettings(APP, published)).toThrow(/WEBVERSE_LOBBY/);
    expect(() => withOuterSettings(APP, { ...published, WEBVERSE_LOBBY: 'worlds/lobby/index.veml' })).toThrow(/WEBVERSE_LOBBY/);
    const lobby = { ...published, WEBVERSE_LOBBY: 'https://worlds.example/w/abc/index.veml' };
    expect(listOf(withOuterSettings(APP, lobby))).toEqual([]);
    const worlds = [{ title: 'The loft', url: 'https://worlds.example/w/loft/index.veml', picture: 'https://worlds.example/w/loft/picture.jpg' }, { url: 'https://worlds.example/w/station/' }];
    expect(listOf(withOuterSettings(APP, { ...lobby, WEBVERSE_WORLDS: JSON.stringify(worlds) }))).toEqual(worlds);
    // Unpublished, the list beside the page stays.
    expect(listOf(APP)).toEqual(expect.arrayContaining([expect.objectContaining({ url: 'worlds/overlook/index.veml' })]));
  });

  it('a list of worlds is a list of https addresses with a title and picture at most, or the build fails naming it', () => {
    const lobby = { WEBVERSE_STRAIGHTFOUR_DOMAIN: 'frames.example', WEBVERSE_LOBBY: 'https://worlds.example/w/abc/index.veml' };
    for (const bad of ['not json', '{}', '[1]', '[{"url":"http://worlds.example/a.veml"}]', '[{"url":"worlds/overlook/index.veml"}]', '[{"url":"https://w.example/a","picture":"javascript:x"}]', '[{"url":"https://w.example/a","title":"</script><script>x"}]', '[{"url":"https://w.example/a","extra":1}]']) {
      expect(() => withOuterSettings(APP, { ...lobby, WEBVERSE_WORLDS: bad }), bad).toThrow(/WEBVERSE_WORLDS/);
    }
  });
});

// Blender's windows are pages with rights, so they open at an address of their own, never the page's and never
// StraightFour's. A publish replaces the page wholesale, so the address is a build setting.
describe("where Blender's windows open, from the build", () => {
  const AT = 'https://converter.example/';
  it('unset, the page names no address for Blender, as it is written', () => {
    expect(metaOf(APP, 'webverse-blender')).toBeNull();
    expect(metaOf(withOuterSettings(APP, { WEBVERSE_BLENDER_ADDRESS: '  ' }), 'webverse-blender')).toBeNull();
  });

  it('an https folder address is written into the page, once, with its closing slash, and the page is otherwise as it was', () => {
    const html = withOuterSettings(APP, { WEBVERSE_BLENDER_ADDRESS: AT });
    expect(metaOf(html, 'webverse-blender')).toBe(AT);
    expect(html.match(/<meta name="webverse-blender"/g)).toHaveLength(1);
    expect(html.replace(/\n[ \t]*<meta name="webverse-blender"[^>]*>/, '')).toBe(APP);
    expect(metaOf(withOuterSettings(APP, { WEBVERSE_BLENDER_ADDRESS: 'https://converter.example/files' }), 'webverse-blender')).toBe('https://converter.example/files/');
    expect(problems(withOuterSettings(APP, { ...framedAt('frames.example'), WEBVERSE_BLENDER_ADDRESS: AT }))).toEqual([]);
  });

  it('this machine may be named in the clear, for a build made to be tried here', () => {
    expect(metaOf(withOuterSettings(APP, { WEBVERSE_BLENDER_ADDRESS: 'http://blender.localhost:4173/' }), 'webverse-blender')).toBe('http://blender.localhost:4173/');
  });

  it('anything that is not an https folder address fails the build, naming the setting', () => {
    for (const bad of ['http://converter.example/', 'converter.example', 'javascript:alert(1)', 'https://user:pw@converter.example/', 'https://converter.example/?x=1', 'https://converter.example/#a', 'https://converter.example/"><script>', 'https://converter.example/a b/']) {
      expect(() => withOuterSettings(APP, { WEBVERSE_BLENDER_ADDRESS: bad }), bad).toThrow(/WEBVERSE_BLENDER_ADDRESS/);
    }
  });

  it("StraightFour's host fails the build: frames there have no rights, and Blender's windows have them", () => {
    for (const frames of ['frames.example', 'frames.example/app/', 'frames.example:8443']) {
      expect(() => withOuterSettings(APP, { ...framedAt(frames), WEBVERSE_BLENDER_ADDRESS: 'https://frames.example/blender/' }), frames).toThrow(/WEBVERSE_BLENDER_ADDRESS.*StraightFour/);
    }
  });

  it("the page's own origin fails the build, where the build knows it", () => {
    expect(() => withOuterSettings(APP, { WEBVERSE_HOST_ORIGIN: 'https://app.example', WEBVERSE_BLENDER_ADDRESS: 'https://app.example/blender/' })).toThrow(/WEBVERSE_BLENDER_ADDRESS.*own/);
    expect(metaOf(withOuterSettings(APP, { WEBVERSE_HOST_ORIGIN: 'https://app.example', WEBVERSE_BLENDER_ADDRESS: AT }), 'webverse-blender')).toBe(AT);
  });

  it('is an address the page itself accepts', async () => {
    const { readBlenderAddress, BLENDER_META } = await import('../../src/outer/outerCore');
    const html = withOuterSettings(APP, { ...framedAt('frames.example'), WEBVERSE_BLENDER_ADDRESS: AT });
    const doc = { querySelector: (q: string) => (q.includes(BLENDER_META) ? { getAttribute: () => metaOf(html, BLENDER_META) } : null) };
    expect(readBlenderAddress(doc, 'https://app.example', 'frames.example')).toBe(AT);
  });
});
