// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The world's start document, fetched once by the host and handed to
 * StraightFour with the start. StraightFour never fetches it itself: a
 * world's server sees one request for it, from the host, so it cannot answer
 * StraightFour one thing and the host another. The host fetches it with no
 * credentials, follows redirects, and hands over the final address with the
 * text; StraightFour reads it as though it had fetched it.
 */
import { MessageChannel } from 'node:worker_threads';
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_DOCUMENT_LENGTH, fetchStartDocument, handedFetch, type HandedDocument } from '../../src/host/startDocument';
import { startHosted } from '../../src/host/portHost';
import { bindStraightFour } from '../../src/host/hostPort';
import { loadWorld } from '../../src/veml/loadWorld';

const SECRET = 'q7Zb3kPp0Lr2Xw9Vt5Ny8Hc1Js4Gd6Fa';
const WORLD = 'https://worlds.example/a/world.veml';
const MOVED = 'https://worlds.example/b/index.veml';
const VEML = '<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0"><metadata><title>t</title></metadata><environment></environment></veml>';
const opened: Array<{ close(): void }> = [];
afterEach(() => {
  for (const p of opened.splice(0)) p.close();
});
const tick = () => new Promise((r) => setTimeout(r, 20));

/** A fetch that records what it was asked and answers as given. */
function fetchOf(answer: () => Promise<Response>) {
  const asked: Array<{ url: string; init: RequestInit | undefined }> = [];
  return { asked, fetchImpl: (async (url: string, init?: RequestInit) => (asked.push({ url, init }), answer())) as typeof fetch };
}
const answered = (body: string, status: number, url: string, type = 'application/xml') => {
  const res = new Response(body, { status, headers: { 'content-type': type } });
  Object.defineProperty(res, 'url', { value: url });
  return res;
};

describe('the host fetching the start document', () => {
  it('asks once, with no credentials, following redirects, and keeps the final address, the status and the text', async () => {
    const f = fetchOf(async () => answered(VEML, 200, MOVED));
    const doc = await fetchStartDocument(f.fetchImpl, WORLD);
    expect(f.asked).toHaveLength(1);
    expect(f.asked[0]!.url).toBe(WORLD);
    expect(f.asked[0]!.init).toMatchObject({ credentials: 'omit', redirect: 'follow' });
    expect(doc).toEqual({ url: WORLD, finalUrl: MOVED, status: 200, contentType: 'application/xml', text: VEML });
  });

  it('says the document could not be had when the network fails or it is too long, and never throws', async () => {
    expect(await fetchStartDocument(fetchOf(async () => Promise.reject(new TypeError('Failed to fetch'))).fetchImpl, WORLD)).toEqual({ url: WORLD, failed: true });
    expect(await fetchStartDocument(fetchOf(async () => answered('x'.repeat(MAX_DOCUMENT_LENGTH + 1), 200, WORLD)).fetchImpl, WORLD)).toEqual({ url: WORLD, failed: true });
  });
});

describe('StraightFour reading the document it was handed', () => {
  it('reads it as though it had fetched it: the final address, and what the status says', async () => {
    const ok = await loadWorld(WORLD, handedFetch({ url: WORLD, finalUrl: MOVED, status: 200, contentType: 'application/xml', text: VEML }));
    expect(ok.ok).toBe(true);
    expect(ok.report.url).toBe(MOVED);
    const missing = await loadWorld(WORLD, handedFetch({ url: WORLD, finalUrl: WORLD, status: 404, contentType: 'text/plain', text: 'no' }));
    expect(missing.ok).toBe(false);
    expect(JSON.stringify(missing.report.errors)).toMatch(/404/);
    const failed = await loadWorld(WORLD, handedFetch({ url: WORLD, failed: true }));
    expect(failed.ok).toBe(false);
    expect(failed.report.errors[0]).toMatchObject({ kind: 'fetch' });
  });
});

describe('the document in the start message', () => {
  const events = () => {
    const listeners = new Set<(e: { source: unknown; data: unknown; ports: readonly unknown[] }) => void>();
    return {
      listen: (l: (e: { source: unknown; data: unknown; ports: readonly unknown[] }) => void) => (listeners.add(l), () => void listeners.delete(l)),
      deliver: (source: unknown, data: unknown, ports: unknown[] = []) => {
        for (const l of [...listeners]) l({ source, data, ports });
      },
    };
  };
  const postBox = () => {
    const posted: Array<{ data: unknown; transfer: readonly unknown[] }> = [];
    return { posted, postMessage: (data: unknown, _target: string, transfer: readonly unknown[] = []) => void posted.push({ data, transfer }) };
  };
  const bind = (document: Promise<HandedDocument>) => {
    const frame = postBox();
    const ev = events();
    const bound = bindStraightFour({
      secret: SECRET,
      frameWindow: () => frame,
      listen: ev.listen,
      channel: () => {
        const c = new MessageChannel();
        opened.push(c.port1, c.port2);
        return c;
      },
      start: { world: WORLD, document },
      snapshot: () => ({}),
      write: () => {},
      onBreach: () => {},
    });
    return { frame, ev, bound };
  };

  /** What comes on the port handed over, as StraightFour's end hears it. */
  const heardOn = (frame: ReturnType<typeof postBox>): unknown[] => {
    const heard: unknown[] = [];
    const port = frame.posted[0]!.transfer[0] as { on(type: 'message', fn: (d: unknown) => void): void };
    port.on('message', (d) => heard.push(d));
    return heard;
  };

  it('goes on the port once the host has it, and not before; the port went at once', async () => {
    let give: (d: HandedDocument) => void = () => {};
    const { frame, ev } = bind(new Promise((r) => (give = r)));
    ev.deliver(frame, { type: 'ready', secret: SECRET });
    expect(frame.posted).toHaveLength(1);
    expect(frame.posted[0]!.data).toEqual({ type: 'start' });
    const heard = heardOn(frame);
    await tick();
    expect(heard).toEqual([]);
    give({ url: WORLD, finalUrl: WORLD, status: 200, contentType: 'application/xml', text: VEML });
    await tick();
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatchObject({ type: 'begin', world: WORLD, document: { finalUrl: WORLD, text: VEML } });
    expect(frame.posted).toHaveLength(1);
  });

  it('is never sent to a StraightFour let go meanwhile', async () => {
    let give: (d: HandedDocument) => void = () => {};
    const { frame, ev, bound } = bind(new Promise((r) => (give = r)));
    ev.deliver(frame, { type: 'ready', secret: SECRET });
    const heard = heardOn(frame);
    bound.close();
    give({ url: WORLD, finalUrl: WORLD, status: 200, contentType: null, text: VEML });
    await tick();
    expect(heard).toEqual([]);
    expect(frame.posted).toHaveLength(1);
  });

  it('reaches StraightFour as sent, and one it cannot read is left out', async () => {
    const parent = postBox();
    const ev = events();
    const started = startHosted({ secret: SECRET, parent, listen: ev.listen });
    const { port1, port2 } = new MessageChannel();
    opened.push(port1, port2);
    const document = { url: WORLD, finalUrl: MOVED, status: 200, contentType: 'application/xml', text: VEML };
    ev.deliver(parent, { type: 'start' }, [port2]);
    port1.postMessage({ type: 'begin', world: WORLD, areas: {}, session: {}, document });
    expect((await started).start.document).toEqual(document);
    const ev2 = events();
    const again = startHosted({ secret: SECRET, parent, listen: ev2.listen });
    const c = new MessageChannel();
    opened.push(c.port1, c.port2);
    ev2.deliver(parent, { type: 'start' }, [c.port2]);
    c.port1.postMessage({ type: 'begin', world: WORLD, areas: {}, session: {}, document: { url: WORLD, finalUrl: 7, text: VEML } });
    expect((await again).start.document).toBeUndefined();
  });

  it('whether the page can ask for an edit pass reaches StraightFour as sent, and anything but true is left out', async () => {
    for (const [edits, seen] of [[true, true], ['yes', undefined]] as const) {
      const parent = postBox();
      const ev = events();
      const started = startHosted({ secret: SECRET, parent, listen: ev.listen });
      const { port1, port2 } = new MessageChannel();
      opened.push(port1, port2);
      ev.deliver(parent, { type: 'start' }, [port2]);
      port1.postMessage({ type: 'begin', world: WORLD, areas: {}, session: {}, edits });
      expect((await started).start.edits).toBe(seen);
    }
  });
});

describe('the folder a world is bound to', () => {
  it('is its document’s folder, after any redirect, and a world is in it only on the same origin under that path', async () => {
    const { folderOf, inFolder } = await import('../../src/host/startDocument');
    expect(folderOf('https://worlds.example/a/b/world.veml?x=1#here')).toBe('https://worlds.example/a/b/');
    expect(folderOf('https://worlds.example/world.veml')).toBe('https://worlds.example/');
    const folder = folderOf(MOVED);
    expect(inFolder('https://worlds.example/b/next.veml', folder)).toBe(true);
    expect(inFolder('https://worlds.example/b/deeper/next.veml#p', folder)).toBe(true);
    expect(inFolder('https://worlds.example/a/world.veml', folder)).toBe(false);
    expect(inFolder('https://worlds.example/bb/next.veml', folder)).toBe(false);
    expect(inFolder('https://other.example/b/next.veml', folder)).toBe(false);
    expect(inFolder('not an address', folder)).toBe(false);
  });
});
