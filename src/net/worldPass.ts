// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A world pass, as WebVerse carries it. A world's link on a world host can open a restricted world here with a pass
 * for that world alone in the page's fragment (`world-pass=`). The page takes it out of its address before anything
 * else reads the address, so a link copied from the bar never carries it, and keeps it in memory. It is sent as
 * `X-World-Pass` only with requests for the world's own folder, and for its room ticket beside its document: never
 * to another world, another folder of the same host, or another host. The host's own sign-in never reaches this page.
 *
 * Zero imports, DOM-free.
 */

/** The fragment key a world host puts a world's pass in. */
export const WORLD_PASS_HASH_KEY = 'world-pass';
/** The header a world pass is sent in. */
export const WORLD_PASS_HEADER = 'X-World-Pass';
const WORLD_URL_HASH_KEY = 'world-url';
/** The fragment key a world host puts the pass's renewal secret in: kept by the page alone (net/passKeeping.ts). */
const WORLD_RENEW_HASH_KEY = 'world-renew';

/** A pass taken from the address: what it is for, and the address without it. Null pass: there was none to keep. */
export interface TakenPass {
  pass: string | null;
  worldUrl: string | null;
  /** The secret the pass is renewed with, when the host gave one; null otherwise. */
  renew: string | null;
  /** The fragment, leading `#` included, with the pass gone; empty when nothing else was in it. */
  rest: string;
}

/**
 * The world pass in a fragment and the fragment without it; null when the fragment carries none. A pass that names
 * no world is taken out and not kept. Never throws.
 */
export function takeWorldPass(fragment: string): TakenPass | null {
  const raw = fragment.startsWith('#') ? fragment.slice(1) : fragment;
  if (raw === '') return null;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(raw);
  } catch {
    return null;
  }
  if (!params.has(WORLD_PASS_HASH_KEY) && !params.has(WORLD_RENEW_HASH_KEY)) return null;
  const pass = params.get(WORLD_PASS_HASH_KEY);
  const worldUrl = params.get(WORLD_URL_HASH_KEY);
  const kept: string[] = [];
  for (const [k, v] of params) if (k !== WORLD_PASS_HASH_KEY && k !== WORLD_RENEW_HASH_KEY) kept.push(`${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
  const rest = kept.length > 0 ? `#${kept.join('&')}` : '';
  return worldUrl !== null && pass ? { pass, worldUrl, renew: params.get(WORLD_RENEW_HASH_KEY) || null, rest } : { pass: null, worldUrl: null, renew: null, rest };
}

const addressOf = (input: RequestInfo | URL): string => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);

/** Whether `url` is in `folder` (an origin and a path ending in `/`), compared on the parsed address. */
export function inFolder(url: string, folder: string): boolean {
  try {
    const u = new URL(url);
    const f = new URL(folder);
    return u.origin === f.origin && u.pathname.startsWith(f.pathname);
  } catch {
    return false;
  }
}

/**
 * `fetchImpl` sending `pass` as `X-World-Pass` with each request for an address in `folder`, the world's own; every
 * other request goes as it was asked. Nothing else about a request is changed: no cookies are added. Given as a
 * function, the pass is read at each request, so a renewed pass is sent from then on.
 */
export function withWorldPass(fetchImpl: typeof fetch, folder: string, pass: string | (() => string)): typeof fetch {
  return (input, init) => {
    if (!inFolder(addressOf(input), folder)) return fetchImpl(input, init);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set(WORLD_PASS_HEADER, typeof pass === 'string' ? pass : pass());
    // Never followed: a redirect would carry the pass to an address it was not sent to.
    return fetchImpl(input, { ...init, headers, redirect: 'error' });
  };
}

/** The world's room ticket, asked for beside its document (`<folder>room-ticket`) with its pass; null when refused. */
export async function roomTicketWithPass(fetchImpl: typeof fetch, folder: string, pass: string): Promise<string | null> {
  try {
    const res = await fetchImpl(`${folder}room-ticket`, { credentials: 'omit', redirect: 'error', headers: { [WORLD_PASS_HEADER]: pass } });
    if (!res.ok) return null;
    const got = (await res.json()) as { ticket?: unknown };
    return typeof got.ticket === 'string' ? got.ticket : null;
  } catch {
    return null;
  }
}
