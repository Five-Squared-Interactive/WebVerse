// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The source a world frame is for: read once from the world its own address
 * names, and the only origin it opens worlds from. Every frame is at the
 * same address, so the rule reads the world named and never the host.
 */
import { describe, expect, it } from 'vitest';
import { frameSource, sourceOf, sourceRule } from '../../src/frame/frameSource';
import { formatWorldUrlHash } from '../../src/navigation/worldUrlHash';

const FRAME = 'https://frames.example/frame.html?bar=1';

describe('sourceOf', () => {
  it('is the origin a document came from, as the browser writes it', () => {
    expect(sourceOf('https://Example.COM:443/w/world.veml?x=1#at')).toBe('https://example.com');
    expect(sourceOf('http://localhost:4173/fixtures/a.veml')).toBe('http://localhost:4173');
    expect(sourceOf('/w/a.veml', 'https://host.example/page.html')).toBe('https://host.example');
  });

  it('is null for an address that is not a web address', () => {
    for (const url of ['', 'not a url', 'data:text/xml,<veml/>', 'blob:https://a.example/1', 'javascript:alert(1)', 'file:///c:/w.veml', 'ftp://a.example/w', 'about:blank']) {
      expect(sourceOf(url)).toBeNull();
    }
  });
});

describe('frameSource: the source a frame page is for', () => {
  it('is the source of the world its address names', () => {
    expect(frameSource(`${FRAME}${formatWorldUrlHash('https://worlds.example/a/world.veml')}`)).toBe('https://worlds.example');
    expect(frameSource(`${FRAME}${formatWorldUrlHash('https://worlds.example:8443/a.veml#door')}`)).toBe('https://worlds.example:8443');
  });

  it('is the same whatever host the frame page is on: the host says nothing of the source', () => {
    const world = formatWorldUrlHash('https://worlds.example/a.veml');
    expect(frameSource(`https://one.example/frame.html${world}`)).toBe(frameSource(`https://two.example/client/frame.html${world}`));
  });

  it('is null for a frame page that names no world, or one that is not a web address', () => {
    for (const href of [FRAME, `${FRAME}#`, `${FRAME}#other=1`, `${FRAME}#world-url=`, `${FRAME}${formatWorldUrlHash('data:text/xml,<veml/>')}`, `${FRAME}${formatWorldUrlHash('javascript:alert(1)')}`, 'not an address']) {
      expect(frameSource(href)).toBeNull();
    }
  });

  it('reads the fragment only: a world named in the query is not one the frame is for', () => {
    expect(frameSource('https://frames.example/frame.html?world-url=https%3A%2F%2Fevil.example%2Fw.veml')).toBeNull();
  });
});

describe('sourceRule: what a frame opens', () => {
  const SOURCE = 'https://worlds.example';

  it('opens the one source it is for', () => {
    expect(sourceRule(SOURCE)(SOURCE)).toBe(true);
  });

  it('opens no other origin, however close', () => {
    const opens = sourceRule(SOURCE);
    for (const origin of ['https://evil.example', 'http://worlds.example', 'https://worlds.example:8443', 'https://sub.worlds.example', 'https://worlds.example.evil.example', 'https://frames.example', 'null', '', 'https://worlds.example/']) {
      expect(opens(origin)).toBe(false);
    }
  });

  it('opens nothing when the frame is for no source', () => {
    const opens = sourceRule(null);
    expect(opens(SOURCE)).toBe(false);
    expect(opens('http://localhost')).toBe(false);
    expect(opens('null')).toBe(false);
  });
});
