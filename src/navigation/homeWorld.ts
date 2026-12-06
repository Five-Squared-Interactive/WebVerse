// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The world the client's own page opens when its address names none, as its
 * deployment's build wrote it into the page (`<meta name="webverse-home-world">`,
 * tooling/single-page.mjs). Read only from the page's own markup, which no
 * link or world can change. Zero imports; first paint.
 */

/** The home world's address, resolved against the page at `href`; null when the page names none. */
export function readHomeWorld(doc: { querySelector(selector: string): { getAttribute(name: string): string | null } | null }, href: string): string | null {
  const content = doc.querySelector('meta[name="webverse-home-world"]')?.getAttribute('content');
  if (!content) return null;
  try {
    return new URL(content, href).href;
  } catch {
    return null;
  }
}
