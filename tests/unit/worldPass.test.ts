// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A world pass, as WebVerse carries it (One WebVerse). A world's link on its host sends a restricted world to the app
 * with a pass for that world alone in the fragment. The app takes it out of the address before anything else reads
 * the address, so a copied link never carries it, keeps it in memory, and sends it as `X-World-Pass` only with that
 * world's own files (its folder, after any redirect) and its room ticket: never to another world, another folder of
 * the same host, or anywhere else. It goes to StraightFour with the world it opens, in `begin`.
 */
import { describe, expect, it } from 'vitest';
import { roomTicketWithPass, takeWorldPass, withWorldPass, WORLD_PASS_HEADER } from '../../src/net/worldPass';
import { bindStraightFour } from '../../src/host/hostPort';
import type { BeginMessage } from '../../src/host/portHost';

const DOC = 'https://worlds.example/w/abc123/index.veml';
const FOLDER = 'https://worlds.example/w/abc123/';

describe('taking the pass out of the address', () => {
  it('reads the pass and its world, and leaves the address with the world and without the pass', () => {
    const hash = `#world-url=${encodeURIComponent(DOC)}&world-pass=pay.sig&at=1`;
    expect(takeWorldPass(hash)).toEqual({ pass: 'pay.sig', worldUrl: DOC, renew: null, rest: `#world-url=${encodeURIComponent(DOC)}&at=1` });
  });

  it('takes the renewal secret that came with the pass off the address too', () => {
    const hash = `#world-url=${encodeURIComponent(DOC)}&world-pass=pay.sig&world-renew=sec0&at=1`;
    expect(takeWorldPass(hash)).toEqual({ pass: 'pay.sig', worldUrl: DOC, renew: 'sec0', rest: `#world-url=${encodeURIComponent(DOC)}&at=1` });
    expect(takeWorldPass('#world-renew=sec0')).toEqual({ pass: null, worldUrl: null, renew: null, rest: '' });
  });

  it('is nothing for an address with no pass, and takes a pass that names no world out without keeping it', () => {
    expect(takeWorldPass(`#world-url=${encodeURIComponent(DOC)}`)).toBeNull();
    expect(takeWorldPass('')).toBeNull();
    expect(takeWorldPass('#world-pass=pay.sig')).toEqual({ pass: null, worldUrl: null, renew: null, rest: '' });
  });
});

describe('sending the pass', () => {
  function recorder() {
    const seen: Array<{ url: string; pass: string | null; credentials: RequestCredentials | undefined }> = [];
    const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      seen.push({ url, pass: new Headers(init?.headers).get(WORLD_PASS_HEADER), credentials: init?.credentials });
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    return { seen, f };
  }

  it("goes with the world's own files, and with nothing else: not another world's folder, not another host", async () => {
    const { seen, f } = recorder();
    const passing = withWorldPass(f, FOLDER, 'pay.sig');
    await passing(DOC, { credentials: 'omit' });
    await passing(`${FOLDER}models/loft.glb`);
    await passing('https://worlds.example/w/other/index.veml');
    await passing('https://worlds.example/w/abc1234/index.veml');
    await passing('https://cdn.example/w/abc123/index.veml');
    expect(seen.map((s) => [s.url, s.pass])).toEqual([
      [DOC, 'pay.sig'],
      [`${FOLDER}models/loft.glb`, 'pay.sig'],
      ['https://worlds.example/w/other/index.veml', null],
      ['https://worlds.example/w/abc1234/index.veml', null],
      ['https://cdn.example/w/abc123/index.veml', null],
    ]);
    // The request is otherwise as it was asked: no cookies are added.
    expect(seen[0]!.credentials).toBe('omit');
  });

  it('keeps the headers the request already had', async () => {
    let got: Headers | undefined;
    const f = (async (_i: RequestInfo | URL, init?: RequestInit) => {
      got = new Headers(init?.headers);
      return new Response('');
    }) as typeof fetch;
    await withWorldPass(f, FOLDER, 'pay.sig')(DOC, { headers: { accept: 'text/xml' } });
    expect([got!.get('accept'), got!.get(WORLD_PASS_HEADER)]).toEqual(['text/xml', 'pay.sig']);
  });

  it('a request carrying the pass never follows a redirect, so the pass goes nowhere it was not sent; others are as asked', async () => {
    const seen: Array<[string, RequestRedirect | undefined]> = [];
    const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push([String(input), init?.redirect]);
      return new Response('');
    }) as typeof fetch;
    const passing = withWorldPass(f, FOLDER, 'pay.sig');
    await passing(DOC, { redirect: 'follow' });
    await passing('https://cdn.example/x.glb', { redirect: 'follow' });
    await roomTicketWithPass(f, FOLDER, 'pay.sig');
    expect(seen).toEqual([
      [DOC, 'error'],
      ['https://cdn.example/x.glb', 'follow'],
      [`${FOLDER}room-ticket`, 'error'],
    ]);
  });

  it("fetches the world's room ticket beside its document, with the pass; null when refused", async () => {
    const asked: Array<[string, string | null]> = [];
    const answer = (status: number) =>
      (async (input: RequestInfo | URL, init?: RequestInit) => {
        asked.push([String(input), new Headers(init?.headers).get(WORLD_PASS_HEADER)]);
        return new Response(JSON.stringify({ ticket: 'tick', session: 'private.abc123' }), { status });
      }) as typeof fetch;
    expect(await roomTicketWithPass(answer(200), FOLDER, 'pay.sig')).toBe('tick');
    expect(asked).toEqual([[`${FOLDER}room-ticket`, 'pay.sig']]);
    expect(await roomTicketWithPass(answer(403), FOLDER, 'pay.sig')).toBeNull();
  });
});

describe('handing the pass to StraightFour', () => {
  it('goes in begin with the world it is for, and is absent when there is none', () => {
    const sent: unknown[] = [];
    let listener: ((e: { source: unknown; data: unknown; ports: readonly unknown[] }) => void) | undefined;
    const port1 = { postMessage: (m: unknown) => void sent.push(m), close: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined, start: () => undefined };
    const frameWindow = { postMessage: () => undefined };
    bindStraightFour({
      secret: 's',
      frameWindow: () => frameWindow,
      listen: (h) => {
        listener = h;
        return () => undefined;
      },
      channel: () => ({ port1, port2: {} }),
      start: { world: DOC, pass: 'pay.sig' },
      snapshot: () => ({}),
      write: () => undefined,
      onBreach: () => undefined,
    });
    listener!({ source: frameWindow, data: { type: 'ready', secret: 's' }, ports: [] });
    const begin = sent.find((m) => (m as BeginMessage).type === 'begin') as BeginMessage | undefined;
    expect(begin?.pass).toBe('pay.sig');
  });
});
