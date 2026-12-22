// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Counting the worlds opened in this page: which world, where the visitor came from, on what kind of device, and
 * whether they stayed or went into VR.
 *
 * Counts only. Each word is one small request carrying an event, the world's address without its query or
 * fragment, a link's own short tag if it had one, the referring site's host (never the rest of its address), and a
 * device class. A world whose host is not public (`isPublicHost`: a dotted name under a delegated top-level
 * domain and none of the known private suffixes, or a public IP address) is counted as `local`, as a world made from
 * the visitor's own file is, and such a referrer is not sent: a private host name or path is the visitor's own
 * information. A private name under a public domain that is not on the known list is still named. Nothing names the
 * visitor, nothing is kept in the browser, and the request carries no cookie, so one visit cannot be linked to
 * another.
 *
 * The page counts only when its markup names where counts go (`<meta name="webverse-count">`, written by the
 * build); with none it says nothing to anyone. A word is sent after the world is in, never before, and a send that
 * fails or throws changes nothing the visitor sees.
 *
 * The rules a host is judged by (publicHost.ts) carry the list of top-level domains, which is most of what a count
 * weighs, so they are not imported here: whoever makes the counter hands them over (`isPublic`), and the page
 * loads them only once a world is in (`deferredCounter`).
 */

/** Whether a host may be named in a count: `isPublicHost` from publicHost.ts, loaded when it is first needed. */
export type IsPublic = (hostname: string) => boolean;

/** The meta a deployment names its count address in. */
export const COUNT_META = 'webverse-count';
/** How long after an open, with the tab in view, the visitor counts as having stayed. */
export const STAYED_AFTER_MS = 30_000;
/** The longest world address counted; a longer one is not counted at all. */
const MAX_WORLD_LENGTH = 512;
/** A link's tag: a short lowercase name, the same rule the world's own page counts by. */
const TAG = /^[a-z0-9][a-z0-9-]{0,23}$/;

export type Device = 'phone' | 'tablet' | 'desktop' | 'headset';
type CountEvent = 'opened' | 'stayed' | 'vr';

const isThisMachine = (hostname: string): boolean => hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';

/** The address counts go to, from the page's markup, or null: https, or http on this machine, with no name or password. */
export function countAddress(doc: { querySelector(selector: string): { getAttribute(name: string): string | null } | null }): string | null {
  const raw = doc.querySelector(`meta[name="${COUNT_META}"]`)?.getAttribute('content')?.trim() ?? '';
  if (raw === '') return null;
  try {
    const url = new URL(raw);
    if (url.username !== '' || url.password !== '') return null;
    if (url.protocol === 'https:' || (url.protocol === 'http:' && isThisMachine(url.hostname))) return url.href;
    return null;
  } catch {
    return null;
  }
}

/**
 * The world as counted: its address without the query or fragment; `local` for a world whose host is not
 * public (`isPublicHost`); or null for one that is not counted.
 */
export function countedWorld(address: string, isPublic: IsPublic): string | null {
  try {
    const url = new URL(address);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username !== '' || url.password !== '') return null;
    if (!isPublic(url.hostname)) return 'local';
    const world = `${url.origin}${url.pathname}`;
    return world.length <= MAX_WORLD_LENGTH ? world : null;
  } catch {
    return null;
  }
}

/**
 * The short tag the link that opened this page carried, if it is one: `from=` in the page's own query, before the
 * `#`, and never anything inside the world's address after it.
 */
export function linkTag(pageHref: string): string | undefined {
  try {
    const tag = new URL(pageHref).searchParams.get('from');
    return tag !== null && TAG.test(tag) ? tag : undefined;
  } catch {
    return undefined;
  }
}

/** Where a browser keeps that its owner asked not to be counted. Nothing about it leaves the device. */
export const COUNT_OFF_KEY = 'webverse.countOff';

/** What the browser says about being followed, as `navigator` carries it. */
export interface PrivacySignals {
  /** Global Privacy Control: true when the visitor turned it on. */
  globalPrivacyControl?: unknown;
  /** Do Not Track: '1' when the visitor turned it on. */
  doNotTrack?: unknown;
}

/**
 * Whether this browser is not counted. `count=off` as a key of the page's own query, or of the page's own fragment
 * beside `world-url`, switches it off, and `count=on` back on, kept in this browser's storage so later visits follow
 * it; with no storage, only this visit. Each is read as parameters are, so a `count` inside a world's own address
 * (`world-url=…?count=off`) is the world's, not this page's. The query's switch wins over the fragment's.
 * A browser that sends Global Privacy Control or Do Not Track is not counted whatever the switch says, and nothing
 * is kept for that: the signal is read again on every visit.
 */
export function countSwitch(
  pageHref: string,
  storage: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void } | null,
  signals: PrivacySignals,
): boolean {
  let asked: string | null = null;
  try {
    const url = new URL(pageHref);
    asked = url.searchParams.get('count') || new URLSearchParams(url.hash.slice(1)).get('count');
  } catch {
    // Not an address: no switch.
  }
  let off: boolean;
  try {
    if (asked === 'off') storage?.setItem(COUNT_OFF_KEY, '1');
    else if (asked === 'on') storage?.removeItem(COUNT_OFF_KEY);
    off = asked === 'off' || asked === 'on' ? asked === 'off' : storage?.getItem(COUNT_OFF_KEY) === '1';
  } catch {
    off = asked === 'off';
  }
  return off || signals.globalPrivacyControl === true || signals.doNotTrack === '1';
}

/**
 * The referring site's host, and nothing else of its address; empty when there was none, it was not a web page, or
 * its host is not public (`isPublicHost`).
 */
export function referrerHost(referrer: string, isPublic: IsPublic): string {
  try {
    const url = new URL(referrer);
    if (!isPublic(url.hostname)) return '';
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.hostname : '';
  } catch {
    return '';
  }
}

/** The kind of device, from coarse signals only: a headset's browser by name, else the pointer and the screen's short side. */
export function deviceOf(signals: { userAgent: string; coarse: boolean; shortSide: number }): Device {
  if (/OculusBrowser|Quest|Pico|Wolvic|MobileVR/i.test(signals.userAgent)) return 'headset';
  if (!signals.coarse) return 'desktop';
  return signals.shortSide < 600 ? 'phone' : 'tablet';
}

export interface VisitCounterOptions {
  /** Whether a host may be named (`isPublicHost`). */
  isPublic: IsPublic;
  /** Where counts go; null counts nothing. */
  endpoint: string | null;
  device: Device;
  /** The link's own tag, if it had one. */
  from?: string;
  /** The referring site's host, or empty. */
  referrer: string;
  /** Sends one count; whatever it does or throws is ignored. */
  send(url: string, body: string): void;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  /** Whether the tab is out of view now. */
  hidden(): boolean;
}

export interface VisitCounter {
  /** A world is loading: whatever was in front is left. */
  loading(): void;
  /**
   * A world is in: its address, or `local` for one made from the visitor's own file. A world whose host is not
   * public (`isPublicHost`) is counted as `local` too. Said again for the same world, nothing.
   */
  entered(address: string): void;
  /** The visitor entered VR in the world in front. */
  vr(): void;
  /** The tab went out of view: the world in front is no longer one they stayed in. */
  hidden(): void;
}

/** The counter for this page: it says opened, stayed and vr, each at most once per world opened. */
export function createVisitCounter(o: VisitCounterOptions): VisitCounter {
  let world: string | null = null;
  let vrSaid = false;
  let stay: unknown;
  const unstay = (): void => {
    if (stay !== undefined) o.clearTimeout(stay);
    stay = undefined;
  };
  const say = (e: CountEvent, w: string): void => {
    if (o.endpoint === null) return;
    const body = JSON.stringify({ e, w, ...(o.from !== undefined ? { f: o.from } : {}), ...(o.referrer !== '' ? { r: o.referrer } : {}), d: o.device });
    try {
      o.send(o.endpoint, body);
    } catch {
      // A count is never the visitor's problem.
    }
  };
  return {
    loading() {
      unstay();
      world = null;
    },
    entered(address) {
      const w = address === 'local' ? 'local' : countedWorld(address, o.isPublic);
      if (w === world && w !== null) return;
      unstay();
      world = w;
      vrSaid = false;
      if (w === null) return;
      say('opened', w);
      stay = o.setTimeout(() => {
        stay = undefined;
        if (world === w && !o.hidden()) say('stayed', w);
      }, STAYED_AFTER_MS);
    },
    vr() {
      if (world === null || vrSaid) return;
      vrSaid = true;
      say('vr', world);
    },
    hidden() {
      unstay();
    },
  };
}

/**
 * A counter made only once a world is in: `make` loads what a count needs (the rules a host is judged by) and makes
 * the counter. Before the first world nothing is loaded, and nothing said then is anything to count (there is no
 * world to leave, to stay in or to enter VR in). From the first world until the counter is made, what is said is
 * kept and passed on in order. A load that fails counts nothing.
 */
export function deferredCounter(make: () => Promise<VisitCounter>): VisitCounter {
  let made: VisitCounter | null = null;
  let started = false;
  let failed = false;
  const waiting: Array<(c: VisitCounter) => void> = [];
  const tell = (say: (c: VisitCounter) => void): void => {
    if (made !== null) {
      say(made);
      return;
    }
    if (started && !failed) waiting.push(say);
  };
  return {
    loading: () => tell((c) => c.loading()),
    entered(address) {
      if (!started) {
        started = true;
        make().then(
          (c) => {
            made = c;
            for (const say of waiting.splice(0)) say(c);
          },
          () => {
            failed = true;
            waiting.length = 0;
          },
        );
      }
      tell((c) => c.entered(address));
    },
    vr: () => tell((c) => c.vr()),
    hidden: () => tell((c) => c.hidden()),
  };
}

/** Sends one count as the browser's own small request: no cookie, no answer read, kept alive past the page's end. */
export function sendCount(fetchImpl: typeof fetch): (url: string, body: string) => void {
  return (url, body) => {
    void fetchImpl(url, { method: 'POST', body, mode: 'no-cors', credentials: 'omit', keepalive: true, headers: { 'content-type': 'text/plain' } }).catch(() => undefined);
  };
}
