// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What the Worlds panel offers besides the page's own list.
 *
 * Places to walk into: a list of worlds read from an address the page's deployment names,
 *
 *   <meta name="webverse-worlds-feed" content="https://worlds.example/worlds.json">
 *
 * answering `{ "worlds": [{ "title", "url", "picture" }] }`, newest first. It goes ahead of the page's own list,
 * without repeats, and every entry is checked as the page's own list is (lobby.ts). The client names no such
 * address itself: with no meta there is no feed.
 *
 * Recently visited: the worlds last opened in this browser, newest first, kept only in this browser's storage.
 *
 * No DOM beyond reading the meta.
 */
import { MAX_SAMPLE_WORLDS, readSampleWorlds, type SampleWorld } from './lobby';
import type { FramesDomain, PageAddress } from './outerCore';
import { YOUR_PLACES_KEY } from './outerStore';

/** What is read and written: a browser's storage, or the page's stand-in for it. */
type Keeping = Pick<Storage, 'getItem' | 'setItem'>;

/** The `<meta name>` naming the feed's address. */
export const WORLDS_FEED_META = 'webverse-worlds-feed';
/** How many recently visited worlds are kept and shown. */
export const MAX_RECENT_WORLDS = 8;
/** The storage key they are kept under. */
export const RECENT_WORLDS_KEY = 'webverse.recentWorlds';

/** The feed's address the page names: https, or the page's own site; else null. */
export function worldsFeedAddress(doc: Document, page: PageAddress): string | null {
  const content = doc.querySelector(`meta[name="${WORLDS_FEED_META}"]`)?.getAttribute('content')?.trim();
  if (!content) return null;
  try {
    const url = new URL(content, page.href);
    return url.protocol === 'https:' || url.origin === new URL(page.href).origin ? url.href : null;
  } catch {
    return null;
  }
}

/** The worlds in a feed's answer that the page would open. Never throws. */
export function readFeed(text: string, page: PageAddress, frames: FramesDomain): SampleWorld[] {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return [];
  }
  const worlds = body !== null && typeof body === 'object' && !Array.isArray(body) ? (body as { worlds?: unknown }).worlds : undefined;
  return Array.isArray(worlds) ? readSampleWorlds(JSON.stringify(worlds), page, frames) : [];
}

/** The feed's worlds, then the page's own, each world once, no more than the panel holds. */
export function mergeWorlds(feed: readonly SampleWorld[], own: readonly SampleWorld[]): SampleWorld[] {
  const seen = new Set<string>();
  const out: SampleWorld[] = [];
  for (const w of [...feed, ...own]) {
    if (seen.has(w.url) || out.length >= MAX_SAMPLE_WORLDS) continue;
    seen.add(w.url);
    out.push(w);
  }
  return out;
}

interface Kept extends SampleWorld {
  at: number;
}

const isWorld = (w: unknown): w is Kept => {
  if (w === null || typeof w !== 'object') return false;
  const { title, url, host, picture, at } = w as Record<string, unknown>;
  return (
    typeof title === 'string' &&
    typeof url === 'string' &&
    /^https?:\/\//.test(url) &&
    typeof host === 'string' &&
    (picture === null || typeof picture === 'string') &&
    typeof at === 'number'
  );
};

/** The recently visited worlds kept in `storage`, newest first. A missing or spoiled entry reads as none. */
export function readRecentWorlds(storage: Keeping | null): SampleWorld[] {
  try {
    const raw = storage?.getItem(RECENT_WORLDS_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list
      .filter(isWorld)
      .sort((a, b) => b.at - a.at)
      .slice(0, MAX_RECENT_WORLDS)
      .map(({ title, url, host, picture }) => ({ title, url, host, picture }));
  } catch {
    return [];
  }
}

/** The storage key the visitor's own worlds are kept under, for the tab: one of the page's listed notes (outerStore.ts). */
export const YOUR_WORLDS_KEY = YOUR_PLACES_KEY;

/** One of the visitor's own worlds as the sign-in listed it (visitorSignIn.ts). */
interface OwnWorld {
  title: string;
  url: string;
  restricted: boolean;
  picture: string | null;
}

/** Keeps the visitor's own worlds for the tab. Storage that is missing or refuses is let be. */
export function keepYourWorlds(storage: Keeping | null, worlds: readonly OwnWorld[]): void {
  try {
    storage?.setItem(YOUR_WORLDS_KEY, JSON.stringify(worlds));
  } catch {
    // Storage full or refused: nothing kept, nothing broken.
  }
}

/**
 * The visitor's own worlds kept for the tab, as the panel lists them. A world anyone may see opens in the page by its
 * document; a restricted one has `link`, its own address, which opens it here with a pass for it. Spoiled or
 * missing storage reads as none.
 */
export function readYourWorlds(storage: Keeping | null): Array<{ world: SampleWorld; link: string | null }> {
  try {
    const raw = storage?.getItem(YOUR_WORLDS_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    const out: Array<{ world: SampleWorld; link: string | null }> = [];
    for (const w of list) {
      if (w === null || typeof w !== 'object') continue;
      const { title, url, restricted, picture } = w as Record<string, unknown>;
      if (typeof title !== 'string' || typeof url !== 'string' || typeof restricted !== 'boolean') continue;
      let u: URL;
      try {
        u = new URL(url);
      } catch {
        continue;
      }
      if (u.protocol !== 'https:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') continue;
      out.push({
        world: { title, url: `${u.href.replace(/\/$/, '')}/index.veml`, host: u.host, picture: typeof picture === 'string' ? picture : null },
        link: restricted ? u.href : null,
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** Keeps `world` as the newest visit, once. Storage that is missing or refuses is let be. */
export function rememberVisit(storage: Keeping | null, world: SampleWorld, at: number): void {
  if (!storage || !/^https?:\/\//.test(world.url)) return;
  try {
    const kept: Kept[] = [{ ...world, at }, ...readRecentWorlds(storage).filter((w) => w.url !== world.url).map((w, i) => ({ ...w, at: at - 1 - i }))];
    storage.setItem(RECENT_WORLDS_KEY, JSON.stringify(kept.slice(0, MAX_RECENT_WORLDS)));
  } catch {
    // Storage full or refused: nothing kept, nothing broken.
  }
}
