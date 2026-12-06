// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests: the reserved-param registry + the app-url-vs-inside-
// world-url placement boundary (the crux). Reserved params live on the APP url
// (search + hash) and are read via readReservedParam; the world's own query
// rides INSIDE the encoded world-url value and is read via worldQueryParams.
// A reserved NAME inside a world-url value is the WORLD's own param (passed
// through), NOT a loader param. Zero Babylon — pure string/URL logic.
import { describe, expect, it } from 'vitest';
import {
  RESERVED_PARAM_NAMES,
  isReservedParamName,
  readReservedParam,
  worldQueryParams,
} from '../../src/navigation/reservedParams';
import { formatWorldUrlHash, parseWorldUrlHash } from '../../src/navigation/worldUrlHash';

describe('the reserved set', () => {
  it('is exactly {world-url, spawn, log, debug, limits, isolate, import} — all unbranded (no wv-*)', () => {
    expect([...RESERVED_PARAM_NAMES]).toEqual(['world-url', 'spawn', 'log', 'debug', 'limits', 'isolate', 'import']);
    for (const n of RESERVED_PARAM_NAMES) expect(n.startsWith('wv-')).toBe(false);
  });

  it('isReservedParamName is true for reserved names, false for a world param', () => {
    expect(isReservedParamName('world-url')).toBe(true);
    expect(isReservedParamName('spawn')).toBe(true);
    expect(isReservedParamName('limits')).toBe(true);
    expect(isReservedParamName('level')).toBe(false);
    expect(isReservedParamName('wv-pos')).toBe(false); // the old name is gone
  });

  it('prototype-pollution guard: a hostile name is NOT reserved', () => {
    // Set membership (not a plain object lookup) — no prototype keys leak in.
    expect(isReservedParamName('constructor')).toBe(false);
    expect(isReservedParamName('__proto__')).toBe(false);
    expect(isReservedParamName('hasOwnProperty')).toBe(false);
  });
});

describe('readReservedParam — reads from the APP url (hash then search)', () => {
  it('reads a reserved param from the SEARCH query', () => {
    expect(readReservedParam('log', '?log=debug', '')).toBe('debug');
    expect(readReservedParam('debug', '?debug=1', '')).toBe('1');
    expect(readReservedParam('limits', '?limits=low', '')).toBe('low');
  });

  it('reads a reserved param from the HASH (the shareable nav unit)', () => {
    const hash = '#world-url=' + encodeURIComponent('/w.veml') + '&spawn=0,2,0';
    expect(readReservedParam('spawn', '', hash)).toBe('0,2,0');
  });

  it('HASH takes precedence over SEARCH', () => {
    expect(readReservedParam('log', '?log=info', '#log=debug')).toBe('debug');
  });

  it('null when absent from both', () => {
    expect(readReservedParam('spawn', '?foo=bar', '#world-url=x')).toBeNull();
    expect(readReservedParam('log', '', '')).toBeNull();
  });

  it('lenient: never throws on a malformed fragment/search', () => {
    expect(() => readReservedParam('spawn', '?%zz', '#%')).not.toThrow();
    expect(readReservedParam('spawn', '?%zz', '#%')).toBeNull();
  });
});

describe('worldQueryParams — the world OWN query (pass-through)', () => {
  it('returns the world URL own query verbatim', () => {
    const q = worldQueryParams('/foo.veml?level=3&theme=night');
    expect(q.get('level')).toBe('3');
    expect(q.get('theme')).toBe('night');
  });

  it('a reserved NAME inside the world url is the WORLD own param (preserved, not stripped)', () => {
    const q = worldQueryParams('/foo.veml?spawn=9,9,9&level=3');
    expect(q.get('spawn')).toBe('9,9,9'); // the world keeps its own param
    expect(q.get('level')).toBe('3');
  });

  it('empty (never throws) on a malformed URL', () => {
    expect(() => worldQueryParams('ht!tp://%')).not.toThrow();
    expect([...worldQueryParams('ht!tp://%').keys()].length).toBe(0);
  });

  it('no double-decode: the target is already the decoded world-url value', () => {
    // A world url whose query value legitimately contains a percent-sequence.
    const q = worldQueryParams('/foo.veml?path=%2Fa%2Fb');
    expect(q.get('path')).toBe('/a/b'); // one decode by URLSearchParams, not two
  });
});

describe('the placement boundary (the crux) — app-url spawn vs inside-world-url spawn', () => {
  it('spawn INSIDE world-url is the WORLD own param — NOT a loader param', () => {
    const target = '/w.veml?spawn=9,9,9&level=3';
    const hash = formatWorldUrlHash(target); // '#world-url=<enc(target)>'
    // The loader does NOT see spawn (it is encoded inside world-url).
    expect(readReservedParam('spawn', '?', hash)).toBeNull();
    // The world DOES see it (its own query).
    const decoded = parseWorldUrlHash(hash)!;
    expect(worldQueryParams(decoded).get('spawn')).toBe('9,9,9');
  });

  it('spawn on the APP url is a LOADER param — NOT in the world query', () => {
    const target = '/w.veml';
    const hash = formatWorldUrlHash(target) + '&spawn=0,2,0';
    // The loader sees spawn (it rides the app hash, outside world-url).
    expect(readReservedParam('spawn', '?', hash)).toBe('0,2,0');
    // The world's own query has no spawn.
    const decoded = parseWorldUrlHash(hash)!;
    expect(worldQueryParams(decoded).get('spawn')).toBeNull();
  });
});
