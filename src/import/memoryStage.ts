// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A world made from a visitor's file, kept in memory by a StraightFour with
 * no rights.
 *
 * With no origin of its own StraightFour has no service worker and no
 * Cache API, which is how a page with rights serves an imported world
 * (worldInMemory.ts, importServer.ts). Here the converted world's files are
 * kept in memory under the same addresses the import worker answered for,
 * `<page folder>__import/<id>/<path>`, so the document is not rewritten and
 * the world loads by address as any world does. The world's own fetches go
 * through `fetch`, which answers those addresses from memory and sends any
 * other to the network. A converted world is its document and glb models,
 * with every texture embedded (the converter's repair step), so nothing it
 * names is fetched another way. One world at a time: staging another
 * forgets the last.
 */
import { IMPORT_PREFIX, WORLD_DOCUMENT, contentTypeOf, type WorldFile } from './worldInMemory';

export interface MemoryStage {
  /** Keep `files` as the world in memory, forgetting any before; the address of its document. */
  stage(files: readonly WorldFile[]): string;
  /** A fetch that answers the kept world's addresses from memory and sends every other to `next`. */
  fetch(next: typeof fetch): typeof fetch;
}

const freshId = (): string => {
  const c = globalThis.crypto;
  return c?.randomUUID ? c.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
};

const addressOf = (input: RequestInfo | URL): string => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);

/** A stage beside the page at `pageUrl`. */
export function createMemoryStage(pageUrl: string): MemoryStage {
  // Every address under the page's import folder is answered here, from memory or not at all: a world forgotten
  // is never asked of the network.
  const root = new URL(IMPORT_PREFIX, pageUrl).href;
  let base: string | null = null;
  let kept = new Map<string, WorldFile>();
  return {
    stage(files) {
      if (!files.some((f) => f.path === WORLD_DOCUMENT)) throw new Error(`the world folder has no ${WORLD_DOCUMENT}`);
      base = new URL(`${IMPORT_PREFIX}${freshId()}/`, pageUrl).href;
      kept = new Map(files.map((f) => [new URL(f.path, base!).href, f]));
      return new URL(WORLD_DOCUMENT, base).href;
    },
    fetch(next) {
      return (async (input, init) => {
        const raw = addressOf(input);
        let address: string;
        try {
          address = new URL(raw).href.replace(/#.*$/, '');
        } catch {
          return next(input, init);
        }
        if (!address.startsWith(root)) return next(input, init);
        const file = kept.get(address.replace(/\?.*$/, ''));
        if (!file) return new Response(null, { status: 404 });
        const res = new Response(file.bytes.slice(), { status: 200, headers: { 'content-type': contentTypeOf(file.path) } });
        Object.defineProperty(res, 'url', { value: address });
        return res;
      }) as typeof fetch;
    },
  };
}
