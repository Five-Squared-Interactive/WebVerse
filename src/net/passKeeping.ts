// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A restricted world's pass, held by the WebVerse page for as long as the world is open in the tab (code-split:
 * fetched when a world has a pass, or the tab kept one, never on the page's first paint).
 *
 * - It is kept in the tab's own notes, for the world it is for, so a reload opens the world again without going back
 *   to its host. It lasts ten minutes from when it came, and a kept pass that has run out is not given back.
 * - Before it runs out it is renewed at the world's host, with the pass and the renewal secret the host gave with it.
 *   The secret stays here: never sent with the world's files, nor handed to the frame, so a pass seen on its way to
 *   them cannot be renewed. Each renewal gives a fresh secret. The host's gate decides again each time, so a visitor
 *   taken off the world's list is refused at once, and then the pass is forgotten. A pass given with no secret is
 *   kept, and runs out.
 * - Each renewed pass goes to the world's frame, which sends it from then on.
 * - Opened with no pass, the page goes to the world's host for one, and not again for that world within a minute:
 *   a host that admits the visitor and a world that still refuses them never send the tab round and round.
 */
import { WORLD_PASS_HEADER } from './worldPass';
import { HANDED_OFF_KEY, WORLD_PASS_KEY, type OuterStorage } from '../outer/outerStore';

/** How long a world pass lasts from when it came, in ms: the host's own term for it. */
export const PASS_LASTS_MS = 10 * 60_000;
/** When a held pass is renewed, in ms after it came: well before it runs out, with time to ask again. */
export const RENEW_AFTER_MS = 7 * 60_000;
/** How soon a pass that is already due is renewed, in ms: time for the world's frame to have started. */
const FIRST_AT_LEAST_MS = 3000;
/** How soon the host is asked again when it could not be asked, in ms. */
const ASK_AGAIN_MS = 30_000;
/** How soon a renewed pass is handed again to a frame that was not ready for it, in ms. */
const HAND_AGAIN_MS = 2000;
/** How long after going to a world's host for a pass the page does not go again for it, in ms. */
const HAND_OFF_AGAIN_MS = 60_000;

/** A pass as the tab keeps it: the world it is for, the pass, when it came (ms since the epoch), and its renewal secret. */
export interface KeptPass {
  worldUrl: string;
  pass: string;
  at: number;
  renew?: string | undefined;
}

function write(notes: OuterStorage | null, key: string, value: string | null): void {
  try {
    if (value === null) notes?.removeItem(key);
    else notes?.setItem(key, value);
  } catch {
    // A tab that keeps nothing: the pass lasts as long as the page.
  }
}

function read(notes: OuterStorage | null, key: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(notes?.getItem(key) ?? 'null');
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const isWorldAddress = (v: unknown): v is string => typeof v === 'string' && /^https?:\/\//.test(v);

/** Keeps `kept` in the tab's notes, in place of any pass kept before. */
export function keepPass(notes: OuterStorage | null, kept: KeptPass): void {
  write(notes, WORLD_PASS_KEY, JSON.stringify(kept));
}

/** The pass the tab keeps, while it lasts; null for none, a spoiled one, or one that has run out. */
export function keptPass(notes: OuterStorage | null, now: number): KeptPass | null {
  const k = read(notes, WORLD_PASS_KEY);
  if (k === null || !isWorldAddress(k.worldUrl) || typeof k.pass !== 'string' || !/^\S+$/.test(k.pass) || typeof k.at !== 'number') return null;
  if (k.renew !== undefined && typeof k.renew !== 'string') return null;
  if (k.at > now || now - k.at >= PASS_LASTS_MS - 30_000) return null;
  return { worldUrl: k.worldUrl, pass: k.pass, at: k.at, ...(typeof k.renew === 'string' ? { renew: k.renew } : {}) };
}

/**
 * A fresh pass and secret for the world in `folder`, asked beside its document with `pass`, and `renew` (its renewal
 * secret) in the body: no cookies, and no redirect followed. `refused` when the host says no; null when it could not
 * be asked, or answered something else.
 */
export async function renewWorldPass(fetchImpl: typeof fetch, folder: string, pass: string, renew: string): Promise<{ pass: string; renew: string } | 'refused' | null> {
  try {
    const res = await fetchImpl(`${folder}world-pass`, { method: 'POST', credentials: 'omit', redirect: 'error', headers: { [WORLD_PASS_HEADER]: pass }, body: renew });
    if (res.status === 401 || res.status === 403 || res.status === 404) return 'refused';
    if (!res.ok) return null;
    const got = (await res.json()) as { pass?: unknown; renew?: unknown };
    const good = (v: unknown): v is string => typeof v === 'string' && /^\S+$/.test(v);
    return good(got.pass) && good(got.renew) ? { pass: got.pass, renew: got.renew } : null;
  } catch {
    return null;
  }
}

/** What holding a pass needs. */
export interface HoldPassOptions {
  notes: OuterStorage | null;
  worldUrl: string;
  folder: string;
  pass: string;
  /** When the pass came, in ms since the epoch. */
  at: number;
  /** The secret the pass is renewed with; absent, it is kept and runs out. */
  renew?: string | undefined;
  renewal: (pass: string, renew: string) => Promise<{ pass: string; renew: string } | 'refused' | null>;
  /**
   * Hands a renewed pass to the world's frame (with its secret, for the page alone): false when the frame is gone,
   * null when it is not ready for it yet.
   */
  push: (pass: string, renew: string) => boolean | null;
  now: () => number;
  setTimer: (run: () => void, ms: number) => number;
  clearTimer: (id: number) => void;
}

/** Keeps the pass in the tab and renews it before it runs out, handing each renewed one on; returns a stop. */
export function holdPass(o: HoldPassOptions): () => void {
  let pass = o.pass;
  let at = o.at;
  let secret = o.renew;
  let timer: number | undefined;
  let stopped = false;
  const stop = (): void => {
    stopped = true;
    if (timer !== undefined) o.clearTimer(timer);
    timer = undefined;
  };
  const later = (run: () => void, ms: number): void => {
    timer = o.setTimer(() => {
      timer = undefined;
      if (!stopped) run();
    }, ms);
  };
  const renewNext = (): void => later(renew, Math.max(FIRST_AT_LEAST_MS, at + RENEW_AFTER_MS - o.now()));
  // A pass is kept only while its world's frame is open: once it is gone, the tab may hold another world's pass.
  const handOn = (): void => {
    const handed = o.push(pass, secret!);
    if (handed === false) return stop();
    keepPass(o.notes, { worldUrl: o.worldUrl, pass, at, renew: secret });
    if (handed === true) return renewNext();
    if (o.now() + HAND_AGAIN_MS < at + PASS_LASTS_MS) later(handOn, HAND_AGAIN_MS);
    else stop();
  };
  const renew = (): void => {
    void o.renewal(pass, secret!).then((got) => {
      if (stopped) return;
      if (got === 'refused') {
        write(o.notes, WORLD_PASS_KEY, null);
        return stop();
      }
      if (got === null) {
        if (o.now() + ASK_AGAIN_MS < at + PASS_LASTS_MS) later(renew, ASK_AGAIN_MS);
        else stop();
        return;
      }
      pass = got.pass;
      secret = got.renew;
      at = o.now();
      handOn();
    });
  };
  keepPass(o.notes, { worldUrl: o.worldUrl, pass, at, ...(secret ? { renew: secret } : {}) });
  if (secret) renewNext();
  return stop;
}

/**
 * Whether the page may go to the host of `worldUrl` for a pass now, noting that it does: not again for that world
 * within a minute, and never where the tab keeps no notes to say it went.
 */
export function mayHandOff(notes: OuterStorage | null, worldUrl: string, now: number): boolean {
  if (notes === null) return false;
  const last = read(notes, HANDED_OFF_KEY);
  if (last !== null && last.worldUrl === worldUrl && typeof last.at === 'number' && now - last.at >= 0 && now - last.at < HAND_OFF_AGAIN_MS) return false;
  write(notes, HANDED_OFF_KEY, JSON.stringify({ worldUrl, at: now }));
  return notes.getItem(HANDED_OFF_KEY) !== null;
}
