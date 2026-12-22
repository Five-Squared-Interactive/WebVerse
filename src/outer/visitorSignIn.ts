// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Signing in on this page, so a world shows the visitor by their own name and avatar.
 *
 * This page holds no sign-in. Its build may name one (`<meta name="webverse-sign-in">`): the address of a service
 * that tells a page it lists who its visitor is. Sign in sends the tab there with this page's address to come back
 * to; the visitor signs in on the service's own pages; the tab comes back with a one-use ticket after the `#`. The
 * page takes the ticket off its address before anything reads it, trades it once for a name and an avatar address,
 * and keeps those two in the `visitor` area StraightFour is handed, where the name was always kept. The ticket is
 * never kept, and no sign-in ever reaches this page, StraightFour or a world: a world is given a name and an avatar,
 * which it could always be given, and nothing more (§5.12).
 *
 * Sign out lets go of the name and avatar; the visitor is a new "Anonymous <Animal>" again.
 */
import { VISITOR_AVATAR_KEY, VISITOR_NAME_KEY } from '../net/visitorIdentity';
import type { HostAreas } from './hostAreas';

/** The meta a deployment names its sign-in in. */
export const SIGN_IN_META = 'webverse-sign-in';
/** That the name and avatar kept came from a sign-in, so the menu offers Sign out. */
export const SIGNED_IN_KEY = 'webverse.signedIn';
/** A ticket as a service writes one: base64url, of a sane length. */
const TICKET = /(^|&)who=([A-Za-z0-9_-]{32,128})(?=&|$)/;
/** The longest name a room keeps, and the longest avatar address (WorldSync protocol §4.6). */
const NAME_MAX = 40;
const AVATAR_MAX = 2048;

const isThisMachine = (hostname: string): boolean => hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';

/** The sign-in the page's build names, or null: https, or http on this machine, with no name or password in it. */
export function signInAddress(doc: { querySelector(selector: string): { getAttribute(name: string): string | null } | null }): string | null {
  const raw = doc.querySelector(`meta[name="${SIGN_IN_META}"]`)?.getAttribute('content')?.trim() ?? '';
  try {
    const url = new URL(raw);
    if (url.username !== '' || url.password !== '') return null;
    return url.protocol === 'https:' || (url.protocol === 'http:' && isThisMachine(url.hostname)) ? url.href : null;
  } catch {
    return null;
  }
}

/** Where the tab goes to sign in: the service, told to come back to this page's address as it is. */
export function signInHref(who: string, pageHref: string): string {
  return `${who}?return_to=${encodeURIComponent(pageHref)}`;
}

/** A ticket on the address's fragment, and the fragment without it; null when there is none. */
export function takeTicket(hash: string): { ticket: string; rest: string } | null {
  const fragment = hash.startsWith('#') ? hash.slice(1) : hash;
  const found = TICKET.exec(fragment);
  if (found === null) return null;
  const rest = (fragment.slice(0, found.index) + fragment.slice(found.index + found[0].length)).replace(/^&/, '');
  return { ticket: found[2]!, rest: rest === '' ? '' : `#${rest}` };
}

/** One of the visitor's own worlds, as the service lists it: its link on that service, title, picture, and whether it is restricted. */
export interface OwnWorld {
  title: string;
  url: string;
  restricted: boolean;
  picture: string | null;
}
/** The most of the visitor's worlds read from an answer. */
const OWN_WORLDS_MAX = 50;

/** The visitor's worlds in an answer: each a world's link (`/w/<id>`) on the service's own origin, read strictly. */
function ownWorldsOf(raw: unknown, service: string): OwnWorld[] {
  if (!Array.isArray(raw)) return [];
  let origin: string;
  try {
    origin = new URL(service).origin;
  } catch {
    return [];
  }
  const out: OwnWorld[] = [];
  for (const w of raw.slice(0, OWN_WORLDS_MAX)) {
    if (w === null || typeof w !== 'object') continue;
    const { title, url, restricted, picture } = w as Record<string, unknown>;
    if (typeof title !== 'string' || typeof url !== 'string' || typeof restricted !== 'boolean') continue;
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      continue;
    }
    if (u.origin !== origin || !/^\/w\/[A-Za-z0-9_-]{1,64}$/.test(u.pathname) || u.search !== '' || u.hash !== '') continue;
    let pic: string | null = null;
    if (typeof picture === 'string' && picture.length <= AVATAR_MAX) {
      try {
        pic = new URL(picture).protocol === 'https:' ? picture : null;
      } catch {
        pic = null;
      }
    }
    out.push({ title: title.trim().slice(0, NAME_MAX * 4), url: u.href, restricted, picture: pic });
  }
  return out;
}

/**
 * The name and avatar the service gives for a ticket, held to the room's rules, and the visitor's own worlds there
 * when it lists them; null when it gives none. Never throws.
 */
export async function tradeTicket(who: string, ticket: string, fetchImpl: typeof fetch): Promise<{ name?: string; avatar?: string; worlds?: OwnWorld[] } | null> {
  try {
    const res = await fetchImpl(who, { method: 'POST', body: ticket, credentials: 'omit', headers: { 'content-type': 'text/plain' } });
    if (!res.ok) return null;
    const body = (await res.json()) as { name?: unknown; avatar?: unknown; worlds?: unknown };
    const worlds = ownWorldsOf(body.worlds, who);
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, NAME_MAX) : '';
    let avatar: string | undefined;
    if (typeof body.avatar === 'string' && body.avatar.length <= AVATAR_MAX) {
      try {
        avatar = new URL(body.avatar).protocol === 'https:' ? body.avatar : undefined;
      } catch {
        avatar = undefined;
      }
    }
    return { ...(name ? { name } : {}), ...(avatar ? { avatar } : {}), ...(worlds.length > 0 ? { worlds } : {}) };
  } catch {
    return null;
  }
}

type Areas = Pick<HostAreas, 'snapshot' | 'write'>;

/** Keeps who the visitor is, in the visitor area StraightFour is handed, and marks it as from a sign-in. */
export function keepVisitor(areas: Areas, who: { name?: string; avatar?: string }): void {
  if (who.name !== undefined) areas.write(true, 'visitor', VISITOR_NAME_KEY, who.name);
  areas.write(true, 'visitor', VISITOR_AVATAR_KEY, who.avatar ?? null);
  areas.write(true, 'visitor', SIGNED_IN_KEY, '1');
}

/** Lets go of the name, the avatar and the mark. */
export function signOut(areas: Areas): void {
  for (const key of [VISITOR_NAME_KEY, VISITOR_AVATAR_KEY, SIGNED_IN_KEY]) areas.write(true, 'visitor', key, null);
}

/** Whether what is kept came from a sign-in. */
export function isSignedIn(areas: Areas): boolean {
  return areas.snapshot(true, 'visitor')[SIGNED_IN_KEY] === '1';
}
