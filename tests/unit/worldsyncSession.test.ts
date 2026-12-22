// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The shell's worldsync session: a declared room, joined, and
 * the other people in it drawn.
 *
 * The transport is a native WebSocket the shell opens; the protocol is the
 * engine's own `createClient`; the avatars are the SAME remote-avatar mirror
 * factory the legacy VOS path uses (`NetEntityBridge`: createMirror /
 * moveMirror / rotateMirror / deleteMirror, with its local-vs-mirror
 * isolation). This file pins what sits between those three: when a mirror
 * appears, when it moves, when it goes, when our own pose is sent, and what
 * happens on the ways a session ends.
 *
 * Driven with a FAKE socket and a FAKE bridge, and with REAL frames built by
 * the engine's codec — the same bytes an instance host would send.
 */
import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, encodeFrame, decodeFrame, type MessageType } from '@fivesqd/worldsync';
import { CARRY_MS, createWorldsyncSession, mirrorIdFor, networkPose, type WebSocketLike } from '../../src/net/worldsyncSession';
import { avatarColor } from '../../src/net/visitorIdentity';
import type { NetEntityBridge, NetMirrorSpec, NetQuat, NetVec3 } from '../../src/net/mirrorBridge';
import { createClientHints, type ClientHints } from '../../src/hints/clientHints';

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

type Listener = (event: { data?: unknown; code?: number }) => void;

class FakeSocket implements WebSocketLike {
  readonly sent: string[] = [];
  closed = false;
  private readonly listeners = new Map<string, Listener[]>();
  addEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  send(text: string): void {
    if (this.closed) throw new Error('send on a closed socket');
    this.sent.push(text);
  }
  close(): void {
    this.closed = true;
    this.emit('close', { code: 1000 });
  }
  // --- the far end ---
  open(): void {
    this.emit('open', {});
  }
  receive(text: string): void {
    this.emit('message', { data: text });
  }
  drop(): void {
    this.closed = true;
    this.emit('close', { code: 1006 });
  }
  private emit(type: string, event: { data?: unknown; code?: number }): void {
    for (const l of this.listeners.get(type) ?? []) l(event);
  }
  types(): MessageType[] {
    return this.sent.map((t) => {
      const r = decodeFrame(t);
      if (!r.ok) throw new Error(`the shell sent a frame the codec refuses: ${r.code}`);
      return r.envelope.type;
    });
  }
}

class FakeBridge implements NetEntityBridge {
  readonly created: NetMirrorSpec[] = [];
  readonly moves: Array<{ id: string; position: NetVec3 }> = [];
  readonly rotates: Array<{ id: string; rotation: NetQuat }> = [];
  readonly deleted: string[] = [];
  readonly clips: Array<{ id: string; clip: string }> = [];
  /** Every request to play a clip, played or refused. */
  asked = 0;
  /** While true, the avatar is still loading: it has no clips to play yet. */
  loading = false;
  /** While true, a new figure is created but not in the world yet: its avatar is still on its way. */
  slow = false;
  private readonly live = new Set<string>();
  private readonly arriving = new Set<string>();
  /** Every figure still on its way arrives. */
  arrive(): void {
    this.arriving.clear();
  }
  describe(): null {
    return null;
  }
  readTransform(): null {
    return null;
  }
  createMirror(spec: NetMirrorSpec): boolean {
    if (this.live.has(spec.id)) return false;
    this.live.add(spec.id);
    if (this.slow) this.arriving.add(spec.id);
    this.created.push(spec);
    return true;
  }
  moveMirror(id: string, position: NetVec3): boolean {
    if (!this.live.has(id)) return false;
    this.moves.push({ id, position });
    return true;
  }
  rotateMirror(id: string, rotation: NetQuat): boolean {
    if (!this.live.has(id)) return false;
    this.rotates.push({ id, rotation });
    return true;
  }
  deleteMirror(id: string): boolean {
    if (!this.live.delete(id)) return false;
    this.deleted.push(id);
    return true;
  }
  entityExists(id: string): boolean {
    return this.live.has(id) && !this.arriving.has(id);
  }
  animateMirror(id: string, clip: string): boolean {
    this.asked += 1;
    if (!this.live.has(id) || this.loading) return false;
    this.clips.push({ id, clip });
    return true;
  }
  ids(): string[] {
    return [...this.live];
  }
  lastMove(id: string): NetVec3 | undefined {
    return [...this.moves].reverse().find((m) => m.id === id)?.position;
  }
}

const wire = (type: MessageType, body: Record<string, unknown>): string =>
  encodeFrame({ v: PROTOCOL_VERSION, type, body });

const entry = (member: number, tag?: string) =>
  tag === undefined
    ? { member, gen: 0, tiebreak: `t${member}`, principal: 'public', individuates: false }
    : { member, gen: 0, tiebreak: `t${member}`, principal: 'public', individuates: false, tag };

const welcome = (member: number, roster: ReturnType<typeof entry>[]): string =>
  wire('session/welcome', {
    session: 'lobby',
    member,
    gen: 0,
    tiebreak: `t${member}`,
    epoch: 0,
    world_seq: 0,
    channels: ['ops'],
    roster,
    snapshot_from: 'http://127.0.0.1:4173/fixtures/w.veml',
    resume: 'tok',
  });

const pose = (x: number) => ({ position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } });

function harness(over: { bridge?: NetEntityBridge | undefined; tickMs?: number; openFails?: () => boolean; say?: (kind: string, fields: Record<string, string>) => void; hints?: ClientHints; ownAvatarUrl?: string; avatarFits?: (url: string) => Promise<boolean>; avatarAllowed?: (url: string) => boolean; credential?: () => Promise<string | null> } = {}) {
  // Every connection is a NEW socket, as it is in a browser: `sockets[0]` is
  // the first, and a reconnect appends. `socket` is the first, for the
  // tests that never reconnect.
  const sockets: FakeSocket[] = [];
  const bridge = 'bridge' in over ? over.bridge : new FakeBridge();
  let own = pose(1);
  const log = { info() {}, warn() {}, error() {}, debug() {} };
  const session = createWorldsyncSession({
    declaration: { type: 'worldsync', address: 'ws://127.0.0.1:1/', id: 'main', session: 'lobby' },
    ...(bridge === undefined ? {} : { bridge }),
    pose: () => own,
    openSocket: () => {
      if (over.openFails?.()) throw new Error('SecurityError: the browser refused');
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
    tag: 'Alice',
    avatarUrl: 'http://viewer.test/avatars/default.glb',
    log,
    tickMs: over.tickMs ?? 100,
    ...(over.say === undefined ? {} : { say: over.say }),
    ...(over.hints === undefined ? {} : { hints: over.hints }),
    ...(over.ownAvatarUrl === undefined ? {} : { ownAvatarUrl: over.ownAvatarUrl }),
    ...(over.avatarFits === undefined ? {} : { avatarFits: over.avatarFits }),
    ...(over.avatarAllowed === undefined ? {} : { avatarAllowed: over.avatarAllowed }),
    ...(over.credential === undefined ? {} : { credential: over.credential }),
  });
  return { socket: sockets[0]!, sockets, bridge: bridge as FakeBridge | undefined, session, setPose: (p: typeof own) => (own = p) };
}

// ---------------------------------------------------------------------------

describe('attaching', () => {
  it('opens the declared address and says hello on open, with the tag', () => {
    const { socket, session } = harness();
    expect(socket.sent).toEqual([]);
    socket.open();
    expect(socket.types()).toEqual(['session/hello']);
    const hello = decodeFrame(socket.sent[0]!);
    expect(hello.ok && hello.envelope.body).toMatchObject({ credential: 'public', tag: 'Alice' });
    expect(session.state()).toMatchObject({ attached: false, member: null, address: 'ws://127.0.0.1:1/', session: 'lobby' });
  });

  it('a welcome seats us; the roster is known; nobody is drawn yet', () => {
    const { socket, bridge, session } = harness();
    socket.open();
    socket.receive(welcome(2, [entry(0), entry(1, 'Bob'), entry(2, 'Alice')]));
    expect(session.state()).toMatchObject({ attached: true, member: 2, roster: [0, 1, 2] });
    // Member 0 is the authority and never moves. Member 1 has not moved yet.
    // Drawing a roster entry would draw the server. Nobody is drawn until
    // they are somewhere.
    expect(bridge!.created).toEqual([]);
  });

  it('a deny leaves the world walkable and the session detached, with the reason kept', () => {
    const { socket, session } = harness();
    socket.open();
    socket.receive(wire('session/deny', { code: 'SESSION_FULL' }));
    expect(session.state()).toMatchObject({ attached: false, member: null, lastDeny: 'SESSION_FULL' });
  });
});

describe('the others are drawn where they are (§10.7)', () => {
  it("the first transform from a member creates that member's mirror at that pose, as the default avatar, labelled", () => {
    const { socket, bridge } = harness();
    socket.open();
    socket.receive(welcome(2, [entry(0), entry(1, 'Bob'), entry(2)]));
    socket.receive(wire('state/transform', { member: 1, position: { x: 5, y: 0, z: 1 }, orientation: { x: 0, y: 0.7, z: 0, w: 0.7 } }));
    expect(bridge!.created).toEqual([
      {
        type: 'character',
        id: mirrorIdFor(1),
        tag: 'Bob',
        position: { x: 5, y: 0, z: 1 },
        rotation: { x: 0, y: 0.7, z: 0, w: 0.7 },
        url: 'http://viewer.test/avatars/default.glb',
        label: 'Bob',
        // The avatar colour comes from the name.
        tint: avatarColor('Bob'),
      },
    ]);
  });

  it('later transforms set a target; ticks walk the mirror toward it, never snap (10 Hz in, 60 Hz out)', () => {
    const { socket, bridge, session } = harness();
    socket.open();
    socket.receive(welcome(2, [entry(0), entry(1, 'Bob'), entry(2)]));
    socket.receive(wire('state/transform', { member: 1, position: { x: 0, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } }));
    socket.receive(wire('state/transform', { member: 1, position: { x: 10, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } }));
    // Receipt alone moves nothing.
    expect(bridge!.moves).toEqual([]);
    session.tick(16);
    const first = bridge!.lastMove(mirrorIdFor(1))!;
    expect(first.x).toBeGreaterThan(0);
    expect(first.x).toBeLessThan(10);
    // Keep ticking: it converges on the target, and the state reports the
    // TARGET (where the peer is), not the interpolated position.
    for (let i = 0; i < 60; i += 1) session.tick(16);
    expect(bridge!.lastMove(mirrorIdFor(1))!.x).toBeCloseTo(10, 1);
    expect(session.state().peers).toEqual([{ member: 1, mirror: mirrorIdFor(1), position: { x: 10, y: 0, z: 0 }, yaw: 0 }]);
  });

  it('a moving peer walks; one that has stopped idles', () => {
    const { socket, bridge, session } = harness();
    socket.open();
    socket.receive(welcome(2, [entry(0), entry(1, 'Bob'), entry(2)]));
    socket.receive(wire('state/transform', { member: 1, position: { x: 0, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } }));
    session.tick(16);
    // Standing still after the first pose: idle, said once.
    expect(bridge!.clips).toEqual([{ id: mirrorIdFor(1), clip: 'idle' }]);
    socket.receive(wire('state/transform', { member: 1, position: { x: 1, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } }));
    session.tick(16);
    expect(bridge!.clips.at(-1)).toEqual({ id: mirrorIdFor(1), clip: 'walk' });
    // Still walking toward it: no repeated 'walk' calls every frame.
    session.tick(16);
    session.tick(16);
    expect(bridge!.clips.filter((c) => c.clip === 'walk')).toHaveLength(1);
    // No new pose for long enough: back to idle.
    for (let i = 0; i < 40; i += 1) session.tick(16);
    expect(bridge!.clips.at(-1)).toEqual({ id: mirrorIdFor(1), clip: 'idle' });
  });

  it('a peer standing still idles once its avatar has loaded, though idle was first wanted while it loaded', () => {
    const bridge = new FakeBridge();
    const { socket, session } = harness({ bridge });
    socket.open();
    socket.receive(welcome(2, [entry(0), entry(1, 'Bob'), entry(2)]));
    bridge.loading = true;
    socket.receive(wire('state/transform', { member: 1, position: { x: 0, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } }));
    session.tick(16);
    // An avatar whose rest pose is not a standing pose would stay in it.
    expect(bridge.clips).toEqual([]);
    bridge.loading = false;
    // Asked again within a quarter second of the refusal.
    for (let i = 0; i < 16; i += 1) session.tick(16);
    expect(bridge.clips).toEqual([{ id: mirrorIdFor(1), clip: 'idle' }]);
    session.tick(16);
    expect(bridge.clips).toHaveLength(1);
  });

  it('asks a mirror that cannot play the clip again now and then, not on every frame', () => {
    const bridge = new FakeBridge();
    const { socket, session } = harness({ bridge });
    socket.open();
    socket.receive(welcome(2, [entry(0), entry(1, 'Bob'), entry(2)]));
    bridge.loading = true; // stands in for an avatar with no such clip, or one still loading
    socket.receive(wire('state/transform', { member: 1, position: { x: 0, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } }));
    for (let i = 0; i < 60; i += 1) session.tick(16); // about a second
    expect(bridge.asked).toBeGreaterThan(0);
    expect(bridge.asked).toBeLessThanOrEqual(5);
  });

  it('a member with no tag is labelled by number, and the mirror id is namespaced so it cannot collide with authored ids', () => {
    const { socket, bridge } = harness();
    socket.open();
    socket.receive(welcome(2, [entry(0), entry(1), entry(2)]));
    socket.receive(wire('state/transform', { member: 1, ...pose(0), orientation: pose(0).rotation }));
    expect(bridge!.created[0]).toMatchObject({ id: mirrorIdFor(1), tag: 'member 1', label: 'member 1' });
    expect(mirrorIdFor(1)).toMatch(/^worldsync:/);
  });

  it("our own echo never creates a mirror of ourselves", () => {
    const { socket, bridge } = harness();
    socket.open();
    socket.receive(welcome(2, [entry(0), entry(2)]));
    socket.receive(wire('state/transform', { member: 2, ...pose(0), orientation: pose(0).rotation }));
    expect(bridge!.created).toEqual([]);
  });

  it('a leave deletes the mirror; a leave for someone never drawn deletes nothing', () => {
    const { socket, bridge, session } = harness();
    socket.open();
    socket.receive(welcome(2, [entry(0), entry(1), entry(2), entry(3)]));
    socket.receive(wire('state/transform', { member: 1, ...pose(0), orientation: pose(0).rotation }));
    socket.receive(wire('presence/leave', { member: 1, gen: 0, reason: 'lost' }));
    expect(bridge!.deleted).toEqual([mirrorIdFor(1)]);
    socket.receive(wire('presence/leave', { member: 3, gen: 0, reason: 'bye' }));
    expect(bridge!.deleted).toEqual([mirrorIdFor(1)]);
    expect(session.state().roster).toEqual([0, 2]);
  });

  it('with no bridge (no scene to draw into) the session still attaches and tracks the roster', () => {
    const { socket, session } = harness({ bridge: undefined });
    socket.open();
    socket.receive(welcome(2, [entry(0), entry(1), entry(2)]));
    socket.receive(wire('state/transform', { member: 1, ...pose(0), orientation: pose(0).rotation }));
    expect(session.state()).toMatchObject({ attached: true, roster: [0, 1, 2], mirrors: [] });
  });
});

describe('our own pose goes out at the cadence, never before a welcome', () => {
  it('tick accumulates to the cadence, then sends one state/transform of the CURRENT pose', () => {
    const { socket, session, setPose } = harness({ tickMs: 100 });
    socket.open();
    session.tick(500);
    expect(socket.types()).toEqual(['session/hello']); // not attached: nothing
    socket.receive(welcome(2, [entry(0), entry(2)]));
    session.tick(40);
    expect(socket.types()).toEqual(['session/hello']);
    setPose(pose(9));
    session.tick(70); // 110 ms accumulated
    expect(socket.types()).toEqual(['session/hello', 'state/transform']);
    const frame = decodeFrame(socket.sent[1]!);
    expect(frame.ok && frame.envelope.body).toEqual({ position: { x: 9, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } });
    // One frame per cadence, not one per tick.
    session.tick(10);
    expect(socket.types()).toHaveLength(2);
  });

  it('a null pose (no controller yet) sends nothing and does not throw', () => {
    const socket = new FakeSocket();
    const session = createWorldsyncSession({
      declaration: { type: 'worldsync', address: 'ws://127.0.0.1:1/', id: 'main', session: 'lobby' },
      pose: () => null,
      openSocket: () => socket,
      log: { info() {}, warn() {}, error() {}, debug() {} },
      tickMs: 100,
    });
    socket.open();
    socket.receive(welcome(2, [entry(0), entry(2)]));
    session.tick(1_000);
    expect(socket.types()).toEqual(['session/hello']);
  });
});

describe('the ways a session ends', () => {
  it('dispose says bye, closes the socket, and deletes every mirror', () => {
    const { socket, bridge, session } = harness();
    socket.open();
    socket.receive(welcome(2, [entry(0), entry(1), entry(2)]));
    socket.receive(wire('state/transform', { member: 1, ...pose(0), orientation: pose(0).rotation }));
    session.dispose();
    expect(socket.types()).toEqual(['session/hello', 'session/bye']);
    expect(socket.closed).toBe(true);
    expect(bridge!.deleted).toEqual([mirrorIdFor(1)]);
    expect(session.state()).toMatchObject({ attached: false, mirrors: [] });
    // Idempotent: a second dispose neither throws nor sends.
    session.dispose();
    expect(socket.types()).toHaveLength(2);
  });

  it('a superseded bye from the authority detaches us and clears the mirrors; the socket is closed by us', () => {
    const { socket, bridge, session } = harness();
    socket.open();
    socket.receive(welcome(2, [entry(0), entry(1), entry(2)]));
    socket.receive(wire('state/transform', { member: 1, ...pose(0), orientation: pose(0).rotation }));
    socket.receive(wire('session/bye', { reason: 'superseded' }));
    expect(session.state()).toMatchObject({ attached: false });
    expect(bridge!.deleted).toEqual([mirrorIdFor(1)]);
    expect(socket.closed).toBe(true);
  });

  it('the transport dying is a defined state, not an error: detached, nothing thrown, and figures kept a while for the re-form (#277)', () => {
    const { socket, bridge, session } = harness();
    socket.open();
    socket.receive(welcome(2, [entry(0), entry(1), entry(2)]));
    socket.receive(wire('state/transform', { member: 1, ...pose(0), orientation: pose(0).rotation }));
    socket.drop();
    expect(session.state()).toMatchObject({ attached: false, member: null, mirrors: [] });
    expect(bridge!.deleted).toEqual([]);
    // And a tick afterwards sends nothing on the dead socket.
    session.tick(1_000);
    expect(socket.types()).toEqual(['session/hello']);
    // Nobody came back: the kept figure goes, and nothing is said of it from outside the room.
    session.tick(CARRY_MS);
    expect(bridge!.deleted).toEqual([mirrorIdFor(1)]);
  });

  it('an address the browser refuses to open (a throw from the socket factory) is a warning, not a load failure', () => {
    const log = { warnings: [] as string[], info() {}, warn(...a: unknown[]) { this.warnings.push(String(a[0])); }, error() {}, debug() {} };
    const session = createWorldsyncSession({
      declaration: { type: 'worldsync', address: 'wss://nowhere.invalid/', id: 'main', session: 'lobby' },
      pose: () => null,
      openSocket: () => {
        throw new Error('SecurityError: mixed content');
      },
      log,
    });
    expect(session.state()).toMatchObject({ attached: false });
    expect(log.warnings.some((w) => w.includes('wss://nowhere.invalid/'))).toBe(true);
    session.dispose();
  });
});

// ---------------------------------------------------------------------------
// A dropped socket heals. The engine's client already keeps the
// resume token and puts it in the next hello (§6); the authority restores
// the member at a new gen. This pins what the SHELL does around that: open
// a new socket after a drop, back off, fall back to a fresh join when the
// authority has restarted, and never retry a refusal.
// ---------------------------------------------------------------------------

const seated = (h: ReturnType<typeof harness>, member = 2): void => {
  h.socket.open();
  h.socket.receive(welcome(member, [entry(0), entry(1, 'Bob'), entry(member)]));
  h.socket.receive(wire('state/transform', { member: 1, ...pose(0), orientation: pose(0).rotation }));
};

// A private room admits only on a ticket from the world's page: each attach, the first and every reconnect, presents
// a fresh one, since a ticket lapses and a visitor taken off the list must not get back in on an old one.
describe('a room that takes a ticket', () => {
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const credentialOf = (s: FakeSocket): unknown => {
    const hello = decodeFrame(s.sent[0]!);
    return hello.ok ? hello.envelope.body['credential'] : undefined;
  };

  it('presents a fresh ticket in the hello of every attach', async () => {
    let n = 0;
    const h = harness({ credential: async () => `ticket-${(n += 1)}` });
    h.socket.open();
    await settle();
    expect(credentialOf(h.socket)).toBe('ticket-1');
    h.socket.receive(welcome(2, [entry(0), entry(2)]));
    h.socket.drop();
    h.session.tick(1_000);
    h.sockets[1]!.open();
    await settle();
    expect(credentialOf(h.sockets[1]!)).toBe('ticket-2');
  });

  it('with no ticket to be had, says nothing: the room would refuse it anyway', async () => {
    const h = harness({ credential: async () => null });
    h.socket.open();
    await settle();
    expect(h.socket.sent).toEqual([]);
  });

  it('without a ticket source, the hello is the public one, sent at once, as before', () => {
    const h = harness();
    h.socket.open();
    expect(credentialOf(h.socket)).toBe('public');
  });
});

describe('a dropped socket heals (#315)', () => {
  it('after a drop, a new socket is opened at 1 s and its hello carries the resume token; the welcome seats the SAME member', () => {
    const h = harness();
    seated(h);
    h.socket.drop();
    expect(h.session.state()).toMatchObject({ attached: false, member: null, reconnect: { attempt: 1, inMs: 1_000 } });
    h.session.tick(999);
    expect(h.sockets).toHaveLength(1);
    h.session.tick(1);
    expect(h.sockets).toHaveLength(2);
    const again = h.sockets[1]!;
    again.open();
    const hello = decodeFrame(again.sent[0]!);
    expect(hello.ok && hello.envelope.type).toBe('session/hello');
    expect(hello.ok && hello.envelope.body).toMatchObject({ resume: 'tok', tag: 'Alice' });
    again.receive(welcome(2, [entry(0), entry(1, 'Bob'), entry(2)]));
    expect(h.session.state()).toMatchObject({ attached: true, member: 2, reconnect: null, reconnected: 1 });
  });

  it('a figure kept through the drop gives way to the person drawn again from their next pose: one figure throughout, no ghost (#277)', () => {
    const h = harness();
    seated(h);
    expect(h.bridge!.ids()).toEqual([mirrorIdFor(1)]);
    h.socket.drop();
    expect(h.bridge!.ids()).toEqual([mirrorIdFor(1)]);
    h.session.tick(1_000);
    const again = h.sockets[1]!;
    again.open();
    // Back under another id, by the same name: the room was re-formed.
    again.receive(welcome(2, [entry(0), entry(3, 'Bob'), entry(2)]));
    expect(h.bridge!.ids()).toEqual([mirrorIdFor(1)]);
    again.receive(wire('state/transform', { member: 3, ...pose(4), orientation: pose(4).rotation }));
    // Both, for the moment until the next step: never neither.
    expect(h.bridge!.ids()).toEqual([mirrorIdFor(1), mirrorIdFor(3)]);
    h.session.tick(16);
    expect(h.bridge!.ids()).toEqual([mirrorIdFor(3)]);
    expect(h.bridge!.created).toHaveLength(2);
    // Nothing left to expire: no ghost later.
    h.session.tick(CARRY_MS * 2);
    expect(h.bridge!.ids()).toEqual([mirrorIdFor(3)]);
  });

  it('the kept figure stays until the new one is in the world: an avatar still loading leaves no gap, and no word (#277)', () => {
    const said: string[] = [];
    const h = harness({ say: (kind, fields) => said.push(`${kind}:${fields['name'] ?? ''}`) });
    seated(h);
    h.socket.drop();
    h.session.tick(1_000);
    const again = h.sockets[1]!;
    again.open();
    again.receive(welcome(2, [entry(0), entry(3, 'Bob'), entry(2)]));
    h.bridge!.slow = true;
    again.receive(wire('state/transform', { member: 3, ...pose(4), orientation: pose(4).rotation }));
    // Bob's new figure is asked for, and his kept one stays while it loads.
    expect(h.bridge!.created.map((c) => c.id)).toContain(mirrorIdFor(3));
    h.session.tick(100);
    expect(h.bridge!.entityExists(mirrorIdFor(1))).toBe(true);
    // It has arrived: the kept one goes at the next step.
    h.bridge!.arrive();
    h.session.tick(16);
    expect(h.bridge!.ids()).toEqual([mirrorIdFor(3)]);
    h.session.tick(CARRY_MS * 2);
    expect(h.bridge!.ids()).toEqual([mirrorIdFor(3)]);
    expect(said.filter((s) => s.startsWith('left'))).toEqual([]);
  });

  it('a kept figure whose replacement never arrives goes when the wait is over, without a word: the person is here', () => {
    const said: string[] = [];
    const h = harness({ say: (kind, fields) => said.push(`${kind}:${fields['name'] ?? ''}`) });
    seated(h);
    h.socket.drop();
    h.session.tick(1_000);
    const again = h.sockets[1]!;
    again.open();
    again.receive(welcome(2, [entry(0), entry(3, 'Bob'), entry(2)]));
    h.bridge!.slow = true;
    again.receive(wire('state/transform', { member: 3, ...pose(4), orientation: pose(4).rotation }));
    h.session.tick(CARRY_MS * 2);
    expect(h.bridge!.ids()).toEqual([mirrorIdFor(3)]);
    expect(said.filter((s) => s.startsWith('left'))).toEqual([]);
  });

  it('someone who does not come back after the re-form is taken away, and said to have left', () => {
    const said: string[] = [];
    const h = harness({ say: (kind, fields) => said.push(`${kind}:${fields['name'] ?? ''}`) });
    seated(h);
    h.socket.drop();
    h.session.tick(1_000);
    const again = h.sockets[1]!;
    again.open();
    again.receive(welcome(2, [entry(0), entry(2)]));
    expect(h.bridge!.ids()).toEqual([mirrorIdFor(1)]);
    h.session.tick(CARRY_MS);
    expect(h.bridge!.ids()).toEqual([]);
    expect(said.filter((s) => s.startsWith('left'))).toEqual(['left:Bob']);
  });

  it('backs off 1, 2, 4, 8, 16, 30, 30 s while the far end keeps dropping, and resets on a welcome', () => {
    const h = harness();
    seated(h);
    h.socket.drop();
    const gaps: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      const before = h.sockets.length;
      let waited = 0;
      while (h.sockets.length === before) {
        h.session.tick(100);
        waited += 100;
        if (waited > 60_000) throw new Error('never reconnected');
      }
      gaps.push(waited);
      h.sockets[h.sockets.length - 1]!.drop(); // refused at the door again
    }
    expect(gaps).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
    expect(h.session.state().reconnect).toMatchObject({ attempt: 8, inMs: 30_000 });
    // A welcome resets the ladder: the next drop waits 1 s again.
    h.session.tick(30_000);
    const back = h.sockets[h.sockets.length - 1]!;
    back.open();
    back.receive(welcome(2, [entry(0), entry(2)]));
    expect(h.session.state().reconnect).toBeNull();
    back.drop();
    expect(h.session.state().reconnect).toMatchObject({ attempt: 1, inMs: 1_000 });
  });

  it('the far end never opening is a drop too: the socket that closes before open is retried on the ladder', () => {
    const h = harness();
    seated(h);
    h.socket.drop();
    h.session.tick(1_000);
    h.sockets[1]!.drop(); // closed without ever opening (connection refused)
    expect(h.session.state().reconnect).toMatchObject({ attempt: 2, inMs: 2_000 });
  });

  it('a browser that refuses to open the socket on a retry keeps the ladder going, not a crash', () => {
    let refuse = false;
    const h = harness({ openFails: () => refuse });
    seated(h);
    h.socket.drop();
    refuse = true;
    h.session.tick(1_000);
    expect(h.sockets).toHaveLength(1);
    expect(h.session.state().reconnect).toMatchObject({ attempt: 2, inMs: 2_000 });
    refuse = false;
    h.session.tick(2_000);
    expect(h.sockets).toHaveLength(2);
  });

  it('before the re-welcome, ticks send nothing on the new socket but the hello', () => {
    const h = harness({ tickMs: 100 });
    seated(h);
    h.socket.drop();
    h.session.tick(1_000);
    const again = h.sockets[1]!;
    again.open();
    h.session.tick(500);
    expect(again.types()).toEqual(['session/hello']);
    again.receive(welcome(2, [entry(0), entry(2)]));
    h.session.tick(100);
    expect(again.types()).toEqual(['session/hello', 'state/transform']);
  });

  it('an authority that restarted refuses the token (RESUME_EXPIRED): a fresh hello goes out on the same socket and we come back as a NEW member', () => {
    const h = harness();
    seated(h);
    h.socket.drop();
    h.session.tick(1_000);
    const again = h.sockets[1]!;
    again.open();
    again.receive(wire('session/deny', { code: 'RESUME_EXPIRED' }));
    expect(again.types()).toEqual(['session/hello', 'session/hello']);
    const fresh = decodeFrame(again.sent[1]!);
    expect(fresh.ok && 'resume' in fresh.envelope.body).toBe(false);
    again.receive(welcome(7, [entry(0), entry(7)]));
    expect(h.session.state()).toMatchObject({ attached: true, member: 7, lastDeny: null, reconnected: 1 });
    expect(h.sockets).toHaveLength(2);
  });

  it('any other deny is final: the socket closing afterwards opens no new one, ever', () => {
    const h = harness();
    h.socket.open();
    h.socket.receive(wire('session/deny', { code: 'FORBIDDEN' }));
    h.socket.drop();
    expect(h.session.state().reconnect).toBeNull();
    h.session.tick(120_000);
    expect(h.sockets).toHaveLength(1);
  });

  it('a superseded bye is final too', () => {
    const h = harness();
    seated(h);
    h.socket.receive(wire('session/bye', { reason: 'superseded' }));
    h.session.tick(120_000);
    expect(h.sockets).toHaveLength(1);
    expect(h.session.state().reconnect).toBeNull();
  });

  it('dispose during the backoff cancels it, and a deliberate close never reconnects', () => {
    const h = harness();
    seated(h);
    h.socket.drop();
    h.session.dispose();
    h.session.tick(120_000);
    expect(h.sockets).toHaveLength(1);
    expect(h.session.state().reconnect).toBeNull();
    const h2 = harness();
    seated(h2);
    h2.session.dispose();
    h2.session.tick(120_000);
    expect(h2.sockets).toHaveLength(1);
  });

  it('dropTransport() is a drop from our side without a bye — the e2e seam for a real reconnect', () => {
    const h = harness();
    seated(h);
    expect(h.session.dropTransport()).toBe(true);
    expect(h.socket.closed).toBe(true);
    expect(h.socket.types()).toEqual(['session/hello']);
    expect(h.session.state()).toMatchObject({ attached: false, reconnect: { attempt: 1, inMs: 1_000 } });
    // Nothing to drop is false, not a throw.
    expect(h.session.dropTransport()).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// What the session SAYS, and the line it can send. The session does
// not render; it hands (kind, fields) to whoever asked, and the Messages
// stream turns them into words through the settings' templates.
// ---------------------------------------------------------------------------

describe('what the session says (#319)', () => {
  const said = () => {
    const out: Array<[string, Record<string, string>]> = [];
    const h = harness({ say: (kind, fields) => out.push([kind, fields]) });
    return { ...h, out };
  };

  it('a join is said with the name, a leave with the name, a chat with name and text', () => {
    const h = said();
    h.socket.open();
    h.socket.receive(welcome(2, [entry(0), entry(2, 'Alice')]));
    h.socket.receive(wire('presence/join', { ...entry(3, 'Bob'), gen: 0 }));
    h.socket.receive(wire('presence/chat', { member: 3, text: 'hello' }));
    h.socket.receive(wire('presence/leave', { member: 3, gen: 0, reason: 'bye' }));
    expect(h.out).toEqual([
      ['joined', { name: 'Bob' }],
      ['chat', { name: 'Bob', text: 'hello' }],
      ['left', { name: 'Bob' }],
    ]);
  });

  it('a member with no tag is named by number; the authority (0) and our own self are never announced', () => {
    const h = said();
    h.socket.open();
    h.socket.receive(welcome(2, [entry(0), entry(2, 'Alice')]));
    h.socket.receive(wire('presence/join', { ...entry(0), gen: 1 })); // the authority
    h.socket.receive(wire('presence/join', { ...entry(2, 'Alice'), gen: 1 })); // ourselves (the service echoes it)
    h.socket.receive(wire('presence/join', { ...entry(5), gen: 0 })); // a stranger, no tag
    h.socket.receive(wire('presence/leave', { member: 2, gen: 1, reason: 'gone' })); // our own leave, never said
    expect(h.out).toEqual([['joined', { name: 'member 5' }]]);
  });

  it('our own chat comes back stamped and is said with our name, once', () => {
    const h = said();
    h.socket.open();
    h.socket.receive(welcome(2, [entry(0), entry(2, 'Alice')]));
    expect(h.session.chat('hi all')).toBe(true);
    expect(h.socket.types()).toEqual(['session/hello', 'presence/chat']);
    const sentFrame = decodeFrame(h.socket.sent[1]!);
    expect(sentFrame.ok && sentFrame.envelope.body).toEqual({ text: 'hi all' });
    h.socket.receive(wire('presence/chat', { member: 2, text: 'hi all' }));
    expect(h.out).toEqual([['chat', { name: 'Alice', text: 'hi all' }]]);
  });

  it('chat before a welcome, after a drop, or with nothing to say is refused, not sent', () => {
    const h = said();
    expect(h.session.chat('early')).toBe(false);
    h.socket.open();
    expect(h.session.chat('still early')).toBe(false);
    h.socket.receive(welcome(2, [entry(0), entry(2)]));
    expect(h.session.chat('   ')).toBe(false);
    h.socket.drop();
    expect(h.session.chat('nobody')).toBe(false);
    expect(h.socket.types()).toEqual(['session/hello']);
  });

  it('the connection story is said: reconnecting with the attempt, back, refused with the code, ended with the reason', () => {
    const h = said();
    seated(h);
    h.socket.drop();
    h.session.tick(1_000);
    h.sockets[1]!.open();
    h.sockets[1]!.receive(welcome(2, [entry(0), entry(1, 'Bob'), entry(2)]));
    h.sockets[1]!.receive(wire('session/bye', { reason: 'superseded' }));
    const h2 = said();
    h2.socket.open();
    expect(h.out.map(([k]) => k)).toEqual(['reconnecting', 'back', 'ended']);
    expect(h.out[0]![1]).toEqual({ attempt: '1' });
    expect(h.out[2]![1]).toEqual({ reason: 'superseded' });
    h2.socket.receive(wire('session/deny', { code: 'FORBIDDEN' }));
    expect(h2.out).toEqual([['refused', { code: 'FORBIDDEN' }]]);
  });

  it('a room that is full says so once in plain words, and the visitor is let in when there is room', () => {
    const h = said();
    h.socket.open();
    h.socket.receive(wire('session/deny', { code: 'SESSION_FULL' }));
    // Not a refusal with a code, and not a lost connection: the place is full, and they walk it on their own.
    expect(h.out).toEqual([['full', {}]]);
    // It asks again every half minute, saying nothing while it waits.
    expect(h.session.state().reconnect).toEqual({ attempt: 1, inMs: 30_000 });
    h.session.tick(29_000);
    expect(h.sockets).toHaveLength(1);
    h.session.tick(1_000);
    expect(h.sockets).toHaveLength(2);
    h.sockets[1]!.open();
    h.sockets[1]!.receive(wire('session/deny', { code: 'SESSION_FULL' }));
    expect(h.out).toEqual([['full', {}]]);
    h.session.tick(30_000);
    h.sockets[2]!.open();
    h.sockets[2]!.receive(welcome(2, [entry(0), entry(1, 'Bob'), entry(2)]));
    expect(h.out.map(([k]) => k)).toEqual(['full', 'room']);
    expect(h.session.state().attached).toBe(true);
    expect(h.session.state().reconnect).toBeNull();
  });

  it('who is here: the members by name with the viewer marked, without the authority, kept current', () => {
    const h = said();
    h.socket.open();
    h.socket.receive(welcome(2, [entry(0), entry(1, 'Bob'), entry(2, 'Alice')]));
    expect(h.session.state().members).toEqual([
      { member: 1, name: 'Bob', self: false },
      { member: 2, name: 'Alice', self: true },
    ]);
    h.socket.receive(wire('presence/leave', { member: 1, gen: 0, reason: 'bye' }));
    expect(h.session.state().members).toEqual([{ member: 2, name: 'Alice', self: true }]);
    h.socket.drop();
    expect(h.session.state().members).toEqual([]);
  });
});

// The world says how people are drawn (profiles/client-hints.md,
// hints:people): the avatar, labels, their height, and the tint. A script's
// ClientHints.Set redraws the people already in the room.
describe("people follow the world's client hints (#425 test 12)", () => {
  const draw = (hints: ClientHints) => {
    const h = harness({ hints });
    h.socket.open();
    h.socket.receive(welcome(2, [entry(0), entry(1, 'Bob'), entry(2)]));
    h.socket.receive(wire('state/transform', { member: 1, ...pose(0), orientation: pose(0).rotation }));
    return h;
  };

  it('no hints: the default avatar, a label and a tint, as before', () => {
    const { bridge } = draw(createClientHints());
    expect(bridge!.created[0]).toMatchObject({ url: 'http://viewer.test/avatars/default.glb', label: 'Bob', tint: avatarColor('Bob') });
    expect(bridge!.created[0]!.labelHeight).toBeUndefined();
  });

  it("the world's avatar, labels hidden, tint off, and the default kept as the fallback", () => {
    const hints = createClientHints({
      world: { 'people.avatar': 'guide.glb', 'people.labels': 'hide', 'people.tint': 'none' },
      baseUrl: 'https://w.example/a/index.veml',
    });
    const { bridge } = draw(hints);
    const spec = bridge!.created[0]!;
    expect(spec.url).toBe('https://w.example/a/guide.glb');
    expect(spec.fallbackUrl).toBe('http://viewer.test/avatars/default.glb');
    expect(spec.label).toBeUndefined();
    expect(spec.tint).toBeUndefined();
  });

  it('a label height the world set travels with the label', () => {
    const { bridge } = draw(createClientHints({ world: { 'people.label-height': '2.5' } }));
    expect(bridge!.created[0]).toMatchObject({ label: 'Bob', labelHeight: 2.5 });
  });

  it('a script changing a people hint redraws the people already here', () => {
    const hints = createClientHints();
    const { bridge } = draw(hints);
    expect(bridge!.created).toHaveLength(1);
    hints.set('people.labels', 'hide');
    expect(bridge!.deleted).toEqual([mirrorIdFor(1)]);
    expect(bridge!.created).toHaveLength(2);
    expect(bridge!.created[1]!.id).toBe(mirrorIdFor(1));
    expect(bridge!.created[1]!.label).toBeUndefined();
  });

  it('a change to a hint that is not about people redraws nothing', () => {
    const hints = createClientHints();
    const { bridge } = draw(hints);
    hints.set('chat.panel', 'hide');
    expect(bridge!.deleted).toEqual([]);
  });
});

// A person may bring their own avatar (client-hints `hints:people`
// own-avatars; WorldSync roster `avatar`). The shell presents its visitor's
// in the hello, and draws each member in theirs unless the world says hide.
describe('people in their own avatars', () => {
  const MINE = 'https://files.example.test/avatars/mine.glb';
  const BOBS = 'https://files.example.test/avatars/bob.glb';
  const withAvatar = (member: number, tag: string, avatar: string) => ({ ...entry(member, tag), avatar });
  const draw = (hints?: ClientHints, bob: ReturnType<typeof entry> = withAvatar(1, 'Bob', BOBS)) => {
    const h = harness(hints === undefined ? {} : { hints });
    h.socket.open();
    h.socket.receive(welcome(2, [entry(0), bob, entry(2)]));
    h.socket.receive(wire('state/transform', { member: 1, ...pose(0), orientation: pose(0).rotation }));
    return h;
  };

  it('the hello presents the visitor’s own avatar, and no key when there is none', () => {
    const mine = harness({ ownAvatarUrl: MINE });
    mine.socket.open();
    const hello = decodeFrame(mine.socket.sent[0]!);
    expect(hello.ok && hello.envelope.body['avatar']).toBe(MINE);
    const none = harness();
    none.socket.open();
    const plain = decodeFrame(none.socket.sent[0]!);
    expect(plain.ok && 'avatar' in plain.envelope.body).toBe(false);
  });

  it('a member who brings an avatar is drawn in it, untinted, with the shell’s default as the fallback', () => {
    const spec = draw()!.bridge!.created[0]!;
    expect(spec.url).toBe(BOBS);
    expect(spec.fallbackUrl).toBe('http://viewer.test/avatars/default.glb');
    expect(spec.tint).toBeUndefined();
    expect(spec.label).toBe('Bob');
  });

  it('falls back to the world’s avatar when the world has one', () => {
    const hints = createClientHints({ world: { 'people.avatar': 'guide.glb' }, baseUrl: 'https://w.example/a/index.veml' });
    const spec = draw(hints).bridge!.created[0]!;
    expect(spec.url).toBe(BOBS);
    expect(spec.fallbackUrl).toBe('https://w.example/a/guide.glb');
  });

  it('own-avatars="hide": everyone in the world’s avatar, tinted as usual', () => {
    const hints = createClientHints({ world: { 'people.avatar': 'guide.glb', 'people.own-avatars': 'hide' }, baseUrl: 'https://w.example/a/index.veml' });
    const spec = draw(hints).bridge!.created[0]!;
    expect(spec.url).toBe('https://w.example/a/guide.glb');
    expect(spec.tint).toEqual(avatarColor('Bob'));
  });

  it('a member without one is drawn as before', () => {
    const spec = draw(undefined, entry(1, 'Bob')).bridge!.created[0]!;
    expect(spec).toMatchObject({ url: 'http://viewer.test/avatars/default.glb', tint: avatarColor('Bob') });
  });

  it('presenting ourselves again sends the new name and avatar, and a later hello carries them; before a welcome, nothing is sent', () => {
    const h = harness();
    expect(h.session.present('Dylan', MINE)).toBe(false);
    h.socket.open();
    h.socket.receive(welcome(2, [entry(0), entry(2, 'Alice')]));
    expect(h.session.present('Dylan', MINE)).toBe(true);
    const sent = decodeFrame(h.socket.sent.at(-1)!);
    expect(sent.ok && sent.envelope).toMatchObject({ type: 'presence/present', body: { tag: 'Dylan', avatar: MINE } });
    // The room's echo names us by the new name.
    h.socket.receive(wire('presence/present', { member: 2, tag: 'Dylan', avatar: MINE }));
    expect(h.session.state().members).toEqual([{ member: 2, name: 'Dylan', self: true }]);
    h.socket.drop();
    h.session.tick(1_000);
    h.sockets[1]!.open();
    const hello = decodeFrame(h.sockets[1]!.sent[0]!);
    expect(hello.ok && hello.envelope.body).toMatchObject({ tag: 'Dylan', avatar: MINE });
  });

  it('someone else presenting themselves again is redrawn in their new avatar, labelled with their new name', () => {
    const h = draw(undefined, entry(1, 'Anonymous Kangaroo'));
    expect(h.bridge!.created[0]!).toMatchObject({ label: 'Anonymous Kangaroo', url: 'http://viewer.test/avatars/default.glb' });
    h.socket.receive(wire('presence/present', { member: 1, tag: 'Bob', avatar: BOBS }));
    expect(h.bridge!.deleted).toEqual([h.bridge!.created[0]!.id]);
    h.socket.receive(wire('state/transform', { member: 1, ...pose(1), orientation: pose(1).rotation }));
    expect(h.bridge!.created[1]!).toMatchObject({ label: 'Bob', url: BOBS });
  });

  it('a member who joins later is drawn in theirs too', () => {
    const h = harness();
    h.socket.open();
    h.socket.receive(welcome(2, [entry(0), entry(2)]));
    h.socket.receive(wire('presence/join', withAvatar(3, 'Cy', BOBS)));
    h.socket.receive(wire('state/transform', { member: 3, ...pose(0), orientation: pose(0).rotation }));
    expect(h.bridge!.created[0]!.url).toBe(BOBS);
  });

  it('an avatar at an address the shell refuses is never asked for: the person is drawn in the next avatar', async () => {
    const LAN = 'https://192.168.1.1/admin/bob.glb';
    const asked: string[] = [];
    const allowedAsked: string[] = [];
    const h = harness({
      avatarAllowed: (url) => {
        allowedAsked.push(url);
        return url !== LAN;
      },
      avatarFits: async (url) => {
        asked.push(url);
        return true;
      },
    });
    h.socket.open();
    h.socket.receive(welcome(2, [entry(0), withAvatar(1, 'Bob', LAN), withAvatar(3, 'Cy', BOBS), entry(2)]));
    h.socket.receive(wire('state/transform', { member: 1, ...pose(0), orientation: pose(0).rotation }));
    h.socket.receive(wire('state/transform', { member: 3, ...pose(0), orientation: pose(0).rotation }));
    await new Promise((r) => setTimeout(r, 0));
    expect(allowedAsked).toContain(LAN);
    // Neither its size nor the model is asked of the refused address.
    expect(asked).toEqual([BOBS]);
    expect(h.bridge!.created.every((spec) => spec.url !== LAN && spec.fallbackUrl !== LAN && !(spec.fallbackUrls ?? []).includes(LAN))).toBe(true);
    expect(h.bridge!.created[0]!.url).toBe('http://viewer.test/avatars/default.glb');
  });

  describe('a brought avatar is checked for size before it is worn', () => {
    const drawWith = (fits: boolean) => {
      let settle: (ok: boolean) => void = () => {};
      const asked: string[] = [];
      const h = harness({
        avatarFits: (url) => {
          asked.push(url);
          return new Promise<boolean>((r) => (settle = r));
        },
      });
      h.socket.open();
      h.socket.receive(welcome(2, [entry(0), withAvatar(1, 'Bob', BOBS), entry(2)]));
      h.socket.receive(wire('state/transform', { member: 1, ...pose(0), orientation: pose(0).rotation }));
      return { h, asked, settle: () => settle(fits) };
    };
    const flush = () => new Promise((r) => setTimeout(r, 0));

    it('while the check runs the person is drawn in the fallback; once it passes, in their own', async () => {
      const { h, asked, settle } = drawWith(true);
      expect(asked).toEqual([BOBS]);
      expect(h.bridge!.created[0]!.url).toBe('http://viewer.test/avatars/default.glb');
      settle();
      await flush();
      expect(h.bridge!.created.at(-1)!.url).toBe(BOBS);
      expect(h.bridge!.created.at(-1)!.tint).toBeUndefined();
    });

    it('too large: they stay in the fallback, and the address is checked once', async () => {
      const { h, asked, settle } = drawWith(false);
      settle();
      await flush();
      expect(h.bridge!.created.every((s) => s.url !== BOBS)).toBe(true);
      h.socket.receive(wire('presence/join', withAvatar(3, 'Cy', BOBS)));
      h.socket.receive(wire('state/transform', { member: 3, ...pose(0), orientation: pose(0).rotation }));
      expect(h.bridge!.created.at(-1)!.url).toBe('http://viewer.test/avatars/default.glb');
      expect(asked).toEqual([BOBS]);
    });
  });

  it('a script turning own avatars off redraws the people already here', () => {
    const hints = createClientHints();
    const h = draw(hints);
    hints.set('people.own-avatars', 'hide');
    expect(h.bridge!.created.at(-1)!.url).toBe('http://viewer.test/avatars/default.glb');
  });
});

// What the others see of a VR visitor: while presenting, the
// head's x/z and its yaw, over the feet's height; the desktop pose otherwise.
describe('the network pose (#426 test 2)', () => {
  const feet = { x: 1, y: 0.5, z: 2 };
  it('flat: the feet and the controller yaw', () => {
    const p = networkPose(feet, Math.PI / 2, null);
    expect(p.position).toEqual(feet);
    expect(p.rotation.y).toBeCloseTo(Math.sin(Math.PI / 4), 9);
    expect(p.rotation.w).toBeCloseTo(Math.cos(Math.PI / 4), 9);
  });

  it("in VR: the head's x/z and yaw, the feet's height", () => {
    const p = networkPose(feet, 0, { position: { x: 7, y: 1.7, z: -3 }, yaw: Math.PI });
    expect(p.position).toEqual({ x: 7, y: 0.5, z: -3 });
    expect(Math.abs(p.rotation.y)).toBeCloseTo(1, 9);
  });
});

describe("a peer's facing is in the state (#426 test 5)", () => {
  it('the target yaw, from the peer rotation', () => {
    const { socket, session } = harness();
    socket.open();
    socket.receive(welcome(2, [entry(0), entry(1, 'Bob'), entry(2)]));
    const q = { x: 0, y: Math.sin(Math.PI / 4), z: 0, w: Math.cos(Math.PI / 4) };
    socket.receive(wire('state/transform', { member: 1, position: { x: 0, y: 0, z: 0 }, orientation: q }));
    expect(session.state().peers[0]!.yaw).toBeCloseTo(Math.PI / 2, 6);
  });
});
