// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The world script API's actual surface, read from the prelude.
 *
 * A world's `<script>` runs in a fresh QuickJS sandbox, and
 * `src/sandbox/worldApiPrelude.ts` is what installs the globals it can see.
 * Those assignments are the only authority on what a world author may call.
 *
 * This exists because a hand-written API reference rots. The add-on shipped a
 * format reference for a version it had stopped emitting, publicly, for over a
 * year, and nothing noticed — so the documentation here is checked against the
 * code instead of trusted. `docs/WORLD-API.md` must mention every global the
 * prelude installs, and must not describe one it does not.
 *
 * Internals are excluded by one rule: a name beginning with `_` is host
 * scaffolding, not API. That is the convention the prelude already follows
 * (`__log`, `__uuid`, `INTERNAL_CONTEXTS_`).
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, "..");

export const PRELUDE = join(appRoot, "src", "sandbox", "worldApiPrelude.ts");

/** The other source: the bootstrap that installs the timers on `globalThis`. */
export const REGISTRY = join(appRoot, "src", "sandbox", "callbackRegistry.ts");

/** `_`-prefixed and `INTERNAL_`-suffixed names are host scaffolding. */
const INTERNAL = /^_|_$/;

/**
 * Every global a world's script can see, public ones only, sorted.
 *
 * Read from TWO places, because the prelude is not the only one. The prelude
 * is an IIFE over `var G = globalThis`, so `G.X =` is how it installs a name —
 * but the callback-registry bootstrap puts the timers straight onto
 * `globalThis` before the prelude runs. A reference built from the prelude
 * alone is short by four names a world can absolutely call, which is what the
 * first version of this file got wrong.
 */
export function installedGlobals(
  source = readFileSync(PRELUDE, "utf8"),
  registrySource = readFileSync(REGISTRY, "utf8"),
) {
  const found = new Set();
  for (const m of source.matchAll(/\bG\.([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)/g)) {
    if (!INTERNAL.test(m[1])) found.add(m[1]);
  }
  for (const m of registrySource.matchAll(/globalThis\.([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)/g)) {
    if (!INTERNAL.test(m[1])) found.add(m[1]);
  }
  return [...found].sort();
}

/**
 * Names a document presents as API: the `### Name` headings of a reference.
 *
 * Headings rather than any mention, so prose discussing a name in passing is
 * not mistaken for documenting it.
 */
export function documentedGlobals(markdown) {
  const found = new Set();
  for (const m of markdown.matchAll(/^###\s+`?([A-Za-z_][A-Za-z0-9_]*)`?/gm)) {
    found.add(m[1]);
  }
  return [...found].sort();
}

/** `{ undocumented, invented }` — the two ways the reference can be wrong. */
export function compare(installed, documented) {
  const documentedSet = new Set(documented);
  const installedSet = new Set(installed);
  return {
    undocumented: installed.filter((n) => !documentedSet.has(n)),
    invented: documented.filter((n) => !installedSet.has(n)),
  };
}
