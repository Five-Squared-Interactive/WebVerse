// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Reserved URL params.
 *
 * THE RESERVED-PARAM MODEL (conformance F.11). Two disjoint
 * namespaces, separated by the `encodeURIComponent` boundary of the
 * `world-url` hash codec (worldUrlHash.ts):
 *
 * - **LOADER / app-url params** live on the APP url — its HASH (alongside
 *   `world-url`, e.g. `#world-url=<enc>&spawn=0,2,0`) and/or its SEARCH query
 *   (`?log=debug`). These are the runtime's reserved params; the runtime
 *   CONSUMES them and NEVER injects them into the world's query. The set is
 *   `RESERVED_PARAM_NAMES` — all UNBRANDED (no `wv-` or other product
 *   prefix).
 * - **The WORLD's own `?query`** rides INSIDE the encoded `world-url` value:
 *   `#world-url=<encodeURIComponent("https://host/foo.veml?level=3")>`. When
 *   the runtime loads that world, `foo.veml?level=3` is fetched with its query
 *   intact, and `?level=3` is what `World.GetQueryParam` reads. The runtime never adds its reserved params to this query.
 *
 * THE PLACEMENT BOUNDARY (the crux): a `spawn` on the APP url (outside the
 * encoded `world-url` value) is a LOADER param (consumed as the spawn override);
 * a `spawn` INSIDE the encoded `world-url` value is the WORLD's own param
 * (passed through untouched, NOT consumed). Because reserved params are read
 * from the APP url ONLY (`readReservedParam`) and the world's query is a
 * distinct string (`worldQueryParams`), the boundary is enforced by
 * construction — there is nothing to actively "strip".
 *
 * NOTE: `world-url` is a member of the reserved set (so it is registry-reserved
 * + protected), but its READ stays via `worldUrlHash.parseWorldUrlHash` /
 * the NavigationController (one code path for navigation) — never through
 * `readReservedParam`.
 *
 * Zero Babylon imports, DOM-free, main-bundle (every session reads reserved
 * params). Own-property-safe (URLSearchParams.get never touches the prototype)
 * and never throws (a bad param must not take the page down).
 */
import { WORLD_URL_HASH_KEY } from './worldUrlHash';

/**
 * The reserved app-URL param names (unbranded per the naming principle). All
 * live on the APP/loader url — NEVER inside the world's own query. A world can
 * only see one of these names if the AUTHOR put it inside the `world-url`
 * value, in which case it is the world's own param (passed through).
 */
export const RESERVED_PARAM_NAMES = [
  WORLD_URL_HASH_KEY, // 'world-url' — the generic-loader selector (read via the hash codec)
  'spawn', // position override x,y,z
  'log', // runtime-logger level
  'debug', // debug HUD toggle
  'limits', // simulated constrained device
  'isolate', // the import server isolates the page, for Blender in WebAssembly
  'import', // a model or a listing to fetch and open in import mode
] as const;

export type ReservedParamName = (typeof RESERVED_PARAM_NAMES)[number];

const RESERVED_SET = new Set<string>(RESERVED_PARAM_NAMES);

/** True for a reserved app-url param name. Own-property-safe (Set membership). */
export function isReservedParamName(name: string): boolean {
  return RESERVED_SET.has(name);
}

/** Strip a single leading `#` (hash) so a fragment parses as a query string. */
function stripHash(fragment: string): string {
  return fragment.startsWith('#') ? fragment.slice(1) : fragment;
}

/**
 * Read a reserved param's raw value from the APP url. Checks the HASH first
 * (the shareable nav unit — `#world-url=...&spawn=...`), then the SEARCH query
 * (`?log=debug`); null when absent from both. Lenient: a malformed fragment or
 * search string yields null, never throws. `URLSearchParams.get` percent-
 * decodes ONCE and is own-property-safe.
 */
export function readReservedParam(
  name: ReservedParamName,
  search: string,
  hash: string,
): string | null {
  try {
    const fromHash = new URLSearchParams(stripHash(hash)).get(name);
    if (fromHash !== null) return fromHash;
  } catch {
    // fall through to search
  }
  try {
    return new URLSearchParams(search).get(name);
  } catch {
    return null;
  }
}

/**
 * The world's OWN query params — EXACTLY the world URL's own query string,
 * verbatim. The reserved app-url params are structurally separate and never
 * merged in; a reserved NAME appearing INSIDE the world url is the WORLD's own
 * param (author-chosen) and is preserved here. Provided so the pass-through
 * boundary is explicit + unit-testable. Does NOT re-decode
 * the target (it is already the decoded `world-url` value). Empty (never
 * throws) on a malformed URL.
 */
export function worldQueryParams(worldUrl: string, base?: string): URLSearchParams {
  try {
    return new URL(worldUrl, base ?? 'http://localhost/').searchParams;
  } catch {
    return new URLSearchParams();
  }
}
