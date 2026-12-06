// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Handing a world to a service's own page, and coming back from it
 * (docs/HANDOFF.md).
 *
 * A world the visitor made from their own file has no address. To get one,
 * the page sends the visitor, in this tab, to a service's own page with the
 * world's files in a form. The visitor signs in and posts there, and the
 * service sends them back here with the world's address. This page holds no
 * sign-in for any of it.
 *
 * No file reaches a service before the visitor has signed in there. So the
 * tab goes out twice. First by a plain navigation with no file, to ask
 * (`askAddress`); the service signs the visitor in and sends the tab back
 * `ready`, with a ticket. Then the form, with the ticket first. The ticket
 * is the service's and opaque here: it goes from the address into the form
 * and nowhere else, and is never noted, kept, shown or logged.
 *
 * Everything the page decides on the way out and on the way back is here:
 *
 *  - `readHandoffTarget`: where this deployment hands worlds over.
 *  - `askAddress`: where the tab goes first, with no file.
 *  - `buildHandover`, `submitHandover`: what is sent, and the form that
 *    carries it. The address to come back to is worked out from the page's
 *    own, never from anything a frame or a world supplied.
 *  - `readReturn`: what the page believes of the fragment it comes back
 *    with. Only a return this tab is waiting for, and only an address the
 *    page would open if the visitor typed it.
 *  - `notePending`, `keepWorld` and their readers: leaving unloads the page,
 *    so the tab notes that it left and the world's files are kept in the
 *    place the caller hands in, to be shown again if the visitor comes back
 *    without posting.
 *
 * Where notes and files are kept is the caller's to supply; this module
 * names no storage. The one piece of DOM is the form.
 */
import { importHandoff, readImportHandoff } from '../import/importHandoff';
import { IMPORT_PREFIX } from '../import/worldInMemory';
import { WORLD_PARAM } from './outerCore';

/** The key the tab's note is kept under. */
export const PENDING_KEY = 'webverse.handoff';
/** The fragment key that marks a return. */
export const RETURN_KEY = 'handoff';
/** The longest name handed over. */
export const MAX_NAME_LENGTH = 200;
/** The longest address this module takes or gives. */
const MAX_ADDRESS_LENGTH = 2048;
/** What a state is made of: what a form field and a fragment both carry unchanged. */
const STATE = /^[A-Za-z0-9_-]{16,128}$/;
/** What a ticket is made of. It is the service's and means nothing here; this is only what may be put in a form field unread. */
const TICKET = /^[A-Za-z0-9_.-]{1,200}$/;
/** The version of the hand-over a form with a ticket is. */
const TICKET_VERSION = '2';
/** Every fragment key a return may use; all are removed together. */
const RETURN_KEYS = [RETURN_KEY, 'state', 'world', 'page', 'visibility', 'ticket'];

/** Where a deployment hands worlds over. */
export interface HandoffTarget {
  /** The address the form is posted to. */
  address: string;
  origin: string;
  /** The host's name, for the page to show. */
  host: string;
}

/** A world as the page holds it: a title and the folder's files. */
export interface HandoverWorld {
  title: string;
  files: ReadonlyArray<{ path: string; bytes: Uint8Array }>;
}

/** A hand-over ready to submit. */
export interface Handover {
  /** The service's address. */
  action: string;
  state: string;
  /** The text fields, in the order they are sent. */
  fields: Array<[string, string]>;
  /** The files, in the order the manifest names them. */
  files: Array<{ path: string; bytes: Uint8Array }>;
}

/**
 * What a return says. `ready`: the visitor is signed in at the service, and
 * the form may be sent with this ticket. `posted`: the world has an address.
 * The other two carry nothing.
 */
export type HandoffReturn =
  | { kind: 'ready'; ticket: string }
  | { kind: 'posted'; world: string; page?: string; visibility: 'public' | 'restricted' }
  | { kind: 'back' }
  | { kind: 'refused' };

/** Where the tab keeps its note: this tab's session, handed in by the page. */
export interface TabNotes {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** The note: enough to know a return as this tab's, and to name the world. */
export interface PendingHandoff {
  state: string;
  name: string;
  /** The origin of the service the tab left for. A return is believed only of that site. */
  service?: string;
  /**
   * Which step the tab is waiting on: `asking`, it went to the service with
   * no file and waits to come back ready; `sent`, the form has gone. A
   * ready return is acted on only while asking, so the form goes once.
   */
  step?: 'asking' | 'sent';
  /** Whether the visitor ticked Only People I Allow before leaving: the form is built after the tab comes back. */
  restricted?: boolean;
}

/** Where the world's files are kept meanwhile: the page origin's cache, handed in by the page. */
export interface KeptStore {
  put(url: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(url: string): Promise<Uint8Array | null>;
  delete(url: string): Promise<void>;
}

/** What the form needs of the browser. */
export interface FormEnv {
  document: Document;
  File: typeof File;
  DataTransfer: typeof DataTransfer;
}

const isThisMachine = (hostname: string): boolean => hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';

/** `address` parsed, when it is a plain web address: https, or http on this machine, with no name or password in it. */
function plainWebAddress(address: unknown): URL | null {
  if (typeof address !== 'string' || address.length > MAX_ADDRESS_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (!(url.protocol === 'https:' || (url.protocol === 'http:' && isThisMachine(url.hostname)))) return null;
  return url.username === '' && url.password === '' ? url : null;
}

/** The service at `address`, or null when it is not an address a world is handed to. */
export function handoffTarget(address: unknown): HandoffTarget | null {
  const url = plainWebAddress(address);
  if (url === null || url.hash !== '' || (address as string).includes('#')) return null;
  return { address: url.href, origin: url.origin, host: url.host };
}

/** The deployment's `{ "publish": { "handoff": "<address>" } }`; null without a usable one. */
export function readHandoffTarget(json: unknown): HandoffTarget | null {
  const publish = json !== null && typeof json === 'object' ? (json as { publish?: unknown }).publish : undefined;
  if (publish === null || typeof publish !== 'object') return null;
  return handoffTarget((publish as { handoff?: unknown }).handoff);
}

/**
 * Where the visitor comes back to: the page's own address, with no fragment
 * and without a world a link named in its query, so a return lands on the
 * page and not in some other world. Null for a page with no web address.
 */
export function returnAddress(pageHref: string): string | null {
  const url = plainWebAddress(pageHref);
  if (url === null) return null;
  url.hash = '';
  url.searchParams.delete(WORLD_PARAM);
  return url.href;
}

const STATE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** A fresh state: 24 random bytes as 32 characters. `random` fills the bytes it is given (`crypto.getRandomValues`). */
export function newState(random: (into: Uint8Array) => Uint8Array): string {
  const raw = random(new Uint8Array(24));
  let out = '';
  for (let i = 0; i < raw.length; i += 3) {
    const n = (raw[i]! << 16) | (raw[i + 1]! << 8) | raw[i + 2]!;
    out += STATE_ALPHABET[(n >> 18) & 63]! + STATE_ALPHABET[(n >> 12) & 63]! + STATE_ALPHABET[(n >> 6) & 63]! + STATE_ALPHABET[n & 63]!;
  }
  return out;
}

/** A name as one short line of text. */
const oneLine = (text: string): string =>
  text
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH)
    .trim();

/**
 * Where the tab goes first, with no file: the service's hand-over address
 * with the page's own address to come back to and the tab's state, and
 * nothing else. Null for a page with no address to come back to, or a
 * state the service would not give back.
 */
export function askAddress(target: HandoffTarget, pageHref: string, state: string): string | null {
  const returnTo = returnAddress(pageHref);
  if (returnTo === null || !STATE.test(state)) return null;
  const url = new URL(target.address);
  url.searchParams.set('return_to', returnTo);
  url.searchParams.set('state', state);
  return url.href;
}

/**
 * The hand-over of `world` to `target`, by a page at `pageHref`.
 *
 * Refused, with why as a word for the page to put into its own:
 * `not-a-world` (not a world folder as the page checks any handed to it, or
 * a path named twice), `no-return` (the page has no address to come back
 * to), `no-state` (a state the service would not give back).
 */
export function buildHandover(o: {
  target: HandoffTarget;
  /** The page's own address (`location.href`). */
  pageHref: string;
  world: HandoverWorld;
  /** What the visitor wrote in Name; empty, the world's own title is used. */
  name: string;
  /** Only People I Allow. */
  restricted: boolean;
  state: string;
  /** The ticket the service gave when the tab came back ready. With one, it and the version are the first two fields. */
  ticket?: string;
}): Handover | { refused: 'not-a-world' | 'no-return' | 'no-state' | 'no-ticket' } {
  if (!STATE.test(o.state)) return { refused: 'no-state' };
  if (o.ticket !== undefined && !TICKET.test(o.ticket)) return { refused: 'no-ticket' };
  const returnTo = returnAddress(o.pageHref);
  if (returnTo === null) return { refused: 'no-return' };
  const world = readImportHandoff(importHandoff(o.world.title, o.world.files));
  if (world === null || new Set(world.files.map((f) => f.path)).size !== world.files.length) return { refused: 'not-a-world' };
  const manifest = { files: world.files.map((f) => ({ path: f.path, bytes: f.bytes.byteLength })) };
  return {
    action: o.target.address,
    state: o.state,
    fields: [
      ...(o.ticket !== undefined ? ([['ticket', o.ticket], ['version', TICKET_VERSION]] as Array<[string, string]>) : []),
      ['return_to', returnTo],
      ['state', o.state],
      ['name', oneLine(o.name) || oneLine(world.title)],
      ['visibility', o.restricted ? 'restricted' : 'public'],
      ['manifest', JSON.stringify(manifest)],
    ],
    files: world.files.map((f) => ({ path: f.path, bytes: f.bytes })),
  };
}

/**
 * Submits `handover` as a form, which takes this tab to the service's page.
 *
 * A real form and not a request made by script: the browser then goes to
 * the service with the files in hand, so the service's page is the next
 * thing the visitor sees, and the service can tie the files to this browser
 * with a cookie of its own. The files are given to a file input through a
 * `DataTransfer`, the one way a script can fill one. Each file's name is
 * the same word: paths are in the manifest.
 */
export function submitHandover(env: FormEnv, handover: Handover): void {
  const doc = env.document;
  const form = doc.createElement('form');
  form.method = 'post';
  form.enctype = 'multipart/form-data';
  form.action = handover.action;
  form.target = '_self';
  form.hidden = true;
  for (const [name, value] of handover.fields) {
    const input = doc.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.append(input);
  }
  const files = doc.createElement('input');
  files.type = 'file';
  files.name = 'file';
  files.multiple = true;
  const transfer = new env.DataTransfer();
  for (const f of handover.files) transfer.items.add(new env.File([f.bytes as BlobPart], 'file', { type: 'application/octet-stream' }));
  files.files = transfer.files;
  form.append(files);
  doc.body.append(form);
  form.submit();
}

/**
 * What the fragment `hash` says of a hand-over, or null when it says
 * nothing this page believes.
 *
 * `state` is the one this tab noted when it left (`readPending`); a return
 * with any other, or when the tab noted none, is a link someone made and
 * is ignored. `opens` is the page's own answer to "would this address open
 * if it were typed in the bar?"; a posted world's address is taken only
 * then. The answer holds a return's own fields and nothing else that was
 * in the fragment.
 *
 * `service` is the origin of the service the tab left for, when the tab
 * noted it. A posted world, and its page when one is named, have to be on
 * that origin: a service says where it put a place on its own site, and
 * has no word on any other. A return that names another site for either is
 * not believed at all.
 */
export function readReturn(hash: string, state: string | null, opens: (address: string) => boolean, service?: string): HandoffReturn | null {
  if (state === null || !STATE.test(state)) return null;
  let said: URLSearchParams;
  try {
    said = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  } catch {
    return null;
  }
  const kind = said.get(RETURN_KEY);
  if (said.get('state') !== state) return null;
  if (kind === 'back' || kind === 'refused') return { kind };
  if (kind === 'ready') {
    // A ticket is carried unread. One that is not made of what a ticket is made of is not put in a form.
    const ticket = said.get('ticket');
    return ticket !== null && TICKET.test(ticket) ? { kind, ticket } : null;
  }
  if (kind !== 'posted') return null;
  const world = said.get('world') ?? '';
  const visibility = said.get('visibility');
  if (visibility !== 'public' && visibility !== 'restricted') return null;
  const worldAt = world === '' ? null : plainWebAddress(world);
  if (worldAt === null || !opens(world)) return null;
  const pageAt = plainWebAddress(said.get('page'));
  if (service !== undefined) {
    if (worldAt.origin !== service) return null;
    if (said.has('page') && pageAt?.origin !== service) return null;
  }
  const page = pageAt?.href;
  return { kind: 'posted', world, ...(page !== undefined ? { page } : {}), visibility };
}

/** `hash` without a return in it, so a reload does not read the same return again. Unchanged when it holds none. */
export function withoutReturn(hash: string): string {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const said = new URLSearchParams(raw);
  if (!said.has(RETURN_KEY)) return hash;
  const kept = raw.split('&').filter((pair) => pair !== '' && !RETURN_KEYS.includes(decodeKey(pair.split('=')[0]!)));
  return kept.length === 0 ? '' : `#${kept.join('&')}`;
}

function decodeKey(key: string): string {
  try {
    return decodeURIComponent(key.replace(/\+/g, ' '));
  } catch {
    return key;
  }
}

/** Notes that this tab handed a world over. A browser that keeps no notes is not an error: the return is then not believed. */
export function notePending(notes: TabNotes, pending: PendingHandoff): void {
  try {
    // Field by field: whatever else the caller's object holds is not written.
    notes.setItem(
      PENDING_KEY,
      JSON.stringify({
        state: pending.state,
        name: pending.name,
        ...(pending.service !== undefined ? { service: pending.service } : {}),
        ...(pending.step !== undefined ? { step: pending.step } : {}),
        ...(pending.restricted === true ? { restricted: true } : {}),
      }),
    );
  } catch {
    // Nothing kept.
  }
}

/** The note, read as a stranger wrote it; null when there is none. */
export function readPending(notes: TabNotes): PendingHandoff | null {
  try {
    const raw = notes.getItem(PENDING_KEY);
    const note = raw ? (JSON.parse(raw) as { state?: unknown; name?: unknown; service?: unknown; step?: unknown; restricted?: unknown } | null) : null;
    if (note === null || typeof note !== 'object' || typeof note.state !== 'string' || !STATE.test(note.state)) return null;
    if (typeof note.name !== 'string' || note.name.length > MAX_NAME_LENGTH) return null;
    // A step is one of two words or it is none; the tick is true or it is not there.
    const more: Pick<PendingHandoff, 'step' | 'restricted'> = {
      ...(note.step === 'asking' || note.step === 'sent' ? { step: note.step } : {}),
      ...(note.restricted === true ? { restricted: true } : {}),
    };
    if (note.service === undefined) return { state: note.state, name: note.name, ...more };
    // Where the tab was going is an origin, whole and nothing more, or the note is not one this page wrote.
    if (typeof note.service !== 'string' || plainWebAddress(note.service)?.origin !== note.service) return null;
    return { state: note.state, name: note.name, service: note.service, ...more };
  } catch {
    return null;
  }
}

export function clearPending(notes: TabNotes): void {
  try {
    notes.removeItem(PENDING_KEY);
  } catch {
    // Nothing kept.
  }
}

const keptBase = (scopeUrl: string): string => new URL(`${IMPORT_PREFIX}handoff/`, scopeUrl).href;
const keptManifest = (scopeUrl: string): string => `${keptBase(scopeUrl)}manifest.json`;
const keptFile = (scopeUrl: string, index: number): string => `${keptBase(scopeUrl)}files/${index}`;

interface KeptManifest {
  title: string;
  paths: string[];
}

async function readKeptManifest(store: KeptStore, scopeUrl: string): Promise<KeptManifest | null> {
  try {
    const raw = await store.get(keptManifest(scopeUrl));
    const m = raw ? (JSON.parse(new TextDecoder().decode(raw)) as Partial<KeptManifest> | null) : null;
    if (m === null || typeof m !== 'object' || typeof m.title !== 'string' || !Array.isArray(m.paths)) return null;
    return { title: m.title, paths: m.paths.filter((p): p is string => typeof p === 'string') };
  } catch {
    return null;
  }
}

/** Removes whatever is kept: the manifest first, so what is left is never read as a world. */
async function dropKept(store: KeptStore, scopeUrl: string, count: number): Promise<void> {
  try {
    await store.delete(keptManifest(scopeUrl));
    for (let i = 0; i < count; i += 1) await store.delete(keptFile(scopeUrl, i));
  } catch {
    // What cannot be removed is overwritten by the next world kept, and is never read without a manifest.
  }
}

/**
 * Keeps `world` under the page's own import folder (`scopeUrl` is the
 * folder the page is served from), in place of any kept before. True when
 * all of it was kept. False, with nothing left kept, when the browser would
 * not: the page may still hand the world over, and says, if the visitor
 * comes back without posting, that the file has to be opened again.
 */
export async function keepWorld(store: KeptStore, scopeUrl: string, world: HandoverWorld): Promise<boolean> {
  const before = await readKeptManifest(store, scopeUrl);
  if (before !== null) await dropKept(store, scopeUrl, before.paths.length);
  let put = 0;
  try {
    for (const f of world.files) {
      await store.put(keptFile(scopeUrl, put), f.bytes, 'application/octet-stream');
      put += 1;
    }
    // Written last: files without a manifest are not a kept world.
    const manifest: KeptManifest = { title: world.title, paths: world.files.map((f) => f.path) };
    await store.put(keptManifest(scopeUrl), new TextEncoder().encode(JSON.stringify(manifest)), 'application/json');
    return true;
  } catch {
    await dropKept(store, scopeUrl, put + 1);
    return false;
  }
}

/**
 * The kept world, taken once: what is kept is removed whether or not it is
 * given back. Null when nothing is kept, or when what is kept is no longer
 * a whole world as the page checks any world handed to it.
 */
export async function takeKeptWorld(store: KeptStore, scopeUrl: string): Promise<HandoverWorld | null> {
  const manifest = await readKeptManifest(store, scopeUrl);
  if (manifest === null) return null;
  const files: Array<{ path: string; bytes: Uint8Array }> = [];
  let whole = true;
  try {
    for (let i = 0; i < manifest.paths.length; i += 1) {
      const bytes = await store.get(keptFile(scopeUrl, i));
      if (bytes === null) {
        whole = false;
        break;
      }
      files.push({ path: manifest.paths[i]!, bytes });
    }
  } catch {
    whole = false;
  }
  await dropKept(store, scopeUrl, manifest.paths.length);
  return whole ? readImportHandoff(importHandoff(manifest.title, files)) : null;
}
