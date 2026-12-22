// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A store's vouching file, as a shell reads it: a description is vouched
 * for only together with the document that names it. A description alone
 * is a public file any world can point at.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { admits, readJsonWithin, vouchingOf, VOUCHING_MAX_BYTES, VOUCHING_WAIT_MS } from '../../src/net/vouching';

afterEach(() => {
  vi.useRealTimers();
});

const DESC = 'https://worlds.example/w/garden/placements.json';
const DOC = 'https://worlds.example/w/garden/index.veml';

describe('which documents an entry admits', () => {
  it('the one document it names, a fragment aside', () => {
    expect(admits(DOC, DOC)).toBe(true);
    expect(admits(DOC, `${DOC}#spawn`)).toBe(true);
    expect(admits(DOC, 'https://worlds.example/w/garden/annex.veml')).toBe(false);
    expect(admits(DOC, `${DOC}?x=1`)).toBe(false);
    expect(admits(`${DOC}?v=2`, `${DOC}?v=2`)).toBe(true);
  });

  it('every document on an origin it names bare, and only that origin', () => {
    for (const entry of ['https://worlds.example', 'https://worlds.example/']) {
      expect(admits(entry, DOC), entry).toBe(true);
      expect(admits(entry, 'https://worlds.example/any/where.veml'), entry).toBe(true);
      expect(admits(entry, 'http://worlds.example/w/garden/index.veml'), entry).toBe(false);
      expect(admits(entry, 'https://worlds.example:8443/w/garden/index.veml'), entry).toBe(false);
      expect(admits(entry, 'https://worlds.example.borrower.example/w/garden/index.veml'), entry).toBe(false);
    }
  });

  it('only a document read over http(s): a page-made or local address is no document on the origin it borrows', () => {
    // A `blob:` address carries the origin of the page that made it, so by origin alone it would pass for a
    // document the store's operator serves. Nothing but http(s) is a world document.
    const made = [
      'blob:https://worlds.example/0b1c2d3e-4f50-4a61-8b72-9c0d1e2f3a4b',
      `blob:${DOC}`,
      'filesystem:https://worlds.example/temporary/index.veml',
      `filesystem:${DOC}`,
      'data:application/xml,<veml/>',
      'file:///w/garden/index.veml',
      'about:srcdoc',
      'about:blank',
    ];
    for (const entry of ['https://worlds.example', 'https://worlds.example/', DOC]) {
      for (const doc of made) expect(admits(entry, doc), `${entry} <- ${doc}`).toBe(false);
    }
    expect(admits('http://localhost:5173', 'blob:http://localhost:5173/0b1c2d3e-4f50-4a61-8b72-9c0d1e2f3a4b')).toBe(false);
    expect(vouchingOf({ descriptions: [DESC], documents: { [DESC]: ['https://worlds.example'] } }, DESC, 'blob:https://worlds.example/0b1c2d3e-4f50-4a61-8b72-9c0d1e2f3a4b')).toBe('document-unlisted');
  });

  it('nothing by pattern, prefix or accident', () => {
    for (const entry of ['*', 'https://*', '', 'worlds.example', 'https://worlds.example/w/', 'https://worlds.example/w/garden/', 'javascript:alert(1)', 'file:///w/garden/index.veml']) {
      expect(admits(entry, DOC), entry).toBe(false);
    }
    expect(admits(DOC, 'not a url')).toBe(false);
  });

  // An entry is compared as written. One that only becomes an address once tidied could be tidied differently by
  // another reader, and some tidy to far more than they look like.
  it('an entry with dot segments is nothing: it never tidies into the whole origin, or into another document', () => {
    for (const entry of [
      'https://worlds.example/w/..',
      'https://worlds.example/w/../',
      'https://worlds.example/..',
      'https://worlds.example/.',
      'https://worlds.example/./',
      'https://worlds.example/%2e%2e',
      'https://worlds.example/w/%2e%2e/',
      'https://worlds.example/w/%2E%2E',
      'https://worlds.example/w/.%2e/',
      'https://worlds.example/%2e',
      'https://worlds.example/x/../w/garden/index.veml',
      'https://worlds.example/w/garden/./index.veml',
      'https://worlds.example/w/other/%2e%2e/garden/index.veml',
      'https://worlds.example//',
      'https://worlds.example/?',
      'https://worlds.example/#',
      'https://worlds.example?x',
    ]) {
      expect(admits(entry, DOC), entry).toBe(false);
      expect(admits(entry, 'https://worlds.example/w/another/index.veml'), entry).toBe(false);
    }
  });

  it('an entry with a name or password, a port it does not need, a fragment, or a host not in its plain form is nothing', () => {
    for (const entry of [
      'https://user@worlds.example',
      'https://user:pw@worlds.example/',
      'https://user:pw@worlds.example/w/garden/index.veml',
      'https://@worlds.example/w/garden/index.veml',
      'https://worlds.example:443',
      'https://worlds.example:443/w/garden/index.veml',
      'https://WORLDS.example',
      'https://Worlds.Example/w/garden/index.veml',
      'HTTPS://worlds.example/w/garden/index.veml',
      'https://worlds.example/w/garden/index.veml#spawn',
      ' https://worlds.example',
      'https://worlds.example ',
      'https:worlds.example',
      'https:/worlds.example/w/garden/index.veml',
      'https://worlds.example\\w\\garden\\index.veml',
    ]) {
      expect(admits(entry, DOC), entry).toBe(false);
    }
  });

  it('a host with a dot after it is another host, in an entry and in a document', () => {
    expect(admits('https://worlds.example.', DOC)).toBe(false);
    expect(admits('https://worlds.example./w/garden/index.veml', DOC)).toBe(false);
    expect(admits('https://worlds.example', 'https://worlds.example./w/garden/index.veml')).toBe(false);
    expect(admits(DOC, 'https://worlds.example./w/garden/index.veml')).toBe(false);
  });

  it('a document is known by where it is read from, however its address was typed', () => {
    // The port a scheme has anyway, upper case in the host, and dot segments all come to the same document.
    for (const typed of ['https://worlds.example:443/w/garden/index.veml', 'https://WORLDS.EXAMPLE/w/garden/index.veml', 'https://worlds.example/w/x/../garden/index.veml', 'https://worlds.example/w/garden/index.veml#spawn']) {
      expect(admits(DOC, typed), typed).toBe(true);
      expect(admits('https://worlds.example', typed), typed).toBe(true);
    }
    // Another port is another origin; a name before an @ is not the host.
    expect(admits('https://worlds.example', 'https://worlds.example:8443/w/garden/index.veml')).toBe(false);
    expect(admits('https://worlds.example', 'https://worlds.example@borrower.example/w/garden/index.veml')).toBe(false);
    expect(admits(DOC, 'https://worlds.example@borrower.example/w/garden/index.veml')).toBe(false);
    // A document's path is compared as the browser sends it: an encoded slash or dot is not the plain one.
    expect(admits(DOC, 'https://worlds.example/w/garden%2Findex.veml')).toBe(false);
    expect(admits(DOC, 'https://worlds.example/w/garden/index%2Eveml')).toBe(false);
  });

  it('a host outside ASCII is listed in its punycode form, which is the form a browser reads it from', () => {
    const typed = 'https://w\u00f6rlds.example/w/garden/index.veml';
    const read = new URL(typed).href;
    expect(read).toBe('https://xn--wrlds-jua.example/w/garden/index.veml');
    expect(admits(read, typed)).toBe(true);
    expect(admits('https://xn--wrlds-jua.example', typed)).toBe(true);
    // Written with the letter itself it is not the address as read, so it is nothing; and a look-alike is another host.
    expect(admits(typed, typed)).toBe(false);
    expect(admits('https://w\u00f6rlds.example', typed)).toBe(false);
    expect(admits('https://xn--wrlds-jua.example', 'https://worlds.example/w/garden/index.veml')).toBe(false);
    expect(admits('https://worlds.example', typed)).toBe(false);
  });
});

describe('what a vouching file says', () => {
  it('vouches when the description and the document are both listed', () => {
    expect(vouchingOf({ descriptions: [DESC], documents: { [DESC]: [DOC] } }, DESC, DOC)).toBe('vouched');
    expect(vouchingOf({ descriptions: ['x', DESC], documents: { [DESC]: ['https://elsewhere.example', DOC] } }, DESC, DOC)).toBe('vouched');
  });

  it('says the description is not listed', () => {
    for (const file of [{}, null, 'text', [], { descriptions: 'all' }, { descriptions: [] }, { descriptions: ['https://worlds.example/w/other/placements.json'] }, { documents: { [DESC]: [DOC] } }]) {
      expect(vouchingOf(file, DESC, DOC), JSON.stringify(file)).toBe('description-unlisted');
    }
  });

  it('says the document is not listed: for another document, for none, or with no documents at all', () => {
    const files = [
      { descriptions: [DESC] },
      { descriptions: [DESC], documents: {} },
      { descriptions: [DESC], documents: { [DESC]: [] } },
      { descriptions: [DESC], documents: { [DESC]: ['https://worlds.example/w/another/index.veml'] } },
      { descriptions: [DESC], documents: { [DESC]: DOC } },
      { descriptions: [DESC], documents: [DOC] },
      { descriptions: [DESC], documents: { 'https://worlds.example/w/other/placements.json': [DOC] } },
      { descriptions: [DESC], documents: { [DESC]: [7, null, { url: DOC }] } },
    ];
    for (const file of files) expect(vouchingOf(file, DESC, DOC), JSON.stringify(file)).toBe('document-unlisted');
  });

  it('is not fooled by a key the object inherits', () => {
    expect(vouchingOf({ descriptions: ['toString'], documents: {} }, 'toString', DOC)).toBe('document-unlisted');
  });
});

describe('a store is read within a time and a size', () => {
  const never = () => new Promise<Response>(() => {});

  it('hands on the status and the JSON of an answer that arrives', async () => {
    expect(await readJsonWithin(async () => new Response('{"a":1}', { status: 201 }), 'https://store.example/x', {}, 1000, 1000)).toEqual({ ok: true, status: 201, body: { a: 1 } });
    expect(await readJsonWithin(async () => new Response('{"code":"NO"}', { status: 404 }), 'https://store.example/x', {}, 1000, 1000)).toEqual({ ok: false, status: 404, body: { code: 'NO' } });
    expect(await readJsonWithin(async () => new Response(null, { status: 204 }), 'https://store.example/x', {}, 1000, 1000)).toEqual({ ok: true, status: 204, body: null });
    expect(await readJsonWithin(async () => new Response('not json'), 'https://store.example/x', {}, 1000, 1000)).toBeUndefined();
    expect(await readJsonWithin(async () => { throw new Error('offline'); }, 'https://store.example/x', {}, 1000, 1000)).toBeUndefined();
  });

  it('gives up on a store that never answers at all, and tells the request to stop', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    let settled: unknown = 'waiting';
    void readJsonWithin((_url, init) => ((signal = init?.signal ?? undefined), never()), 'https://store.example/x', { headers: { accept: 'application/json' } }, 5000, 1000).then((v) => (settled = v));
    await vi.advanceTimersByTimeAsync(4999);
    expect(settled).toBe('waiting');
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBeUndefined();
    expect(signal?.aborted).toBe(true);
  });

  it('reads no further than the size: by the length an answer declares, or at the byte that passes it', async () => {
    const declared = new Response('x'.repeat(2000), { headers: { 'content-length': '2000' } });
    expect(await readJsonWithin(async () => declared, 'https://store.example/x', {}, 1000, 1000)).toBeUndefined();
    let pulled = 0;
    let cancelled = false;
    const chunk = new Uint8Array(1024).fill(0x61);
    const endless = new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled += chunk.length;
          if (pulled > 64 * 1024 * 1024) controller.close();
          else controller.enqueue(chunk);
        },
        cancel() {
          cancelled = true;
        },
      }),
    );
    expect(await readJsonWithin(async () => endless, 'https://store.example/x', {}, 1000, 10_000)).toBeUndefined();
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThanOrEqual(10_000 + 4 * chunk.length);
  });

  it('the limits a vouching file is read within', () => {
    expect(VOUCHING_WAIT_MS).toBe(10_000);
    expect(VOUCHING_MAX_BYTES).toBe(1024 * 1024);
  });
});
