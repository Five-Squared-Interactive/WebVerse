// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Import by link: the app address carries `?import=<url>`, the shell fetches
 * what is there (a model, or a listing of a model and the files beside it,
 * all on the listing's origin) and hands it to the stage as a dropped file.
 * The parameter is consumed from the address so nothing imports twice.
 */
import { describe, expect, it } from 'vitest';
import {
  fetchImportLink,
  filesFromListing,
  isListing,
  isLoopback,
  LISTING_MAX_FILES,
  LOOPBACK_HINT,
  nameFromUrl,
  readImportLink,
  withoutImportParam,
} from '../../src/import/importLink';
import { RESERVED_PARAM_NAMES } from '../../src/navigation/reservedParams';

const text = (b: Uint8Array): string => new TextDecoder().decode(b);

describe('readImportLink: the link on the app address', () => {
  it('is a reserved app-url param, read from the query or the hash', () => {
    expect(RESERVED_PARAM_NAMES).toContain('import');
    expect(readImportLink('?import=http%3A%2F%2F127.0.0.1%3A8765%2Ft%2Fimport.json', '')).toBe('http://127.0.0.1:8765/t/import.json');
    expect(readImportLink('', '#import=https%3A%2F%2Ffiles.example%2Fa.skp')).toBe('https://files.example/a.skp');
    expect(readImportLink('?log=debug', '#world-url=x')).toBeNull();
  });

  it('takes only an absolute http(s) address', () => {
    expect(readImportLink('?import=file%3A%2F%2F%2FC%3A%2Fa.blend', '')).toBeNull();
    expect(readImportLink('?import=a.skp', '')).toBeNull();
    expect(readImportLink('?import=', '')).toBeNull();
  });
});

describe('withoutImportParam: the link is consumed', () => {
  it('removes it from the query and the hash and keeps everything else', () => {
    expect(withoutImportParam('https://shell.example/app/?log=debug&import=http%3A%2F%2Fx%2Fa.skp#spawn=0,2,0')).toBe('https://shell.example/app/?log=debug#spawn=0,2,0');
    expect(withoutImportParam('https://shell.example/app/?import=http%3A%2F%2Fx%2Fa.skp')).toBe('https://shell.example/app/');
    expect(withoutImportParam('https://shell.example/app/#import=http%3A%2F%2Fx%2Fa.skp')).toBe('https://shell.example/app/');
    expect(withoutImportParam('https://shell.example/app/?a=1')).toBe('https://shell.example/app/?a=1');
  });
});

describe('nameFromUrl and isListing', () => {
  it('names the file from the address, decoded', () => {
    expect(nameFromUrl('http://127.0.0.1:8765/t/My%20Scene.blend?x=1')).toBe('My Scene.blend');
    expect(nameFromUrl('http://127.0.0.1:8765/')).toBe('model');
  });

  it('knows a listing by its content type or its name', () => {
    expect(isListing('http://h/t/import.json', null)).toBe(true);
    expect(isListing('http://h/t/files', 'application/json; charset=utf-8')).toBe(true);
    expect(isListing('http://h/t/scene.blend', 'application/octet-stream')).toBe(false);
  });
});

describe('filesFromListing: what a listing may name', () => {
  const at = 'http://127.0.0.1:8765/tok/import.json';

  it('takes plain names with addresses on the listing’s origin, the first of a repeated name', () => {
    const files = filesFromListing({ files: [{ name: 'scene.blend', url: 'http://127.0.0.1:8765/tok/scene.blend' }, { name: 'wood.png', url: '/tok/wood.png' }, { name: 'wood.png', url: '/tok/other.png' }] }, at);
    expect(files).toEqual([
      { name: 'scene.blend', url: 'http://127.0.0.1:8765/tok/scene.blend' },
      { name: 'wood.png', url: 'http://127.0.0.1:8765/tok/wood.png' },
    ]);
  });

  it('refuses a file on another host: a listing hands over its own files only', () => {
    expect(() => filesFromListing({ files: [{ name: 'a.skp', url: 'https://elsewhere.example/a.skp' }] }, at)).toThrow(/another host/);
  });

  it('refuses names that are not file names, and listings with nothing or too much', () => {
    for (const bad of ['', 'a/b.png', 'a\\b.png', '..']) {
      expect(() => filesFromListing({ files: [{ name: bad, url: '/tok/x' }] }, at), bad).toThrow();
    }
    expect(() => filesFromListing({ files: [] }, at)).toThrow(/no files/);
    expect(() => filesFromListing({}, at)).toThrow(/no files/);
    expect(() => filesFromListing({ files: Array.from({ length: LISTING_MAX_FILES + 1 }, (_, i) => ({ name: `f${i}`, url: `/tok/f${i}` })) }, at)).toThrow(/at most/);
  });
});

function fakeFetch(answers: Record<string, { body: Uint8Array | string; type?: string; status?: number }>): (url: string) => Promise<Response> {
  return async (url: string) => {
    const a = answers[url];
    if (!a) return new Response('no', { status: 404 });
    return new Response(a.body as BodyInit, { status: a.status ?? 200, headers: a.type ? { 'content-type': a.type } : {} });
  };
}

describe('fetchImportLink: the files behind a link', () => {
  it('a model address is one file, named from the address', async () => {
    const files = await fetchImportLink('https://files.example/models/truck.skp', fakeFetch({ 'https://files.example/models/truck.skp': { body: 'SKP', type: 'application/octet-stream' } }));
    expect(files.map((f) => [f.name, text(f.bytes)])).toEqual([['truck.skp', 'SKP']]);
  });

  it('a listing is every file it names, fetched from its origin', async () => {
    const base = 'http://127.0.0.1:8765/tok';
    const files = await fetchImportLink(
      `${base}/import.json`,
      fakeFetch({
        [`${base}/import.json`]: { body: JSON.stringify({ files: [{ name: 'scene.blend', url: `${base}/scene.blend` }, { name: 'wood.png', url: `${base}/wood.png` }] }), type: 'application/json' },
        [`${base}/scene.blend`]: { body: 'BLENDER' },
        [`${base}/wood.png`]: { body: 'PNG' },
      }),
    );
    expect(files.map((f) => [f.name, text(f.bytes)])).toEqual([
      ['scene.blend', 'BLENDER'],
      ['wood.png', 'PNG'],
    ]);
  });

  it('says what went wrong: a refusal, a missing file, a listing that is not JSON', async () => {
    await expect(fetchImportLink('https://files.example/a.skp', fakeFetch({}))).rejects.toThrow(/answered 404 for a\.skp/);
    await expect(fetchImportLink('https://files.example/t/import.json', fakeFetch({ 'https://files.example/t/import.json': { body: 'not json', type: 'application/json' } }))).rejects.toThrow(/not JSON/);
    await expect(fetchImportLink('http://127.0.0.1:8765/a.blend', async () => { throw new TypeError('Failed to fetch'); })).rejects.toThrow(/Could not fetch a\.blend from 127\.0\.0\.1:8765/);
  });

  it('knows this computer’s own addresses, where the browser asks first', () => {
    expect(isLoopback('http://127.0.0.1:8765/x')).toBe(true);
    expect(isLoopback('http://localhost:5173/x')).toBe(true);
    expect(isLoopback('https://files.example/x')).toBe(false);
    expect(LOOPBACK_HINT).toMatch(/allow it/);
  });
});
