// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A world's scripts asking the programs its store runs (script interface §11).
 *
 * The client under test is given names by a script and builds every address
 * itself, under the `plugins` address of the world's own description. These
 * tests hold it to that: what it sends, where, with what, and when it sends
 * nothing at all.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ANSWER_WAIT_MS, createWorldosClient, MAX_ANSWER_BYTES, MAX_IN_FLIGHT, MAX_REQUEST_BYTES, MAX_SUBSCRIPTIONS, READ_SPACING_MS, REQUESTS_PER_MINUTE, VOUCH_RETRY_MS } from '../../src/scene/placements/worldosClient';
import { readPlacementsDescription } from '../../src/scene/placements/placements';
import { VOUCHING_MAX_BYTES, VOUCHING_WAIT_MS } from '../../src/net/vouching';

const ORIGIN = 'https://store.example';
const DESC = 'https://worlds.example/w/garden/placements.json';
const PLUGINS = `${ORIGIN}/w/garden/plugins`;
const VOUCH = `${ORIGIN}/.well-known/placement-writes.json`;
/** The world document whose scripts ask. */
const DOC = 'https://worlds.example/w/garden/index.veml';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
  redirect: string | undefined;
}

/** A store: vouches (or not), and answers each address from `answers`. */
function store(o: { vouches?: boolean | 'fails'; vouching?: unknown; documents?: unknown; address?: unknown; answers?: Record<string, () => Response | Promise<Response>> } = {}) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? 'GET', headers: { ...(init?.headers as Record<string, string> | undefined) }, body: init?.body as string | undefined, redirect: init?.redirect });
    if (url === VOUCH) {
      if (o.vouches === 'fails') throw new Error('offline');
      if (o.vouching !== undefined) return new Response(JSON.stringify(o.vouching));
      const plugins = { [DESC]: { address: o.address ?? PLUGINS, documents: o.documents ?? [DOC] } };
      return new Response(JSON.stringify({ descriptions: o.vouches === false ? ['https://elsewhere.example/other.json'] : [DESC], plugins }));
    }
    const answer = o.answers?.[url];
    if (!answer) return new Response(JSON.stringify({ code: 'NOT_FOUND' }), { status: 404 });
    return answer();
  }) as typeof fetch;
  const sent = () => calls.filter((c) => c.url !== VOUCH);
  return { fetchImpl, calls, sent };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const client = (s: ReturnType<typeof store>, o: { plugins?: string | undefined; pass?: string | null; now?: () => number; documentUrl?: string } = {}) =>
  createWorldosClient({ plugins: 'plugins' in o ? o.plugins : PLUGINS, writeOrigin: ORIGIN, descriptionUrl: DESC, documentUrl: o.documentUrl ?? DOC, fetchImpl: s.fetchImpl, pass: () => o.pass ?? null, ...(o.now ? { now: o.now } : {}) });
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

afterEach(() => {
  vi.useRealTimers();
});

describe('the description names the store’s plugins', () => {
  const base = { format: 'placements/1', entities: `${ORIGIN}/w/garden/entities` };

  it('takes plugins on the write origin, resolved against the description', () => {
    expect(readPlacementsDescription({ ...base, plugins: PLUGINS }, DESC).description?.plugins).toBe(PLUGINS);
    const relative = readPlacementsDescription({ format: 'placements/1', entities: 'entities', plugins: 'plugins' }, `${ORIGIN}/w/garden/placements.json`);
    expect(relative.description?.plugins).toBe(PLUGINS);
  });

  it('ignores plugins on another origin, with the other-origin warning, and keeps the rest', () => {
    const read = readPlacementsDescription({ ...base, plugins: 'https://elsewhere.example/plugins' }, DESC);
    expect(read.description?.entities).toBe(base.entities);
    expect(read.description?.plugins).toBeUndefined();
    expect(read.warnings.map((w) => w.name)).toEqual(['veml:placements:other-origin']);
  });

  it('ignores plugins on the same host over plain http, or on another port', () => {
    for (const plugins of ['http://store.example/w/garden/plugins', 'https://store.example:8443/plugins', 'javascript:alert(1)']) {
      expect(readPlacementsDescription({ ...base, plugins }, DESC).description?.plugins, plugins).toBeUndefined();
    }
  });

  it('ignores plugins outside the description’s own world path, on the same origin', () => {
    // On a store of many worlds, another world’s plugins are on the same origin and are still not this world’s.
    for (const plugins of [`${ORIGIN}/w/other/plugins`, `${ORIGIN}/plugins`, `${ORIGIN}/w/garden/../other/plugins`, `${ORIGIN}/w/gardenia/plugins`]) {
      const read = readPlacementsDescription({ ...base, plugins }, DESC);
      expect(read.description?.plugins, plugins).toBeUndefined();
      expect(read.warnings.map((w) => w.name), plugins).toEqual(['veml:placements:other-origin']);
      expect(read.description?.entities).toBe(base.entities);
    }
    expect(readPlacementsDescription({ ...base, plugins: `${ORIGIN}/w/garden/server/plugins` }, DESC).description?.plugins).toBe(`${ORIGIN}/w/garden/server/plugins`);
  });

  it('has none where the description gives none, and the client then answers null and sends nothing', async () => {
    expect(readPlacementsDescription(base, DESC).description?.plugins).toBeUndefined();
    const s = store();
    const c = client(s, { plugins: undefined });
    expect(await c.request('desk', 'echo', 1)).toBeNull();
    expect(c.subscribe('desk', 'progress', () => {})).toBeNull();
    expect(s.calls).toEqual([]);
  });
});

describe('Request', () => {
  it('sends one POST of JSON to exactly <plugins>/<name>/<verb>, and resolves { status, body }', async () => {
    const s = store({ answers: { [`${PLUGINS}/desk/echo`]: () => json({ said: 'hi' }, 202) } });
    const c = client(s);
    expect(await c.request('desk', 'echo', { hello: [1, 2] })).toEqual({ status: 202, body: { said: 'hi' } });
    expect(s.sent()).toHaveLength(1);
    const call = s.sent()[0]!;
    expect(call.url).toBe(`${PLUGINS}/desk/echo`);
    expect(call.method).toBe('POST');
    expect(call.body).toBe('{"hello":[1,2]}');
    expect(call.headers['content-type']).toBe('application/json');
    expect(call.redirect).toBe('error');
    expect(call.headers.authorization).toBeUndefined();
  });

  it('hands on the store’s own refusals as they are', async () => {
    const s = store({ answers: { [`${PLUGINS}/desk/echo`]: () => json({ code: 'FORBIDDEN' }, 403) } });
    expect(await client(s).request('desk', 'echo', null)).toEqual({ status: 403, body: { code: 'FORBIDDEN' } });
  });

  it('answers null, and sends nothing, for a name that is not a token', async () => {
    const s = store();
    const c = client(s);
    const bad = ['a/b', '..', '../x', 'a%2fb', 'Desk', '', 'a b', 'a?x=1', 'a#b', 'x'.repeat(33), 'a.b', 'a\\b', 'https://elsewhere.example'];
    for (const name of bad) {
      expect(await c.request(name, 'echo', 1), `plugin ${JSON.stringify(name)}`).toBeNull();
      expect(await c.request('desk', name, 1), `verb ${JSON.stringify(name)}`).toBeNull();
      expect(c.subscribe(name, 'progress', () => {}), `plugin ${JSON.stringify(name)}`).toBeNull();
      expect(c.subscribe('desk', name, () => {}), `topic ${JSON.stringify(name)}`).toBeNull();
    }
    expect(s.calls).toEqual([]);
  });

  it('sends nothing for a description the store does not vouch for', async () => {
    const s = store({ vouches: false, answers: { [`${PLUGINS}/desk/echo`]: () => json('reached') } });
    const c = client(s, { pass: 'the-pass' });
    expect(await c.request('desk', 'echo', 1)).toBeNull();
    let heard = 0;
    expect(c.subscribe('desk', 'progress', () => void (heard += 1))).not.toBeNull();
    await settle();
    expect(s.sent()).toEqual([]);
    expect(heard).toBe(0);
    // The vouching file was asked once, and without the pass.
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]!.headers.authorization).toBeUndefined();
  });

  it('sends nothing when the vouching file cannot be read', async () => {
    const s = store({ vouches: 'fails' });
    expect(await client(s).request('desk', 'echo', 1)).toBeNull();
    expect(s.sent()).toEqual([]);
  });

  it('asks the vouching file again after a read that failed, and does not remember the failure as a no', async () => {
    // A dropped connection is not the store declining. Remembered, one bad moment would silence the world's
    // plugins until the visitor left and came back.
    let t = 1_000_000;
    let reads = 0;
    const s = store({ answers: { [`${PLUGINS}/desk/echo`]: () => json('reached') } });
    const flaky = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === VOUCH && ++reads <= 2) {
        if (reads === 1) throw new TypeError('fetch failed: ECONNRESET');
        return new Response('busy', { status: 503 });
      }
      return s.fetchImpl(input, init);
    }) as typeof fetch;
    const c = createWorldosClient({ plugins: PLUGINS, writeOrigin: ORIGIN, descriptionUrl: DESC, documentUrl: DOC, fetchImpl: flaky, pass: () => null, now: () => t });
    expect(await c.request('desk', 'echo', 1)).toBeNull();
    // Not hammered: asked again only after a pause.
    expect(await c.request('desk', 'echo', 1)).toBeNull();
    expect(reads).toBe(1);
    t += VOUCH_RETRY_MS + 1;
    expect(await c.request('desk', 'echo', 1)).toBeNull();
    expect(reads).toBe(2);
    t += VOUCH_RETRY_MS + 1;
    expect(await c.request('desk', 'echo', 1)).toEqual({ status: 200, body: 'reached' });
    expect(reads).toBe(3);
    // An answer the store did give is kept: it is not asked a fourth time.
    t += VOUCH_RETRY_MS * 10;
    expect(await c.request('desk', 'echo', 2)).toEqual({ status: 200, body: 'reached' });
    expect(reads).toBe(3);
  });

  it('remembers a vouching file that was read and says no', async () => {
    let t = 1_000_000;
    const s = store({ vouches: false, answers: { [`${PLUGINS}/desk/echo`]: () => json('reached') } });
    const c = client(s, { now: () => t });
    expect(await c.request('desk', 'echo', 1)).toBeNull();
    t += VOUCH_RETRY_MS * 10;
    expect(await c.request('desk', 'echo', 1)).toBeNull();
    expect(s.calls.filter((call) => call.url === VOUCH)).toHaveLength(1);
  });

  it('resolves null on a network failure, and for an answer that is not JSON', async () => {
    const s = store({
      answers: {
        [`${PLUGINS}/desk/down`]: () => {
          throw new TypeError('network');
        },
        [`${PLUGINS}/desk/html`]: () => new Response('<html>', { status: 200 }),
      },
    });
    const c = client(s);
    expect(await c.request('desk', 'down', 1)).toBeNull();
    expect(await c.request('desk', 'html', 1)).toBeNull();
  });

  it('takes an answer with no body as a null body', async () => {
    const s = store({ answers: { [`${PLUGINS}/desk/empty`]: () => new Response(null, { status: 204 }) } });
    expect(await client(s).request('desk', 'empty', 1)).toEqual({ status: 204, body: null });
  });
});

describe('a world cannot borrow another world’s description', () => {
  // A description is a public file: any document can name it. The store says which documents it is for.
  const sentBy = async (s: ReturnType<typeof store>, documentUrl?: string) => {
    const c = client(s, { pass: 'the-pass', ...(documentUrl ? { documentUrl } : {}) });
    const answer = await c.request('desk', 'echo', 1);
    let heard = 0;
    c.subscribe('desk', 'progress', () => void (heard += 1));
    await settle();
    return { answer, heard, sent: s.sent(), withPass: s.calls.filter((call) => call.headers.authorization !== undefined) };
  };
  const answers = { [`${PLUGINS}/desk/echo`]: () => json('reached'), [`${PLUGINS}/desk/topics/progress`]: () => json({ n: 1, body: 'told' }) };

  it('sends nothing, and above all no pass, from a document the store does not list', async () => {
    const r = await sentBy(store({ answers }), 'https://borrower.example/evil/index.veml');
    expect(r.answer).toBeNull();
    expect(r.heard).toBe(0);
    expect(r.sent).toEqual([]);
    expect(r.withPass).toEqual([]);
  });

  // The plugins' list is read by the rule that reads the list for edits (net/vouching): an entry as written.
  it('sends nothing for an entry that only tidies into this document or its origin', async () => {
    for (const entry of ['https://worlds.example/w/..', 'https://worlds.example/%2e%2e', 'https://worlds.example/x/../w/garden/index.veml', 'https://user:pw@worlds.example/w/garden/index.veml', 'https://worlds.example:443', 'https://WORLDS.example']) {
      const r = await sentBy(store({ answers, documents: [entry] }));
      expect(r.answer, entry).toBeNull();
      expect(r.sent, entry).toEqual([]);
      expect(r.withPass, entry).toEqual([]);
    }
  });

  it('sends from the document the store lists, and from any document on an origin it lists', async () => {
    expect((await sentBy(store({ answers }))).answer).toEqual({ status: 200, body: 'reached' });
    const byOrigin = store({ answers, documents: ['https://worlds.example'] });
    expect((await sentBy(byOrigin, 'https://worlds.example/w/garden/annex.veml')).answer).toEqual({ status: 200, body: 'reached' });
    // A fragment is not part of which document it is.
    expect((await sentBy(store({ answers }), `${DOC}#spawn`)).answer).toEqual({ status: 200, body: 'reached' });
  });

  it('is not fooled by a document that only resembles a listed one', async () => {
    for (const documentUrl of [
      'https://worlds.example.borrower.example/w/garden/index.veml',
      'https://worlds.example/w/garden/index.veml.evil',
      'https://worlds.example/w/garden/index.veml?x=1',
      'http://worlds.example/w/garden/index.veml',
      'https://worlds.example:8443/w/garden/index.veml',
    ]) {
      expect((await sentBy(store({ answers }), documentUrl)).sent, documentUrl).toEqual([]);
    }
    // An entry with a path is one document, never every document under or beside it.
    const onePage = store({ answers, documents: ['https://worlds.example/w/'] });
    expect((await sentBy(onePage)).sent).toEqual([]);
    // Nothing is a wildcard.
    for (const documents of [['*'], ['https://*'], [''], 'https://worlds.example', [7, null]]) {
      expect((await sentBy(store({ answers, documents }))).sent, JSON.stringify(documents)).toEqual([]);
    }
  });

  it('sends nothing where the store vouches for another plugins address than the description gives', async () => {
    // On a store of many worlds: this description is vouched for, but for its own world’s plugins.
    const r = await sentBy(store({ answers, address: `${ORIGIN}/w/other/plugins` }));
    expect(r.answer).toBeNull();
    expect(r.sent).toEqual([]);
  });

  it('sends nothing where the store lists the description and says nothing of its plugins', async () => {
    for (const vouching of [{ descriptions: [DESC] }, { descriptions: [DESC], plugins: {} }, { descriptions: [DESC], plugins: { [DESC]: { documents: [DOC] } } }, { descriptions: [], plugins: { [DESC]: { address: PLUGINS, documents: [DOC] } } }]) {
      expect((await sentBy(store({ answers, vouching }))).sent, JSON.stringify(vouching)).toEqual([]);
    }
  });
});

describe('an answer is read no further than its cap', () => {
  it('stops reading a body that runs past the cap, and resolves null', async () => {
    let pulled = 0;
    let cancelled = false;
    const chunk = new Uint8Array(64 * 1024).fill(0x61);
    const endless = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            pulled += chunk.length;
            // Far more than any answer may be; a reader that takes it all has not capped anything.
            if (pulled > 64 * 1024 * 1024) controller.close();
            else controller.enqueue(chunk);
          },
          cancel() {
            cancelled = true;
          },
        }),
        { status: 200 },
      );
    const s = store({ answers: { [`${PLUGINS}/desk/big`]: endless, [`${PLUGINS}/desk/topics/progress`]: endless } });
    const c = client(s);
    expect(await c.request('desk', 'big', 1)).toBeNull();
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThanOrEqual(MAX_ANSWER_BYTES + 4 * chunk.length);
  });

  it('still reads an answer under the cap whole, in however many pieces it comes', async () => {
    const text = JSON.stringify({ said: 'x'.repeat(100_000) });
    const bytes = new TextEncoder().encode(text);
    const pieces = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            for (let i = 0; i < bytes.length; i += 7001) controller.enqueue(bytes.slice(i, i + 7001));
            controller.close();
          },
        }),
        { status: 200 },
      );
    const s = store({ answers: { [`${PLUGINS}/desk/pieces`]: pieces } });
    expect(await client(s).request('desk', 'pieces', 1)).toEqual({ status: 200, body: { said: 'x'.repeat(100_000) } });
  });
});

describe('an answer is waited for no longer than its time', () => {
  /** A body that has started and does not finish: one piece now, then one every `everyMs`, or never again. */
  const unfinished = (everyMs?: number) => {
    const state = { cancelled: false };
    const answer = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"said":"'));
            if (everyMs === undefined) return;
            const drip = setInterval(() => {
              if (state.cancelled) clearInterval(drip);
              else controller.enqueue(new TextEncoder().encode('x'));
            }, everyMs);
          },
          cancel() {
            state.cancelled = true;
          },
        }),
        { status: 200 },
      );
    return { state, answer };
  };

  it('gives up on a body that stops arriving, resolves null, and lets go of the connection', async () => {
    vi.useFakeTimers();
    const stalled = unfinished();
    const c = client(store({ answers: { [`${PLUGINS}/desk/stalled`]: stalled.answer } }));
    let settled: unknown = 'waiting';
    void c.request('desk', 'stalled', 1).then((v) => (settled = v));
    await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS - 1);
    expect(settled).toBe('waiting');
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBeNull();
    expect(stalled.state.cancelled).toBe(true);
  });

  it('the time is for the whole answer: one that keeps trickling is given up on just the same', async () => {
    vi.useFakeTimers();
    const trickle = unfinished(ANSWER_WAIT_MS / 4);
    const c = client(store({ answers: { [`${PLUGINS}/desk/trickle`]: trickle.answer } }));
    let settled: unknown = 'waiting';
    void c.request('desk', 'trickle', 1).then((v) => (settled = v));
    await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS);
    expect(settled).toBeNull();
    expect(trickle.state.cancelled).toBe(true);
  });

  it('a stalled answer gives its place back, so the world can ask again', async () => {
    vi.useFakeTimers();
    const stalled = unfinished();
    const c = client(store({ answers: { [`${PLUGINS}/desk/stalled`]: stalled.answer, [`${PLUGINS}/desk/fine`]: () => json({ ok: true }) } }));
    const held = Array.from({ length: MAX_IN_FLIGHT }, () => c.request('desk', 'stalled', 1));
    await vi.advanceTimersByTimeAsync(0);
    expect(await c.request('desk', 'fine', 1)).toBeNull();
    await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS);
    expect(await Promise.all(held)).toEqual(held.map(() => null));
    expect(await c.request('desk', 'fine', 1)).toEqual({ status: 200, body: { ok: true } });
  });

  it('the time covers the whole exchange: a store that never sends even the head gives its place back', async () => {
    vi.useFakeTimers();
    const s = store({ answers: { [`${PLUGINS}/desk/fine`]: () => json({ ok: true }) } });
    const signals: AbortSignal[] = [];
    const silent = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) !== `${PLUGINS}/desk/silent`) return s.fetchImpl(input, init);
      if (init?.signal) signals.push(init.signal);
      return new Promise<Response>(() => {});
    }) as typeof fetch;
    const c = createWorldosClient({ plugins: PLUGINS, writeOrigin: ORIGIN, descriptionUrl: DESC, documentUrl: DOC, fetchImpl: silent, pass: () => null });
    const held = Array.from({ length: MAX_IN_FLIGHT }, () => c.request('desk', 'silent', 1));
    await vi.advanceTimersByTimeAsync(0);
    expect(await c.request('desk', 'fine', 1)).toBeNull();
    await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS);
    expect(await Promise.all(held)).toEqual(held.map(() => null));
    // The requests themselves are told to stop, not only forgotten.
    expect(signals).toHaveLength(MAX_IN_FLIGHT);
    expect(signals.every((sig) => sig.aborted)).toBe(true);
    expect(await c.request('desk', 'fine', 1)).toEqual({ status: 200, body: { ok: true } });
  });

  it('a topic whose store never sends the head is given up on, and the next notice is still read', async () => {
    vi.useFakeTimers();
    const s = store({ answers: { [`${PLUGINS}/desk/topics/progress`]: () => json({ n: 1, body: 'done' }) } });
    let n = 0;
    const silentOnce = (async (input: RequestInfo | URL, init?: RequestInit) => (String(input) === `${PLUGINS}/desk/topics/progress` && n++ === 0 ? new Promise<Response>(() => {}) : s.fetchImpl(input, init))) as typeof fetch;
    const c = createWorldosClient({ plugins: PLUGINS, writeOrigin: ORIGIN, descriptionUrl: DESC, documentUrl: DOC, fetchImpl: silentOnce, pass: () => null });
    const got: unknown[] = [];
    expect(c.subscribe('desk', 'progress', (body) => got.push(body))).not.toBeNull();
    await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS);
    expect(got).toEqual([]);
    c.onNotice({ plugin: 'desk', plugin_topic: 'progress', n: 1 });
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS);
    expect(got).toEqual(['done']);
  });

  it('a vouching file that never arrives is given up on: nothing is sent, the place comes back, and it is asked again later', async () => {
    vi.useFakeTimers();
    const s = store({ answers: { [`${PLUGINS}/desk/echo`]: () => json('reached') } });
    let reads = 0;
    const silentOnce = (async (input: RequestInfo | URL, init?: RequestInit) => (String(input) === VOUCH && reads++ === 0 ? new Promise<Response>(() => {}) : s.fetchImpl(input, init))) as typeof fetch;
    const c = createWorldosClient({ plugins: PLUGINS, writeOrigin: ORIGIN, descriptionUrl: DESC, documentUrl: DOC, fetchImpl: silentOnce, pass: () => 'the-pass' });
    let settled: unknown = 'waiting';
    void c.request('desk', 'echo', 1).then((v) => (settled = v));
    await vi.advanceTimersByTimeAsync(VOUCHING_WAIT_MS - 1);
    expect(settled).toBe('waiting');
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBeNull();
    expect(s.sent()).toEqual([]);
    await vi.advanceTimersByTimeAsync(VOUCH_RETRY_MS + 1);
    expect(await c.request('desk', 'echo', 1)).toEqual({ status: 200, body: 'reached' });
  });

  it('a vouching file past its size vouches for nothing, however it reads', async () => {
    const plugins = { [DESC]: { address: PLUGINS, documents: [DOC] } };
    const s = store({ vouching: { descriptions: [DESC], plugins, pad: 'x'.repeat(VOUCHING_MAX_BYTES) }, answers: { [`${PLUGINS}/desk/echo`]: () => json('reached') } });
    expect(await client(s, { pass: 'the-pass' }).request('desk', 'echo', 1)).toBeNull();
    expect(s.sent()).toEqual([]);
  });

  it('a pushed message that stalls is dropped the same way, and the next one is still read', async () => {
    vi.useFakeTimers();
    const stalled = unfinished();
    let n = 0;
    const c = client(store({ answers: { [`${PLUGINS}/desk/topics/progress`]: () => (n++ === 0 ? stalled.answer() : json({ n: 1, body: 'done' })) } }));
    const got: unknown[] = [];
    expect(c.subscribe('desk', 'progress', (body) => got.push(body))).not.toBeNull();
    await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS);
    expect(stalled.state.cancelled).toBe(true);
    expect(got).toEqual([]);
    c.onNotice({ plugin: 'desk', plugin_topic: 'progress', n: 1 });
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS);
    expect(got).toEqual(['done']);
  });
});

describe('the pass', () => {
  it('is attached when the visitor has one, to the request address only', async () => {
    const s = store({ answers: { [`${PLUGINS}/desk/echo`]: () => json(1), [`${PLUGINS}/desk/topics/progress`]: () => json({ n: 1, body: 'x' }) } });
    const c = client(s, { pass: 'the-pass' });
    await c.request('desk', 'echo', 1);
    c.subscribe('desk', 'progress', () => {});
    await settle();
    const withPass = s.calls.filter((call) => call.headers.authorization !== undefined);
    expect(withPass.map((call) => call.url)).toEqual([`${PLUGINS}/desk/echo`]);
    expect(withPass[0]!.headers.authorization).toBe('Bearer the-pass');
    expect(s.calls.map((call) => call.url).sort()).toEqual([VOUCH, `${PLUGINS}/desk/echo`, `${PLUGINS}/desk/topics/progress`].sort());
  });

  it('is not attached when the visitor has none', async () => {
    const s = store({ answers: { [`${PLUGINS}/desk/echo`]: () => json(1) } });
    await client(s, { pass: null }).request('desk', 'echo', 1);
    expect(s.calls.every((call) => call.headers.authorization === undefined)).toBe(true);
  });
});

describe('the shell’s own limits', () => {
  it('answers null for a body over the store’s limit, and sends nothing', async () => {
    const s = store({ answers: { [`${PLUGINS}/desk/echo`]: () => json(1) } });
    const c = client(s);
    expect(await c.request('desk', 'echo', 'a'.repeat(MAX_REQUEST_BYTES - 2))).toEqual({ status: 200, body: 1 });
    expect(await c.request('desk', 'echo', 'a'.repeat(MAX_REQUEST_BYTES - 1))).toBeNull();
    // Counted in bytes: these characters are three bytes each.
    expect(await c.request('desk', 'echo', '€'.repeat(MAX_REQUEST_BYTES / 3))).toBeNull();
    expect(s.sent()).toHaveLength(1);
  });

  it('answers null for a request past those in flight, and takes one again when one finishes', async () => {
    const release: Array<() => void> = [];
    const s = store({ answers: { [`${PLUGINS}/desk/slow`]: () => new Promise<Response>((ok) => release.push(() => ok(json('done')))) } });
    const c = client(s);
    const held = Array.from({ length: MAX_IN_FLIGHT }, () => c.request('desk', 'slow', 1));
    await settle();
    expect(await c.request('desk', 'slow', 1)).toBeNull();
    expect(s.sent()).toHaveLength(MAX_IN_FLIGHT);
    release.forEach((r) => r());
    expect(await Promise.all(held)).toEqual(Array(MAX_IN_FLIGHT).fill({ status: 200, body: 'done' }));
    const next = c.request('desk', 'slow', 1);
    await settle();
    release.at(-1)!();
    expect(await next).toEqual({ status: 200, body: 'done' });
  });

  it('answers null past the rate, and takes requests again as time passes', async () => {
    let t = 1_000_000;
    const s = store({ answers: { [`${PLUGINS}/desk/echo`]: () => json(1) } });
    const c = client(s, { now: () => t });
    for (let i = 0; i < REQUESTS_PER_MINUTE; i++) expect(await c.request('desk', 'echo', i)).not.toBeNull();
    expect(await c.request('desk', 'echo', 'over')).toBeNull();
    expect(s.sent()).toHaveLength(REQUESTS_PER_MINUTE);
    t += 60_000 / REQUESTS_PER_MINUTE + 1;
    expect(await c.request('desk', 'echo', 'later')).not.toBeNull();
  });

  it('never hands on an answer over the cap', async () => {
    const big = JSON.stringify('x'.repeat(MAX_ANSWER_BYTES));
    const s = store({
      answers: {
        [`${PLUGINS}/desk/big`]: () => new Response(big, { status: 200 }),
        [`${PLUGINS}/desk/claims`]: () => new Response('1', { status: 200, headers: { 'content-length': String(MAX_ANSWER_BYTES + 1) } }),
        [`${PLUGINS}/desk/fits`]: () => new Response(JSON.stringify('x'.repeat(1000)), { status: 200 }),
      },
    });
    const c = client(s);
    expect(await c.request('desk', 'big', 1)).toBeNull();
    expect(await c.request('desk', 'claims', 1)).toBeNull();
    expect((await c.request('desk', 'fits', 1))?.status).toBe(200);
  });

  it('refuses a seventeenth subscription', () => {
    const s = store();
    const c = client(s);
    const ids = Array.from({ length: MAX_SUBSCRIPTIONS }, (_, i) => c.subscribe('desk', `t${i}`, () => {}));
    expect(ids.every((id) => typeof id === 'number')).toBe(true);
    expect(new Set(ids).size).toBe(MAX_SUBSCRIPTIONS);
    expect(c.subscribe('desk', 'one-more', () => {})).toBeNull();
    expect(c.unsubscribe(ids[0]!)).toBe(true);
    expect(c.subscribe('desk', 'one-more', () => {})).not.toBeNull();
  });
});

describe('Subscribe', () => {
  const TOPIC = `${PLUGINS}/desk/topics/progress`;
  function told(first: { n: number; body: unknown }) {
    let latest = first;
    const s = store({ answers: { [TOPIC]: () => json(latest) } });
    return { s, set: (v: { n: number; body: unknown }) => (latest = v), reads: () => s.sent().filter((c) => c.url === TOPIC).length };
  }

  it('reads the topic once as the script subscribes, and hands on what the store holds', async () => {
    const { s, reads } = told({ n: 5, body: { done: 0.5 } });
    const heard: unknown[] = [];
    client(s).subscribe('desk', 'progress', (body, n) => heard.push([body, n]));
    await settle();
    expect(reads()).toBe(1);
    expect(heard).toEqual([[{ done: 0.5 }, 5]]);
    expect(s.sent()[0]!.method).toBe('GET');
  });

  it('calls nothing for a topic nothing has been told on yet', async () => {
    const { s } = told({ n: 0, body: null });
    const heard: unknown[] = [];
    client(s).subscribe('desk', 'progress', (body, n) => heard.push([body, n]));
    await settle();
    expect(heard).toEqual([]);
  });

  it('reads once on a notice naming the plugin and topic, and hands on the store’s body and n', async () => {
    vi.useFakeTimers();
    const { s, set, reads } = told({ n: 0, body: null });
    const heard: unknown[] = [];
    const c = client(s);
    c.subscribe('desk', 'progress', (body, n) => heard.push([body, n]));
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS + 1);
    set({ n: 7, body: 'seven' });
    c.onNotice({ plugin: 'desk', plugin_topic: 'progress', n: 7 });
    await vi.advanceTimersByTimeAsync(1);
    expect(reads()).toBe(2);
    expect(heard).toEqual([['seven', 7]]);
  });

  it('does nothing for a notice naming another plugin or topic, or an n it has already handed on', async () => {
    vi.useFakeTimers();
    const { s, reads } = told({ n: 7, body: 'seven' });
    const heard: unknown[] = [];
    const c = client(s);
    c.subscribe('desk', 'progress', (body, n) => heard.push([body, n]));
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS + 1);
    expect(heard).toEqual([['seven', 7]]);
    for (const intent of [
      { plugin: 'other', plugin_topic: 'progress', n: 99 },
      { plugin: 'desk', plugin_topic: 'result', n: 99 },
      { plugin: 'desk', plugin_topic: 'progress', n: 7 },
      { plugin: 'desk', plugin_topic: 'progress', n: 3 },
      { plugin: 'desk', plugin_topic: 'progress' },
      { plugin: 'desk', plugin_topic: 'progress', n: '99' },
      { plugin: 7, plugin_topic: 'progress', n: 99 },
      null,
    ]) {
      c.onNotice(intent as never);
    }
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS * 3);
    expect(reads()).toBe(1);
    expect(heard).toHaveLength(1);
  });

  it('a forged notice carrying a body costs one read, and the callback is still given the store’s', async () => {
    vi.useFakeTimers();
    const { s, reads } = told({ n: 7, body: 'the store’s' });
    const heard: unknown[] = [];
    const c = client(s);
    c.subscribe('desk', 'progress', (body, n) => heard.push([body, n]));
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS + 1);
    c.onNotice({ plugin: 'desk', plugin_topic: 'progress', n: 9_999_999, body: 'forged' } as never);
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS + 1);
    expect(reads()).toBe(2);
    // The store still says 7, which was already handed on: the forged number and body reach nobody.
    expect(heard).toEqual([['the store’s', 7]]);
  });

  it('spaces its reads however many notices arrive, and ends on the latest', async () => {
    vi.useFakeTimers();
    const { s, set, reads } = told({ n: 1, body: 1 });
    const heard: Array<[unknown, number]> = [];
    const c = client(s);
    c.subscribe('desk', 'progress', (body, n) => heard.push([body, n]));
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS + 1);
    for (let n = 2; n <= 200; n++) {
      set({ n, body: n });
      c.onNotice({ plugin: 'desk', plugin_topic: 'progress', n });
      await vi.advanceTimersByTimeAsync(10);
    }
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS * 2);
    // Two seconds of notices, a read at most every READ_SPACING_MS.
    expect(reads()).toBeLessThanOrEqual(2 + Math.ceil(2000 / READ_SPACING_MS) + 2);
    expect(heard.at(-1)).toEqual([200, 200]);
  });

  it('Unsubscribe stops it, and answers false for an id that is not live', async () => {
    vi.useFakeTimers();
    const { s, set, reads } = told({ n: 1, body: 1 });
    const heard: unknown[] = [];
    const c = client(s);
    const id = c.subscribe('desk', 'progress', (body) => heard.push(body))!;
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS + 1);
    expect(c.unsubscribe(id)).toBe(true);
    expect(c.unsubscribe(id)).toBe(false);
    expect(c.unsubscribe(12345)).toBe(false);
    set({ n: 2, body: 2 });
    c.onNotice({ plugin: 'desk', plugin_topic: 'progress', n: 2 });
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS * 2);
    expect(reads()).toBe(1);
    expect(heard).toEqual([1]);
  });

  it('a second listener to a topic hears what the first already heard', async () => {
    const { s, reads } = told({ n: 4, body: 'four' });
    const c = client(s);
    c.subscribe('desk', 'progress', () => {});
    await settle();
    const late: unknown[] = [];
    c.subscribe('desk', 'progress', (body, n) => late.push([body, n]));
    await settle();
    expect(late).toEqual([['four', 4]]);
    expect(reads()).toBe(1);
  });

  it('closing the world releases the callbacks: nothing is read or called afterwards', async () => {
    vi.useFakeTimers();
    const { s, set, reads } = told({ n: 1, body: 1 });
    const heard: unknown[] = [];
    const c = client(s);
    const id = c.subscribe('desk', 'progress', (body) => heard.push(body))!;
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS + 1);
    c.dispose();
    set({ n: 2, body: 2 });
    c.onNotice({ plugin: 'desk', plugin_topic: 'progress', n: 2 });
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS * 2);
    expect(reads()).toBe(1);
    expect(heard).toEqual([1]);
    expect(c.unsubscribe(id)).toBe(false);
    expect(await c.request('desk', 'echo', 1)).toBeNull();
    expect(c.subscribe('desk', 'progress', () => {})).toBeNull();
  });

  it('a callback that throws keeps its subscription, and the others are still called', async () => {
    vi.useFakeTimers();
    const { s, set } = told({ n: 1, body: 1 });
    const heard: unknown[] = [];
    const c = client(s);
    c.subscribe('desk', 'progress', () => {
      throw new Error('the world’s own bug');
    });
    c.subscribe('desk', 'progress', (body) => heard.push(body));
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS + 1);
    set({ n: 2, body: 2 });
    c.onNotice({ plugin: 'desk', plugin_topic: 'progress', n: 2 });
    await vi.advanceTimersByTimeAsync(READ_SPACING_MS + 1);
    expect(heard).toEqual([1, 2]);
  });
});
