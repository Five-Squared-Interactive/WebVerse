// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The host's side of a hosted start: binding the one StraightFour element it
 * made, and keeping what StraightFour writes.
 *
 * The host puts a fresh secret in the element's address fragment. When the
 * element's own window posts `ready` with that secret, the host makes a
 * channel, keeps one end and hands the other over with the start message.
 * The host cannot check the sender's origin (with no rights StraightFour
 * posts from origin "null", as every such page does), so it checks the
 * secret and that the message came from its own element's window.
 *
 * One port per element, ever. A second `ready`, a wrong secret from the
 * element, or a second load of the element is a document other than the one
 * the host started: the port is closed and the host is told to let the
 * element go, so a replacement document can never take over.
 */
import { HOST_AREAS, type HostArea } from './straightFourHost';
import type { BeginMessage, StartMessage, StartWindowMessage } from './portHost';
import type { HandedDocument } from './startDocument';

/** The longest key and value the host keeps for StraightFour, in characters. */
export const MAX_KEY_LENGTH = 512;
export const MAX_VALUE_LENGTH = 1_000_000;

/** A fresh secret: 32 random bytes, base64url, as `secretOf` reads it. */
export function makeSecret(random: (length: number) => Uint8Array): string {
  const bytes = random(32);
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

type MessageLike = { source: unknown; data: unknown; ports: readonly unknown[] };
/** A port as the host keeps it. */
interface KeptPort {
  postMessage(message: unknown): void;
  close(): void;
  addEventListener(type: 'message', listener: (e: { data: unknown }) => void): void;
  start?(): void;
}

const AREAS = new Set<string>(HOST_AREAS);

/** A write from StraightFour, or null when it is not one the host keeps. */
function writeOf(data: unknown): { lasting: boolean; area: HostArea; key: string; value: string | null } | null {
  if (data === null || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.type !== 'store' || typeof d.lasting !== 'boolean' || typeof d.area !== 'string' || !AREAS.has(d.area)) return null;
  if (typeof d.key !== 'string' || d.key.length > MAX_KEY_LENGTH) return null;
  if (d.value !== null && (typeof d.value !== 'string' || d.value.length > MAX_VALUE_LENGTH)) return null;
  return { lasting: d.lasting, area: d.area as HostArea, key: d.key, value: d.value as string | null };
}

export interface BoundStraightFour {
  /** Tell the binding the element loaded (its `load` event): a second load lets it go. */
  loaded(): void;
  /** Close the port and stop listening. */
  close(): void;
  /** Send `message` on the port once StraightFour has been started on it; false before that, or once let go. */
  post(message: unknown): boolean;
  /** Hear what StraightFour sends on the port other than its writes, which the host keeps. */
  onMessage(handler: (data: unknown) => void): void;
  /** Give a StraightFour bound with no world (a spare) the world it opens, once; a second is ignored. */
  assign(start: HostedStart): void;
}

/** What StraightFour is to open, and its start document as the host is fetching it. */
export type HostedStart = Pick<StartMessage, 'world'> & { document?: Promise<HandedDocument>; pass?: string; editPass?: string; edits?: true };

/** The element's window as the host posts the start to it. */
export interface StraightFourWindow {
  postMessage(message: unknown, target: string, transfer: readonly unknown[]): void;
}

export function bindStraightFour(o: {
  secret: string;
  /** The element's window, or null once it has none. */
  frameWindow: () => StraightFourWindow | null;
  /** The host window's message events. */
  listen: (handler: (e: MessageLike) => void) => () => void;
  /** A fresh channel: the host keeps `port1`, StraightFour gets `port2`. */
  channel: () => { port1: unknown; port2: unknown };
  /** What StraightFour is to open; left out for a spare, which is given it later (`assign`). */
  start?: HostedStart;
  /** An area as the host keeps it now, lasting or for the tab. */
  snapshot: (lasting: boolean, area: HostArea) => Record<string, string>;
  /** Keep a write: a value, or null to remove the key. */
  write: (lasting: boolean, area: HostArea, key: string, value: string | null) => void;
  /** The element is not the document the host started: remove it. */
  onBreach: (why: string) => void;
}): BoundStraightFour {
  let port: KeptPort | null = null;
  let loads = 0;
  let done = false;
  /** StraightFour has begun: `begin` went on the port. */
  let started = false;
  let heard: ((data: unknown) => void) | undefined;
  let stop: () => void = () => {};
  /** The world it opens, once known; and whether `begin` is on its way. */
  let given: HostedStart | undefined = o.start;
  let beginning = false;

  // The areas as the host keeps them, after the start document: the folder it binds is known by then.
  const areasNow = (): { areas: Partial<Record<HostArea, Record<string, string>>>; session: Partial<Record<HostArea, Record<string, string>>> } => {
    const areas: Partial<Record<HostArea, Record<string, string>>> = {};
    const session: Partial<Record<HostArea, Record<string, string>>> = {};
    for (const a of HOST_AREAS) {
      areas[a] = o.snapshot(true, a);
      session[a] = o.snapshot(false, a);
    }
    return { areas, session };
  };
  /** Once StraightFour has its port and the host has its world: the world, what is kept and the start document. */
  const begin = (): void => {
    if (done || beginning || port === null || given === undefined) return;
    beginning = true;
    const start = given;
    const send = (document: HandedDocument | undefined): void => {
      if (done || port === null) return;
      const message: BeginMessage = { type: 'begin', world: start.world, ...areasNow(), ...(document ? { document } : {}), ...(start.pass ? { pass: start.pass } : {}), ...(start.editPass ? { editPass: start.editPass } : {}), ...(start.edits ? { edits: true as const } : {}) };
      port.postMessage(message);
      started = true;
    };
    if (start.document === undefined) send(undefined);
    else void start.document.then(send, () => send({ url: start.world, failed: true }));
  };

  const close = () => {
    done = true;
    stop();
    port?.close();
    port = null;
  };
  const breach = (why: string) => {
    if (done) return;
    close();
    o.onBreach(why);
  };

  stop = o.listen((e) => {
    const frame = o.frameWindow();
    if (done || frame === null || e.source !== frame) return;
    // The handshake is `ready` with a secret. StraightFour's own messages to the page around it (a `ready` among
    // them, once started) carry none, and are not a start, nor a wrong secret.
    const d = e.data as { type?: unknown; secret?: unknown } | null;
    if (d === null || typeof d !== 'object' || d.type !== 'ready' || typeof d.secret !== 'string') return;
    if (port !== null) return breach('a second ready');
    if (d.secret !== o.secret) return breach('a ready with the wrong secret');
    const { port1, port2 } = o.channel();
    port = port1 as KeptPort;
    port.addEventListener('message', (m) => {
      const w = writeOf(m.data);
      if (w) o.write(w.lasting, w.area, w.key, w.value);
      else if ((m.data as { type?: unknown } | null)?.type !== 'store') heard?.(m.data);
    });
    port.start?.();
    // The element has no origin to name: the port goes only to its own window, which the secret has just shown is
    // ours, in this same turn, and nothing else of the visit with it. A document the element navigated to later
    // never holds it. Everything else goes on the port.
    const start: StartWindowMessage = { type: 'start' };
    frame.postMessage(start, '*', [port2]);
    begin();
  });

  return {
    loaded: () => {
      loads++;
      if (loads > 1) breach('a second load');
    },
    close,
    post(message) {
      if (done || !started || port === null) return false;
      port.postMessage(message);
      return true;
    },
    onMessage(handler) {
      heard = handler;
    },
    assign(start) {
      if (given !== undefined) return;
      given = start;
      begin();
    },
  };
}
