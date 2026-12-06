// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// A brought avatar may be refused when it is larger than a size the shell
// sets (client-hints profile, hints:people). The check asks the server for
// the size first (HEAD), and counts the bytes when the server does not say,
// stopping as soon as the limit is passed. A check that cannot be made lets
// the avatar's own load decide, which falls back if it fails.

import { describe, expect, it } from 'vitest';
import { AVATAR_MAX_BYTES, avatarFitsUnder } from '../../src/net/avatarSize';

const URL_ = 'https://files.example.test/a.glb';

function server(opts: { headLength?: number; bodyBytes?: number; headFails?: boolean; getFails?: boolean }) {
  const asked: string[] = [];
  let cancelled = false;
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    asked.push(method);
    if (method === 'HEAD') {
      if (opts.headFails) throw new TypeError('Failed to fetch');
      return new Response(null, { status: 200, headers: opts.headLength === undefined ? {} : { 'content-length': String(opts.headLength) } });
    }
    if (opts.getFails) throw new TypeError('Failed to fetch');
    const total = opts.bodyBytes ?? 0;
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= total) return controller.close();
        const n = Math.min(64 * 1024, total - sent);
        sent += n;
        controller.enqueue(new Uint8Array(n));
      },
      cancel() {
        cancelled = true;
      },
    });
    return new Response(body, { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchImpl, asked, cancelled: () => cancelled };
}

describe('a brought avatar over the size the shell sets is refused', () => {
  it('the limit is 8 MB', () => {
    expect(AVATAR_MAX_BYTES).toBe(8 * 1024 * 1024);
  });

  it('the server says the size: over is refused, at or under is let through, with one request', async () => {
    const big = server({ headLength: AVATAR_MAX_BYTES + 1 });
    expect(await avatarFitsUnder(AVATAR_MAX_BYTES, big.fetchImpl)(URL_)).toBe(false);
    expect(big.asked).toEqual(['HEAD']);
    const fits = server({ headLength: AVATAR_MAX_BYTES });
    expect(await avatarFitsUnder(AVATAR_MAX_BYTES, fits.fetchImpl)(URL_)).toBe(true);
  });

  it('the server does not say: the bytes are counted, and the download stops once past the limit', async () => {
    const big = server({ bodyBytes: 1024 * 1024 });
    expect(await avatarFitsUnder(256 * 1024, big.fetchImpl)(URL_)).toBe(false);
    expect(big.asked).toEqual(['HEAD', 'GET']);
    expect(big.cancelled()).toBe(true);
    const small = server({ bodyBytes: 100 * 1024 });
    expect(await avatarFitsUnder(256 * 1024, small.fetchImpl)(URL_)).toBe(true);
  });

  it('a check that cannot be made lets the avatar load decide', async () => {
    const down = server({ headFails: true, getFails: true });
    expect(await avatarFitsUnder(AVATAR_MAX_BYTES, down.fetchImpl)(URL_)).toBe(true);
  });
});
