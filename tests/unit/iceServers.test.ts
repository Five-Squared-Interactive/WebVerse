// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * ICE servers for the serverless mode: the default STUN list, the grammar
 * of a declared or configured list, and which layer wins.
 *
 *  1  The default list names two public STUN servers and nothing else.
 *  2  A list is space-separated stun/turn/turns URLs; a TURN entry carries
 *     its credentials as userinfo. Anything else is skipped with a warning.
 *  3  The client setting overrides the document, the document overrides
 *     the default; a layer with nothing usable in it falls through.
 */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ICE_SERVERS, parseIceServers, resolveIceServers } from '../../src/net/iceServers';

describe('the default STUN list (test 1)', () => {
  it('names two public STUN servers, both stun: and without credentials', () => {
    expect(DEFAULT_ICE_SERVERS.map((s) => s.urls)).toEqual(['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478']);
    for (const s of DEFAULT_ICE_SERVERS) {
      expect(s.username).toBeUndefined();
      expect(s.credential).toBeUndefined();
    }
  });
});

describe('parseIceServers (test 2)', () => {
  it('reads space-separated stun/turn/turns URLs, with TURN credentials as userinfo', () => {
    const warn = vi.fn();
    expect(
      parseIceServers('stun:a.example:3478  turn:alice:s3cret@relay.example:3478?transport=udp\nturns:relay.example:5349', warn),
    ).toEqual([
      { urls: 'stun:a.example:3478' },
      { urls: 'turn:relay.example:3478?transport=udp', username: 'alice', credential: 's3cret' },
      { urls: 'turns:relay.example:5349' },
    ]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('skips what is not an ICE server URL, with a warning, and keeps the rest', () => {
    const warn = vi.fn();
    expect(parseIceServers('https://not.example stun:ok.example:3478 nonsense', warn)).toEqual([{ urls: 'stun:ok.example:3478' }]);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('an empty or blank text is an empty list', () => {
    expect(parseIceServers('')).toEqual([]);
    expect(parseIceServers('   \n ')).toEqual([]);
  });
});

describe('resolveIceServers: the client setting, then the document, then the default (test 3)', () => {
  it('with neither, the default list', () => {
    expect(resolveIceServers({})).toEqual([...DEFAULT_ICE_SERVERS]);
  });

  it('the document attribute is used when there is no setting', () => {
    expect(resolveIceServers({ document: 'stun:doc.example:3478' })).toEqual([{ urls: 'stun:doc.example:3478' }]);
  });

  it('the setting overrides the document', () => {
    expect(resolveIceServers({ setting: ['turn:u:p@relay.example:3478'], document: 'stun:doc.example:3478' })).toEqual([
      { urls: 'turn:relay.example:3478', username: 'u', credential: 'p' },
    ]);
  });

  it('a layer with nothing usable in it falls through to the next, with a warning', () => {
    const warn = vi.fn();
    expect(resolveIceServers({ setting: ['nonsense'], document: 'stun:doc.example:3478', warn })).toEqual([{ urls: 'stun:doc.example:3478' }]);
    expect(resolveIceServers({ setting: [], document: '   ', warn })).toEqual([...DEFAULT_ICE_SERVERS]);
    expect(warn).toHaveBeenCalled();
  });
});
