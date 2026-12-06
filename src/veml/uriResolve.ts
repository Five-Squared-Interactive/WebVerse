// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * World-relative URI resolution (conformance A.9).
 *
 * Policy: WHATWG `new URL(raw, base)` against the WORLD DOCUMENT's URL.
 * Absolute URLs pass through unchanged; relative paths (sibling, child,
 * `../`) resolve against the document; root-relative (`/x`) resolves
 * against the document's origin.
 *
 * This is standard URL resolution, not `base + "/" + raw` concatenation
 * against the document's directory: the two agree for the common relative
 * cases but differ for root-relative and backslash paths, where this gives
 * the answer a browser would.
 *
 * Zero imports; pure function.
 */

/**
 * Resolve a VEML resource reference against the world document's URL.
 *
 * @param raw          the URI exactly as authored in the document
 * @param worldDocUrl  absolute URL of the world document being parsed
 * @returns the absolute URL string; if `raw` cannot be resolved (and is not
 *          itself absolute), `raw` is returned unchanged so downstream
 *          consumers still see the authored value.
 */
export function resolveWorldUri(raw: string, worldDocUrl: string): string {
  try {
    return new URL(raw, worldDocUrl).href;
  } catch {
    // Unresolvable (e.g. bad base). Never throw from resolution — the
    // parser's warn-don't-fail posture extends here; the authored
    // string is still useful diagnostic material downstream.
    return raw;
  }
}

/**
 * The resolved URL a portal may follow, or `undefined` when the link must not
 * be a portal. Only http(s) is followed. The value is resolved first and then
 * judged, so a relative link inherits the world's own http(s), and anything a
 * browser's URL parser would turn into another scheme (including a scheme
 * hidden by a tab or newline, which the parser removes) is refused.
 */
export function followableWorldUri(raw: string, worldDocUrl: string): string | undefined {
  const resolved = resolveWorldUri(raw, worldDocUrl);
  try {
    const protocol = new URL(resolved).protocol;
    return protocol === 'http:' || protocol === 'https:' ? resolved : undefined;
  } catch {
    return undefined;
  }
}
