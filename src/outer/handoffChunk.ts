// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Where a world waits while the tab is away at a service's page (code-split:
 * fetched when a world is handed over, and when the page starts).
 *
 * Handing a world to a service takes the tab to the service's own page,
 * which unloads this page and everything in it (handoff.ts). So the world's
 * files are kept in this origin's cache first, and taken back if the
 * visitor returns without posting.
 *
 * They are the visitor's own files, and are not to outlive the visit:
 *
 *  - They are in a cache of their own, which no worker answers from: they
 *    are read back by this page and are never an address anything can load.
 *  - Coming back takes them, whichever way the visitor comes back.
 *  - A page that starts with no hand-over of its own noted forgets them,
 *    as does opening another file, and the menu's Forget.
 *  - What has been kept longer than an hour is not given back: a service
 *    keeps a hand-over that long, and after it there is nothing to come
 *    back from.
 */
import { keepWorld, takeKeptWorld, type HandoverWorld, type KeptStore } from './handoff';

/** The cache that holds a kept world, and nothing else. */
const CACHE = 'webverse-kept';
/** How long a kept world may be given back, in ms. */
export const KEPT_FOR_MS = 60 * 60 * 1000;

/**
 * The names kept files go under: a folder of their own beside the page.
 * They are names in a cache, never fetched, and not under the folder a
 * worker of this client answers from.
 */
const folderOf = (win: Window): string => `${new URL('.', win.location.href).href}__kept/`;
const keptAt = (win: Window): string => `${folderOf(win)}at`;

function store(win: Window): KeptStore | null {
  const caches = (win as Window & { caches?: CacheStorage }).caches;
  if (!caches) return null;
  return {
    async put(url, bytes, contentType) {
      await (await caches.open(CACHE)).put(url, new Response(bytes as BodyInit, { headers: { 'content-type': contentType, 'cache-control': 'no-store' } }));
    },
    async get(url) {
      const hit = await (await caches.open(CACHE)).match(url);
      return hit ? new Uint8Array(await hit.arrayBuffer()) : null;
    },
    async delete(url) {
      await (await caches.open(CACHE)).delete(url);
    },
  };
}

/** Keeps `world` in this origin's cache, with the time; true when all of it was kept. */
export async function keepForService(win: Window, world: HandoverWorld, now = Date.now()): Promise<boolean> {
  const kept = store(win);
  if (kept === null) return false;
  if (!(await keepWorld(kept, folderOf(win), world))) return false;
  await kept.put(keptAt(win), new TextEncoder().encode(String(now)), 'text/plain');
  return true;
}

/** The kept world, taken once and removed; null when none is kept, or when it has been kept too long. */
export async function takeFromService(win: Window, now = Date.now()): Promise<HandoverWorld | null> {
  const kept = store(win);
  if (kept === null) return null;
  const at = await kept.get(keptAt(win)).catch(() => null);
  const since = at === null ? NaN : Number(new TextDecoder().decode(at));
  const world = await takeKeptWorld(kept, folderOf(win));
  await forgetKept(win);
  return Number.isFinite(since) && now - since >= 0 && now - since <= KEPT_FOR_MS ? world : null;
}

/** Forgets whatever is kept: the whole cache goes. Safe to call when nothing is. */
export async function forgetKept(win: Window): Promise<void> {
  try {
    await (win as Window & { caches?: CacheStorage }).caches?.delete(CACHE);
  } catch {
    // Nothing to forget, or a browser that keeps nothing.
  }
}
