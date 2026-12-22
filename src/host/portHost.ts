// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * StraightFour's side of a hosted start: how it finds its host, and the
 * areas it keeps through it.
 *
 * Its host put a secret in StraightFour's address fragment. StraightFour
 * posts `ready` with that secret to its parent, and the parent hands back one
 * port with the world to open (`start`), in the turn it checks the secret.
 * Everything after travels on that port: first what the host keeps and the
 * world's start document (`begin`), then StraightFour starts. StraightFour
 * trusts its host by construction: whoever embeds it is its host.
 *
 * Hosted, StraightFour reads each area from what `begin` gave it,
 * synchronously, as the browser's storage reads, and sends every write to
 * the host, which keeps it.
 *
 * Zero imports but types.
 */
import { HOST_AREAS, type HostArea, type HostStore, type StraightFourHost } from './straightFourHost';
import { handedDocumentOf, type HandedDocument } from './startDocument';

/** The fragment's name for the secret. */
export const HANDSHAKE_PARAM = 'secret';
/** A secret as it is written: base64url, 43 characters for 32 bytes, up to 64. */
const SECRET = /^[A-Za-z0-9_-]{32,64}$/;

/** The secret in a fragment (`#…secret=<secret>…`), or null when there is none or it is not one. */
export function secretOf(hash: string): string | null {
  const body = hash.startsWith('#') ? hash.slice(1) : hash;
  for (const part of body.split('&')) {
    const eq = part.indexOf('=');
    if (eq < 0 || part.slice(0, eq) !== HANDSHAKE_PARAM) continue;
    const value = part.slice(eq + 1);
    return SECRET.test(value) ? value : null;
  }
  return null;
}

/** The areas as the start message carries them: each a plain record of text. */
export type AreaSnapshot = Partial<Record<HostArea, Record<string, string>>>;

/** What the host sends StraightFour's window, with the port: nothing else of the visit. */
export interface StartWindowMessage {
  type: 'start';
}

/** What the host then sends on the port, before anything else: the world, what it keeps, and the start document. */
export interface BeginMessage {
  type: 'begin';
  /** The world to open; empty for a StraightFour that opens what it is handed (a file's). */
  world: string;
  /** Each lasting area as the host keeps it. */
  areas: AreaSnapshot;
  /** Each area kept for the tab, as the host keeps it. */
  session: AreaSnapshot;
  /** The world's start document as the host fetched it (startDocument.ts); StraightFour does not fetch it itself. */
  document?: HandedDocument;
  /** The world's pass, when its host gave one (net/worldPass.ts): sent with that world's own files and room ticket alone. */
  pass?: string;
  /** An edit pass for the world's store, when its host gave one (net/editPass.ts): the frame writes with it alone. */
  editPass?: string;
  /** The host can ask this world's host for an edit pass (net/editPass.ts): only then does "sign in to edit" ask it. */
  edits?: true;
}

/** What StraightFour starts on, from `begin`. */
export interface StartMessage {
  type: 'start';
  /** The world to open. */
  world: string;
  /** Each lasting area as the host keeps it. */
  areas: AreaSnapshot;
  /** Each area kept for the tab, as the host keeps it. */
  session: AreaSnapshot;
  /** The world's start document as the host fetched it (startDocument.ts); StraightFour does not fetch it itself. */
  document?: HandedDocument;
  /** The world's pass, when its host gave one: sent with that world's own files and room ticket alone. */
  pass?: string;
  /** An edit pass for the world's store, when its host gave one: the frame writes with it alone. */
  editPass?: string;
  /** The host can ask this world's host for an edit pass. */
  edits?: true;
}

/** A write StraightFour sends its host: a value, or null to remove the key. */
export interface StoreMessage {
  type: 'store';
  lasting: boolean;
  area: HostArea;
  key: string;
  value: string | null;
}

/** A port as StraightFour uses it. */
export interface HostPort {
  postMessage(message: unknown): void;
}

/** The port as handed over: StraightFour listens on it for `begin`. */
interface ReceivedPort extends HostPort {
  addEventListener(type: 'message', listener: (e: { data: unknown }) => void): void;
  removeEventListener(type: 'message', listener: (e: { data: unknown }) => void): void;
  start?(): void;
}

type MessageLike = { source: unknown; data: unknown; ports: readonly unknown[] };

const isRecordOfText = (v: unknown): v is Record<string, string> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) && Object.values(v as object).every((x) => typeof x === 'string');

/** The areas of a start message that are areas and hold only text; anything else is left out. */
function areasOf(raw: unknown): AreaSnapshot {
  const out: AreaSnapshot = {};
  if (raw === null || typeof raw !== 'object') return out;
  for (const area of HOST_AREAS) {
    const v = (raw as Record<string, unknown>)[area];
    if (isRecordOfText(v)) out[area] = { ...v };
  }
  return out;
}

const isStart = (data: unknown): boolean => data !== null && typeof data === 'object' && (data as Record<string, unknown>).type === 'start';

function beginOf(data: unknown): BeginMessage | null {
  if (data === null || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.type !== 'begin' || typeof d.world !== 'string') return null;
  const document = handedDocumentOf(d.document);
  const pass = typeof d.pass === 'string' && d.pass !== '' ? d.pass : undefined;
  const editPass = typeof d.editPass === 'string' && d.editPass !== '' ? d.editPass : undefined;
  return {
    type: 'begin',
    world: d.world,
    areas: areasOf(d.areas),
    session: areasOf(d.session),
    ...(document ? { document } : {}),
    ...(pass ? { pass } : {}),
    ...(editPass ? { editPass } : {}),
    ...(d.edits === true ? { edits: true as const } : {}),
  };
}

/** One area kept in memory, every write also sent to the host. */
function mirror(port: HostPort, lasting: boolean, area: HostArea, initial: Record<string, string> | undefined): HostStore {
  const kept = new Map(Object.entries(initial ?? {}));
  const tell = (key: string, value: string | null) => port.postMessage({ type: 'store', lasting, area, key, value } satisfies StoreMessage);
  return {
    getItem: (key) => kept.get(String(key)) ?? null,
    setItem: (key, value) => {
      const k = String(key);
      const v = String(value);
      kept.set(k, v);
      tell(k, v);
    },
    removeItem: (key) => {
      const k = String(key);
      if (!kept.delete(k)) return;
      tell(k, null);
    },
    key: (index) => [...kept.keys()][index] ?? null,
    get length() {
      return kept.size;
    },
  };
}

/** StraightFour's host over a port, its areas as the start message gave them. */
export function portHost(port: HostPort, start: Pick<StartMessage, 'areas' | 'session'>): StraightFourHost {
  const lasting = new Map(HOST_AREAS.map((a) => [a, mirror(port, true, a, start.areas[a])]));
  const session = new Map(HOST_AREAS.map((a) => [a, mirror(port, false, a, start.session[a])]));
  return { mode: 'hosted', store: (a) => lasting.get(a), session: (a) => session.get(a) };
}

/**
 * A renewed world pass from the host, on the port after `begin`: `{ type: 'pass', pass }`. The world's pass lasts
 * minutes, and the host renews it while the world is open (net/passKeeping.ts); nothing else on the port is one.
 */
export function onPassRenewed(port: HostPort, renewed: (pass: string) => void): void {
  (port as ReceivedPort).addEventListener('message', (m) => {
    const d = m.data as { type?: unknown; pass?: unknown } | null;
    if (d !== null && typeof d === 'object' && d.type === 'pass' && typeof d.pass === 'string' && d.pass !== '') renewed(d.pass);
  });
}

/**
 * Start under a host: post `ready` with the secret to the parent, take the one
 * port the parent hands over, and resolve with the host and the start once
 * `begin` comes on that port with the world. A message from anyone else, or
 * without exactly one port, is not the start. A spare waits there until it is
 * given its world.
 */
export function startHosted(o: {
  secret: string;
  parent: { postMessage(message: unknown, target: string): void };
  listen: (handler: (e: MessageLike) => void) => () => void;
}): Promise<{ host: StraightFourHost; start: StartMessage; port: HostPort }> {
  return new Promise((resolve) => {
    const stop = o.listen((e) => {
      if (e.source !== o.parent || e.ports.length !== 1) return;
      if (!isStart(e.data)) return;
      stop();
      const port = e.ports[0] as ReceivedPort;
      const onBegin = (m: { data: unknown }): void => {
        const begin = beginOf(m.data);
        if (!begin) return;
        port.removeEventListener('message', onBegin);
        const start: StartMessage = { type: 'start', world: begin.world, areas: begin.areas, session: begin.session, ...(begin.document ? { document: begin.document } : {}), ...(begin.pass ? { pass: begin.pass } : {}), ...(begin.editPass ? { editPass: begin.editPass } : {}), ...(begin.edits ? { edits: true as const } : {}) };
        resolve({ host: portHost(port, start), start, port });
      };
      port.addEventListener('message', onBegin);
      port.start?.();
    });
    // StraightFour has no origin of its own and cannot name its parent's: the secret is what the host checks.
    o.parent.postMessage({ type: 'ready', secret: o.secret }, '*');
  });
}
