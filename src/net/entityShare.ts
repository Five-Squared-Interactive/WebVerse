// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Sharing moving things (VEML 4.0 §7): an entity that opts in with
 * `<synchronizer>` is moved by one visitor at a time, and every other visitor
 * in the session sees it where that visitor puts it.
 *
 * Its place is an ordered write at `entities/<key>` (the WorldSync binding in
 * specs/worldsync), carrying position, rotation and scale, the writer's
 * member number so a tab knows its own writes, and when it was made on the
 * writer's own clock. A tab that moves a shared thing
 * (by script, by physics, by a push: any change to the node) takes the lease
 * on its path and writes the new place every tenth of a second while it moves,
 * and lets the lease go two seconds after it stops. While another visitor's
 * writes are arriving, this tab's own moves are refused before they touch the
 * node (`mayMove`), its body follows the node instead of this tab's
 * simulation, and the node is drawn a little behind the writer's own time,
 * between the two places written either side of it, so it moves at the
 * writer's pace however its writes arrive, and a rider is carried smoothly. A visitor who arrives asks the room for the last write of every
 * path and stands each thing there at once.
 */
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Client, ClientEvent } from '@fivesqd/worldsync/client';

/** How often a moving thing's place is written. */
export const SHARE_SEND_EVERY_MS = 100;
/** How long after it stops moving a tab lets go of a thing. */
export const SHARE_RELEASE_AFTER_MS = 2000;
/** Writes in any one send interval, across everything this tab moves: thirty a second, the authority's own refill. */
const WRITES_PER_INTERVAL = 3;
/** Another visitor holds a thing until this long has passed without their writes: their release time, and a margin. */
const REMOTE_QUIET_MS = SHARE_RELEASE_AFTER_MS + 1000;
/**
 * How far behind the writer's own time a remote thing is drawn. Each write says when it was made, on its writer's
 * clock, so its places are drawn at their own pace whenever they arrive; this is how late a write may arrive (a busy
 * page handling its updates in clumps) and still be drawn in time, rather than carried on past.
 */
const DRAW_BEHIND_MS = 250;
/** How long the soonest any write arrived after it was made is remembered, for where the writer's clock stands. */
const OFFSET_MEMORY_MS = 5000;
/** How fast the estimate of the writer's clock may move: the thing plays at most a tenth faster or slower meanwhile. */
const OFFSET_EASE = 0.1;
/**
 * How long past the latest write it carries on, along the way it was going; then it holds there until the next. A
 * thing that stops says so (its writer writes its place once more when it comes to rest, so the last two places are
 * the same), so carrying on is only ever a moving thing's writes held up on the way, never an overshoot.
 */
const CARRY_ON_MS = 1000;
/** A lease is refreshed well inside its 30 s life. */
const REFRESH_EVERY_MS = 10_000;
/** Until the room has said where things are, a newly arrived tab moves nothing, or this long at most. */
const SETTLE_MS = 2000;
const PATH_PREFIX = 'entities/';
/** While held, its place is written this often even when still, so the others know it is taken. */
const HELD_WRITE_EVERY_MS = 1000;
/** A claim the room has not answered by then is refused. */
const CLAIM_WAIT_MS = 2000;
const EPS_M = 1e-4;

/** An entity that opts in, by the key every visitor knows it by, and its node here. */
export interface SharedEntity {
  key: string;
  id: string;
  node: TransformNode;
}

export interface EntityShareDeps {
  entities: readonly SharedEntity[];
  client: Pick<Client, 'submit' | 'leaseTake' | 'leaseRefresh' | 'leaseRelease' | 'snapshotRequest' | 'member'>;
  send(text: string): void;
  now(): number;
  /** The physics rig: a body another visitor moves follows their moves. */
  physics?: { followRemote(id: string, on: boolean): void };
}

export interface EntityShare {
  /** Whether this tab may move the entity now: false while another visitor is moving it. Any other entity, true. */
  mayMove(id: string): boolean;
  receive(events: readonly ClientEvent[]): void;
  /**
   * Takes the entity for this tab (a visitor getting into a car): true once the room grants its lease, false when
   * another visitor has it or the room does not answer. Any other entity, true.
   */
  claim(id: string): Promise<boolean>;
  /** Keeps (`on`) or stops keeping this tab's hold on the entity, however still it stands; others are told it is taken. */
  hold(id: string, on: boolean): void;
  /** Once a frame, before the visitor is moved: draws remote moves, and writes this tab's. */
  tick(deltaMs: number): void;
  /** For each thing drawn from another visitor's writes now, how far behind their writes it is drawn, in ms. */
  drawnBehind(): Array<{ id: string; behindMs: number }>;
}

interface Pose {
  p: Vector3;
  r: Quaternion;
  s: Vector3;
}

interface Item {
  e: SharedEntity;
  path: string;
  /** Where this tab last left it: what it wrote, or what it was given. A difference is a move made here. */
  known: Pose;
  /** Moved here since the last write. */
  dirty: boolean;
  lastLocalMove: number;
  lastSent: number;
  /** Its place has been written once more since it came to rest, so the others know it stopped. */
  restWritten: boolean;
  /** The last write here is this tab's (sent again to a room that re-forms). */
  ownWrite: boolean;
  token?: string;
  takeRid?: string;
  refreshed: number;
  /** Another visitor holds it until this time. */
  remoteUntil: number;
  following: boolean;
  /** Places another visitor wrote, with when they were made on the writer's clock, oldest first. */
  samples: Array<{ t: number; pose: Pose }>;
  /** Whose clock the samples are on: a writer's member number, or 'arrival' for writes that say no time. */
  clock: number | 'arrival' | undefined;
  /** How long after it was made each recent write arrived (arrival less its time), with when it arrived. */
  lateness: Array<{ at: number; d: number }>;
  /** Where the writer's clock stands against this tab's: eased towards the soonest lateness remembered. */
  offset: number;
  /** When it was last drawn here, on this tab's clock, for easing the offset. */
  drawnAt: number | undefined;
  /** Kept by this tab however still it stands (a driver in it). */
  held: boolean;
  /** Claims waiting on the room's answer, and when they give up. */
  claims: Array<{ until: number; answer: (granted: boolean) => void }>;
}

const poseOf = (node: TransformNode): Pose => ({
  p: node.position.clone(),
  r: (node.rotationQuaternion ?? Quaternion.FromEulerVector(node.rotation)).clone(),
  s: node.scaling.clone(),
});

const samePose = (a: Pose, b: Pose): boolean =>
  Vector3.DistanceSquared(a.p, b.p) < EPS_M * EPS_M &&
  Vector3.DistanceSquared(a.s, b.s) < EPS_M * EPS_M &&
  Math.abs(Quaternion.Dot(a.r, b.r)) > 1 - 1e-9;

const place = (node: TransformNode, pose: Pose): void => {
  node.position.copyFrom(pose.p);
  if (node.rotationQuaternion) node.rotationQuaternion.copyFrom(pose.r);
  else node.rotationQuaternion = pose.r.clone();
  node.scaling.copyFrom(pose.s);
  node.computeWorldMatrix(true);
};

const round = (n: number, step: number): number => Math.round(n / step) * step;

/** A write's intent, or undefined when it is not a place. */
function poseFromIntent(intent: unknown): { pose: Pose; member?: number; made?: number } | undefined {
  if (intent === null || typeof intent !== 'object') return undefined;
  const o = intent as Record<string, unknown>;
  const nums = (v: unknown, n: number): number[] | undefined =>
    Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x)) ? (v as number[]) : undefined;
  const p = nums(o['p'], 3);
  const r = nums(o['r'], 4);
  const s = nums(o['s'], 3);
  if (!p || !r || !s) return undefined;
  const q = new Quaternion(r[0], r[1], r[2], r[3]);
  if (q.length() < 1e-6) return undefined;
  q.normalize();
  const m = o['m'];
  const t = o['t'];
  return {
    pose: { p: new Vector3(p[0], p[1], p[2]), r: q, s: new Vector3(s[0], s[1], s[2]) },
    ...(typeof m === 'number' ? { member: m } : {}),
    ...(typeof t === 'number' && Number.isFinite(t) ? { made: t } : {}),
  };
}

export function createEntityShare(deps: EntityShareDeps): EntityShare {
  const { client, send, now } = deps;
  const items = new Map<string, Item>();
  const byId = new Map<string, Item>();
  for (const e of deps.entities) {
    const item: Item = {
      e,
      path: PATH_PREFIX + e.key,
      known: poseOf(e.node),
      dirty: false,
      lastLocalMove: -Infinity,
      lastSent: -Infinity,
      restWritten: true,
      ownWrite: false,
      refreshed: 0,
      remoteUntil: -Infinity,
      following: false,
      samples: [],
      clock: undefined,
      lateness: [],
      offset: 0,
      drawnAt: undefined,
      held: false,
      claims: [],
    };
    items.set(item.path, item);
    byId.set(e.id, item);
  }
  const byRid = new Map<string, Item>();
  let rids = 0;
  const rid = (kind: string): string => `${kind}-${(rids += 1)}`;
  const out = (text: string | null): void => {
    if (text !== null) send(text);
  };
  let snapshotRid: string | undefined;
  let settleUntil = -Infinity;
  let windowStart = -Infinity;
  let windowWrites = 0;

  const follow = (item: Item, on: boolean): void => {
    if (item.following === on) return;
    item.following = on;
    deps.physics?.followRemote(item.e.id, on);
  };

  /** Another visitor's place for it: drawn from now on, and this tab's own claim on it given up. */
  const takeRemote = (item: Item, pose: Pose, t: number, made?: number, member?: number): void => {
    item.remoteUntil = t + REMOTE_QUIET_MS;
    item.token = undefined;
    item.ownWrite = false;
    // A move this tab had just made too is given up: drawn from where it stands to their place.
    item.dirty = false;
    // A write that says when it was made is timed by its writer's clock; one that does not, by when it arrived.
    const sent = made ?? t;
    const clock = made === undefined ? 'arrival' : (member ?? -1);
    if (item.clock !== clock) {
      // Another writer, another clock: what was known of the last one says nothing about this one.
      item.clock = clock;
      item.lateness = [];
      if (item.samples.length) item.samples = [];
    }
    item.lateness.push({ at: t, d: t - sent });
    while (item.lateness.length > 1 && t - item.lateness[0]!.at > OFFSET_MEMORY_MS) item.lateness.shift();
    if (item.lateness.length === 1) item.offset = t - sent;
    const last = item.samples[item.samples.length - 1];
    if (last && sent <= last.t) return; // Not newer than one already had: nothing to add.
    // Only places a writer wrote are kept, each at the time it was made: nothing made up joins them. The first one
    // from a writer is where the thing is; a write that arrives late is still the newest known, and is drawn from.
    item.samples.push({ t: sent, pose });
    if (item.samples.length > 8) item.samples.splice(0, item.samples.length - 8);
    follow(item, true);
  };

  /**
   * Where another visitor's thing is drawn at time `t`: at the writer's time now less DRAW_BEHIND_MS, between the two
   * writes made either side of it. Their own times set the pace, so writes arriving early, late or together change
   * nothing. Past the latest write, it carries on the way it was going for a moment, then waits.
   */
  /** The soonest any recent write arrived after it was made: where the writer's clock stands, at best. */
  const soonestOf = (item: Item): number => {
    let soonest = Infinity;
    for (const l of item.lateness) soonest = Math.min(soonest, l.d);
    return Number.isFinite(soonest) ? soonest : item.offset;
  };

  const drawAt = (item: Item, t: number): Pose | undefined => {
    const s = item.samples;
    if (s.length === 0) return undefined;
    // The writer's clock is as far behind as the soonest any recent write arrived after it was made; the estimate
    // moves towards that gently, so a faster arrival never jumps the thing forwards.
    const soonest = soonestOf(item);
    const dt = item.drawnAt === undefined ? 0 : Math.max(0, t - item.drawnAt);
    item.drawnAt = t;
    const step = dt * OFFSET_EASE;
    item.offset += Math.max(-step, Math.min(step, soonest - item.offset));
    const at = t - item.offset - DRAW_BEHIND_MS;
    if (at <= s[0]!.t) return s[0]!.pose;
    for (let i = 1; i < s.length; i++) {
      const a = s[i - 1]!;
      const b = s[i]!;
      if (at <= b.t) {
        const k = (at - a.t) / Math.max(b.t - a.t, 1e-6);
        return {
          p: Vector3.Lerp(a.pose.p, b.pose.p, k),
          r: Quaternion.Slerp(a.pose.r, b.pose.r, k),
          s: Vector3.Lerp(a.pose.s, b.pose.s, k),
        };
      }
    }
    // Past the latest write: on along the way it was going, for a moment.
    const b = s[s.length - 1]!;
    // The way it was going: from the write before the latest.
    const a = s.length > 1 ? s[s.length - 2] : undefined;
    if (!a) return b.pose;
    // Out for CARRY_ON_MS at most, then held: never back. A thing that stopped wrote its place twice, so it rests.
    const past = at - b.t;
    const over = Math.min(past, CARRY_ON_MS);
    // Writes are made an interval apart at least: two made closer than that tell the pace no better than one.
    const k = over / Math.max(b.t - a.t, SHARE_SEND_EVERY_MS);
    return { p: b.pose.p.add(b.pose.p.subtract(a.pose.p).scale(k)), r: b.pose.r, s: b.pose.s };
  };

  const write = (item: Item, t: number): void => {
    const pose = poseOf(item.e.node);
    const intent = {
      m: client.member(),
      p: [round(pose.p.x, 1e-4), round(pose.p.y, 1e-4), round(pose.p.z, 1e-4)],
      r: [round(pose.r.x, 1e-6), round(pose.r.y, 1e-6), round(pose.r.z, 1e-6), round(pose.r.w, 1e-6)],
      s: [round(pose.s.x, 1e-4), round(pose.s.y, 1e-4), round(pose.s.z, 1e-4)],
      // When it was made, on this tab's own clock: a receiver draws the places at their own pace by it.
      t: Math.round(t),
    };
    out(client.submit(item.path, intent, rid('w')));
    item.known = pose;
    item.dirty = false;
    item.lastSent = t;
    item.ownWrite = true;
  };

  const answerClaims = (item: Item, granted: boolean): void => {
    for (const c of item.claims.splice(0)) c.answer(granted);
  };
  const take = (item: Item): void => {
    if (item.token !== undefined || item.takeRid !== undefined) return;
    item.takeRid = rid('l');
    byRid.set(item.takeRid, item);
    out(client.leaseTake(item.path, item.takeRid));
  };

  return {
    claim(id) {
      const item = byId.get(id);
      if (!item) return Promise.resolve(true);
      const t = now();
      if (t < settleUntil || t < item.remoteUntil) return Promise.resolve(false);
      if (item.token !== undefined) return Promise.resolve(true);
      return new Promise<boolean>((answer) => {
        item.claims.push({ until: t + CLAIM_WAIT_MS, answer });
        take(item);
      });
    },

    hold(id, on) {
      const item = byId.get(id);
      if (!item) return;
      item.held = on;
      if (on) take(item);
    },

    drawnBehind() {
      const t = now();
      return [...items.values()].filter((item) => t < item.remoteUntil).map((item) => ({ id: item.e.id, behindMs: Math.round(DRAW_BEHIND_MS + item.offset - soonestOf(item)) }));
    },

    mayMove(id) {
      const item = byId.get(id);
      if (!item) return true;
      const t = now();
      if (t < settleUntil) return false;
      return t >= item.remoteUntil;
    },

    receive(events) {
      const t = now();
      for (const ev of events) {
        switch (ev.kind) {
          case 'welcomed': {
            // A new room (an arrival, or a room re-formed after its host left): leases are gone with the old one.
            for (const item of items.values()) {
              item.token = undefined;
              item.takeRid = undefined;
              // What this tab last wrote, it writes again, so the new room knows it.
              if (item.ownWrite) item.dirty = true;
            }
            // Where things were left is asked only of a room that keeps it (`ops`). One whose snapshot is a
            // document has said the document is all a joiner gets, and answers the question with a notice.
            if (ev.snapshotFrom !== 'ops') break;
            snapshotRid = rid('s');
            settleUntil = t + SETTLE_MS;
            out(client.snapshotRequest(snapshotRid));
            break;
          }
          case 'snapshot': {
            if (ev.rid !== snapshotRid) break;
            snapshotRid = undefined;
            settleUntil = -Infinity;
            for (const [path, stamp] of ev.paths) {
              const item = items.get(path);
              const got = item ? poseFromIntent(stamp.intent) : undefined;
              if (!item || !got || item.dirty || got.member === client.member()) continue;
              // At rest, wherever the room last had it: stood there at once.
              item.samples = [];
              place(item.e.node, got.pose);
              item.known = got.pose;
            }
            break;
          }
          case 'applied': {
            const item = items.get(ev.path);
            const got = item ? poseFromIntent(ev.intent) : undefined;
            if (!item || !got || got.member === client.member()) break;
            takeRemote(item, got.pose, t, got.made, got.member);
            break;
          }
          case 'lease': {
            const item = byRid.get(ev.rid);
            byRid.delete(ev.rid);
            if (!item) break;
            if (ev.granted) {
              item.token = ev.token;
              item.refreshed = t;
              answerClaims(item, true);
            } else {
              answerClaims(item, false);
              item.token = undefined;
              if (ev.code === 'LEASE_HELD') {
                // Someone else has it: this tab's move is undone, and their writes are drawn as they come.
                item.remoteUntil = t + REMOTE_QUIET_MS;
                const last = item.samples[item.samples.length - 1];
                place(item.e.node, last ? last.pose : item.known);
                item.dirty = false;
                item.ownWrite = false;
                follow(item, true);
              }
            }
            if (item.takeRid === ev.rid) item.takeRid = undefined;
            break;
          }
          default:
            break;
        }
      }
    },

    tick() {
      const t = now();
      if (t - windowStart >= SHARE_SEND_EVERY_MS) {
        windowStart = t;
        windowWrites = 0;
      }
      const due: Item[] = [];
      for (const item of items.values()) {
        const node = item.e.node;
        if (node.isDisposed()) continue;
        if (t < item.remoteUntil) {
          const pose = drawAt(item, t);
          if (pose) place(node, pose);
          continue;
        }
        if (item.following) {
          // They have stopped: it rests at their last place, and is this tab's to move again.
          const last = item.samples[item.samples.length - 1];
          if (last) place(node, last.pose);
          item.samples = [];
          item.known = poseOf(node);
          follow(item, false);
        }
        if (!samePose(poseOf(node), item.known)) {
          if (!item.dirty) item.dirty = true;
          item.lastLocalMove = t;
          item.restWritten = false;
          if (t >= settleUntil) take(item);
        }
        // A claim the room never answered is refused.
        if (item.claims.length > 0 && item.claims.every((c) => t >= c.until)) answerClaims(item, false);
        // A held thing is written now and then even when still, so the others keep knowing it is taken.
        if (item.held && item.token !== undefined && t - item.lastSent >= HELD_WRITE_EVERY_MS) item.dirty = true;
        // Come to rest: its place once more, a write's interval after the last, so the others stop it there.
        if (!item.dirty && !item.restWritten && item.token !== undefined && t - item.lastSent >= SHARE_SEND_EVERY_MS) {
          item.dirty = true;
          item.restWritten = true;
        }
        if (item.dirty && t - item.lastSent >= SHARE_SEND_EVERY_MS) due.push(item);
        if (item.token !== undefined) {
          if (!item.held && !item.dirty && t - item.lastLocalMove >= SHARE_RELEASE_AFTER_MS) {
            out(client.leaseRelease(item.token, rid('r')));
            item.token = undefined;
          } else if (t - item.refreshed >= REFRESH_EVERY_MS) {
            const r = rid('f');
            byRid.set(r, item);
            item.refreshed = t;
            out(client.leaseRefresh(item.token, r));
          }
        }
      }
      // Longest-waiting first, within the allowance.
      due.sort((a, b) => a.lastSent - b.lastSent);
      for (const item of due) {
        if (windowWrites >= WRITES_PER_INTERVAL) break;
        windowWrites += 1;
        write(item, t);
      }
    },
  };
}

/** A key every visitor reads the same from the document: an identifier the protocol's paths allow. */
const KEY = /^[A-Za-z0-9._:-]{1,128}$/;

/** What a document entity is called, and where it is in this world. */
interface DocEntity {
  tag?: string;
  id?: string;
  synchronizer?: string;
  children: readonly DocEntity[];
}

/**
 * The entities that opt in to the session `service` names (`<synchronizer service="…"/>`), keyed by what every
 * visitor reads the same: the entity's `id`, else its `tag` when no other entity in the document has it. One that
 * has neither, or is not in this world, stays local, said once.
 */
export function sharedEntitiesOf<E extends DocEntity>(
  roots: readonly E[],
  service: string,
  find: (entity: E) => { id: string; node: TransformNode } | undefined,
  warn: (message: string) => void,
): SharedEntity[] {
  const all: E[] = [];
  const walk = (list: readonly DocEntity[]): void => {
    for (const e of list) {
      all.push(e as E);
      walk(e.children);
    }
  };
  walk(roots);
  const tagCount = new Map<string, number>();
  for (const e of all) if (e.tag !== undefined) tagCount.set(e.tag, (tagCount.get(e.tag) ?? 0) + 1);
  const shared: SharedEntity[] = [];
  const keys = new Set<string>();
  for (const e of all) {
    if (e.synchronizer?.trim() !== service) continue;
    const name = e.tag ?? e.id ?? '(unnamed)';
    const key =
      e.id !== undefined && KEY.test(e.id)
        ? e.id
        : e.tag !== undefined && tagCount.get(e.tag) === 1 && KEY.test(e.tag)
          ? e.tag
          : undefined;
    if (key === undefined || keys.has(key)) {
      warn(`[webverse] worldsync: '${name}' is not shared: it needs an id, or a tag no other entity has, of letters, digits and . _ : -`);
      continue;
    }
    const found = find(e);
    if (!found) {
      warn(`[webverse] worldsync: '${name}' is not shared: it is not in the world yet`);
      continue;
    }
    keys.add(key);
    shared.push({ key, id: found.id, node: found.node });
  }
  return shared;
}
