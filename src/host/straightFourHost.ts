// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * StraightFour's host: whoever embeds StraightFour, and the one place it
 * keeps anything.
 *
 * StraightFour never reads the browser's storage itself. Everything it keeps
 * (the visitor's settings and name, their answers to a world's requests, a
 * world's saved values, the sign-in in progress) is in an area its host
 * gives it. Hosted, under a page such as WebVerse, StraightFour has no
 * storage of its own and the host keeps each area for it. On its own
 * (standalone: the single page, a world's own page, a test harness), the
 * host is the browser's own storage, under the same keys as before, so
 * nothing a visitor saved moves.
 *
 * Zero imports.
 */

/** The kinds of thing StraightFour keeps, each an area its host keeps for it. */
export const HOST_AREAS = ['settings', 'visitor', 'consent', 'world-values', 'passes'] as const;
export type HostArea = (typeof HOST_AREAS)[number];

/** One area: read and written synchronously, as the browser's storage is. */
export interface HostStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  /** Every key in the area, where the store can list them. */
  key?(index: number): string | null;
  readonly length?: number;
}

export interface StraightFourHost {
  /** `standalone`: the browser's own storage. `hosted`: whatever embeds StraightFour keeps it. */
  readonly mode: 'standalone' | 'hosted';
  /** The area's lasting store, or undefined where there is none. */
  store(area: HostArea): HostStore | undefined;
  /** The area's store for this tab only, or undefined where there is none. */
  session(area: HostArea): HostStore | undefined;
}

/** What `browserHost` reads: a window, or the two stores themselves (tests). */
export type BrowserStores = { local: HostStore | undefined; session: HostStore | undefined } | Pick<Window, 'localStorage' | 'sessionStorage'>;

/** A window's store, or undefined where it has none or refuses it (a page with no rights throws on the read). */
function storeOf(read: () => HostStore | null | undefined): HostStore | undefined {
  try {
    return read() ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * StraightFour on its own: every area is the browser's storage, local for
 * what lasts and session for what lasts the tab, as StraightFour kept them
 * before it had a host.
 */
export function browserHost(from: BrowserStores | undefined): StraightFourHost {
  const given = from !== undefined && 'local' in from;
  const local = given ? from.local : storeOf(() => (from as Window | undefined)?.localStorage);
  const session = given ? from.session : storeOf(() => (from as Window | undefined)?.sessionStorage);
  return {
    mode: 'standalone',
    store: () => local,
    session: () => session,
  };
}

/** One area kept in memory: gone with the page. */
function memoryStore(): HostStore {
  const kept = new Map<string, string>();
  return {
    getItem: (key) => kept.get(String(key)) ?? null,
    setItem: (key, value) => void kept.set(String(key), String(value)),
    removeItem: (key) => void kept.delete(String(key)),
    key: (index) => [...kept.keys()][index] ?? null,
    get length() {
      return kept.size;
    },
  };
}

/**
 * StraightFour on its own at its own address, with no host: every area kept
 * in memory for the page's life, and nothing in the browser's storage, so no
 * world there writes the old store that WebVerse's migration empties
 * (oldValuesHost.ts).
 */
export function memoryHost(): StraightFourHost {
  const lasting = new Map(HOST_AREAS.map((a) => [a, memoryStore()] as const));
  const tab = new Map(HOST_AREAS.map((a) => [a, memoryStore()] as const));
  return { mode: 'standalone', store: (a) => lasting.get(a), session: (a) => tab.get(a) };
}

/** The host StraightFour was given, by the file it started from. */
let given: StraightFourHost | undefined;

/** Gives StraightFour its host, before anything is kept: the file it starts from does this once. `undefined` lets it go. */
export function useHost(host: StraightFourHost | undefined): void {
  given = host;
}

/** The host StraightFour was given; until one is, the browser's own storage, as StraightFour kept it before it had a host. */
function hostNow(): StraightFourHost {
  return given ?? browserHost(globalThis as unknown as Window);
}

/** The area's lasting store from StraightFour's host, or undefined where there is none. */
export function hostStore(area: HostArea): HostStore | undefined {
  return hostNow().store(area);
}

/** The area's store for this tab from StraightFour's host, or undefined where there is none. */
export function hostSession(area: HostArea): HostStore | undefined {
  return hostNow().session(area);
}
