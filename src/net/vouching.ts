// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Reading a store's vouching file (client-hints profile, The placements
 * description; planet profile, Signing in to write).
 *
 * A store vouches for two things together: a description, and the world
 * documents that description is for. The description alone is not enough.
 * It is a public file, and any document anywhere can name it; a shell that
 * asked only "does the store list this description?" would let a hostile
 * world name an honest world's description and spend its visitors' passes
 * at that world's store. So before a shell offers a sign-in, exchanges a
 * sign-in for a pass, or sends a pass anywhere, the store must also list
 * the document the visitor opened.
 *
 *   { "descriptions": [ "<description URL>" ],
 *     "documents": { "<description URL>": [ "<document URL, or an origin>" ] } }
 *
 * Zero imports, DOM-free.
 */

/**
 * Whether a store's entry admits a document. An entry is one document's
 * address, compared whole (a fragment aside), or an origin with nothing
 * after it, which admits every document on that origin. Nothing is a
 * pattern: an entry with a path is that one document, not the ones under or
 * beside it.
 *
 * An entry is read as written, never tidied first. Parsing
 * `https://host/w/..` gives the path `/`, which would make it the whole
 * of `https://host`; an encoded `%2e%2e` does the same. So an entry
 * counts only if parsing leaves it unchanged (or adds the origin's one
 * slash): no dot segments, no name and password, no port its scheme has
 * anyway, no upper-case or non-ASCII host, and no fragment. Anything else
 * admits nothing. The document's address is the one the browser read it
 * from, so it is parsed and compared by origin, path and query; one that
 * is not http(s) itself (`blob:`, `data:`, `file:`) is no entry's document.
 *
 * This is the one place a shell decides this. Anything else that reads a
 * store's list of documents (a store's plugins, say) calls it.
 */
export function admits(entry: string, documentUrl: string): boolean {
  let e: URL;
  let d: URL;
  try {
    e = new URL(entry);
    d = new URL(documentUrl);
  } catch {
    return false;
  }
  if (e.protocol !== 'https:' && e.protocol !== 'http:') return false;
  // A world document is one read over http(s). A `blob:` address reports the origin of the page that made it,
  // so by origin alone it would pass for a document on that origin.
  if (d.protocol !== 'https:' && d.protocol !== 'http:') return false;
  if (e.username !== '' || e.password !== '' || e.hash !== '' || entry.includes('#')) return false;
  // `https://worlds.example` and `https://worlds.example/` are the origin itself, and nothing else is.
  const bare = entry === e.origin || entry === `${e.origin}/`;
  if (!bare && e.href !== entry) return false;
  if (e.origin !== d.origin) return false;
  if (bare) return true;
  return e.pathname === d.pathname && e.search === d.search;
}

/**
 * What a vouching file says of a description and the document that names it:
 *
 *   `vouched`              both are listed
 *   `description-unlisted` the store does not list the description at all
 *   `document-unlisted`    the store lists the description, for other documents (or for none: a store that
 *                          has not been brought up to date lists no documents, and vouches for no document)
 */
export type Vouching = 'vouched' | 'description-unlisted' | 'document-unlisted';

export function vouchingOf(file: unknown, descriptionUrl: string, documentUrl: string): Vouching {
  const f = (file !== null && typeof file === 'object' ? file : {}) as { descriptions?: unknown; documents?: unknown };
  if (!Array.isArray(f.descriptions) || !f.descriptions.includes(descriptionUrl)) return 'description-unlisted';
  const map = f.documents !== null && typeof f.documents === 'object' && !Array.isArray(f.documents) ? (f.documents as Record<string, unknown>) : {};
  const listed = Object.hasOwn(map, descriptionUrl) ? map[descriptionUrl] : undefined;
  return Array.isArray(listed) && listed.some((entry) => typeof entry === 'string' && admits(entry, documentUrl)) ? 'vouched' : 'document-unlisted';
}

/** How long a store's vouching file is waited for, from the asking to its last byte. */
export const VOUCHING_WAIT_MS = 10_000;
/**
 * The largest vouching file read. A host of many worlds lists every one of them in the file, a few hundred
 * bytes each, so this is room for some thousands and still a bound on what a store can make a shell hold.
 */
export const VOUCHING_MAX_BYTES = 1024 * 1024;

/** What a store answered: its status, and its body as JSON (null for an empty one). */
export interface JsonAnswer {
  ok: boolean;
  status: number;
  body: unknown;
}

/**
 * Asks `url` and reads the answer as JSON, within `waitMs` for the whole exchange and `maxBytes` for the body.
 * Undefined when the store did not answer in time, the body ran past the size, the body is not JSON, or the
 * request failed. The time runs from the asking, so a store that never sends even the head holds nothing for
 * longer; when it is up the request is told to stop (`signal`) and the body let go of. The body is read piece
 * by piece and let go of at the size, so a store cannot make the shell hold more than that.
 */
export async function readJsonWithin(
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>,
  url: string,
  init: RequestInit,
  waitMs: number,
  maxBytes: number,
): Promise<JsonAnswer | undefined> {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => {
      resolve('late');
      stop.abort();
    }, waitMs);
  });
  try {
    const sent = fetchImpl(url, { ...init, signal: stop.signal });
    // Told to stop, the request fails some time after this has already answered: that failure is nobody's.
    sent.catch(() => {});
    const r = await Promise.race([sent, late]);
    if (r === 'late') return undefined;
    if (Number(r.headers.get('content-length')) > maxBytes) {
      void r.body?.cancel().catch(() => {});
      return undefined;
    }
    const reader = r.body?.getReader();
    const pieces: Uint8Array[] = [];
    let size = 0;
    while (reader) {
      const next = await Promise.race([reader.read(), late]);
      if (next === 'late') {
        void reader.cancel().catch(() => {});
        return undefined;
      }
      if (next.done) break;
      size += next.value.length;
      if (size > maxBytes) {
        void reader.cancel().catch(() => {});
        return undefined;
      }
      pieces.push(next.value);
    }
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const p of pieces) {
      bytes.set(p, at);
      at += p.length;
    }
    const text = new TextDecoder().decode(bytes);
    return { ok: r.ok, status: r.status, body: text === '' ? null : (JSON.parse(text) as unknown) };
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
