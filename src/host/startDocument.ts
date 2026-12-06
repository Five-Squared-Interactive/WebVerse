// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A world's start document, fetched once by StraightFour's host and handed
 * over with the start.
 *
 * StraightFour never fetches the start document itself. The host asks for it
 * once, with no credentials, following redirects, and hands StraightFour the
 * final address, the status and the text. So a world's server sees one
 * request for it, the host's, and cannot answer StraightFour (whose requests
 * say `Origin: null`) one thing and the host another: the folder the host
 * binds is the one the document StraightFour opens came from.
 *
 * Zero imports.
 */

/** The longest start document handed over, in characters. */
export const MAX_DOCUMENT_LENGTH = 8_000_000;

/** The document as the host fetched it, or that it could not be had. */
export type HandedDocument =
  | { url: string; finalUrl: string; status: number; contentType: string | null; text: string }
  | { url: string; failed: true };

/** Fetch the start document at `url` once, as the host: no credentials, redirects followed. Never throws. */
export async function fetchStartDocument(fetchImpl: typeof fetch, url: string): Promise<HandedDocument> {
  try {
    const res = await fetchImpl(url, { credentials: 'omit', redirect: 'follow' });
    const text = await res.text();
    if (text.length > MAX_DOCUMENT_LENGTH) return { url, failed: true };
    return { url, finalUrl: res.url || url, status: res.status, contentType: res.headers.get('content-type'), text };
  } catch {
    return { url, failed: true };
  }
}

/**
 * The folder of a world at `url`: its origin and the path up to its last
 * `/`, with no query or fragment. A world is bound to the folder of its
 * document's final address: worlds in that folder are its own, and one
 * anywhere else is a change of folder, which only the host makes.
 */
export function folderOf(url: string): string {
  const u = new URL(url);
  return `${u.origin}${u.pathname.replace(/[^/]*$/, '')}`;
}

/** Whether the world at `url` is in `folder` (as `folderOf` gives it): the same origin, under that path. */
export function inFolder(url: string, folder: string): boolean {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`.startsWith(folder) && new URL(folder).origin === u.origin;
  } catch {
    return false;
  }
}

/** A handed document as StraightFour reads it: well-formed, or undefined. */
export function handedDocumentOf(raw: unknown): HandedDocument | undefined {
  if (raw === null || typeof raw !== 'object') return undefined;
  const d = raw as Record<string, unknown>;
  if (typeof d.url !== 'string') return undefined;
  if (d.failed === true) return { url: d.url, failed: true };
  if (typeof d.finalUrl !== 'string' || typeof d.status !== 'number' || !Number.isInteger(d.status)) return undefined;
  if (typeof d.text !== 'string' || d.text.length > MAX_DOCUMENT_LENGTH) return undefined;
  if (d.contentType !== null && typeof d.contentType !== 'string') return undefined;
  return { url: d.url, finalUrl: d.finalUrl, status: d.status, contentType: d.contentType as string | null, text: d.text };
}

/**
 * A fetch that answers with the handed document, as though StraightFour had
 * fetched it: its final address, status and text, or a network failure.
 *
 * It answers once. The handed document may be a world's page, which points
 * at the world's document at a second address; the page must not stand in
 * for that one too. Whatever is asked after the first goes to `otherwise`,
 * StraightFour's own fetch, and only for an address in the folder the handed
 * document came from, which is the folder the host bound. Anything else, or
 * everything with no `otherwise`, is a network failure.
 */
export function handedFetch(doc: HandedDocument, otherwise?: typeof fetch): typeof fetch {
  let read = false;
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (read) {
      const asked = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      let within = false;
      try {
        within = !('failed' in doc) && inFolder(asked, folderOf(doc.finalUrl));
      } catch {
        within = false;
      }
      if (otherwise === undefined || !within) throw new TypeError('The start document points outside the folder it came from');
      return otherwise(input, init);
    }
    read = true;
    if ('failed' in doc) throw new TypeError('The host could not fetch the start document');
    const res = new Response(doc.status === 204 || doc.status === 304 ? null : doc.text, {
      status: doc.status,
      headers: doc.contentType === null ? {} : { 'content-type': doc.contentType },
    });
    Object.defineProperty(res, 'url', { value: doc.finalUrl });
    return res;
  }) as typeof fetch;
}
