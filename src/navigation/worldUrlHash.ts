// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * `world-url` hash codec.
 *
 * THE HASH FORMAT (conformance F.6): the current world URL is
 * carried in the app URL fragment as
 *
 *     #world-url=<encodeURIComponent(worldUrl)>
 *
 * so the browser's own address bar / back-forward / reload / bookmark / share
 * ARE the navigation chrome (no SPA server fallback — fragments never reach
 * the server). The world URL is stored AS GIVEN (relative URLs stay
 * relative and re-resolve against the app origin in a fresh tab; absolute
 * URLs stay absolute). The world's OWN `?query` rides INSIDE the encoded
 * value (`encodeURIComponent` encodes `?`/`&`/`#`), so world params can never
 * collide with app params structurally. Other hash keys are reserved params
 * (reservedParams.ts); a fragment without a `world-url` key (including the
 * empty/no hash) means NO world target. The standalone loader page reuses this
 * codec — which is why it lives in its own zero-import module.
 *
 * Decode rules (do not "improve"):
 * - URLSearchParams percent-decodes ONCE — never decodeURIComponent on top
 *   (that would double-decode a world URL that legitimately contains %xx).
 * - URLSearchParams is LENIENT on malformed percent-sequences (`%zz`, a lone
 *   trailing `%`): they pass through literally, never throw. A garbage value
 *   therefore becomes a garbage TARGET, and the normal session load-failed
 *   path paints the feedback surface's error card — malformed hashes need no special
 *   casing anywhere.
 * - A literal `+` in a HAND-TYPED hash decodes as a space (URLSearchParams
 *   form semantics). Codec-written hashes never hit this: encodeURIComponent
 *   emits `%2B` for `+`.
 *
 * Zero imports, DOM-free, main-bundle.
 */

/** The reserved hash key (unbranded, like every reserved param). */
export const WORLD_URL_HASH_KEY = 'world-url';

/**
 * Format a world URL into the app fragment, leading `#` included:
 * `formatWorldUrlHash('/w/a.veml?x=1')` → `'#world-url=%2Fw%2Fa.veml%3Fx%3D1'`.
 */
export function formatWorldUrlHash(worldUrl: string): string {
  return `#${WORLD_URL_HASH_KEY}=${encodeURIComponent(worldUrl)}`;
}

/**
 * The app fragment (leading `#` included) with its world URL's own fragment
 * set to `worldFragment` (a planet's `at=…&look=…`) and every other key kept;
 * the fragment unchanged when it names no world.
 */
export function withWorldFragment(fragment: string, worldFragment: string): string {
  const raw = fragment.startsWith('#') ? fragment.slice(1) : fragment;
  const params = new URLSearchParams(raw);
  const url = params.get(WORLD_URL_HASH_KEY);
  if (url === null) return `#${raw}`;
  const hash = url.indexOf('#');
  const parts = [`${WORLD_URL_HASH_KEY}=${encodeURIComponent(`${hash < 0 ? url : url.slice(0, hash)}#${worldFragment}`)}`];
  for (const [k, v] of params) if (k !== WORLD_URL_HASH_KEY) parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
  return `#${parts.join('&')}`;
}

/**
 * Parse a fragment (with or without the leading `#`) into the world-URL
 * target, or null when the fragment carries no `world-url` key. Lenient and
 * never throws (a bad hash must not take the page down).
 */
export function parseWorldUrlHash(fragment: string): string | null {
  const raw = fragment.startsWith('#') ? fragment.slice(1) : fragment;
  if (raw === '') return null;
  try {
    return new URLSearchParams(raw).get(WORLD_URL_HASH_KEY);
  } catch {
    return null;
  }
}
