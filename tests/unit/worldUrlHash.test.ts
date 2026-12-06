// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

import { describe, it, expect } from 'vitest';
import {
  formatWorldUrlHash,
  parseWorldUrlHash,
  withWorldFragment,
  WORLD_URL_HASH_KEY,
} from '../../src/navigation/worldUrlHash';

describe('a world URL’s own fragment, set in the app fragment', () => {
  it('replaces the world URL’s fragment and keeps the rest of the app fragment', () => {
    const page = formatWorldUrlHash('http://h.example/w.veml#at=1,2') + '&log=debug';
    const next = withWorldFragment(page, 'at=3.5,-4&look=90,0');
    expect(parseWorldUrlHash(next)).toBe('http://h.example/w.veml#at=3.5,-4&look=90,0');
    expect(new URLSearchParams(next.slice(1)).get('log')).toBe('debug');
    expect(next.startsWith('#')).toBe(true);
  });

  it('adds one to a world URL without, and leaves an app fragment with no world alone', () => {
    expect(parseWorldUrlHash(withWorldFragment(formatWorldUrlHash('/w.veml?x=1'), 'at=0,0'))).toBe('/w.veml?x=1#at=0,0');
    expect(withWorldFragment('#log=debug', 'at=0,0')).toBe('#log=debug');
  });
});

describe('worldUrlHash codec (Story 4.2 AC1 — the #world-url= format, conformance F.6)', () => {
  it('round-trips an absolute world URL', () => {
    const url = 'https://worlds.example.com/city/index.veml';
    const hash = formatWorldUrlHash(url);
    expect(hash).toBe(`#${WORLD_URL_HASH_KEY}=${encodeURIComponent(url)}`);
    expect(hash.startsWith('#world-url=')).toBe(true);
    expect(parseWorldUrlHash(hash)).toBe(url);
  });

  it('round-trips a relative world URL as given (no absolutization)', () => {
    const url = '/fixtures/entity-scene.veml';
    expect(parseWorldUrlHash(formatWorldUrlHash(url))).toBe(url);
  });

  it("round-trips a world URL carrying its OWN ?query and & — rides inside the encoded value, no app-param collision", () => {
    const url = 'https://h.example/w.veml?level=3&theme=night';
    const hash = formatWorldUrlHash(url);
    // The world's own separators are encoded — the fragment has exactly one
    // key=value pair, so the query can never leak into app-level parsing.
    expect(hash.slice(1)).not.toContain('?');
    expect(hash.slice(1)).not.toContain('&');
    expect(parseWorldUrlHash(hash)).toBe(url);
  });

  it('returns null for no-target fragments: empty, bare #, unrelated keys', () => {
    expect(parseWorldUrlHash('')).toBeNull();
    expect(parseWorldUrlHash('#')).toBeNull();
    expect(parseWorldUrlHash('#foo')).toBeNull();
    expect(parseWorldUrlHash('#foo=bar&baz=1')).toBeNull();
  });

  it('accepts the fragment with or without the leading #', () => {
    const url = '/a.veml';
    const withHash = formatWorldUrlHash(url);
    expect(parseWorldUrlHash(withHash)).toBe(url);
    expect(parseWorldUrlHash(withHash.slice(1))).toBe(url);
  });

  it('is lenient on malformed percent-sequences — literal pass-through, never throws (feeds load-failed downstream)', () => {
    // %zz is not a valid escape; a lone trailing % likewise. URLSearchParams
    // passes them through literally so the garbage becomes a garbage TARGET
    // (the session's fetch error then paints the 4.1 error card).
    expect(parseWorldUrlHash('#world-url=http%3A%2F%2F%zzhost')).toBe('http://%zzhost');
    expect(parseWorldUrlHash('#world-url=broken%')).toBe('broken%');
  });

  it('decodes exactly ONCE — %2520 yields %20, not a space', () => {
    expect(parseWorldUrlHash('#world-url=%2Fa%2520b.veml')).toBe('/a%20b.veml');
  });

  it('hand-typed literal + decodes as a space (documented URLSearchParams form semantics); codec-written + survives', () => {
    expect(parseWorldUrlHash('#world-url=a+b')).toBe('a b');
    const url = '/w/a+b.veml';
    expect(formatWorldUrlHash(url)).toContain('%2B');
    expect(parseWorldUrlHash(formatWorldUrlHash(url))).toBe(url);
  });
});
