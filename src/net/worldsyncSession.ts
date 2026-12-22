// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The shell's worldsync session: a declared room, joined, and
 * the other people in it drawn.
 *
 *
 * Three things the shell already had, and the piece between them:
 *
 *  - the TRANSPORT is a native `WebSocket` (Annex A of the protocol: the
 *    default binding, ordered channel only). Injected as the smallest shape
 *    a WebSocket has, so a unit test hands in a fake and the browser hands
 *    in the real one. No library is fetched: a static world costs nothing.
 *  - the PROTOCOL is the engine's own `createClient` (`@fivesqd/worldsync`),
 *    sans-I/O: frames in, events out. Every §9 rule a client must follow —
 *    the gen-scoped leave, roster replacement, the gap rule — lives there,
 *    beside the codec that defines the frames, and is not repeated here.
 *  - the AVATARS are mirrors through the entity factory (`NetEntityBridge`,
 *    mirrorBridge.ts: createMirror/moveMirror/rotateMirror/deleteMirror/
 *    animateMirror), with the local-vs-mirror isolation intact: a peer can
 *    move only what a peer created.
 *
 * What is drawn, and when: a member's mirror is created on the FIRST
 * `state/transform` from that member, at that pose, and never from a roster
 * entry. §9 makes the session creator member 0 — the instance process
 * itself, which "holds authority without ever having attached" — so drawing
 * the roster would draw the server. Where someone IS is the only evidence
 * they are somewhere.
 *
 * How it moves: poses arrive at 10 Hz and frames render at 60. A mirror
 * that jumped to each pose as it arrived would stutter, so a received pose
 * is a TARGET and every tick walks the mirror toward it — exponential
 * smoothing with an 80 ms time constant, which hides the cadence without
 * lagging a walking person by more than a step. The avatar's `walk` clip
 * plays while the target is still moving and `idle` once it has been still
 * for a quarter second; each is said once, not once per frame. An avatar
 * that cannot play it yet (still loading, or without that clip) is asked
 * again every quarter second, never every frame.
 *
 * When the socket drops: a new one is opened on a ladder — 1 s, 2 s,
 * 4 s … 30 s, timed by the same tick clock, never given up on while the
 * world is open — and the hello it sends is the one the client already has,
 * which carries the resume token (§6): the authority seats the SAME member
 * at a new gen. An authority that restarted has no such token and says
 * RESUME_EXPIRED; the client drops it, and a fresh hello goes out on the
 * same socket — a new member, not a dead session. A refusal that is not
 * about the token (UNAUTHENTICATED, FORBIDDEN) and a bye
 * from the authority are FINAL: no ladder against a "no". Across the gap
 * the mirrors follow the authority's view — the others saw us leave, we
 * clear what we drew, and everyone is redrawn from their next pose.
 *
 * Every way a session ends is §10.9's "a defined state, not an error": the
 * world stays walkable, the mirrors go, nothing throws.
 */
// The client alone, not the package index: the index also carries the authority, which only a tab holding a room
// loads (in its own chunk), and importing through it put the authority in every visitor's first paint.
import { createClient, type Client, type ClientEvent } from '@fivesqd/worldsync/client';
import type { RosterEntry } from '@fivesqd/worldsync';
import { avatarColor } from './visitorIdentity';
import { HOLDER_GONE_CLOSE } from './closeCodes';
import { createEntityShare, type EntityShare, type EntityShareDeps, type SharedEntity } from './entityShare';
import type { NetEntityBridge, NetLog, NetMirrorSpec, NetQuat, NetVec3 } from './mirrorBridge';
import type { ClientHints } from '../hints/clientHints';

/** A §7 declaration this shell can use: type `worldsync`, a network address, a room. */
export interface WorldsyncDeclaration {
  type: string;
  address: string;
  id: string;
  session: string;
}

/**
 * The smallest shape a browser `WebSocket` has. `addEventListener` rather
 * than `onmessage` setters, because that is what the fake and the real one
 * share without a cast.
 */
export interface WebSocketLike {
  send(text: string): void;
  close(): void;
  addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (event: { data?: unknown; code?: number }) => void): void;
}

export interface WorldsyncSessionDeps {
  declaration: WorldsyncDeclaration;
  /**
   * The world's entities that opt in to this session (`<synchronizer>`, VEML §7): moved by one visitor at a time and
   * seen by all. Absent or empty → nothing is shared but presence.
   */
  share?: {
    entities: readonly SharedEntity[];
    physics?: EntityShareDeps['physics'];
    /** The clock the share keeps time by. Default `performance.now`. */
    now?: () => number;
  };
  /** Where mirrors are drawn. Absent → presence only (no scene to draw into). */
  bridge?: NetEntityBridge;
  /** This shell's own pose, read at send time. Null → nothing to say yet. */
  pose: () => { position: NetVec3; rotation: NetQuat } | null;
  /** Default: the browser's `WebSocket`. A throw is a warning, never a load failure. */
  openSocket?: (url: string) => WebSocketLike;
  /** A display label for this shell, presentation only (§9 `tag?`). */
  tag?: string;
  /**
   * The avatar every member is drawn as: a glb URL, the viewer's own
   * default. Absent → the capsule. A per-member avatar is not supported (it
   * needs a field on the roster entry, which is the grammar's to add).
   */
  avatarUrl?: string;
  /**
   * The avatar this visitor brings (an https URL of a .glb), presented in
   * the hello so the others can draw them in it. Absent: none.
   */
  ownAvatarUrl?: string;
  /**
   * Whether a brought avatar is small enough to wear (`net/avatarSize.ts`).
   * Absent: every brought avatar is worn as it comes.
   */
  avatarFits?: (url: string) => Promise<boolean>;
  /**
   * Whether a member's brought avatar may be asked for at all, before its size is checked. Refused: the member is
   * drawn in the next avatar, and nothing is asked of that address. Absent: every address may be.
   */
  avatarAllowed?: (url: string) => boolean;
  /**
   * A private room's credential, fetched afresh for every hello because it
   * lapses. Null: none to be had (signed out, or taken off the list), so the
   * session stays out rather than ask a room that would refuse. Absent: the
   * room is public and every hello carries the public credential.
   */
  credential?: () => Promise<string | null>;
  /**
   * The world's client hints (profiles/client-hints.md, hints:people):
   * the avatar, labels, their height, the tint. Absent → the shell defaults.
   * A change to a people hint redraws the people already here.
   */
  hints?: ClientHints;
  log: NetLog;
  /** Pose cadence in ms. Annex A: "sessions negotiate ordered-only at reduced tick". */
  tickMs?: number;
  /**
   * What the session SAYS, as (kind, fields), for the Messages stream
   * to put into words: `joined`/`left` {name}, `chat` {name, text},
   * `reconnecting` {attempt}, `back`, `refused` {code}, `ended` {reason}.
   * The session has no sentences of its own. Absent -> silent.
   */
  say?: (kind: string, fields: Record<string, string>) => void;
}

export interface WorldsyncSessionState {
  address: string;
  session: string;
  attached: boolean;
  member: number | null;
  /** Live membership, member ids ascending — the authority is 0. */
  roster: number[];
  /** Mirror entity ids currently drawn. */
  mirrors: string[];
  /** Where each drawn peer IS (its last received pose) — what an e2e reads across two browsers. */
  /** `yaw`: the peer's facing about +Y (0 = +Z), from its rotation. */
  peers: Array<{ member: number; mirror: string; position: NetVec3; yaw: number }>;
  /** The last `session/deny` code, or null. */
  lastDeny: string | null;
  /** The pending reconnect: which attempt, and how long until it. Null when attached, final, or disposed. */
  reconnect: { attempt: number; inMs: number } | null;
  /** Welcomes after a drop, this session. What an e2e reads to know a heal happened. */
  reconnected: number;
  /** Who is here, by name, the viewer marked; never the authority (member 0). Empty when not attached. */
  members: Array<{ member: number; name: string; self: boolean }>;
  /** The shared things drawn from another visitor's writes, and how far behind those writes each is drawn (ms). */
  shared: Array<{ id: string; behindMs: number }>;
}

export interface WorldsyncSession {
  /** The render-loop hook: walks the mirrors toward their targets and sends our pose at the cadence. */
  tick(deltaMs: number): void;
  /** Whether this tab may move a shared entity now (false while another visitor is moving it); any other, true. */
  mayMove(id: string): boolean;
  /** Takes a shared entity for this tab (a driver getting in): true once granted; any other entity, true. */
  claim(id: string): Promise<boolean>;
  /** Keeps or lets go of this tab's hold on a shared entity, however still it stands. */
  hold(id: string, on: boolean): void;
  /** Bye, close, delete every mirror. Idempotent. */
  dispose(): void;
  /**
   * Close the transport from this side WITHOUT a bye, as a network
   * blip would: the reconnect ladder starts. False when nothing is open.
   * The e2e's seam for a real drop-and-heal against a real host.
   */
  dropTransport(): boolean;
  /** Say a line to the room (`presence/chat`). False when not attached or nothing to say. */
  chat(text: string): boolean;
  /**
   * Present ourselves again (`presence/present`): the name and avatar the others see us by, from now on and on any
   * reconnect. False when not attached.
   */
  present(tag: string | undefined, avatar: string | undefined): boolean;
  state(): WorldsyncSessionState;
}

/** Default pose cadence: 10 Hz over the ordered channel. */
export const DEFAULT_TICK_MS = 100;
/** Smoothing time constant: how quickly a mirror closes on a new target. */
export const SMOOTHING_MS = 80;
/** A target that has not moved for this long is standing still. */
export const IDLE_AFTER_MS = 250;
/** How often an avatar that refused a clip (still loading, or without it) is asked again. */
export const RETRY_CLIP_MS = 250;
/** Under this, a new pose is the same place: sensor noise, not a step. */
const MOVED_EPSILON_M = 0.01;
/** Under this, the mirror is at its target and stops being moved. */
const SETTLED_EPSILON_M = 0.001;
/** The first reconnect waits this long; each refusal doubles it … */
export const RECONNECT_BASE_MS = 1_000;
/** … up to this, forever: a server back an hour later gets the client back. */
export const RECONNECT_MAX_MS = 30_000;
/** How often a visitor a full room turned away asks again. */
export const FULL_RETRY_MS = 30_000;
/**
 * After a handoff, how long the others wait before following the one named to hold the room: long enough for it
 * to be holding when they arrive, so they join it rather than racing it for the room.
 */
export const HANDOFF_FOLLOW_MS = 750;
/**
 * How long a figure is kept for someone after the room drops, while it re-forms: a re-form ends with a join, whose
 * peer connection takes seconds of its own on a busy machine …
 */
export const CARRY_MS = 10_000;

/**
 * Who holds a room next when its holder went without naming anyone: the one it would have named, the longest present
 * after it. Ids are minted in arrival order and the holder's own tab is the first to arrive in the room it holds, so
 * the holder is the lowest participant and its successor the next. Member 0, the room's creator, is never a
 * participant. Null when nobody else is there.
 */
export function successorAfterHolder(roster: readonly number[]): number | null {
  const participants = roster.filter((m) => m > 0).sort((a, b) => a - b);
  return participants[1] ?? null;
}
/** … and at least this long after this visitor is back in, for the others to arrive and be drawn again. */
export const CARRY_AFTER_WELCOME_MS = 3_000;

/**
 * The credential for a public room. §4: a world-document-named capability
 * verifies every bearer to one non-individuating principal; the declaration
 * carries no secret, so there is none to send. A deployment that hands out
 * capabilities will put one in the address or the document, and this is the
 * one place to read it from.
 */
export const PUBLIC_CREDENTIAL = 'public';

/**
 * A mirror's entity id. Namespaced so it can never collide with an authored
 * entity id — the registry's create-collision guard would otherwise refuse
 * the mirror, and a world author would have no way to know why.
 */
export function mirrorIdFor(member: number): string {
  return `worldsync:member:${member}`;
}

/** The engine's `Vec3`/`Quat` are plain; the bridge's carry an index signature. Copy the fields. */
const vec = (v: { x: number; y: number; z: number }): NetVec3 => ({ x: v.x, y: v.y, z: v.z });
const quat = (q: { x: number; y: number; z: number; w: number }): NetQuat => ({ x: q.x, y: q.y, z: q.z, w: q.w });

const distance = (a: NetVec3, b: NetVec3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

const lerp = (a: NetVec3, b: NetVec3, t: number): NetVec3 => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  z: a.z + (b.z - a.z) * t,
});

/** Normalised lerp between quaternions — enough for a yaw that changes 10 times a second. */
const nlerp = (a: NetQuat, b: NetQuat, t: number): NetQuat => {
  // Take the short way round.
  const sign = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w < 0 ? -1 : 1;
  const x = a.x + (sign * b.x - a.x) * t;
  const y = a.y + (sign * b.y - a.y) * t;
  const z = a.z + (sign * b.z - a.z) * t;
  const w = a.w + (sign * b.w - a.w) * t;
  const n = Math.hypot(x, y, z, w) || 1;
  return { x: x / n, y: y / n, z: z / n, w: w / n };
};

/** One drawn peer: where it is being drawn, where it is going, and what its avatar is doing. */
interface Peer {
  readonly id: string;
  current: { position: NetVec3; rotation: NetQuat };
  target: { position: NetVec3; rotation: NetQuat };
  /** Session time of the last target that actually moved; -Infinity until one does. */
  movedAtMs: number;
  /** The mirror is at its target; nothing to move until a new one arrives. */
  settled: boolean;
  /** The clip last played, so it is asked for once. */
  said?: 'idle' | 'walk';
  /** Session time the avatar last refused a clip: it is asked again after RETRY_CLIP_MS. */
  refusedAtMs?: number;
}

function openNative(url: string): WebSocketLike {
  return new WebSocket(url) as unknown as WebSocketLike;
}

/** The yaw (about +Y, 0 = facing +Z) of a rotation. */
function yawOf(q: NetQuat): number {
  return Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
}

/**
 * What the others see of this visitor: the feet and the controller's
 * yaw, as a first-person pose; while presenting in VR, the head's x/z and its
 * yaw over the feet's height (a head is not where someone stands in height,
 * and the mirror stands on the floor).
 */
export function networkPose(
  feet: NetVec3,
  yaw: number,
  head: { position: NetVec3; yaw: number } | null,
): { position: NetVec3; rotation: NetQuat } {
  const facing = head ? head.yaw : yaw;
  const half = facing / 2;
  return {
    position: head ? { x: head.position.x, y: feet.y, z: head.position.z } : { x: feet.x, y: feet.y, z: feet.z },
    rotation: { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) },
  };
}

export function createWorldsyncSession(deps: WorldsyncSessionDeps): WorldsyncSession {
  const { declaration, bridge, log } = deps;
  const tickMs = deps.tickMs ?? DEFAULT_TICK_MS;
  const client: Client = createClient(
    {
      credential: PUBLIC_CREDENTIAL,
      ...(deps.tag === undefined ? {} : { tag: deps.tag }),
      ...(deps.ownAvatarUrl === undefined ? {} : { avatar: deps.ownAvatarUrl }),
    },
  );

  let socket: WebSocketLike | undefined;
  let open = false;
  let attached = false;
  let disposed = false;
  /** A final deny, or a bye from the authority: the ladder never starts. */
  let final = false;
  /** The pending reconnect, on the tick clock. */
  let reconnect: { attempt: number; atMs: number } | null = null;
  let reconnected = 0;
  let lastDeny: string | null = null;
  let accumulatedMs = 0;
  /** Session time, from ticks. The only clock this module has, and it is injected. */
  let elapsedMs = 0;
  /** member → the peer drawn for it. */
  const peers = new Map<number, Peer>();
  /** member → the name it was last known by: the roster forgets a member as it leaves, the sentence must not. */
  const names = new Map<number, string>();
  const remember = (): void => {
    for (const r of client.roster()) names.set(r.member, r.tag ?? `member ${r.member}`);
  };

  const label = (member: number): string => {
    const entry: RosterEntry | undefined = client.roster().find((r) => r.member === member);
    return entry?.tag ?? `member ${member}`;
  };
  /** The avatar a member brings, as the room's roster carries it; undefined when none. */
  const broughtAvatar = (member: number): string | undefined =>
    client.roster().find((r) => r.member === member)?.avatar;
  /** Each brought avatar's size check, by address: checked once, however many wear it. */
  const fits = new Map<string, boolean | 'checking'>();
  /**
   * Whether a brought avatar may be worn now. Unchecked: the check starts,
   * and the answer is no until it says yes; then whoever wears it is redrawn.
   */
  const wearable = (url: string): boolean => {
    if (deps.avatarFits === undefined) return true;
    const known = fits.get(url);
    if (known !== undefined) return known === true;
    fits.set(url, 'checking');
    void deps
      .avatarFits(url)
      .catch(() => true)
      .then((ok) => {
        fits.set(url, ok);
        if (!ok) log.warn(`[webverse] veml:client-hints:avatar-unloadable ${url} — larger than this shell wears; drawing the next avatar`);
        else redrawWearers(url);
      });
    return false;
  };
  const say = (kind: string, fields: Record<string, string>): void => {
    try {
      deps.say?.(kind, fields);
    } catch (err) {
      log.warn(`[webverse] worldsync: say(${kind}) threw`, err);
    }
  };

  const forget = (member: number): void => {
    const peer = peers.get(member);
    if (peer === undefined) return;
    peers.delete(member);
    unDrawId(peer.id);
  };
  function unDrawId(id: string): void {
    try {
      bridge?.deleteMirror(id);
    } catch (err) {
      log.warn(`[webverse] worldsync: mirror delete for ${id} threw`, err);
    }
  }

  const clearMirrors = (): void => {
    for (const member of [...peers.keys()]) forget(member);
  };

  /**
   * Figures kept drawn across a re-form: when this visitor's room drops or is handed on, the people in it are
   * mostly coming back, under new member ids. Each figure stays where it was, by name, until that person's new figure
   * (`by`) is in the world, which waits for its avatar to load, so they never leave the screen; or until it is plain
   * they are not coming.
   */
  const carried: Array<{ id: string | null; name: string; untilMs: number; by?: string }> = [];
  /** Takes a kept figure off the screen; the record of who it was stays until dropped. */
  const unDraw = (c: { id: string | null }): void => {
    if (c.id === null) return;
    unDrawId(c.id);
    c.id = null;
  };
  const dropCarried = (i: number): { name: string } => {
    const [gone] = carried.splice(i, 1);
    unDraw(gone!);
    return gone!;
  };
  const carryMirrors = (): void => {
    for (const [member, peer] of peers) carried.push({ id: peer.id, name: names.get(member) ?? label(member), untilMs: elapsedMs + CARRY_MS });
    peers.clear();
  };
  /** Someone of this name was here before the re-form, and is drawn still. */
  const wasHere = (name: string): boolean => carried.some((c) => c.name === name);

  /** Leaving the room: by default for good, so everyone drawn goes; `carry` keeps them for a re-form. */
  const detach = (carry = false): void => {
    attached = false;
    accumulatedMs = 0;
    if (carry) carryMirrors();
    else clearMirrors();
  };
  /** After a handoff, until the room has re-formed: the visitor is told nothing of the switch. */
  let quiet = false;
  /** The room was full when last asked: said once, and asked again until there is room. */
  let full = false;

  const send = (text: string): void => {
    if (socket === undefined || !open) return;
    try {
      socket.send(text);
    } catch (err) {
      log.warn('[webverse] worldsync: send failed', err);
    }
  };

  const closeSocket = (): void => {
    if (socket === undefined) return;
    const dying = socket;
    socket = undefined;
    open = false;
    try {
      dying.close();
    } catch {
      /* already closing */
    }
  };

  /** Send the hello on `on`, with a fresh credential first when the room takes one. */
  const greet = (on: WebSocketLike): void => {
    if (deps.credential === undefined) {
      send(client.hello());
      return;
    }
    deps.credential().then(
      (ticket) => {
        if (disposed || socket !== on) return;
        if (ticket) {
          client.useCredential(ticket);
          send(client.hello());
          return;
        }
        // No ticket: not admitted, and asking the room would only be refused.
        final = true;
        log.warn('[webverse] worldsync: not admitted to this room');
        closeSocket();
      },
      () => {
        // A failed fetch is a blip, like a dropped socket: close and climb the ladder.
        if (disposed || socket !== on) return;
        closeSocket();
        schedule();
      },
    );
  };

  /** Put the next attempt on the ladder. Called on every close that was not ours to end. */
  const schedule = (): void => {
    if (disposed || final) return;
    const attempt = (reconnect?.attempt ?? 0) + 1;
    const delay = Math.min(RECONNECT_BASE_MS * 2 ** (attempt - 1), RECONNECT_MAX_MS);
    reconnect = { attempt, atMs: elapsedMs + delay };
    log.info(`[webverse] worldsync: reconnecting to ${declaration.address} in ${delay} ms (attempt ${attempt})`);
    if (!quiet) say('reconnecting', { attempt: String(attempt) });
  };

  /**
   * How a member is drawn: in the avatar they bring when the world allows
   * (`people.own-avatars`), else the world's, else the shell's; each one
   * that will not load falls back to the next.
   */
  const mirrorSpec = (member: number, position: NetVec3, rotation: NetQuat): NetMirrorSpec => {
    const hints = deps.hints;
    const who = label(member);
    const worldAvatar = hints?.avatarUrl();
    const asked = hints?.get('people.own-avatars') === 'hide' ? undefined : broughtAvatar(member);
    const brought = asked !== undefined && (deps.avatarAllowed?.(asked) ?? true) && wearable(asked) ? asked : undefined;
    // The models to try, in order, without repeats.
    const chain = [...new Set([brought, worldAvatar, deps.avatarUrl].filter((u): u is string => u !== undefined))];
    const height = hints?.get('people.label-height');
    return {
      type: 'character',
      id: mirrorIdFor(member),
      tag: who,
      position,
      rotation,
      ...(chain[0] === undefined ? {} : { url: chain[0] }),
      ...(chain[1] === undefined ? {} : { fallbackUrl: chain[1] }),
      ...(chain.length > 2 ? { fallbackUrls: chain.slice(2) } : {}),
      ...(hints?.shown('people.labels') === false ? {} : { label: who }),
      ...(height ? { labelHeight: Number(height) } : {}),
      // A colour from the name: looks random, the same on every screen. A
      // person's own avatar keeps the colours its owner chose.
      ...(hints?.get('people.tint') === 'none' || brought !== undefined ? {} : { tint: avatarColor(who) }),
    };
  };

  // A script's ClientHints.Set on a people hint redraws who is here.
  /** Draws one member again, as `mirrorSpec` now says. */
  const redraw = (member: number, peer: Peer): void => {
    if (bridge === undefined) return;
    try {
      bridge.deleteMirror(peer.id);
      bridge.createMirror(mirrorSpec(member, peer.current.position, peer.current.rotation));
      delete peer.said;
    } catch (err) {
      log.warn(`[webverse] worldsync: redraw of ${peer.id} threw`, err);
    }
  };
  /** Everyone wearing `url` is drawn again: its size check has just passed. */
  function redrawWearers(url: string): void {
    for (const [member, peer] of peers) if (broughtAvatar(member) === url) redraw(member, peer);
  }

  const unsubscribeHints = deps.hints?.subscribe((name) => {
    if (!name.startsWith('people.') || bridge === undefined) return;
    for (const [member, peer] of peers) redraw(member, peer);
  });

  const onTransform = (member: number, position: NetVec3, rotation: NetQuat): void => {
    if (bridge === undefined) return;
    const known = peers.get(member);
    if (known === undefined) {
      const id = mirrorIdFor(member);
      // Back after a re-form: the figure kept for them gives way to theirs once it is in the world. And a figure
      // kept for someone else under the id this member now has gives way at once (each room mints ids afresh).
      const theirs = carried.find((c) => c.name === label(member));
      if (theirs !== undefined) theirs.by = id;
      // Someone else's kept figure under this id leaves the screen, but they are still awaited.
      const clash = carried.find((c) => c.id === id);
      if (clash !== undefined) unDraw(clash);
      const created = bridge.createMirror(mirrorSpec(member, position, rotation));
      if (!created) {
        log.warn(`[webverse] worldsync: could not draw member ${member} as ${id}`);
        return;
      }
      peers.set(member, {
        id,
        current: { position, rotation },
        target: { position, rotation },
        movedAtMs: -Infinity,
        settled: true,
      });
      return;
    }
    if (distance(known.target.position, position) > MOVED_EPSILON_M) known.movedAtMs = elapsedMs;
    known.target = { position, rotation };
    known.settled = false;
  };

  /** Walk every mirror toward its target, and say what its avatar is doing when that changes. */
  const interpolate = (deltaMs: number): void => {
    if (bridge === undefined) return;
    const alpha = 1 - Math.exp(-deltaMs / SMOOTHING_MS);
    for (const peer of peers.values()) {
      if (!peer.settled) {
        const remaining = distance(peer.current.position, peer.target.position);
        if (remaining <= SETTLED_EPSILON_M) {
          peer.current = { position: vec(peer.target.position), rotation: quat(peer.target.rotation) };
          peer.settled = true;
        } else {
          peer.current = {
            position: lerp(peer.current.position, peer.target.position, alpha),
            rotation: nlerp(peer.current.rotation, peer.target.rotation, alpha),
          };
        }
        bridge.moveMirror(peer.id, peer.current.position);
        bridge.rotateMirror(peer.id, peer.current.rotation);
      }
      const wants: 'idle' | 'walk' = elapsedMs - peer.movedAtMs < IDLE_AFTER_MS ? 'walk' : 'idle';
      // Said only once it plays: an avatar still loading refuses the clip, and
      // is asked again a little later instead of standing in its rest pose.
      if (peer.said !== wants && !(peer.refusedAtMs !== undefined && elapsedMs - peer.refusedAtMs < RETRY_CLIP_MS)) {
        if (bridge.animateMirror(peer.id, wants)) {
          peer.said = wants;
          delete peer.refusedAtMs;
        } else peer.refusedAtMs = elapsedMs;
      }
    }
  };

  const handle = (event: ClientEvent): void => {
    switch (event.kind) {
      case 'welcomed':
        attached = true;
        lastDeny = null;
        accumulatedMs = 0;
        remember();
        // Whoever is coming back gets a moment from now to be drawn again.
        for (const c of carried) c.untilMs = Math.max(c.untilMs, elapsedMs + CARRY_AFTER_WELCOME_MS);
        if (reconnect !== null) {
          reconnected += 1;
          reconnect = null;
          log.info(`[webverse] worldsync: back in "${event.session}" as member ${event.member} after ${reconnected === 1 ? 'a drop' : `${reconnected} drops`}`);
          // A handed-on room is the same room to the visitor: nothing to tell. One let in after waiting for room is told so.
          if (full) say('room', {});
          else if (!quiet) say('back', {});
          full = false;
          quiet = false;
          return;
        }
        log.info(`[webverse] worldsync: in "${event.session}" as member ${event.member} (${event.roster.length} present)`);
        return;
      case 'denied':
        lastDeny = event.code;
        detach();
        if (event.code === 'RESUME_EXPIRED') {
          // The authority restarted: our token died with its epoch. The
          // client has already dropped it, so the hello it builds now is a
          // fresh join — sent on this same socket, which the host left open.
          log.info(`[webverse] worldsync: ${declaration.address} restarted; joining afresh`);
          if (socket !== undefined) greet(socket);
          return;
        }
        if (event.code === 'SESSION_FULL') {
          // The room is at its cap. Not a "no" for good: someone will leave. The visitor is told once, in plain
          // words, walks the world on their own, and is asked for again every FULL_RETRY_MS, saying nothing.
          log.warn(`[webverse] worldsync: ${declaration.address} is full; asking again in ${FULL_RETRY_MS} ms`);
          if (!full) say('full', {});
          full = true;
          closeSocket();
          reconnect = { attempt: 1, atMs: elapsedMs + FULL_RETRY_MS };
          return;
        }
        // Every other deny is an answer, not a blip: no ladder against a "no".
        final = true;
        reconnect = null;
        log.warn(`[webverse] worldsync: refused by ${declaration.address}: ${event.code}`);
        say('refused', { code: event.code });
        return;
      case 'bye':
        // The authority ended our attachment ("superseded": a newer holder of
        // our credential took the member). The socket is ours to close, and
        // closing it OURSELVES is what keeps it off the ladder: `closeSocket`
        // forgets the socket before it closes, so the close event it fires
        // is stale. No `final = true` is needed here.
        log.info(`[webverse] worldsync: session ended by the authority (${event.reason ?? 'no reason'})`);
        say('ended', { reason: event.reason ?? '' });
        detach();
        closeSocket();
        return;
      case 'joined':
        log.debug(`[webverse] worldsync: ${label(event.entry.member)} joined`);
        remember();
        // The authority is member 0 and is never a person in the room; and you
        // do not announce your OWN arrival to yourself (the roster marks you
        // present, and a `back` already covers a reconnect) — the service
        // broadcasts the join to the joiner too.
        // Nor someone back after a re-form, whose figure never left.
        if (event.entry.member !== 0 && event.entry.member !== client.member() && !wasHere(label(event.entry.member))) {
          say('joined', { name: label(event.entry.member) });
        }
        return;
      case 'left':
        forget(event.member);
        log.debug(`[webverse] worldsync: member ${event.member} left (${event.reason})`);
        // The client removes the roster entry as it emits `left`, so the tag
        // is gone; the name we kept as the member joined is what names them.
        // Never your own leave (you left; there is no you to tell).
        if (event.member !== client.member()) {
          say('left', { name: names.get(event.member) ?? `member ${event.member}` });
        }
        names.delete(event.member);
        return;
      case 'transform':
        onTransform(event.member, vec(event.position), quat(event.orientation));
        return;
      case 'handoff': {
        // The room's holder is going and has named who holds it next (design §3.3). That one re-forms it at once;
        // everyone else follows a moment later, to find it there. No ladder, no notice, and every figure kept.
        const successor = event.to === client.member();
        log.info(`[webverse] worldsync: room handed to ${event.to}`);
        quiet = true;
        closeSocket();
        detach(true);
        reconnect = { attempt: 0, atMs: elapsedMs + (successor ? 0 : HANDOFF_FOLLOW_MS) };
        return;
      }
      case 'refetch':
        // §6: re-fetch the snapshot. This shell carries no ordered state yet
        // (presence only), so there is nothing to re-fetch; said, not hidden.
        log.debug('[webverse] worldsync: authority position moved past us (no ordered state held)');
        return;
      case 'notice':
        log.warn(`[webverse] worldsync: ${event.code}${event.detail === undefined ? '' : ` — ${event.detail}`}`);
        return;
      case 'chat':
        // Stamped by the authority — including our own line, echoed back:
        // that echo is the one time a line is said, so nobody hears twice.
        say('chat', { name: label(event.member), text: event.text });
        return;
      case 'presented':
        // A member presented itself again: its roster entry already carries the new name and avatar, so the name is
        // remembered and the figure drawn again from the entry, labelled and dressed anew at its next pose.
        names.set(event.member, event.tag ?? `member ${event.member}`);
        if (event.member !== client.member() && peers.has(event.member)) forget(event.member);
        return;
      case 'cursor':
      case 'applied':
      case 'frame':
        return;
    }
  };

  /**
   * Open a socket and wire it. Every listener checks it is still THE socket:
   * a dropped one can fire its close after the next has been opened, and a
   * stale close must not put a second rung on the ladder.
   */
  const connect = (): void => {
    let next: WebSocketLike;
    try {
      next = (deps.openSocket ?? openNative)(declaration.address);
    } catch (err) {
      if (reconnect === null) {
        log.warn(`[webverse] worldsync: could not open ${declaration.address} — the world stays static`, err);
        return;
      }
      // A retry the browser refused is a failed attempt like any other.
      log.warn(`[webverse] worldsync: could not reopen ${declaration.address}`, err);
      schedule();
      return;
    }
    socket = next;
    next.addEventListener('open', () => {
      if (disposed || socket !== next) return;
      open = true;
      greet(next);
    });
    next.addEventListener('message', (event) => {
      if (disposed || socket !== next) return;
      const text = typeof event.data === 'string' ? event.data : String(event.data);
      const events = client.receive(text);
      for (const e of events) handle(e);
      share?.receive(events);
    });
    next.addEventListener('close', (event) => {
      if (socket !== next) return;
      socket = undefined;
      open = false;
      if (attached) log.info(`[webverse] worldsync: connection to ${declaration.address} closed (${event.code ?? '?'})`);
      if (event.code === HOLDER_GONE_CLOSE && attached) {
        // The holder went without handing the room on: as after a hand-off, the one it would have named re-forms it
        // at once and everyone else follows a moment later to find it there. No ladder, no notice, every figure kept.
        const to = successorAfterHolder(client.roster().map((r) => r.member));
        const successor = to !== null && to === client.member();
        log.info(`[webverse] worldsync: the room's holder is gone; ${successor ? 'this tab takes the room' : `member ${to ?? '?'} takes it`}`);
        quiet = true;
        detach(true);
        reconnect = { attempt: 0, atMs: elapsedMs + (successor ? 0 : HANDOFF_FOLLOW_MS) };
        return;
      }
      detach(true);
      schedule();
    });
    next.addEventListener('error', () => {
      // The close that follows carries the consequence; this is only the notice.
      if (socket === next) log.warn(`[webverse] worldsync: transport error on ${declaration.address}`);
    });
  };

  // Sharing moving things: written only while attached; a move made meanwhile is written once a welcome comes.
  const share: EntityShare | undefined =
    deps.share && deps.share.entities.length > 0
      ? createEntityShare({
          entities: deps.share.entities,
          client,
          send: (text) => {
            if (open && attached) send(text);
          },
          now: deps.share.now ?? (() => performance.now()),
          ...(deps.share.physics ? { physics: deps.share.physics } : {}),
        })
      : undefined;

  connect();

  return {
    mayMove: (id) => share?.mayMove(id) ?? true,
    claim: (id) => share?.claim(id) ?? Promise.resolve(true),
    hold: (id, on) => share?.hold(id, on),
    tick(deltaMs) {
      if (disposed) return;
      elapsedMs += deltaMs;
      interpolate(deltaMs);
      share?.tick(deltaMs);
      // A kept figure goes when its person's new one is in the world. One whose person has not come back: gone,
      // and said only from inside the room, where that is known.
      for (let i = carried.length - 1; i >= 0; i -= 1) {
        const c = carried[i]!;
        const back = c.by !== undefined;
        if (!(back && (bridge?.entityExists(c.by!) ?? true)) && c.untilMs > elapsedMs) continue;
        dropCarried(i);
        if (attached && !back) say('left', { name: c.name });
      }
      if (reconnect !== null && socket === undefined && elapsedMs >= reconnect.atMs) connect();
      // Two gates on the send, and both are needed: `open` — there is
      // a socket; `attached` — a welcome came back on THIS socket. The
      // client's `transform()` is not null between a drop and the
      // re-welcome (it still knows its member), so the shell has to hold.
      if (!open || !attached) return;
      accumulatedMs += deltaMs;
      if (accumulatedMs < tickMs) return;
      accumulatedMs = 0;
      const own = deps.pose();
      if (own === null) return;
      const frame = client.transform({ position: own.position, orientation: own.rotation });
      if (frame !== null) send(frame);
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribeHints?.();
      reconnect = null;
      if (attached) send(client.bye());
      detach();
      while (carried.length > 0) dropCarried(0);
      closeSocket();
    },

    dropTransport() {
      if (disposed || socket === undefined) return false;
      // No bye: the host learns of it from the close, as it would from a
      // blip. `closeSocket` forgets the socket first, so the close event it
      // fires is a stale one; the ladder is started here, deliberately.
      closeSocket();
      detach(true);
      schedule();
      return true;
    },

    present(tag, avatar) {
      if (!open) return false;
      const frame = client.present({ ...(tag === undefined ? {} : { tag }), ...(avatar === undefined ? {} : { avatar }) });
      if (frame === null) return false;
      send(frame);
      return true;
    },

    chat(text) {
      const line = text.trim();
      // Not `!attached`: `open` covers a dropped socket, and the client's
      // `chat()` is null until a welcome — so between open and welcome, and
      // after a drop, this already returns false. A separate attached check
      // would be redundant.
      if (!open || line.length === 0) return false;
      const frame = client.chat(line);
      if (frame === null) return false;
      send(frame);
      return true;
    },

    state() {
      return {
        address: declaration.address,
        session: declaration.session,
        attached,
        member: attached ? (client.member() ?? null) : null,
        roster: attached ? client.roster().map((r) => r.member) : [],
        mirrors: [...peers.values()].map((p) => p.id),
        peers: [...peers].map(([member, p]) => ({
          member,
          mirror: p.id,
          position: vec(p.target.position),
          yaw: yawOf(p.target.rotation),
        })),
        lastDeny,
        reconnect: reconnect === null ? null : { attempt: reconnect.attempt, inMs: Math.max(0, reconnect.atMs - elapsedMs) },
        reconnected,
        members: attached
          ? client
              .roster()
              .filter((r) => r.member !== 0)
              .map((r) => ({ member: r.member, name: r.tag ?? `member ${r.member}`, self: r.member === client.member() }))
          : [],
        shared: share?.drawnBehind() ?? [],
      };
    },
  };
}
