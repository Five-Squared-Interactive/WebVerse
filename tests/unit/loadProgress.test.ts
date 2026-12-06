// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests for the world-load progress contract.
import { describe, expect, it, vi } from 'vitest';
import {
  fetchAssetBytes,
  emitProgress,
  type WorldLoadProgressEvent,
} from '../../src/scene/loadProgress';

/** A fetch mock that streams `bytes` in chunks, with optional Content-Length. */
function streamingFetch(
  bytes: Uint8Array,
  opts: { contentLength?: number | null; contentEncoding?: string; chunks?: number; ok?: boolean; status?: number } = {},
): typeof fetch {
  const { contentLength = bytes.length, contentEncoding, chunks = 3, ok = true, status = 200 } = opts;
  return (async () => {
    const headers = new Map<string, string>();
    if (contentLength !== null) headers.set('content-length', String(contentLength));
    if (contentEncoding !== undefined) headers.set('content-encoding', contentEncoding);
    let idx = 0;
    const size = Math.ceil(bytes.length / chunks);
    const body = {
      getReader() {
        return {
          async read() {
            if (idx >= bytes.length) return { done: true, value: undefined };
            const slice = bytes.slice(idx, idx + size);
            idx += size;
            return { done: false, value: slice };
          },
        };
      },
    };
    return {
      ok,
      status,
      statusText: ok ? 'OK' : 'Not Found',
      headers: { get: (k: string) => headers.get(k.toLowerCase()) ?? null },
      body,
      async arrayBuffer() {
        return bytes.buffer;
      },
    } as unknown as Response;
  }) as unknown as typeof fetch;
}

describe('fetchAssetBytes progress events (Story 2.3 AC5)', () => {
  it('emits started -> progress(with totalBytes) -> completed and returns the bytes', async () => {
    const data = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const events: WorldLoadProgressEvent[] = [];
    const buf = await fetchAssetBytes('u.glb', (e) => events.push(e), streamingFetch(data, { chunks: 3 }));
    expect(new Uint8Array(buf)).toEqual(data);
    expect(events[0]).toEqual({ kind: 'asset-started', url: 'u.glb' });
    const progress = events.filter((e) => e.kind === 'asset-progress');
    expect(progress.length).toBeGreaterThan(0);
    expect(progress.every((e) => e.kind === 'asset-progress' && e.totalBytes === data.length)).toBe(true);
    const last = progress[progress.length - 1]!;
    expect(last.kind === 'asset-progress' && last.loadedBytes).toBe(data.length);
    expect(events[events.length - 1]).toEqual({ kind: 'asset-completed', url: 'u.glb' });
  });

  it('reports totalBytes null when the server sends no Content-Length', async () => {
    const data = new Uint8Array([1, 2, 3, 4]);
    const events: WorldLoadProgressEvent[] = [];
    await fetchAssetBytes('u.glb', (e) => events.push(e), streamingFetch(data, { contentLength: null }));
    const progress = events.filter((e) => e.kind === 'asset-progress');
    expect(progress.every((e) => e.kind === 'asset-progress' && e.totalBytes === null)).toBe(true);
  });

  // A compressed response: the browser hands over the decoded bytes, while
  // Content-Length is the length on the wire. The total is not known then.
  it('reports totalBytes null when the response is content-encoded, since Content-Length is the wire size', async () => {
    const data = new Uint8Array(12).fill(9);
    const events: WorldLoadProgressEvent[] = [];
    const buf = await fetchAssetBytes('u.glb', (e) => events.push(e), streamingFetch(data, { contentLength: 5, contentEncoding: 'br' }));
    expect(new Uint8Array(buf)).toEqual(data);
    const progress = events.filter((e) => e.kind === 'asset-progress');
    expect(progress.length).toBeGreaterThan(0);
    expect(progress.every((e) => e.kind === 'asset-progress' && e.totalBytes === null)).toBe(true);
  });

  it('keeps totalBytes when the coding is identity', async () => {
    const data = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const events: WorldLoadProgressEvent[] = [];
    await fetchAssetBytes('u.glb', (e) => events.push(e), streamingFetch(data, { contentEncoding: 'identity' }));
    const progress = events.filter((e) => e.kind === 'asset-progress');
    expect(progress.every((e) => e.kind === 'asset-progress' && e.totalBytes === data.length)).toBe(true);
  });

  // A host that compresses without letting another origin see the coding:
  // the only sign is the bytes running past the total. From then on the
  // total is reported as unknown rather than as passed.
  it('drops totalBytes to null once the bytes read run past it', async () => {
    const data = new Uint8Array(12).fill(9);
    const events: WorldLoadProgressEvent[] = [];
    await fetchAssetBytes('u.glb', (e) => events.push(e), streamingFetch(data, { contentLength: 5, chunks: 3 }));
    const progress = events.filter((e) => e.kind === 'asset-progress') as Extract<WorldLoadProgressEvent, { kind: 'asset-progress' }>[];
    expect(progress.map((e) => e.loadedBytes)).toEqual([4, 8, 12]);
    expect(progress[0]!.totalBytes).toBe(5);
    expect(progress[1]!.totalBytes).toBeNull();
    expect(progress[2]!.totalBytes).toBeNull();
    expect(progress.every((e) => e.totalBytes === null || e.loadedBytes <= e.totalBytes)).toBe(true);
  });

  it('emits asset-failed with the URL and rethrows on HTTP error (AC3)', async () => {
    const events: WorldLoadProgressEvent[] = [];
    await expect(
      fetchAssetBytes('missing.glb', (e) => events.push(e), streamingFetch(new Uint8Array(), { ok: false, status: 404 })),
    ).rejects.toThrow();
    expect(events[0]).toEqual({ kind: 'asset-started', url: 'missing.glb' });
    const failed = events.find((e) => e.kind === 'asset-failed');
    expect(failed).toBeDefined();
    expect(failed!.kind === 'asset-failed' && failed!.url).toBe('missing.glb');
  });

  it('emits asset-failed on network rejection', async () => {
    const events: WorldLoadProgressEvent[] = [];
    const failing = (async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;
    await expect(fetchAssetBytes('u.glb', (e) => events.push(e), failing)).rejects.toThrow('network down');
    expect(events.some((e) => e.kind === 'asset-failed')).toBe(true);
  });

  it('a throwing progress listener never breaks the load', () => {
    expect(() =>
      emitProgress(
        () => {
          throw new Error('boom');
        },
        { kind: 'asset-started', url: 'u' },
      ),
    ).not.toThrow();
  });
});
