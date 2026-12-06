// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What a world may be opened from, and what it may ask the network for.
 *
 * A world is a stranger's document running on this page. Two rules keep the
 * page's own origin, and whatever its visitor is signed in to there, out of a
 * stranger's reach:
 *
 *  - WHICH WORLDS OPEN. A page opens worlds only from the origins it lists.
 *    The list is the page's own origin unless the page that hosts the client
 *    says otherwise, with
 *    `<meta name="webverse-world-origins" content="https://a.example https://b.example">`
 *    (origins separated by spaces or commas; `*` for any). A link, a door or
 *    a script cannot widen it: only the page's own markup can.
 *
 *  - WHAT A WORLD'S REQUESTS CARRY. A request made for a world goes out with
 *    no cookies, and a world from another origin may not name an address on
 *    the page's origin at all. One exception: a world whose own document is
 *    on the page's origin is the host's own content, and its requests to that
 *    same origin keep the page's cookies, which is how a host serves a world
 *    only to the people it allows.
 *
 * A page with no origin of its own (a local file, an opaque frame) has
 * nothing there to protect: it opens any world, and requests still go out
 * without cookies.
 *
 * Zero imports; first paint.
 */

/** The `<meta name>` a host page lists its world origins under. */
export const WORLD_ORIGINS_META = 'webverse-world-origins';
/** The list entry that opens worlds from anywhere. */
export const ANY_ORIGIN = '*';
/** Why a world from elsewhere is not given an address on the page's own origin: a failed request's message, a skipped surface's log line. */
export const OWN_ORIGIN_REFUSED = "refused: on this page's own site";

/** The origin of `url` (resolved against `base` when relative), or null when it is not a URL. */
export function originOf(url: string, base?: string): string | null {
  try {
    return new URL(url, base).origin;
  } catch {
    return null;
  }
}

/**
 * True when `url`, read as a link in the document at `from`, is at another
 * origin than that document. `from` is itself read against `page`, the
 * page's address, which also stands in for it when no document is known.
 * An address that is not a URL, or has no origin of its own (`javascript:`,
 * `data:`), is at another origin than any document.
 */
export function isAnotherOrigin(url: string, from: string | undefined, page: string): boolean {
  let base = page;
  try {
    base = new URL(from ?? '', page).href;
  } catch {
    // Not an address: the page's own stands in.
  }
  return originOf(url, base) !== originOf(base);
}

/** The origin a page's cookies belong to: none for a page with an opaque origin. */
export function pageOriginOf(location: { origin: string } | undefined): string | undefined {
  const origin = location?.origin;
  return origin && origin !== 'null' ? origin : undefined;
}

/**
 * The origins the host page lists, or undefined when it lists none (the
 * default then applies). An entry that is not an origin is dropped, so a
 * mistyped list opens less, never more.
 */
export function readWorldOrigins(
  doc: { querySelector(selector: string): { getAttribute(name: string): string | null } | null } | undefined,
): string[] | undefined {
  const content = doc?.querySelector(`meta[name="${WORLD_ORIGINS_META}"]`)?.getAttribute('content');
  if (content === null || content === undefined) return undefined;
  const listed: string[] = [];
  for (const entry of content.split(/[\s,]+/)) {
    const origin = entry === ANY_ORIGIN ? entry : originOf(entry);
    if (origin && origin !== 'null') listed.push(origin);
  }
  return listed;
}

/** What one world may ask the network for. */
export interface WorldAccess {
  /** The world's fetch: no cookies (but see the exception above), and never the page's origin from elsewhere. */
  fetch: typeof fetch;
  /** True when the world may not name `url`: it is on the page's origin and the world is not. */
  refuses(url: string): boolean;
}

export interface WorldRules {
  /** Why the world at `url` is not opened here, in words for the visitor; null when it is. */
  refusal(url: string): string | null;
  /**
   * The access of a world whose document is at `worldUrl`. `fetchImpl` stands
   * in for the browser's fetch. `shellFiles` are addresses the client itself
   * names (the avatar it draws people with): its fetch never refuses those,
   * wherever they are, since no world chose them.
   */
  accessFor(worldUrl: string, fetchImpl?: typeof fetch, shellFiles?: readonly string[]): WorldAccess;
}

export interface WorldRulesOptions {
  /** The origin the page's cookies belong to; undefined for a page that has none. */
  pageOrigin?: string;
  /** The origins worlds open from. Default: the page's own. */
  worldOrigins?: readonly string[];
  /**
   * A rule in place of the list: worlds open from the origins it answers true
   * for, and from no other, whatever `worldOrigins` says. A world frame's
   * rule is the one source it was started for (src/frame/frameSource.ts).
   */
  opens?: (origin: string) => boolean;
}

/**
 * What a page says about worlds: its origin, and the list in its markup. A
 * world the page's own markup points at (`home`) is the page's choice too, so
 * its origin opens whatever the list says.
 */
export function pageWorldRules(
  location: { origin: string } | undefined,
  doc: Parameters<typeof readWorldOrigins>[0],
  home?: string,
): WorldRulesOptions {
  const pageOrigin = pageOriginOf(location);
  const listed = readWorldOrigins(doc) ?? (pageOrigin === undefined ? undefined : [pageOrigin]);
  const homeOrigin = home === undefined ? null : originOf(home, pageOrigin);
  return { pageOrigin, worldOrigins: listed && homeOrigin ? [...listed, homeOrigin] : listed };
}

const addressOf = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

export function createWorldRules(o: WorldRulesOptions = {}): WorldRules {
  const page = o.pageOrigin;
  const listed = o.worldOrigins ?? (page === undefined ? undefined : [page]);
  const opens = o.opens ?? (listed && !listed.includes(ANY_ORIGIN) ? (origin: string) => listed.includes(origin) : undefined);
  return {
    refusal(url) {
      if (!opens) return null;
      const origin = originOf(url, page);
      // Not an address at all: left to fail as any unreachable address does.
      if (origin === null || opens(origin)) return null;
      return `${url} was not opened: this page opens worlds only from ${o.opens ? 'one site, and that is not it' : listed!.join(', ') || 'nowhere'}.`;
    },
    accessFor(worldUrl, fetchImpl, shellFiles = []) {
      const own = page !== undefined && originOf(worldUrl, page) === page;
      const refuses = (url: string): boolean => !own && page !== undefined && originOf(url, page) === page;
      return {
        refuses,
        fetch(input, init) {
          const address = addressOf(input);
          return refuses(address) && !shellFiles.includes(address)
            ? Promise.reject(new Error(OWN_ORIGIN_REFUSED))
            : (fetchImpl ?? fetch)(input, { ...init, credentials: own ? 'same-origin' : 'omit' });
        },
      };
    },
  };
}

/** A world no page has given rules: every request without cookies, nothing refused. */
const UNRULED: WorldAccess = createWorldRules().accessFor('');
const accessByScene = new WeakMap<object, WorldAccess>();

/** Give `scene`, one world's scene, that world's access. */
export function setWorldAccess(scene: object, access: WorldAccess): void {
  accessByScene.set(scene, access);
}

/** The access of the world `scene` belongs to. */
export function worldAccessOf(scene: object): WorldAccess {
  return accessByScene.get(scene) ?? UNRULED;
}

/**
 * The `metadata` key on an environment texture the client set for the world's
 * own sky after the world was entered. The glb loader removes an environment
 * texture that appeared during a load, taking it for the glb's; this one is
 * not the glb's.
 */
export const WORLD_SKY = 'webverseWorldSky';

/** True for a `data:` or `blob:` address: bytes the page already holds, which no request is made for. */
export const isHeld = (url: string): boolean => /^(data|blob):/i.test(url);

/**
 * An address Babylon can load `url` from without the browser attaching the
 * page's cookies: the bytes fetched as the scene's world may fetch them, held
 * as an object URL the caller revokes. An address the page already holds is
 * returned as it is.
 */
export async function fetchedUrl(scene: object, url: string): Promise<string> {
  if (isHeld(url)) return url;
  const response = await worldAccessOf(scene).fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
  return URL.createObjectURL(await response.blob());
}
