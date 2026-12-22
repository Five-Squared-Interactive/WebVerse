// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What the page around a world frame keeps in the browser: five things
 * between visits, and one note for the tab alone (`tabNotes`, at the foot).
 * This module is the only code of the page that touches either of the
 * browser's stores.
 *
 * Between visits, under five keys:
 *
 *   webverse.outer.look       the look the visitor chose: `light` or `dark`.
 *                             Matching the device is kept as nothing at all.
 *   webverse.outer.welcomed   `1` once the first-visit card has been put away.
 *   webverse.outer.last       the last place: its address, and its name as
 *                             one short line of text.
 *   webverse.outer.service    where the visitor chose for Get a link to put a
 *                             place: the origin of one of the services the
 *                             page has. An origin and nothing else.
 *   webverse.outer.added      the services the visitor added: of each, its
 *                             hand-over address and nothing else.
 *
 * None of it is secret, and none of it may be: the visitor's sign-in, and
 * anything worked out from it, is never written here, and neither is a file
 * of the visitor's own or anything a frame said beyond a world's title.
 *
 * What is read back is read as a stranger's. Another script of this origin,
 * an earlier version of this page, or the visitor with the browser's tools
 * may have written anything under these keys. A kept look is one of two
 * words or it is none. A kept address goes through the checks a typed one
 * does (`placeWorld`), and is forgotten when it fails them. A kept name is
 * shown by the rule for any world's title (`shownTitle`): cut short, and
 * not at all when it reads as an address. The site a kept place is on is
 * worked out from its address, never kept. A kept choice of service is
 * only ever compared with the origins of the services the page has: it
 * picks one of those or it picks none, and can never name another. The
 * services a visitor added are handed back as the text that was kept, and
 * whoever reads it checks each one as it would a stranger's
 * (addedServices.ts).
 *
 * A browser that gives the page no storage, or refuses it, is a page that
 * remembers nothing: every call here is safe to make.
 *
 * The menu's Forget goes wider than these lists (menuChunk.ts,
 * `forgetEverything`): every key of WebVerse's own in either store, whoever
 * wrote it. Only the visitor's choice not to be counted stays.
 */
import { PENDING_KEY } from './handoff';
import { placeWorld, shownTitle, type FramesDomain, type PageAddress, type WorldPlace } from './outerCore';

const LOOK_KEY = 'webverse.outer.look';
const WELCOMED_KEY = 'webverse.outer.welcomed';
const LAST_KEY = 'webverse.outer.last';
const SERVICE_KEY = 'webverse.outer.service';
const ADDED_KEY = 'webverse.outer.added';
/** Every key this page ever writes. */
export const STORED_KEYS = [LOOK_KEY, WELCOMED_KEY, LAST_KEY, SERVICE_KEY, ADDED_KEY] as const;

export type Look = 'light' | 'dark' | 'auto';

/** The slice of Web Storage used here, so a test can pass a plain object. */
export interface OuterStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** A place the visitor was in, as the page would open it again. */
export interface LastPlace {
  place: WorldPlace;
  /** The site it is on, worked out from its address. */
  host: string;
  /** Its name as it may be shown; empty when it had none, or one that may not be shown. */
  title: string;
}

export interface OuterStore {
  look(): Look;
  setLook(look: Look): void;
  welcomed(): boolean;
  setWelcomed(): void;
  /** The last place, when one is kept that the page would open; a kept one it would not open is forgotten. */
  last(page: PageAddress, frames: FramesDomain): LastPlace | null;
  setLast(url: string, title: string): void;
  forgetLast(): void;
  /**
   * The origin of the service the visitor chose for Get a link, when it is
   * one of `known`, the origins of the services this page was built with.
   * Anything else kept there is no choice: null.
   */
  service(known: readonly string[]): string | null;
  setService(origin: string): void;
  /**
   * The services the visitor added, as the text that was kept. It is not
   * believed here: whoever reads it checks each one again
   * (addedServices.ts, `readStoredServices`).
   */
  added(): string | null;
  setAdded(text: string): void;
  /** Forgets everything on the list: after it the page remembers nothing of the visitor. */
  forgetAll(): void;
}

/** The browser's storage for this page, or null where it gives none or refuses. */
export function browserStorage(win: Window): OuterStorage | null {
  try {
    return win.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * The two stores WebVerse keeps StraightFour's areas in as its host
 * (hostAreas.ts): the page's own, lasting, and the tab's. Every key there is
 * under that module's prefix, never one of the lists here; either store is
 * null where the browser gives none or refuses.
 */
export function hostStorage(win: Window): { lasting: Storage | null; tab: Storage | null } {
  const read = (get: () => Storage): Storage | null => {
    try {
      return get() ?? null;
    } catch {
      return null;
    }
  };
  return { lasting: read(() => win.localStorage), tab: read(() => win.sessionStorage) };
}

/**
 * The tab's note that the visitor has just added a service and the page is
 * loading again for it: that service's address. Read once at the next
 * start, to say it was added, and only believed of a service that is in
 * fact among those kept.
 */
export const ADDED_NOTE_KEY = 'webverse.outer.added-now';

/**
 * The tab's note of the visitor's own places, from their sign-in (worldsPanel.ts): each one's title, link,
 * picture and whether it is restricted. Kept here, in the page's own storage, never in an area a frame is handed.
 */
export const YOUR_PLACES_KEY = 'webverse.outer.your-places';

/**
 * The tab's note that it asked a world's host for an edit pass and is waiting to come back (net/editPass.ts): the
 * verifier it will trade the ticket with, the host, the world, and when. Spent on the way back.
 */
export const EDIT_FLOW_KEY = 'webverse.outer.edit-flow';

/**
 * The tab's note of a restricted world's pass (net/passKeeping.ts): the world, the pass, and when it came. Short-lived
 * and for that world alone; kept so a reload opens the world again without going back to its host.
 */
export const WORLD_PASS_KEY = 'webverse.outer.world-pass';

/** The tab's note that it went to a world's host for a pass (net/passKeeping.ts): the world, and when. */
export const HANDED_OFF_KEY = 'webverse.outer.handed-off';

/**
 * Every key the page writes for the tab alone, gone when the tab closes.
 * There are six: the note that the tab handed a world to a service and is
 * waiting to come back (handoff.ts), which holds a random word and the
 * file's name and nothing of the visitor's; and the five notes above.
 */
export const NOTED_KEYS = [PENDING_KEY, ADDED_NOTE_KEY, YOUR_PLACES_KEY, EDIT_FLOW_KEY, WORLD_PASS_KEY, HANDED_OFF_KEY] as const;

/**
 * The tab's own notes, or null where the browser gives none or refuses.
 * Whatever is asked of it under a key not on the list is refused here, so
 * the list is the whole of what the tab can come to hold.
 */
export function tabNotes(win: Window): OuterStorage | null {
  let session: Storage;
  try {
    session = win.sessionStorage;
  } catch {
    return null;
  }
  if (!session) return null;
  const listed = (key: string): boolean => (NOTED_KEYS as readonly string[]).includes(key);
  return {
    getItem: (key) => (listed(key) ? session.getItem(key) : null),
    setItem: (key, value) => {
      if (listed(key)) session.setItem(key, value);
    },
    removeItem: (key) => {
      if (listed(key)) session.removeItem(key);
    },
  };
}

export function createOuterStore(storage: OuterStorage | null): OuterStore {
  const read = (key: string): string | null => {
    try {
      return storage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  };
  const write = (key: (typeof STORED_KEYS)[number], value: string | null): void => {
    try {
      if (value === null) storage?.removeItem(key);
      else storage?.setItem(key, value);
    } catch {
      // Nothing is kept: the page goes on, and forgets.
    }
  };

  return {
    look() {
      const kept = read(LOOK_KEY);
      return kept === 'light' || kept === 'dark' ? kept : 'auto';
    },
    setLook: (look) => write(LOOK_KEY, look === 'auto' ? null : look),
    welcomed: () => read(WELCOMED_KEY) === '1',
    setWelcomed: () => write(WELCOMED_KEY, '1'),
    last(page, frames) {
      const raw = read(LAST_KEY);
      if (raw === null) return null;
      let url: unknown;
      let title: unknown;
      try {
        const kept: unknown = JSON.parse(raw);
        if (typeof kept !== 'object' || kept === null || Array.isArray(kept)) throw new Error('not a place');
        ({ url, title } = kept as { url?: unknown; title?: unknown });
      } catch {
        url = undefined;
      }
      // Whole, as it was kept: a kept address is never read against the page's own.
      const place = typeof url === 'string' ? placeWorld(url, page, frames, true) : null;
      if (place === null || 'refused' in place) {
        write(LAST_KEY, null);
        return null;
      }
      return { place, host: new URL(place.source).host, title: typeof title === 'string' ? shownTitle(title) : '' };
    },
    setLast: (url, title) => write(LAST_KEY, JSON.stringify({ url, title: shownTitle(title) })),
    forgetLast: () => write(LAST_KEY, null),
    service(known) {
      const kept = read(SERVICE_KEY);
      // Only ever matched against the page's own list: what is kept picks one of those, and can name no other.
      return kept !== null && known.includes(kept) ? kept : null;
    },
    setService: (origin) => write(SERVICE_KEY, origin),
    added: () => read(ADDED_KEY),
    setAdded: (text) => write(ADDED_KEY, text),
    forgetAll() {
      for (const key of STORED_KEYS) write(key, null);
    },
  };
}
