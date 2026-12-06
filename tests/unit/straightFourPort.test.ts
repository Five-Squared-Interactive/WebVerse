// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * StraightFour hosted: how it and its host find each other, and the one
 * channel everything travels on after.
 *
 * The host makes one StraightFour element and puts a fresh secret in its
 * address. StraightFour, with no rights, tells its parent it is ready, with
 * the secret. The host checks the secret and that the message came from its
 * own element, then hands over one port and the start message. One port per
 * element, ever: a second ready, a wrong secret from the element, or a second
 * load of it closes the port and the host lets the element go.
 *
 * Hosted, StraightFour reads its areas from what the start message gave it
 * and sends every write back on the port; the host keeps them.
 */
import { MessageChannel } from 'node:worker_threads';
import { afterEach, describe, expect, it } from 'vitest';
import { HANDSHAKE_PARAM, secretOf, startHosted } from '../../src/host/portHost';
import { bindStraightFour, makeSecret } from '../../src/host/hostPort';
import type { HostArea } from '../../src/host/straightFourHost';
import type { HandedDocument } from '../../src/host/startDocument';
import { frameMessage } from '../../src/frame/frameMessages';

type Listener = (e: { source: unknown; data: unknown; ports: readonly unknown[] }) => void;

/** A window's message events, delivered by hand: who sent it, what, with which ports. */
function events() {
  const listeners = new Set<Listener>();
  return {
    listen: (l: Listener) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    deliver: (source: unknown, data: unknown, ports: readonly unknown[] = []) => {
      for (const l of [...listeners]) l({ source, data, ports });
    },
    get count() {
      return listeners.size;
    },
  };
}

/** A window that records what is posted to it. */
function postBox() {
  const posted: Array<{ data: unknown; target: string; transfer: readonly unknown[] }> = [];
  return { posted, postMessage: (data: unknown, target: string, transfer: readonly unknown[] = []) => void posted.push({ data, target, transfer }) };
}

const tick = () => new Promise((r) => setTimeout(r, 20));
const SECRET = 'q7Zb3kPp0Lr2Xw9Vt5Ny8Hc1Js4Gd6Fa';
const opened: Array<{ close(): void }> = [];
afterEach(() => {
  for (const p of opened.splice(0)) p.close();
});

/** A host's stores, by lasting or for the tab, by area. */
function hostStores(lasting: Partial<Record<HostArea, Record<string, string>>> = {}) {
  const kept = { lasting: new Map<string, Map<string, string>>(), session: new Map<string, Map<string, string>>() };
  for (const [a, v] of Object.entries(lasting)) kept.lasting.set(a, new Map(Object.entries(v)));
  const of = (l: boolean, a: string) => {
    const m = l ? kept.lasting : kept.session;
    if (!m.has(a)) m.set(a, new Map());
    return m.get(a)!;
  };
  return {
    kept,
    snapshot: (lastingArea: boolean, area: HostArea) => Object.fromEntries(of(lastingArea, area)),
    write: (lastingArea: boolean, area: HostArea, key: string, value: string | null) => {
      if (value === null) of(lastingArea, area).delete(key);
      else of(lastingArea, area).set(key, value);
    },
  };
}

describe('the secret in StraightFour’s address', () => {
  it('is named by what it is, `secret`, in the fragment, and nothing else is read as it', () => {
    expect(HANDSHAKE_PARAM).toBe('secret');
    expect(secretOf(`#secret=${SECRET}`)).toBe(SECRET);
    expect(secretOf(`#s4=${SECRET}`)).toBeNull();
  });
  it('is read from the fragment', () => {
    expect(secretOf(`#${HANDSHAKE_PARAM}=${SECRET}`)).toBe(SECRET);
    expect(secretOf(`#a=1&${HANDSHAKE_PARAM}=${SECRET}`)).toBe(SECRET);
  });
  it('is refused when absent, short, or carrying anything but its own characters', () => {
    expect(secretOf('')).toBeNull();
    expect(secretOf('#a=1')).toBeNull();
    expect(secretOf(`#${HANDSHAKE_PARAM}=short`)).toBeNull();
    expect(secretOf(`#${HANDSHAKE_PARAM}=${SECRET}<x>`)).toBeNull();
  });
  it('is made fresh, of 32 random bytes, in the characters it is read in', () => {
    let n = 0;
    const a = makeSecret((len) => Uint8Array.from({ length: len }, () => n++ % 256));
    const b = makeSecret((len) => Uint8Array.from({ length: len }, () => n++ % 256));
    expect(a).not.toBe(b);
    expect(secretOf(`#${HANDSHAKE_PARAM}=${a}`)).toBe(a);
    expect(a.length).toBeGreaterThanOrEqual(43);
  });
});

describe('StraightFour starting under a host', () => {
  it('tells its parent it is ready, with the secret, takes the port its parent hands it, and starts on what comes on that port', async () => {
    const parent = postBox();
    const ev = events();
    let done = false;
    const started = startHosted({ secret: SECRET, parent, listen: ev.listen });
    void started.then(() => (done = true));
    expect(parent.posted).toEqual([{ data: { type: 'ready', secret: SECRET }, target: '*', transfer: [] }]);
    const { port1, port2 } = new MessageChannel();
    opened.push(port1, port2);
    // The port comes alone: the world and what is kept come on the port.
    ev.deliver(parent, { type: 'start' }, [port2]);
    expect(ev.count).toBe(0);
    await tick();
    expect(done).toBe(false);
    port1.postMessage({ type: 'begin', world: 'https://worlds.example/a/world.veml', areas: { settings: { s: '1' } }, session: {} });
    const { host, start } = await started;
    expect(start.world).toBe('https://worlds.example/a/world.veml');
    expect(host.mode).toBe('hosted');
    expect(host.store('settings')?.getItem('s')).toBe('1');
  });
  it('ignores a start from anyone but its parent, or without exactly one port', async () => {
    const parent = postBox();
    const ev = events();
    let done = false;
    void startHosted({ secret: SECRET, parent, listen: ev.listen }).then(() => (done = true));
    const { port1, port2 } = new MessageChannel();
    opened.push(port1, port2);
    ev.deliver({}, { type: 'start' }, [port2]);
    ev.deliver(parent, { type: 'start' }, []);
    await tick();
    expect(done).toBe(false);
  });
});

describe('the host binding its StraightFour', () => {
  const setup = () => {
    const frame = postBox();
    const ev = events();
    const stores = hostStores({ settings: { s: '1' } });
    const breaches: string[] = [];
    const bound = bindStraightFour({
      secret: SECRET,
      frameWindow: () => frame,
      listen: ev.listen,
      channel: () => {
        const c = new MessageChannel();
        opened.push(c.port1, c.port2);
        return c;
      },
      start: { world: 'https://worlds.example/a/world.veml' },
      snapshot: stores.snapshot,
      write: stores.write,
      onBreach: (why) => breaches.push(why),
    });
    return { frame, ev, stores, breaches, bound };
  };

  it('answers its own element’s ready, with the right secret, at once with one port, and sends the world and what it keeps on the port', async () => {
    const { frame, ev } = setup();
    ev.deliver(frame, { type: 'ready', secret: SECRET });
    expect(frame.posted).toHaveLength(1);
    const sent = frame.posted[0]!;
    expect(sent.target).toBe('*');
    expect(sent.transfer).toHaveLength(1);
    // Nothing of the visit goes by window message: only the port.
    expect(sent.data).toEqual({ type: 'start' });
    const port = sent.transfer[0] as MessagePort;
    const begun = new Promise<unknown>((resolve) => port.addEventListener('message', (m) => resolve(m.data), { once: true }));
    port.start();
    expect(await begun).toMatchObject({ type: 'begin', world: 'https://worlds.example/a/world.veml', areas: { settings: { s: '1' } } });
  });

  it('bound with no world yet (a spare), hands over its port at once and begins only once it is given one', async () => {
    const frame = postBox();
    const ev = events();
    const stores = hostStores({ settings: { s: '1' } });
    const bound = bindStraightFour({
      secret: SECRET,
      frameWindow: () => frame,
      listen: ev.listen,
      channel: () => {
        const c = new MessageChannel();
        opened.push(c.port1, c.port2);
        return c;
      },
      snapshot: stores.snapshot,
      write: stores.write,
      onBreach: () => undefined,
    });
    ev.deliver(frame, { type: 'ready', secret: SECRET });
    expect(frame.posted).toEqual([{ data: { type: 'start' }, target: '*', transfer: [expect.anything()] }]);
    const port = frame.posted[0]!.transfer[0] as MessagePort;
    const heard: unknown[] = [];
    port.addEventListener('message', (m) => heard.push(m.data));
    port.start();
    await tick();
    expect(heard).toEqual([]);
    expect(bound.post({ type: 'files' })).toBe(false);
    bound.assign({ world: 'https://worlds.example/b/next.veml' });
    await tick();
    expect(heard).toEqual([expect.objectContaining({ type: 'begin', world: 'https://worlds.example/b/next.veml', areas: expect.objectContaining({ settings: { s: '1' } }) })]);
    // Given once: a second world is not a second begin.
    bound.assign({ world: 'https://worlds.example/c/other.veml' });
    await tick();
    expect(heard).toHaveLength(1);
  });

  it('hands the port over before the start document is in, so the window it checked is the window that has it; the document follows on the port', async () => {
    const frame = postBox();
    const ev = events();
    const stores = hostStores();
    let fetched: (d: HandedDocument) => void = () => undefined;
    bindStraightFour({
      secret: SECRET,
      frameWindow: () => frame,
      listen: ev.listen,
      channel: () => {
        const c = new MessageChannel();
        opened.push(c.port1, c.port2);
        return c;
      },
      start: { world: 'https://worlds.example/a/world.veml', document: new Promise((r) => (fetched = r)) },
      snapshot: stores.snapshot,
      write: stores.write,
      onBreach: () => undefined,
    });
    ev.deliver(frame, { type: 'ready', secret: SECRET });
    // Sent in the same turn as the check, the document still being fetched.
    expect(frame.posted).toHaveLength(1);
    expect(frame.posted[0]!.data).toEqual({ type: 'start' });
    const port = frame.posted[0]!.transfer[0] as MessagePort;
    const begun = new Promise<unknown>((resolve) => port.addEventListener('message', (m) => resolve(m.data), { once: true }));
    port.start();
    const doc: HandedDocument = { url: 'https://worlds.example/a/world.veml', finalUrl: 'https://worlds.example/a/world.veml', status: 200, contentType: 'model/vnd.veml+xml', text: '<veml/>' };
    fetched(doc);
    expect(await begun).toMatchObject({ type: 'begin', world: 'https://worlds.example/a/world.veml', document: doc });
    expect(frame.posted).toHaveLength(1);
  });
  it('ignores a ready from any other window', () => {
    const { frame, ev, breaches } = setup();
    ev.deliver({}, { type: 'ready', secret: SECRET });
    expect(frame.posted).toHaveLength(0);
    expect(breaches).toEqual([]);
  });
  it('lets the element go on a wrong secret from it', () => {
    const { frame, ev, breaches } = setup();
    ev.deliver(frame, { type: 'ready', secret: 'x'.repeat(43) });
    expect(frame.posted).toHaveLength(0);
    expect(breaches).toHaveLength(1);
  });
  it('lets the element go on a second ready, and binds nothing more', () => {
    const { frame, ev, breaches } = setup();
    ev.deliver(frame, { type: 'ready', secret: SECRET });
    ev.deliver(frame, { type: 'ready', secret: SECRET });
    expect(frame.posted).toHaveLength(1);
    expect(breaches).toHaveLength(1);
    expect(ev.count).toBe(0);
  });
  it('takes the frame’s own messages for what they are, never for a start: its `ready` once started, or one with no secret, is not a breach', () => {
    const { frame, ev, breaches } = setup();
    // Before the start: a frame message (tagged, no secret) is not the start, and not a wrong secret either.
    ev.deliver(frame, frameMessage({ type: 'ready' }));
    expect(frame.posted).toHaveLength(0);
    expect(breaches).toEqual([]);
    ev.deliver(frame, { type: 'ready', secret: SECRET });
    expect(frame.posted).toHaveLength(1);
    // StraightFour, started, tells its page around it it is ready, as every world's frame does.
    ev.deliver(frame, frameMessage({ type: 'ready' }));
    expect(breaches).toEqual([]);
  });
  it('once started, sends on the port what the host has to hand over, and hears there what StraightFour hands back', async () => {
    const { frame, ev, bound } = setup();
    const heard: unknown[] = [];
    bound.onMessage((data) => heard.push(data));
    // Nothing to send to before the start.
    expect(bound.post({ type: 'files' })).toBe(false);
    ev.deliver(frame, { type: 'ready', secret: SECRET });
    await tick();
    // Node's port, as the test's channel makes it.
    const theirs = frame.posted[0]!.transfer[0] as { on(type: 'message', fn: (d: unknown) => void): void; postMessage(m: unknown): void };
    const got: unknown[] = [];
    theirs.on('message', (d: unknown) => got.push(d));
    expect(bound.post({ type: 'files' })).toBe(true);
    theirs.postMessage({ type: 'world', title: 'Loft' });
    // A write is the host's to keep, never handed on as a message.
    theirs.postMessage({ type: 'store', lasting: true, area: 'settings', key: 'k', value: 'v' });
    await tick();
    // What the host keeps comes first on the port, then what it hands over.
    expect(got).toEqual([expect.objectContaining({ type: 'begin' }), { type: 'files' }]);
    expect(heard).toEqual([{ type: 'world', title: 'Loft' }]);
  });
  it('lets the element go when it loads a second time', () => {
    const { bound, breaches } = setup();
    bound.loaded();
    expect(breaches).toEqual([]);
    bound.loaded();
    expect(breaches).toHaveLength(1);
  });
});

describe('the areas over the port', () => {
  it('StraightFour reads what its host keeps, and every write it makes is kept by the host', async () => {
    const frame = postBox();
    const hostEvents = events();
    const stores = hostStores({ visitor: { name: 'Ada' } });
    const bound = bindStraightFour({
      secret: SECRET,
      frameWindow: () => frame,
      listen: hostEvents.listen,
      channel: () => {
        const c = new MessageChannel();
        opened.push(c.port1, c.port2);
        return c;
      },
      start: { world: 'https://worlds.example/a/world.veml' },
      snapshot: stores.snapshot,
      write: stores.write,
      onBreach: () => {},
    });
    opened.push(bound);
    const parent = postBox();
    const s4Events = events();
    const started = startHosted({ secret: SECRET, parent, listen: s4Events.listen });
    hostEvents.deliver(frame, parent.posted[0]!.data);
    const sent = frame.posted[0]!;
    s4Events.deliver(parent, sent.data, sent.transfer);
    const { host } = await started;

    expect(host.store('visitor')?.getItem('name')).toBe('Ada');
    host.store('visitor')?.setItem('name', 'Grace');
    host.session('passes')?.setItem('p', 'x');
    host.store('settings')?.setItem('k', 'v');
    host.store('visitor')?.removeItem('name');
    expect(host.store('settings')?.getItem('k')).toBe('v');
    expect(host.store('settings')?.length).toBe(1);
    await tick();
    expect(stores.kept.lasting.get('visitor')?.has('name')).toBe(false);
    expect(stores.kept.lasting.get('settings')?.get('k')).toBe('v');
    expect(stores.kept.session.get('passes')?.get('p')).toBe('x');
    expect(stores.kept.lasting.get('passes')?.get('p')).toBeUndefined();
  });

  it('the host keeps nothing for an area it does not know, or a key or value that is not text', async () => {
    const frame = postBox();
    const ev = events();
    const stores = hostStores();
    let port: { postMessage(m: unknown): void } | undefined;
    bindStraightFour({
      secret: SECRET,
      frameWindow: () => frame,
      listen: ev.listen,
      channel: () => {
        const c = new MessageChannel();
        opened.push(c.port1, c.port2);
        port = c.port2;
        return c;
      },
      start: { world: 'https://worlds.example/a/world.veml' },
      snapshot: stores.snapshot,
      write: stores.write,
      onBreach: () => {},
    });
    ev.deliver(frame, { type: 'ready', secret: SECRET });
    port!.postMessage({ type: 'store', lasting: true, area: 'elsewhere', key: 'k', value: 'v' });
    port!.postMessage({ type: 'store', lasting: true, area: 'settings', key: 5, value: 'v' });
    port!.postMessage({ type: 'store', lasting: true, area: 'settings', key: 'k', value: { not: 'text' } });
    port!.postMessage({ type: 'store', lasting: 'yes', area: 'settings', key: 'k', value: 'v' });
    await tick();
    expect(stores.kept.lasting.get('elsewhere')).toBeUndefined();
    expect(stores.kept.lasting.get('settings')?.size ?? 0).toBe(0);
  });
});
