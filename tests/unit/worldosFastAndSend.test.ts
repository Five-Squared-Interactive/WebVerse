// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A topic read as fast as its listener asks, and one-way sends to the
 * world's server (script interface §11).
 *
 * A faster topic is still read from the store on each notice: what changes
 * is how soon after the last read the next may be, up to thirty a second,
 * within one budget the whole world shares and a smaller size. A send is a
 * request whose answer no script is given: held to the same addresses and
 * the same vouching, to its own rate and size, and counted when it does not
 * arrive.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createWorldosClient,
  FAST_MAX_ANSWER_BYTES,
  FAST_RATE_MAX,
  FAST_READS_PER_SECOND,
  MAX_SEND_BYTES,
  MAX_SENDS_IN_FLIGHT,
  READ_SPACING_MS,
  SENDS_PER_SECOND,
} from '../../src/scene/placements/worldosClient';

const ORIGIN = 'https://store.example';
const DESC = 'https://worlds.example/w/garden/placements.json';
const PLUGINS = `${ORIGIN}/w/garden/plugins`;
const VOUCH = `${ORIGIN}/.well-known/placement-writes.json`;
const DOC = 'https://worlds.example/w/garden/index.veml';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
  redirect: string | undefined;
  at: number;
}

function store(o: { vouches?: boolean; documents?: unknown; answers?: Record<string, () => Response | Promise<Response>> } = {}) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? 'GET', headers: { ...(init?.headers as Record<string, string> | undefined) }, body: init?.body as string | undefined, redirect: init?.redirect, at: Date.now() });
    if (url === VOUCH) {
      const plugins = { [DESC]: { address: PLUGINS, documents: o.documents ?? [DOC] } };
      return new Response(JSON.stringify({ descriptions: o.vouches === false ? [] : [DESC], plugins }));
    }
    const answer = o.answers?.[url];
    if (!answer) return new Response(JSON.stringify({ code: 'NOT_FOUND' }), { status: 404 });
    return answer();
  }) as typeof fetch;
  const sent = () => calls.filter((c) => c.url !== VOUCH);
  return { fetchImpl, calls, sent };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const client = (s: ReturnType<typeof store>, o: { plugins?: string | undefined; pass?: string | null } = {}) =>
  createWorldosClient({ plugins: 'plugins' in o ? o.plugins : PLUGINS, writeOrigin: ORIGIN, descriptionUrl: DESC, documentUrl: DOC, fetchImpl: s.fetchImpl, pass: () => o.pass ?? null });
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

afterEach(() => {
  vi.useRealTimers();
});

/** A store with topics, each holding what the test last set. */
function topics(names: string[]) {
  const held = new Map<string, { n: number; body: unknown }>(names.map((t) => [t, { n: 1, body: 0 }]));
  const s = store({ answers: Object.fromEntries(names.map((t) => [`${PLUGINS}/sim/topics/${t}`, () => json(held.get(t))])) });
  const reads = (t: string) => s.sent().filter((c) => c.url === `${PLUGINS}/sim/topics/${t}`);
  return { s, held, reads };
}

/** A second of notices, one every 10 ms, each naming a newer telling. */
async function aSecondOfNotices(c: ReturnType<typeof client>, held: Map<string, { n: number; body: unknown }>, names: string[]) {
  for (let i = 0; i < 100; i++) {
    for (const t of names) {
      const n = held.get(t)!.n + 1;
      held.set(t, { n, body: n });
      c.onNotice({ plugin: 'sim', plugin_topic: t, n });
    }
    await vi.advanceTimersByTimeAsync(10);
  }
}

describe('a topic read as fast as its listener asks', () => {
  it('is read on the notices, up to thirty times a second, and ends on the latest', async () => {
    vi.useFakeTimers();
    const { s, held, reads } = topics(['state']);
    const heard: Array<[unknown, number]> = [];
    const c = client(s);
    expect(c.subscribe('sim', 'state', (body, n) => heard.push([body, n]), 30)).not.toBeNull();
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS + 1);
    const before = reads('state').length;
    await aSecondOfNotices(c, held, ['state']);
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS);
    const during = reads('state').length - before;
    expect(during).toBeGreaterThanOrEqual(25);
    expect(during).toBeLessThanOrEqual(FAST_RATE_MAX + 2);
    expect(heard.at(-1)).toEqual([101, 101]);
    // What is handed on is always what the store answered, in order.
    for (let i = 1; i < heard.length; i++) expect(heard[i]![1]).toBeGreaterThan(heard[i - 1]![1]);
  });

  it('is read no faster than was asked: ten a second is ten reads', async () => {
    vi.useFakeTimers();
    const { s, held, reads } = topics(['state']);
    const c = client(s);
    c.subscribe('sim', 'state', () => {}, 10);
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS + 1);
    const before = reads('state').length;
    await aSecondOfNotices(c, held, ['state']);
    const during = reads('state').length - before;
    expect(during).toBeGreaterThanOrEqual(8);
    expect(during).toBeLessThanOrEqual(11);
  });

  it('holds a rate to thirty, and reads a listener who asks none at the usual pace', async () => {
    vi.useFakeTimers();
    const { s, held, reads } = topics(['wild', 'plain', 'odd']);
    const c = client(s);
    c.subscribe('sim', 'wild', () => {}, 100_000);
    c.subscribe('sim', 'plain', () => {});
    c.subscribe('sim', 'odd', () => {}, Number.NaN);
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS + 1);
    const before = { wild: reads('wild').length, plain: reads('plain').length, odd: reads('odd').length };
    await aSecondOfNotices(c, held, ['wild', 'plain', 'odd']);
    expect(reads('wild').length - before.wild).toBeLessThanOrEqual(FAST_RATE_MAX + 2);
    expect(reads('wild').length - before.wild).toBeGreaterThanOrEqual(25);
    expect(reads('plain').length - before.plain).toBeLessThanOrEqual(1000 / READ_SPACING_MS + 1);
    expect(reads('odd').length - before.odd).toBeLessThanOrEqual(1000 / READ_SPACING_MS + 1);
  });

  it('shares one budget across the world: many fast topics together are read no more than it allows', async () => {
    vi.useFakeTimers();
    const names = ['a', 'b', 'c', 'd', 'e', 'f'];
    const { s, held, reads } = topics(names);
    const c = client(s);
    for (const t of names) c.subscribe('sim', t, () => {}, 30);
    // Three seconds of notices: the budget's first second may be spent at once, and after that it is the rate.
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS + 1);
    await aSecondOfNotices(c, held, names);
    await aSecondOfNotices(c, held, names);
    const before = names.reduce((sum, t) => sum + reads(t).length, 0);
    await aSecondOfNotices(c, held, names);
    const during = names.reduce((sum, t) => sum + reads(t).length, 0) - before;
    // Six topics at thirty would be 180. Each topic is still read at the usual pace, which needs no budget.
    expect(during).toBeLessThanOrEqual(FAST_READS_PER_SECOND + names.length * (1000 / READ_SPACING_MS + 1));
    for (const t of names) expect(reads(t).length).toBeGreaterThanOrEqual(6);
  });

  it('reads a telling too large for the fast path at the usual pace, and still hands it on', async () => {
    vi.useFakeTimers();
    const { s, held, reads } = topics(['state']);
    const heard: number[] = [];
    const c = client(s);
    c.subscribe('sim', 'state', (_body, n) => heard.push(n), 30);
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS + 1);
    const large = 'x'.repeat(FAST_MAX_ANSWER_BYTES + 100);
    const before = reads('state').length;
    for (let i = 0; i < 100; i++) {
      const n = held.get('state')!.n + 1;
      held.set('state', { n, body: large });
      c.onNotice({ plugin: 'sim', plugin_topic: 'state', n });
      await vi.advanceTimersByTimeAsync(10);
    }
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS * 2);
    // One fast read that was let go of at the size, then the usual pace.
    expect(reads('state').length - before).toBeLessThanOrEqual(1 + 1000 / READ_SPACING_MS + 3);
    expect(heard.at(-1)).toBe(101);
    // Small again, it is fast again.
    const small = reads('state').length;
    await aSecondOfNotices(c, held, ['state']);
    expect(reads('state').length - small).toBeGreaterThanOrEqual(20);
  });

  it('goes back to the usual pace when the listener who asked for more leaves', async () => {
    vi.useFakeTimers();
    const { s, held, reads } = topics(['state']);
    const c = client(s);
    c.subscribe('sim', 'state', () => {});
    const fast = c.subscribe('sim', 'state', () => {}, 30)!;
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS + 1);
    expect(c.unsubscribe(fast)).toBe(true);
    const before = reads('state').length;
    await aSecondOfNotices(c, held, ['state']);
    expect(reads('state').length - before).toBeLessThanOrEqual(1000 / READ_SPACING_MS + 1);
  });

  it('a forged notice still tells a fast listener nothing', async () => {
    vi.useFakeTimers();
    const { s, reads } = topics(['state']);
    const heard: unknown[] = [];
    const c = client(s);
    c.subscribe('sim', 'state', (body, n) => heard.push([body, n]), 30);
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS + 1);
    const before = reads('state').length;
    for (let i = 0; i < 100; i++) {
      c.onNotice({ plugin: 'sim', plugin_topic: 'state', n: 1_000_000 + i, body: 'forged' } as never);
      await vi.advanceTimersByTimeAsync(10);
    }
    expect(heard).toEqual([[0, 1]]);
    expect(reads('state').length - before).toBeLessThanOrEqual(FAST_RATE_MAX + 2);
  });
});

describe('Send', () => {
  const FLY = `${PLUGINS}/sim/fly`;
  const taking = () => store({ answers: { [FLY]: () => new Response(null, { status: 204 }) } });

  it('sends one POST of JSON to exactly <plugins>/<name>/<verb>, asking for no answer, and counts it sent', async () => {
    const s = taking();
    const c = client(s, { pass: 'the-pass' });
    expect(c.send('sim', 'fly', { stick: [0.5, -1] })).toBe(true);
    await settle();
    expect(s.sent()).toHaveLength(1);
    const call = s.sent()[0]!;
    expect(call.url).toBe(FLY);
    expect(call.method).toBe('POST');
    expect(call.body).toBe('{"stick":[0.5,-1]}');
    expect(call.headers['prefer']).toBe('return=minimal');
    expect(call.headers['content-type']).toBe('application/json');
    expect(call.headers['authorization']).toBe('Bearer the-pass');
    expect(call.redirect).toBe('error');
    expect(c.sendCounts()).toEqual({ sent: 1, dropped: 0 });
  });

  it('carries no pass when the visitor holds none', async () => {
    const s = taking();
    const c = client(s);
    c.send('sim', 'fly', 1);
    await settle();
    expect(s.sent()[0]!.headers['authorization']).toBeUndefined();
  });

  it('refuses a bad name, a body over the size, and a world with no plugins: nothing is sent, and each is counted', async () => {
    const s = taking();
    const c = client(s);
    expect(c.send('Sim', 'fly', 1)).toBe(false);
    expect(c.send('sim', '../fly', 1)).toBe(false);
    expect(c.send('sim', 'fly', 'x'.repeat(MAX_SEND_BYTES))).toBe(false);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(c.send('sim', 'fly', cyclic)).toBe(false);
    await settle();
    expect(s.calls).toEqual([]);
    expect(c.sendCounts()).toEqual({ sent: 0, dropped: 4 });
    // A body of exactly the size goes.
    expect(c.send('sim', 'fly', 'x'.repeat(MAX_SEND_BYTES - 2))).toBe(true);
    const none = client(taking(), { plugins: undefined });
    expect(none.send('sim', 'fly', 1)).toBe(false);
    expect(none.sendCounts()).toEqual({ sent: 0, dropped: 1 });
  });

  it('takes thirty a second and refuses the rest, counted, until time passes', async () => {
    vi.useFakeTimers();
    const s = taking();
    const c = client(s);
    let taken = 0;
    for (let i = 0; i < SENDS_PER_SECOND * 3; i++) {
      if (c.send('sim', 'fly', i)) taken += 1;
      await vi.advanceTimersByTimeAsync(1);
    }
    // 90 ms: what the bucket held and little more.
    expect(taken).toBeGreaterThanOrEqual(SENDS_PER_SECOND);
    expect(taken).toBeLessThanOrEqual(SENDS_PER_SECOND + 4);
    await vi.advanceTimersByTimeAsync(50);
    expect(c.sendCounts().dropped).toBe(SENDS_PER_SECOND * 3 - taken);
    expect(c.sendCounts().sent).toBe(taken);
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.send('sim', 'fly', 'again')).toBe(true);
    // A steady thirty a second all go.
    await vi.advanceTimersByTimeAsync(2000);
    let steady = 0;
    for (let i = 0; i < 60; i++) {
      if (c.send('sim', 'fly', i)) steady += 1;
      await vi.advanceTimersByTimeAsync(1000 / SENDS_PER_SECOND);
    }
    expect(steady).toBe(60);
  });

  it('sends nothing for a store that does not vouch, or a document it does not list, and counts the drop', async () => {
    for (const s of [store({ vouches: false, answers: { [FLY]: () => new Response(null, { status: 204 }) } }), store({ documents: ['https://elsewhere.example/'], answers: { [FLY]: () => new Response(null, { status: 204 }) } })]) {
      const c = client(s, { pass: 'the-pass' });
      expect(c.send('sim', 'fly', 1)).toBe(true);
      await settle();
      expect(s.sent()).toEqual([]);
      expect(c.sendCounts()).toEqual({ sent: 0, dropped: 1 });
    }
  });

  it('counts a send the store refused, and one that never arrived, as dropped', async () => {
    for (const answer of [() => json({ code: 'FORBIDDEN' }, 403), () => json({ code: 'RATE_LIMITED' }, 429), () => Promise.reject(new Error('offline'))]) {
      const s = store({ answers: { [FLY]: answer as () => Response } });
      const c = client(s);
      expect(c.send('sim', 'fly', 1)).toBe(true);
      await settle();
      await settle();
      expect(c.sendCounts()).toEqual({ sent: 0, dropped: 1 });
    }
  });

  it('holds only so many unanswered at once: a store that is slow to take them is sent no more', async () => {
    let release: (() => void) | undefined;
    const waiting = new Promise<void>((r) => (release = r));
    const s = store({ answers: { [FLY]: async () => (await waiting, new Response(null, { status: 204 })) } });
    const c = client(s);
    let taken = 0;
    for (let i = 0; i < MAX_SENDS_IN_FLIGHT + 5; i++) if (c.send('sim', 'fly', i)) taken += 1;
    expect(taken).toBe(MAX_SENDS_IN_FLIGHT);
    await settle();
    release!();
    await settle();
    await settle();
    expect(c.sendCounts()).toEqual({ sent: MAX_SENDS_IN_FLIGHT, dropped: 5 });
    expect(c.send('sim', 'fly', 'next')).toBe(true);
  });

  it('spends none of the requests’ rate, and a request spends none of the sends’', async () => {
    const s = store({ answers: { [FLY]: () => new Response(null, { status: 204 }), [`${PLUGINS}/sim/echo`]: () => json({ ok: true }) } });
    const c = client(s);
    for (let i = 0; i < 8; i++) c.send('sim', 'fly', i);
    await settle();
    expect(await c.request('sim', 'echo', 1)).toEqual({ status: 200, body: { ok: true } });
    expect(s.sent().find((x) => x.url.endsWith('/echo'))!.headers['prefer']).toBeUndefined();
  });

  it('after the world closes, sends nothing', async () => {
    const s = taking();
    const c = client(s);
    c.dispose();
    expect(c.send('sim', 'fly', 1)).toBe(false);
    await settle();
    expect(s.calls).toEqual([]);
  });
});
