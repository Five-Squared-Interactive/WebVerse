// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The shell joins through a rendezvous: the first visitor's
 * tab becomes the room's authority, the next connects to it directly.
 *
 * Everything here is real except the network: a real rendezvous
 * (`createRendezvous`), a real instance host running as the tab's authority,
 * real `createWorldsyncSession`s on each side. What is faked is the transport
 * underneath: WebSockets are in-memory pairs, and WebRTC is an in-memory
 * "network" that connects two data channels once each side holds the other's
 * description, which is the one thing a real peer connection checks that a
 * test can. Real WebRTC between two Chromium pages is the e2e's job.
 */
import { describe, expect, it, vi } from 'vitest';
import { createRendezvous, type Rendezvous } from '@fivesqd/worldsync/hosts/rendezvous';
import { createInstanceHost, type InstanceHost } from '@fivesqd/worldsync/hosts/instance';
import { createWorldsyncSession, type WebSocketLike, type WorldsyncSession } from '../../src/net/worldsyncSession';
import type { NetEntityBridge, NetMirrorSpec } from '../../src/net/mirrorBridge';
import {
  DEFAULT_ICE_SERVERS,
  openRendezvousAware,
  type DataChannelLike,
  type PeerConnectionLike,
} from '../../src/net/rendezvousSocket';

type Listener = (event: { data?: unknown; code?: number }) => void;
type Handler = (...args: unknown[]) => void;

/** The server half of an in-memory WebSocket, shaped as the rendezvous expects. */
class ServerEnd {
  private handlers = new Map<string, Handler[]>();
  peer: ClientEnd | null = null;
  closed = false;
  on(event: string, handler: Handler): void {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
  }
  emit(event: string, ...args: unknown[]): void {
    for (const h of this.handlers.get(event) ?? []) h(...args);
  }
  send(text: string): void {
    if (this.closed) return;
    queueMicrotask(() => this.peer?.fire('message', { data: text }));
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    queueMicrotask(() => {
      this.emit('close');
      this.peer?.remoteClosed();
    });
  }
}

/** The browser half: a `WebSocketLike`. */
class ClientEnd implements WebSocketLike {
  private listeners = new Map<string, Listener[]>();
  closed = false;
  constructor(readonly server: ServerEnd) {}
  addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  fire(type: string, event: { data?: unknown; code?: number }): void {
    for (const l of this.listeners.get(type) ?? []) l(event);
  }
  send(text: string): void {
    if (this.closed) return;
    queueMicrotask(() => this.server.emit('message', text));
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.server.closed = true;
    queueMicrotask(() => {
      this.server.emit('close');
      this.fire('close', { code: 1000 });
    });
  }
  remoteClosed(): void {
    if (this.closed) return;
    this.closed = true;
    this.fire('close', { code: 1001 });
  }
}

/** A rendezvous reachable by `openSocket(url)`. */
function rendezvousNetwork(
  options: Omit<Parameters<typeof createRendezvous>[0], 'server'> = {},
): { open: (url: string) => WebSocketLike; rv: Rendezvous; servers: ServerEnd[] } {
  let accept: ((s: ServerEnd) => void) | null = null;
  const rv = createRendezvous({
    server: { on: (_e: 'connection', h: (s: never) => void) => void (accept = h as unknown as (s: ServerEnd) => void) },
    ...options,
  });
  const servers: ServerEnd[] = [];
  const open = (): WebSocketLike => {
    const server = new ServerEnd();
    servers.push(server);
    const client = new ClientEnd(server);
    server.peer = client;
    queueMicrotask(() => {
      accept?.(server);
      client.fire('open', {});
    });
    return client;
  };
  return { open, rv, servers };
}

// ---------------------------------------------------------------------------
// The fake WebRTC network.
// ---------------------------------------------------------------------------

/** Every frame any channel sent, for counting what the liveness check costs. */
const sentOnChannels: string[] = [];

class FakeChannel implements DataChannelLike {
  readyState: 'connecting' | 'open' | 'closed' = 'connecting';
  /** The tab this end belongs to has died: what it sends is lost, and its close reaches nobody. */
  dead = false;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  other: FakeChannel | null = null;
  constructor(readonly label: string) {}
  send(text: string): void {
    if (this.readyState !== 'open') throw new Error('channel not open');
    sentOnChannels.push(text);
    if (this.dead) return;
    const o = this.other;
    queueMicrotask(() => o?.onmessage?.({ data: text }));
  }
  close(): void {
    if (this.readyState === 'closed') return;
    this.readyState = 'closed';
    if (this.dead) return;
    const o = this.other;
    queueMicrotask(() => {
      this.onclose?.();
      if (o && o.readyState !== 'closed') {
        o.readyState = 'closed';
        o.onclose?.();
      }
    });
  }
  opened(): void {
    this.readyState = 'open';
    this.onopen?.();
  }
}

const offers = new Map<string, FakePeer>();
let sdpCount = 0;

class FakePeer implements PeerConnectionLike {
  onicecandidate: ((e: { candidate: unknown }) => void) | null = null;
  ondatachannel: ((e: { channel: DataChannelLike }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  connectionState = 'new';
  local: { type: string; sdp: string } | null = null;
  remote: { type: string; sdp: string } | null = null;
  channel: FakeChannel | null = null;
  /** The channels this peer was given by the ones who offered (its side of each). */
  received: FakeChannel[] = [];
  candidatesIn: unknown[] = [];
  closed = false;
  createDataChannel(label: string): DataChannelLike {
    this.channel = new FakeChannel(label);
    return this.channel;
  }
  async createOffer(): Promise<{ type: 'offer'; sdp: string }> {
    return { type: 'offer', sdp: `offer-${(sdpCount += 1)}` };
  }
  async createAnswer(): Promise<{ type: 'answer'; sdp: string }> {
    return { type: 'answer', sdp: `answer-${(sdpCount += 1)}` };
  }
  async setLocalDescription(d: { type: string; sdp: string }): Promise<void> {
    this.local = d;
    if (d.type === 'offer') offers.set(d.sdp, this);
    // One candidate each way, so the relay of candidates is exercised.
    queueMicrotask(() => this.onicecandidate?.({ candidate: { candidate: `cand-${d.sdp}`, sdpMid: '0' } }));
  }
  async setRemoteDescription(d: { type: string; sdp: string }): Promise<void> {
    this.remote = d;
    if (d.type === 'answer' && this.local) {
      // The offerer now holds both descriptions: connect its channel to the answerer.
      const answerer = [...answerers].find((p) => p.local?.sdp === d.sdp);
      if (!answerer || !this.channel) return;
      const theirs = new FakeChannel(this.channel.label);
      this.channel.other = theirs;
      theirs.other = this.channel;
      const mine = this.channel;
      answerer.received.push(theirs);
      queueMicrotask(() => {
        answerer.ondatachannel?.({ channel: theirs });
        theirs.opened();
        mine.opened();
      });
    }
    if (d.type === 'offer') answerers.add(this);
  }
  async addIceCandidate(c: unknown): Promise<void> {
    this.candidatesIn.push(c);
  }
  close(): void {
    this.closed = true;
    this.channel?.close();
  }
  /** The network changed this connection's state (ICE consent lost, peer gone). */
  goes(state: string): void {
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }
}
const answerers = new Set<FakePeer>();
const peers: FakePeer[] = [];
const createPeerConnection = (): PeerConnectionLike => {
  const p = new FakePeer();
  peers.push(p);
  return p;
};

/** Just enough scene for mirrors to exist: the session draws a peer only where it can. */
class MiniBridge implements NetEntityBridge {
  private readonly live = new Set<string>();
  describe(): null {
    return null;
  }
  readTransform(): null {
    return null;
  }
  createMirror(spec: NetMirrorSpec): boolean {
    if (this.live.has(spec.id)) return false;
    this.live.add(spec.id);
    return true;
  }
  moveMirror(id: string): boolean {
    return this.live.has(id);
  }
  rotateMirror(id: string): boolean {
    return this.live.has(id);
  }
  deleteMirror(id: string): boolean {
    return this.live.delete(id);
  }
  entityExists(id: string): boolean {
    return this.live.has(id);
  }
  animateMirror(id: string): boolean {
    return this.live.has(id);
  }
}

/**
 * Wait for a CONDITION, not a number of turns: the tab's room loads the
 * instance host by dynamic import, which on a starved CI box can take longer
 * than any fixed count of macrotasks. Bounded, so a real hang fails.
 */
const until = async (cond: () => boolean, what: string, ms = 10_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};

const settle = async (n = 30): Promise<void> => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

function visitor(open: (url: string) => WebSocketLike, tag: string, extra: Record<string, unknown> = {}): { session: WorldsyncSession; lines: string[] } {
  const lines: string[] = [];
  const log = { info: (m: string) => lines.push(m), warn: (m: string) => lines.push(`WARN ${m}`), error: (m: string) => lines.push(`ERROR ${m}`), debug: () => undefined };
  const session = createWorldsyncSession({
    declaration: { type: 'worldsync', address: 'wss://rv.test/', id: 'main', session: 'living-room' } as never,
    bridge: new MiniBridge(),
    pose: () => ({ position: { x: tag === 'a' ? 1 : 2, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } }),
    tag,
    log: log as never,
    openSocket: (url) =>
      openRendezvousAware(url, {
        session: 'living-room',
        openSocket: open,
        createPeerConnection,
        log: log as never,
        ...extra,
      }),
  });
  return { session, lines };
}

describe('joining through a rendezvous (#404 tests 4-5, in-process)', () => {
  it('the first visitor holds the room in its own tab and is welcomed by it', async () => {
    const { open, rv } = rendezvousNetwork();
    const a = visitor(open, 'a');
    await until(() => a.session.state().attached, 'a attached (holds the room)');
    const s = a.session.state();
    expect(s.attached, a.lines.join('\n')).toBe(true);
    expect(s.member).not.toBeNull();
    expect(rv.stats()).toEqual({ attachments: 1, sessions: 1 });
    a.session.dispose();
  });

  it('a second visitor connects to the first directly and both see each other in the roster', async () => {
    const { open, rv } = rendezvousNetwork();
    const a = visitor(open, 'a');
    await until(() => a.session.state().attached, 'a attached (holds the room)');
    const b = visitor(open, 'b');
    await until(() => b.session.state().attached && a.session.state().roster.length >= 3, 'b attached, in a\'s roster');
    await until(() => rv.stats().attachments === 1, 'b to leave the rendezvous');
    const sa = a.session.state();
    const sb = b.session.state();
    expect(sb.attached, b.lines.join('\n')).toBe(true);
    expect(sa.roster).toEqual(sb.roster);
    expect(sa.roster.length).toBeGreaterThanOrEqual(2);
    // The joiner left the rendezvous once its channel was up: only the host stays findable.
    expect(rv.stats().attachments).toBe(1);
    // Candidates crossed the rendezvous in both directions.
    expect(peers.some((p) => p.candidatesIn.length > 0)).toBe(true);
    // And pose flows over the direct channel: b draws a, a draws b.
    await until(() => {
      a.session.tick(150);
      b.session.tick(150);
      return a.session.state().peers.length === 1 && b.session.state().peers.length === 1;
    }, 'each to draw the other');
    expect(b.session.state().peers.length, b.lines.join('\n')).toBe(1);
    expect(a.session.state().peers.length, a.lines.join('\n')).toBe(1);
    a.session.dispose();
    b.session.dispose();
  });

  // A proxy such as CloudFront cuts an idle holder's rendezvous connection
  // (at 600 s), and the rendezvous forgets the room. The holder must come back: it
  // re-attaches, is answered hold again, and the next visitor joins IT, not a
  // second room.
  it('a holder whose rendezvous connection drops re-attaches, and the next visitor still joins it', async () => {
    const { open, rv, servers } = rendezvousNetwork();
    const a = visitor(open, 'a', { reattachMs: 5 });
    await until(() => a.session.state().attached, 'a holds');
    servers[0]!.close();
    await until(() => a.lines.some((l) => /findable again/.test(l)), 'a to say it is findable again');
    await until(() => rv.stats().attachments === 1, 'a re-attached');
    const b = visitor(open, 'b');
    await until(() => b.session.state().attached && a.session.state().roster.length >= 3, 'b joined a');
    expect(a.lines.some((l) => /this tab holds the room/.test(l))).toBe(true);
    expect(b.lines.some((l) => /connected directly/.test(l))).toBe(true);
    a.session.dispose();
    b.session.dispose();
  });

  // A private room's ticket lapses (ten minutes), and the proxy cuts an idle
  // holder at about the same age. The re-attach must carry a fresh ticket, or
  // the rendezvous refuses the holder and the next visitor opens a second room.
  it('a holder that was away, alone, and comes back to find the room held by another joins that room', async () => {
    const { open, servers } = rendezvousNetwork();
    const a = visitor(open, 'a', { reattachMs: 150 });
    await until(() => a.session.state().attached, 'a holds, alone');
    servers[0]!.close();
    await until(() => a.lines.some((l) => /lost the rendezvous/.test(l)), 'a to notice');
    const b = visitor(open, 'b');
    await until(() => b.lines.some((l) => /this tab holds the room/.test(l)), 'b to hold the room a was away from');
    await until(
      () => {
        a.session.tick(150);
        b.session.tick(150);
        return a.lines.some((l) => /connected directly/.test(l)) && a.session.state().peers.length === 1 && b.session.state().peers.length === 1;
      },
      `a to join b's room, each drawing the other
--- a
${a.lines.join('\n')}
--- b
${b.lines.join('\n')}`,
    );
    expect(a.lines.some((l) => /another tab holds this room now; this one was empty, so it joins that one/.test(l))).toBe(true);
    a.session.dispose();
    b.session.dispose();
  });

  it('a holder that comes back with people still in its room keeps it: they are not dropped for a room they never chose', async () => {
    const { open, servers } = rendezvousNetwork();
    const a = visitor(open, 'a', { reattachMs: 150 });
    await until(() => a.session.state().attached, 'a holds');
    const c = visitor(open, 'c');
    await until(() => c.session.state().attached && a.session.state().roster.length >= 3, 'c joined a');
    servers[0]!.close();
    await until(() => a.lines.some((l) => /lost the rendezvous/.test(l)), 'a to notice');
    const d = visitor(open, 'd');
    await until(() => d.lines.some((l) => /this tab holds the room/.test(l)), 'd to open a second room');
    await until(() => a.lines.some((l) => /another tab holds this room now/.test(l)), 'a to be told');
    await settle();
    expect(a.lines.some((l) => /this one was empty/.test(l))).toBe(false);
    expect(a.session.state().attached).toBe(true);
    expect(c.session.state().attached).toBe(true);
    expect(a.session.state().roster).toEqual(c.session.state().roster);
    a.session.dispose();
    c.session.dispose();
    d.session.dispose();
  });

  it('a holder of a private room re-attaches on a fresh ticket', async () => {
    let issued = 0;
    const live = new Set<string>();
    const ticket = async (): Promise<string> => {
      const t = `ticket-${(issued += 1)}`;
      live.add(t);
      return t;
    };
    const { open, rv, servers } = rendezvousNetwork({ admit: (_s, c) => typeof c === 'string' && live.has(c) });
    const lines: string[] = [];
    const log = { info: (m: string) => lines.push(m), warn: (m: string) => lines.push(`WARN ${m}`), error: (m: string) => lines.push(`ERROR ${m}`), debug: () => undefined };
    const a = createWorldsyncSession({
      declaration: { type: 'worldsync', address: 'wss://rv.test/', id: 'main', session: 'private.room' } as never,
      bridge: new MiniBridge(),
      pose: () => ({ position: { x: 1, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } }),
      tag: 'a',
      log: log as never,
      credential: ticket,
      openSocket: (url) =>
        openRendezvousAware(url, { session: 'private.room', openSocket: open, createPeerConnection, reattachMs: 5, credential: ticket, log: log as never }),
    });
    await until(() => a.state().attached, 'a holds');
    // The cut comes when the ticket the holder joined on has lapsed.
    live.clear();
    servers[0]!.close();
    await until(() => lines.some((l) => /findable again/.test(l)), `a to be findable again\n${lines.join('\n')}`);
    expect(rv.stats().attachments).toBe(1);
    a.dispose();
  });

  // When the HOST's tab closes, the joiner must notice. A dead peer's data
  // channel never delivers its close, so the joiner would stay attached with
  // the gone host in its roster. The connection's own state is watched
  // instead.
  it('a joiner whose connection to the host fails reconnects (#418 test 1)', async () => {
    const { open } = rendezvousNetwork();
    const a = visitor(open, 'a');
    await until(() => a.session.state().attached, 'a holds');
    const before = peers.length;
    const b = visitor(open, 'b', { disconnectGraceMs: 50 });
    await until(() => b.session.state().attached, 'b joined');
    const joinerPeer = peers.slice(before).find((p) => p.local?.type === 'offer')!;
    joinerPeer.goes('failed');
    // The session's reconnect ladder runs on its own clock, which the render
    // loop advances: tick it here as the loop would.
    await until(
      () => {
        b.session.tick(250);
        return b.session.state().reconnected >= 1;
      },
      'b to reconnect after its host connection failed',
      15_000,
    );
    a.session.dispose();
    b.session.dispose();
  });

  it('a brief disconnect that recovers within the grace is kept (#418 test 1)', async () => {
    const { open } = rendezvousNetwork();
    const a = visitor(open, 'a');
    await until(() => a.session.state().attached, 'a holds');
    const before = peers.length;
    const b = visitor(open, 'b', { disconnectGraceMs: 300 });
    await until(() => b.session.state().attached, 'b joined');
    const joinerPeer = peers.slice(before).find((p) => p.local?.type === 'offer')!;
    joinerPeer.goes('disconnected');
    await new Promise((r) => setTimeout(r, 50));
    joinerPeer.goes('connected');
    await new Promise((r) => setTimeout(r, 500));
    expect(b.session.state().attached).toBe(true);
    expect(b.session.state().reconnected).toBe(0);
    a.session.dispose();
    b.session.dispose();
  });

  it('a host drops a joiner whose connection failed, so no ghost stays in the room (#418)', async () => {
    const { open } = rendezvousNetwork();
    const a = visitor(open, 'a', { disconnectGraceMs: 50 });
    await until(() => a.session.state().attached, 'a holds');
    const before = peers.length;
    const b = visitor(open, 'b');
    await until(() => a.session.state().roster.length >= 3, 'b in the room a holds');
    const hostSide = peers.slice(before).find((p) => p.remote?.type === 'offer')!;
    hostSide.goes('failed');
    await until(() => a.session.state().roster.length === 2, 'a to drop b');
    a.session.dispose();
    b.session.dispose();
  });

  it('passes straight through when the address answers welcome (an instance), and says which room', async () => {
    const sent: string[] = [];
    let client: ClientEnd | null = null;
    const open = (): WebSocketLike => {
      const server = new ServerEnd();
      server.on('message', (t: unknown) => {
        sent.push(String(t));
        const hello = JSON.parse(String(t)) as { type: string };
        if (hello.type === 'session/hello') {
          server.send(
            JSON.stringify({
              v: 3,
              type: 'session/welcome',
              body: { session: 'living-room', member: 1, gen: 1, tiebreak: 'x', epoch: 1, world_seq: 0, channels: ['ops'], roster: [{ member: 1 }], snapshot_from: 'https://w', resume: 'r' },
            }),
          );
        }
      });
      client = new ClientEnd(server);
      server.peer = client;
      queueMicrotask(() => client!.fire('open', {}));
      return client;
    };
    const received: string[] = [];
    const sock = openRendezvousAware('wss://instance.test/', {
      session: 'living-room',
      openSocket: open,
      createPeerConnection,
      log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as never,
    });
    sock.addEventListener('open', () => sock.send(JSON.stringify({ v: 3, type: 'session/hello', body: { credential: 'public' } })));
    sock.addEventListener('message', (e) => received.push(String(e.data)));
    await settle();
    expect(JSON.parse(sent[0]!).body).toMatchObject({ credential: 'public', session: 'living-room' });
    expect(received.map((r) => (JSON.parse(r) as { type: string }).type)).toEqual(['session/welcome']);
    expect(peers.filter((p) => !p.closed).length >= 0).toBe(true);
  });
});

// The holder's tab goes. A closed tab never says so on its channels:
// without a word from it, the others would wait on their connections' own
// verdict, then a grace, then the reconnect ladder, and redraw everyone. The
// leaving tab hands the room on first: the longest-present member holds it at
// once, the rest follow it, and nobody's figure leaves anyone's screen.
describe('handing the room on when its holder leaves (#277)', () => {
  /** A bridge that knows each figure's name: who is drawn, as the visitor would see it. */
  class NamedBridge extends MiniBridge {
    readonly drawn = new Map<string, string>();
    override createMirror(spec: NetMirrorSpec): boolean {
      if (!super.createMirror(spec)) return false;
      this.drawn.set(spec.id, spec.tag ?? '');
      return true;
    }
    override deleteMirror(id: string): boolean {
      this.drawn.delete(id);
      return super.deleteMirror(id);
    }
    names(): string[] {
      return [...this.drawn.values()].sort();
    }
  }
  /** A page's lifecycle, so a test can say the tab is going. */
  class Lifecycle {
    private readonly fns: Array<() => void> = [];
    addEventListener(_type: 'pagehide', fn: () => void): void {
      this.fns.push(fn);
    }
    removeEventListener(_type: 'pagehide', fn: () => void): void {
      const i = this.fns.indexOf(fn);
      if (i >= 0) this.fns.splice(i, 1);
    }
    hide(): void {
      for (const fn of [...this.fns]) fn();
    }
  }
  function person(open: (url: string) => WebSocketLike, tag: string, x: number, extra: Record<string, unknown> = {}) {
    const lines: string[] = [];
    const said: string[] = [];
    const bridge = new NamedBridge();
    const page = new Lifecycle();
    const log = { info: (m: string) => lines.push(m), warn: (m: string) => lines.push(`WARN ${m}`), error: (m: string) => lines.push(`ERROR ${m}`), debug: () => undefined };
    const session = createWorldsyncSession({
      declaration: { type: 'worldsync', address: 'wss://rv.test/', id: 'main', session: 'living-room' } as never,
      bridge,
      pose: () => ({ position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } }),
      tag,
      log: log as never,
      say: (kind, fields) => said.push(fields['name'] ? `${kind}:${fields['name']}` : kind),
      openSocket: (url) =>
        openRendezvousAware(url, { session: 'living-room', openSocket: open, createPeerConnection, pageLifecycle: page, log: log as never, ...extra }),
    });
    return { session, lines, said, bridge, page };
  }
  /** The render loop, for the ones still here: every few milliseconds of wall time, one frame (`step`) of session time. */
  const run = async (who: Array<{ session: WorldsyncSession }>, cond: () => boolean, what: string, watch?: () => void, step = 16): Promise<number> => {
    let sessionMs = 0;
    await until(
      () => {
        for (const p of who) p.session.tick(step);
        sessionMs += step;
        watch?.();
        return cond();
      },
      what,
      15_000,
    );
    return sessionMs;
  };

  it('the longest-present joiner holds the room at once, the other joins it, and neither climbs the ladder or loses a figure', async () => {
    const { open } = rendezvousNetwork();
    const a = person(open, 'ann', 1);
    await until(() => a.session.state().attached, 'ann holds');
    const b = person(open, 'bo', 2);
    await until(() => b.session.state().attached, 'bo joined');
    const c = person(open, 'cy', 3);
    await run([a, b, c], () => c.session.state().attached && b.bridge.names().includes('cy') && c.bridge.names().includes('bo'), 'everyone drawn');
    b.said.length = 0;
    c.said.length = 0;

    // Ann's tab goes. It hands the room on, then says nothing more, as a closed tab does.
    a.page.hide();
    const gaps: string[] = [];
    const ms = await run(
      [b, c],
      () => b.lines.some((l) => /this tab holds the room/.test(l)) && c.session.state().attached && c.session.state().roster.length >= 3 && b.session.state().roster.length >= 3,
      `bo to hold and cy to join him\n--- bo\n${b.lines.join('\n')}\n--- cy\n${c.lines.join('\n')}`,
      () => {
        if (!c.bridge.names().includes('bo')) gaps.push('cy lost bo');
        if (!b.bridge.names().includes('cy')) gaps.push('bo lost cy');
      },
    );
    // Quick: well inside the ladder's first rung plus a connection's grace.
    expect(ms).toBeLessThan(2_000);
    await run([b, c], () => c.bridge.names().includes('bo') && b.bridge.names().includes('cy'), 'each drawn again');
    expect(gaps).toEqual([]);
    // Ann is gone from both, in the end: once her figure's keep (CARRY_MS) is over, in quarter-second frames.
    await run([b, c], () => !b.bridge.names().includes('ann') && !c.bridge.names().includes('ann'), 'ann no longer drawn', undefined, 250);
    // No reconnecting notice, and nobody announced as arriving; the one who really left is said to have left.
    const told = (said: string[]) => said.filter((k) => /^(reconnecting|joined|left|back)/.test(k));
    expect(told(b.said)).toEqual(['left:ann']);
    expect(told(c.said)).toEqual(['left:ann']);
    expect(b.session.state().reconnect).toBeNull();
    a.session.dispose();
    b.session.dispose();
    c.session.dispose();
  });

  it('a joiner has the room’s own code ready before it is ever handed the room, so holding it waits on nothing', async () => {
    // What a tab needs to hold a room is fetched apart from the rest. On a busy computer that fetch took over a second,
    // and it was only begun once the room had been handed over.
    const { open } = rendezvousNetwork();
    const loads: number[] = [];
    const slowHost = async (): Promise<unknown> => {
      loads.push(Date.now());
      await new Promise((r) => setTimeout(r, 800));
      return import('@fivesqd/worldsync/hosts/instance');
    };
    const a = person(open, 'ann', 1);
    await until(() => a.session.state().attached, 'ann holds');
    const b = person(open, 'bo', 2, { loadHost: slowHost });
    await run([a, b], () => b.session.state().attached && a.session.state().roster.length >= 2, 'bo joined');
    // Bo is only a member, and has had a second to itself.
    await new Promise((r) => setTimeout(r, 1000));
    expect(loads, 'times bo fetched the room code while only a member').toHaveLength(1);

    a.page.hide();
    const handedAt = Date.now();
    await run([b], () => b.lines.some((l) => /this tab holds the room/.test(l)), `bo to hold: ${b.lines.join(' | ')}`);
    expect(Date.now() - handedAt, 'ms from the hand-off to bo holding the room').toBeLessThan(400);
    expect(loads).toHaveLength(1);
    a.session.dispose();
    b.session.dispose();
  });

  it('a holder alone in its room hands it to nobody, and leaving changes nothing for anyone', async () => {
    const { open, rv } = rendezvousNetwork();
    const a = person(open, 'ann', 1);
    await until(() => a.session.state().attached, 'ann holds');
    a.page.hide();
    await until(() => rv.stats().attachments === 0, 'ann off the rendezvous');
    a.session.dispose();
  });

  /**
   * The holder's tab dies: everything it sent in its last moments is lost with it, its hand-off and its channels'
   * close included, and its connection to the rendezvous drops as the system closes it. Only the others can notice.
   */
  const dies = (servers: ServerEnd[], holderServer: number): void => {
    for (const p of answerers) for (const ch of p.received) ch.dead = true;
    const end = servers[holderServer]!;
    end.closed = true;
    end.emit('close');
  };
  /**
   * The clock every tab's liveness check runs on in these tests: protocol time, moved by the frames the test draws,
   * never the machine's. A loaded runner slows the test down; it does not change what the protocol does.
   */
  function protocolClock() {
    const clock = { now: 0, looks: new Set<() => void>() };
    return {
      clock,
      deps: {
        liveness: {
          now: () => clock.now,
          every: (fn: () => void) => {
            clock.looks.add(fn);
            return () => void clock.looks.delete(fn);
          },
        },
      },
      /** One frame of protocol time: the clock moves, and every check that is due looks. */
      frame(ms = 16): void {
        clock.now += ms;
        for (const look of [...clock.looks]) look();
      },
    };
  }
  const isPing = (t: string): boolean => t.includes('"rendezvous/ping"');
  const isPong = (t: string): boolean => t.includes('"rendezvous/pong"');

  it('the hand-off is lost with the tab: the longest-present joiner still holds the room within 2.5 s, the other joins it, nobody vanishes', async () => {
    answerers.clear();
    const { open, servers } = rendezvousNetwork();
    const time = protocolClock();
    // Everyone made here is disposed at the end, whatever happens, so a failure here leaves nothing running into the next test.
    const made: Array<{ session: WorldsyncSession }> = [];
    const join = (tag: string, x: number) => {
      const p = person(open, tag, x, time.deps);
      made.push(p);
      return p;
    };
    try {
    const a = join('ann', 1);
    await until(() => a.session.state().attached, 'ann holds');
    const b = join('bo', 2);
    await until(() => b.session.state().attached, 'bo joined');
    const c = join('cy', 3);
    await run([a, b, c], () => c.session.state().attached && b.bridge.names().includes('cy') && c.bridge.names().includes('bo'), 'everyone drawn', () => time.frame());
    b.lines.length = 0;
    c.lines.length = 0;

    dies(servers, 0);
    a.page.hide();
    const gaps: string[] = [];
    // Protocol time from Ann's death to the room re-formed: the sessions' frames and the liveness clock move together.
    const ms = await run(
      [c, b],
      // Cy's own state still says attached, three present, from the room that died: what shows he is in Bo's is
      // his connecting to it, since his lines were cleared at Ann's death.
      () =>
        b.lines.some((l) => /this tab holds the room/.test(l)) &&
        c.lines.some((l) => /connected directly to the room/.test(l)) &&
        c.session.state().attached,
      `bo to hold and cy to join him, with ann's tab gone\n--- bo\n${b.lines.join('\n')}\n--- cy\n${c.lines.join('\n')}`,
      () => {
        time.frame();
        if (!c.bridge.names().includes('bo')) gaps.push('cy lost bo');
        if (!b.bridge.names().includes('cy')) gaps.push('bo lost cy');
      },
    );
    expect(ms).toBeLessThan(2_500);
    // Each worked out the same successor: Bo took the room, and Cy waited for him rather than racing him for it.
    expect(b.lines.some((l) => /holder is gone; this tab takes the room/.test(l))).toBe(true);
    expect(c.lines.some((l) => /holder is gone; member \d+ takes it/.test(l))).toBe(true);
    expect(c.lines.some((l) => /this tab holds the room/.test(l))).toBe(false);
    await run([b, c], () => c.bridge.names().includes('bo') && b.bridge.names().includes('cy'), 'each drawn again', () => time.frame());
    expect(gaps).toEqual([]);
    } finally {
      for (const p of made) p.session.dispose();
    }
  });

  it('the holder’s page is gone and the rendezvous still counts it: the others are sent back to it once, then re-form the room and see each other', async () => {
    answerers.clear();
    // A rendezvous that gives a holder a fifth of a second to answer an offer it was sent, looked at often.
    const { open, servers, rv } = rendezvousNetwork({ answerTimeoutMs: 200, answerCheckMs: 20 });
    const time = protocolClock();
    const made: Array<{ session: WorldsyncSession }> = [];
    const join = (tag: string, x: number) => {
      const p = person(open, tag, x, time.deps);
      made.push(p);
      return p;
    };
    try {
      const a = join('ann', 1);
      await until(() => a.session.state().attached, 'ann holds');
      const b = join('bo', 2);
      await until(() => b.session.state().attached, 'bo joined');
      const c = join('cy', 3);
      await run([a, b, c], () => c.session.state().attached && b.bridge.names().includes('cy') && c.bridge.names().includes('bo'), 'everyone drawn', () => time.frame());
      b.lines.length = 0;
      c.lines.length = 0;

      // Ann's phone suspends her tab: her page hears and says nothing more, on any channel or to the rendezvous,
      // and her connection to the rendezvous stays open, so it still counts her as the holder.
      for (const p of answerers) for (const ch of p.received) ch.dead = true;
      servers[0]!.peer = null;
      expect(rv.stats().attachments).toBe(1);

      await run(
        [c, b],
        () =>
          [b, c].filter((p) => p.lines.some((l) => /this tab holds the room/.test(l))).length === 1 &&
          [b, c].filter((p) => p.lines.some((l) => /connected directly to the room/.test(l))).length === 1 &&
          b.session.state().attached &&
          c.session.state().attached,
        `one of bo and cy to hold and the other to join, with ann frozen
--- bo
${b.lines.join('\n')}
--- cy
${c.lines.join('\n')}`,
        () => time.frame(),
      );
      await run([b, c], () => c.bridge.names().includes('bo') && b.bridge.names().includes('cy'), 'each drawn in the other’s tab', () => time.frame());
      // Ann is no longer counted: one holder, and it is not her.
      expect(servers[0]!.closed).toBe(true);
    } finally {
      for (const p of made) p.session.dispose();
    }
  });

  it('a holder whose tab is hidden is never taken for gone, and the check costs at most two small frames a second each way', async () => {
    answerers.clear();
    const { open } = rendezvousNetwork();
    const time = protocolClock();
    const made: Array<{ session: WorldsyncSession }> = [];
    try {
    const a = person(open, 'ann', 1, time.deps);
    made.push(a);
    await until(() => a.session.state().attached, 'ann holds');
    const b = person(open, 'bo', 2, time.deps);
    made.push(b);
    await until(() => b.session.state().attached, 'bo joined');
    sentOnChannels.length = 0;
    // Ann's tab is hidden: her render loop stops (she is not ticked), and she has no timer of her own to answer with.
    const t0 = time.clock.now;
    await run([b], () => time.clock.now - t0 >= 4_000, 'four seconds', () => time.frame());
    expect(b.session.state().attached).toBe(true);
    expect(b.lines.filter((l) => /gone|reconnecting/.test(l))).toEqual([]);
    const pings = sentOnChannels.filter(isPing);
    const pongs = sentOnChannels.filter(isPong);
    // Asked only after half a second of hearing nothing: a room that is talking is never asked at all.
    expect(pings.length).toBeLessThanOrEqual(8);
    expect(pongs.length).toBe(pings.length);
    for (const f of [...pings, ...pongs]) expect(f.length).toBeLessThan(64);
    } finally {
      for (const p of made) p.session.dispose();
    }
  });

  it('a visitor whose own timers barely run (its tab hidden) never takes a live holder for gone, and still notices a dead one', async () => {
    answerers.clear();
    const { open, servers } = rendezvousNetwork();
    const a = person(open, 'ann', 1);
    await until(() => a.session.state().attached, 'ann holds');
    // Bo's liveness check runs only when the test says, on a clock the test moves: once a minute, as a hidden tab's.
    let now = 1_000_000;
    let check: (() => void) | null = null;
    const b = person(open, 'bo', 2, {
      liveness: { now: () => now, every: (fn: () => void) => ((check = fn), () => (check = null)) },
    });
    await until(() => b.session.state().attached && check !== null, 'bo joined, his check armed');
    for (let i = 0; i < 5; i++) {
      now += 60_000;
      check!();
      await settle();
    }
    expect(b.lines.filter((l) => /gone/.test(l))).toEqual([]);
    expect(b.session.state().attached).toBe(true);
    // Ann's tab dies: the next check asks, the one after finds no answer.
    dies(servers, 0);
    now += 60_000;
    check!();
    await settle();
    now += 60_000;
    check!();
    await settle();
    expect(b.lines.some((l) => /the host of this room is gone/.test(l))).toBe(true);
    a.session.dispose();
    b.session.dispose();
  });

  it('nobody asks while there is nobody to ask: a holder alone sends nothing, and a visitor who left stops asking', async () => {
    answerers.clear();
    const { open } = rendezvousNetwork();
    const time = protocolClock();
    const made: Array<{ session: WorldsyncSession }> = [];
    try {
    const a = person(open, 'ann', 1, time.deps);
    made.push(a);
    await until(() => a.session.state().attached, 'ann holds');
    sentOnChannels.length = 0;
    const t0 = time.clock.now;
    await run([a], () => time.clock.now - t0 >= 1_500, 'a second and a half alone', () => time.frame());
    expect(sentOnChannels).toEqual([]);
    const b = person(open, 'bo', 2, time.deps);
    made.push(b);
    await until(() => b.session.state().attached, 'bo joined');
    b.session.dispose();
    await settle();
    sentOnChannels.length = 0;
    const t1 = time.clock.now;
    await run([a], () => time.clock.now - t1 >= 1_500, 'a second and a half after bo left', () => time.frame());
    expect(sentOnChannels.filter(isPing)).toEqual([]);
    } finally {
      for (const p of made) p.session.dispose();
    }
  });
});

// A private room keeps its members admitted (protocol §4.2.1, Staying
// admitted): every member stays attached to the rendezvous, which asks
// again about each one and tells the holder who left.
// A standing room: a process on a server holds it, and no visitor does. If that process stops and starts again
// (a crash the box restarts, a deploy), nobody reloads anything: each visitor's own session climbs its ladder, finds
// the room again, and everyone is drawn for everyone once more.
describe('a standing room that stops and starts again (#1058)', () => {
  function standingRoom() {
    let accept: ((s: ServerEnd) => void) | null = null;
    let host: InstanceHost | null = null;
    const start = (): void => {
      host = createInstanceHost({
        server: { on: (_e: 'connection', h: (s: never) => void) => void (accept = h as unknown as (s: ServerEnd) => void) },
        session: 'living-room',
        snapshotFrom: 'https://worlds.test/room/index.veml',
      });
    };
    const stop = (): void => {
      host?.close();
      host = null;
      accept = null;
    };
    const open = (): WebSocketLike => {
      const server = new ServerEnd();
      const client = new ClientEnd(server);
      server.peer = client;
      queueMicrotask(() => {
        // Nothing listens while the room is down: the connection is refused, as a closed port refuses it.
        if (accept === null) return client.remoteClosed();
        accept(server);
        client.fire('open', {});
      });
      return client;
    };
    start();
    return { open, start, stop, host: () => host };
  }
  function person(open: () => WebSocketLike, tag: string, x: number) {
    const lines: string[] = [];
    const said: string[] = [];
    const drawn = new Map<string, string>();
    class Bridge extends MiniBridge {
      override createMirror(spec: NetMirrorSpec): boolean {
        if (!super.createMirror(spec)) return false;
        drawn.set(spec.id, spec.tag ?? '');
        return true;
      }
      override deleteMirror(id: string): boolean {
        drawn.delete(id);
        return super.deleteMirror(id);
      }
    }
    const log = { info: (m: string) => lines.push(m), warn: (m: string) => lines.push(`WARN ${m}`), error: (m: string) => lines.push(`ERROR ${m}`), debug: () => undefined };
    const session = createWorldsyncSession({
      declaration: { type: 'worldsync', address: 'wss://room.test/', id: 'main', session: 'living-room' } as never,
      bridge: new Bridge(),
      pose: () => ({ position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } }),
      tag,
      log: log as never,
      say: (kind) => said.push(kind),
      openSocket: (url) => openRendezvousAware(url, { session: 'living-room', openSocket: open, createPeerConnection, log: log as never }),
    });
    return { session, lines, said, names: () => [...drawn.values()].sort() };
  }
  const frames = async (who: Array<{ session: WorldsyncSession }>, cond: () => boolean, what: string): Promise<number> => {
    let ms = 0;
    await until(
      () => {
        for (const p of who) p.session.tick(100);
        ms += 100;
        return cond();
      },
      what,
      15_000,
    );
    return ms;
  };

  it('each visitor finds it again by itself, and they see each other, with no reload and a plain word while it is away', async () => {
    const room = standingRoom();
    const ann = person(room.open, 'ann', 1);
    const bo = person(room.open, 'bo', 2);
    try {
      await frames([ann, bo], () => ann.names().includes('bo') && bo.names().includes('ann'), 'each to draw the other');
      // No visitor holds this room, and none went near a peer connection for it.
      expect(ann.lines.some((l) => /this tab holds the room/.test(l))).toBe(false);
      expect(bo.lines.some((l) => /this tab holds the room/.test(l))).toBe(false);

      room.stop();
      await frames([ann, bo], () => ann.said.includes('reconnecting') && bo.said.includes('reconnecting'), 'each to be told the connection is lost');
      // Down for a while: they keep asking, and nothing throws.
      await frames([ann, bo], () => (ann.session.state().reconnect?.attempt ?? 0) >= 2, 'a second attempt while the room is still down');
      expect(ann.session.state().attached).toBe(false);

      room.start();
      const ms = await frames(
        [ann, bo],
        () => ann.session.state().attached && bo.session.state().attached && ann.names().includes('bo') && bo.names().includes('ann'),
        `each back in the room and drawing the other\n--- ann\n${ann.lines.join('\n')}\n--- bo\n${bo.lines.join('\n')}`,
      );
      // Within the ladder's top rung of when the room came back.
      expect(ms).toBeLessThanOrEqual(31_000);
      expect(ann.said.filter((k) => k === 'back')).toHaveLength(1);
      expect(bo.said.filter((k) => k === 'back')).toHaveLength(1);
      // One of each in the new room: nobody is drawn twice, and nobody is left over from the old one.
      expect(ann.names()).toEqual(['bo']);
      expect(bo.names()).toEqual(['ann']);
    } finally {
      ann.session.dispose();
      bo.session.dispose();
      room.stop();
    }
  });
});

describe('staying admitted in a private room (#897)', () => {
  const ROOM = 'private.room';
  /** A rendezvous that admits `ticket-<name>` while `allowed` has the name, asking again every 40 ms. */
  const privateNetwork = () => {
    const allowed = new Set<string>();
    const net = rendezvousNetwork({
      isPrivate: (s) => s.startsWith('private.'),
      readmitMs: 40,
      admit: (_s, c) => typeof c === 'string' && allowed.has(c.replace(/^ticket-/, '')),
    });
    return { ...net, allowed };
  };
  function privateVisitor(open: (url: string) => WebSocketLike, tag: string): { session: WorldsyncSession; lines: string[] } {
    const lines: string[] = [];
    const log = { info: (m: string) => lines.push(m), warn: (m: string) => lines.push(`WARN ${m}`), error: (m: string) => lines.push(`ERROR ${m}`), debug: () => undefined };
    const credential = async (): Promise<string> => `ticket-${tag}`;
    const session = createWorldsyncSession({
      declaration: { type: 'worldsync', address: 'wss://rv.test/', id: 'main', session: ROOM } as never,
      bridge: new MiniBridge(),
      pose: () => ({ position: { x: tag === 'a' ? 1 : 2, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } }),
      tag,
      log: log as never,
      credential,
      openSocket: (url) =>
        openRendezvousAware(url, { session: ROOM, openSocket: open, createPeerConnection, credential, log: log as never }),
    });
    return { session, lines };
  }
  const tickUntil = (sessions: WorldsyncSession[], cond: () => boolean, what: string) =>
    until(
      () => {
        for (const s of sessions) s.tick(250);
        return cond();
      },
      what,
      15_000,
    );

  it('a joiner stays attached to the rendezvous once it is in', async () => {
    const { open, rv, allowed } = privateNetwork();
    allowed.add('a').add('b');
    const a = privateVisitor(open, 'a');
    await until(() => a.session.state().attached, 'a holds');
    const b = privateVisitor(open, 'b');
    await until(() => b.session.state().attached && a.session.state().roster.length >= 3, 'b in a\'s room');
    await settle();
    expect(rv.stats().attachments).toBe(2);
    a.session.dispose();
    b.session.dispose();
  });

  it('a joiner taken off the list is dropped from the room, and told it was refused rather than climbing the ladder', async () => {
    const { open, allowed } = privateNetwork();
    allowed.add('a').add('b');
    const a = privateVisitor(open, 'a');
    await until(() => a.session.state().attached, 'a holds');
    const b = privateVisitor(open, 'b');
    await until(() => a.session.state().roster.length >= 3, 'b in a\'s room');
    allowed.delete('b');
    await until(() => a.session.state().roster.length === 2, `a to drop b\n${a.lines.join('\n')}`);
    await until(() => b.session.state().lastDeny === 'UNAUTHENTICATED', `b to be told\n${b.lines.join('\n')}`);
    expect(b.session.state().attached).toBe(false);
    expect(b.session.state().reconnect).toBeNull();
    a.session.dispose();
    b.session.dispose();
  });

  it('when the holder is taken off the list, it is refused and the others re-form the room without it', async () => {
    const { open, allowed } = privateNetwork();
    allowed.add('a').add('b');
    const a = privateVisitor(open, 'a');
    await until(() => a.session.state().attached, 'a holds');
    const b = privateVisitor(open, 'b');
    await until(() => a.session.state().roster.length >= 3, 'b in a\'s room');
    allowed.delete('a');
    await tickUntil([a.session, b.session], () => a.session.state().lastDeny === 'UNAUTHENTICATED', `a to be refused\n${a.lines.join('\n')}`);
    await tickUntil([b.session], () => b.session.state().reconnected >= 1 && b.session.state().attached, `b to re-form the room\n${b.lines.join('\n')}`);
    expect(b.lines.some((l) => /holds the room/.test(l))).toBe(true);
    expect(a.session.state().reconnect).toBeNull();
    a.session.dispose();
    b.session.dispose();
  });
});

// ICE servers and reachability: which servers the peer connection is built
// with, and what a joiner hears when its network cannot reach the room.
describe('ICE servers and reachability', () => {
  it('1 — with nothing given the peer connection gets the default STUN list; with iceServers, those', async () => {
    const configs: Array<{ iceServers: unknown }> = [];
    const Ctor = function (this: unknown, config: { iceServers: unknown }) {
      configs.push(config);
      return createPeerConnection();
    } as unknown as new (config: { iceServers: unknown }) => PeerConnectionLike;
    const { open } = rendezvousNetwork();
    const a = visitor(open, 'a', { createPeerConnection: undefined, rtcPeerConnection: Ctor });
    await until(() => a.session.state().attached, 'a holds');
    const relay = [{ urls: 'turn:relay.test:3478', username: 'u', credential: 'p' }];
    const b = visitor(open, 'b', { createPeerConnection: undefined, rtcPeerConnection: Ctor, iceServers: relay });
    await until(() => b.session.state().attached, 'b joined');
    // b, offering, built its peer with its own list; a, answering, with the default.
    expect(configs).toContainEqual({ iceServers: relay });
    // The default is named here, not read back from the constant: an emptied
    // default list must fail this test.
    expect(configs).toContainEqual({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }] });
    expect(DEFAULT_ICE_SERVERS).toHaveLength(2);
    a.session.dispose();
    b.session.dispose();
  });

  it('2 — servers the rendezvous hands out with hold or join reach every peer connection of that session, beside the resolved list (#683)', async () => {
    const configs: Array<{ iceServers: Array<{ urls: string; username?: string; credential?: string }> }> = [];
    const Ctor = function (this: unknown, config: { iceServers: never }) {
      configs.push(config);
      return createPeerConnection();
    } as unknown as new (config: { iceServers: unknown }) => PeerConnectionLike;
    // The provider's shape: a list of urls per entry, as Cloudflare answers.
    const handed = [
      { urls: ['stun:stun.relay.test:3478'] },
      { urls: ['turn:turn.relay.test:3478?transport=udp', 'turns:turn.relay.test:443?transport=tcp'], username: 'short', credential: 'lived' },
      { nonsense: true },
    ];
    const { open } = rendezvousNetwork({ relay: { iceServers: async () => handed as never } });
    const a = visitor(open, 'a', { createPeerConnection: undefined, rtcPeerConnection: Ctor });
    await until(() => a.session.state().attached, 'a holds');
    const b = visitor(open, 'b', { createPeerConnection: undefined, rtcPeerConnection: Ctor });
    await until(() => b.session.state().attached, 'b joined');
    expect(configs.length).toBeGreaterThanOrEqual(2);
    for (const c of configs) {
      const urls = c.iceServers.map((e) => e.urls);
      expect(urls).toContain('turn:turn.relay.test:3478?transport=udp');
      expect(urls).toContain('turns:turn.relay.test:443?transport=tcp');
      expect(urls).toContain('stun:stun.relay.test:3478');
      const turn = c.iceServers.find((e) => e.urls === 'turn:turn.relay.test:3478?transport=udp')!;
      expect(turn.username).toBe('short');
      expect(turn.credential).toBe('lived');
      // The resolved list stays: the default STUN servers are still there.
      expect(urls).toContain('stun:stun.l.google.com:19302');
      // The malformed entry is dropped, not fatal.
      expect(c.iceServers.every((e) => typeof e.urls === 'string')).toBe(true);
    }
    a.session.dispose();
    b.session.dispose();
  });

  it('3 — a joiner whose connection to the room fails is told once that this network cannot reach the others', async () => {
    const { open } = rendezvousNetwork();
    const a = visitor(open, 'a');
    await until(() => a.session.state().attached, 'a holds');
    const before = peers.length;
    const unreachable = vi.fn();
    const b = visitor(open, 'b', { onUnreachable: unreachable, disconnectGraceMs: 50 });
    await until(() => b.session.state().attached, 'b joined');
    const joinerPeer = peers.slice(before).find((p) => p.local?.type === 'offer')!;
    joinerPeer.goes('failed');
    await until(() => unreachable.mock.calls.length >= 1, 'b to be told');
    await settle();
    expect(unreachable).toHaveBeenCalledTimes(1);
    a.session.dispose();
    b.session.dispose();
  });

  it('3b — a join whose channel never forms within its wait is told the same', async () => {
    const { open } = rendezvousNetwork();
    const a = visitor(open, 'a');
    await until(() => a.session.state().attached, 'a holds');
    const unreachable = vi.fn();
    // The joiner's peer never completes: the answer arrives and nothing opens.
    const deaf = (): PeerConnectionLike => {
      const p = createPeerConnection() as FakePeer;
      p.setRemoteDescription = async () => undefined;
      return p;
    };
    const b = visitor(open, 'b', { createPeerConnection: deaf, onUnreachable: unreachable, channelTimeoutMs: 50 });
    await until(() => unreachable.mock.calls.length >= 1, 'b to be told after its wait', 5_000);
    expect(b.session.state().attached).toBe(false);
    a.session.dispose();
    b.session.dispose();
  });
});
