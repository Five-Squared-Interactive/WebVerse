// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * @vitest-environment jsdom
 * @vitest-environment-options {"url": "https://site.example/app.html"}
 */
/**
 * The page around a world frame published on a real site before its frames
 * domain is set up. It is built with the frames domain this machine uses
 * (`localhost`), which on any other host would send the visitor's worlds to
 * whatever answers on their own machine. So it fails closed: no frame, no
 * world, no file, no hand-over, and one plain line with the way to the
 * client's own page beside it.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mountOuterPage, type OuterPage } from '../../src/outer/outerPage';
import { FRAMES_DOMAIN_META } from '../../src/outer/outerCore';
import { LOBBY_META } from '../../src/outer/lobby';
import { STRINGS } from '../../src/outer/outerStrings';
import { formatWorldUrlHash } from '../../src/navigation/worldUrlHash';

let page: OuterPage | undefined;
afterEach(() => {
  page?.dispose();
  page = undefined;
});

function mount(framesDomain: string, hash = ''): void {
  document.head.innerHTML = `<meta name="${FRAMES_DOMAIN_META}" content="${framesDomain}"><meta name="${LOBBY_META}" content="worlds/lobby/index.veml">`;
  document.body.innerHTML = '';
  window.history.replaceState(null, '', `/app.html${hash}`);
  page = mountOuterPage(window, document, { storage: null });
}
const byId = (id: string): HTMLElement => document.getElementById(id)!;

describe('on a site, with the frames domain this machine uses', () => {
  it('opens nothing at all, and says so in one plain line with the way to the client\'s own page', () => {
    mount('localhost', formatWorldUrlHash('https://worlds.example/a/world.veml'));
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
    expect(byId('outer-notice').hidden).toBe(false);
    expect(byId('outer-notice-text').textContent).toBe(STRINGS.notSetUpHere);
    const link = byId('outer-notice-link') as HTMLAnchorElement;
    expect(link.hidden).toBe(false);
    expect(link.href).toBe('https://site.example/');
    expect(link.textContent).toBe(STRINGS.openOwnPage);
  });

  it('a world typed in the bar, a world from the list, and a file from the computer open nothing either', () => {
    mount('localhost');
    (byId('outer-address') as HTMLInputElement).value = 'https://worlds.example/a/world.veml';
    byId('outer-form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    const input = byId('outer-file-input') as HTMLInputElement;
    Object.defineProperty(input, 'files', { configurable: true, value: [new File(['glTF'], 'loft.glb')] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
    expect(byId('outer-notice-text').textContent).toBe(STRINGS.notSetUpHere);
    expect(byId('outer-card').hidden).toBe(true);
  });

  it('any loopback name for frames is this machine, and so is refused here', () => {
    for (const local of ['localhost', 'frames.localhost', '127.0.0.1', 'localhost:4173']) {
      page?.dispose();
      mount(local, formatWorldUrlHash('https://worlds.example/a/world.veml'));
      expect(document.querySelectorAll('iframe'), local).toHaveLength(0);
    }
  });

  it('a frames domain that is the page\'s own site, or one the page is under, would make its worlds the page\'s neighbours: refused', () => {
    for (const own of ['site.example', 'example']) {
      page?.dispose();
      mount(own, formatWorldUrlHash('https://worlds.example/a/world.veml'));
      expect(document.querySelectorAll('iframe'), own).toHaveLength(0);
      expect(byId('outer-notice-text').textContent, own).toBe(STRINGS.notSetUpHere);
    }
  });

  it('with a frame address of its own, the same page opens its world in a frame at exactly that host', () => {
    mount('frames.other.example', formatWorldUrlHash('https://worlds.example/a/world.veml'));
    const frames = document.querySelectorAll('iframe');
    expect(frames).toHaveLength(1);
    expect(new URL(frames[0]!.src).hostname).toBe('frames.other.example');
  });

  it('a frame address beside the page, under the same domain, is one the page may use', () => {
    mount('frames.example', formatWorldUrlHash('https://worlds.example/a/world.veml'));
    const frames = document.querySelectorAll('iframe');
    expect(frames).toHaveLength(1);
    expect(new URL(frames[0]!.src).origin).toBe('https://frames.example');
  });

  it('the words are plain', () => {
    expect(STRINGS.notSetUpHere).toBe('This page is not set up here yet.');
    expect(STRINGS.openOwnPage).toBe('Open WebVerse');
  });
});
