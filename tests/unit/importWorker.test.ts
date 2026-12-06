// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The import worker (public/import-sw.js), run here as the browser would
 * run it: what it answers from the cache, how, and what it leaves alone.
 * Whatever is in the cache was written by a page of the same origin, and
 * may have been written by something that should not have been there; the
 * worker must not turn it into a page or a script of this origin.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SOURCE = readFileSync(join(__dirname, '../../public/import-sw.js'), 'utf8');
const ORIGIN = 'https://import.frames.example';

interface Asked {
  url: string;
  mode?: string;
  destination?: string;
}

function worker(scope = `${ORIGIN}/`) {
  const handlers = new Map<string, (event: unknown) => void>();
  const cached = new Map<string, Response>();
  const fetched: string[] = [];
  const self = {
    location: new URL(`${scope}import-sw.js`),
    registration: { scope },
    addEventListener: (type: string, fn: (event: unknown) => void) => void handlers.set(type, fn),
    skipWaiting: () => undefined,
    clients: { claim: () => Promise.resolve() },
  };
  const caches = {
    open: async () => ({
      match: async (url: string) => cached.get(new URL(url).origin + new URL(url).pathname)?.clone(),
    }),
  };
  const fetch = async (request: { url: string }) => {
    fetched.push(request.url);
    return new Response('from the network', { status: 200, headers: { 'content-type': 'text/html' } });
  };
  new Function('self', 'caches', 'fetch', SOURCE)(self, caches, fetch);
  /** What the worker answers for a request; null when it leaves the request to the browser. */
  const ask = async (asked: Asked): Promise<Response | null> => {
    let answer: Promise<Response> | null = null;
    handlers.get('fetch')!({
      request: { url: asked.url, mode: asked.mode ?? 'cors', destination: asked.destination ?? '' },
      respondWith: (r: Promise<Response>) => void (answer = r),
    });
    return answer === null ? null : await answer;
  };
  const put = (path: string, body: string, type: string): void => void cached.set(`${ORIGIN}${path}`, new Response(body, { headers: { 'content-type': type } }));
  return { ask, put, fetched };
}

describe('what the worker answers from the cache', () => {
  it('a file of a world kept under its folder, to a page that fetches it', async () => {
    const w = worker();
    w.put('/__import/ab12/index.veml', '<veml/>', 'application/xml');
    const answer = await w.ask({ url: `${ORIGIN}/__import/ab12/index.veml` });
    expect(answer?.status).toBe(200);
    expect(await answer!.text()).toBe('<veml/>');
    expect(answer!.headers.get('content-type')).toBe('application/xml');
  });

  it('with headers that keep it from being more than a file: no sniffing, nothing in it runs, no other site reads it', async () => {
    const w = worker();
    w.put('/__import/ab12/index.veml', '<veml/>', 'application/xml');
    const answer = (await w.ask({ url: `${ORIGIN}/__import/ab12/index.veml` }))!;
    expect(answer.headers.get('x-content-type-options')).toBe('nosniff');
    expect(answer.headers.get('content-security-policy')).toBe("sandbox; default-src 'none'");
    expect(answer.headers.get('cross-origin-resource-policy')).toBe('same-origin');
  });

  it('never as a page: a visit to a kept file is answered with nothing, whatever is kept there', async () => {
    const w = worker();
    w.put('/__import/x/a.veml', '<html xmlns="http://www.w3.org/1999/xhtml"><script>alert(1)</script></html>', 'application/xml');
    for (const destination of ['document', 'iframe', 'frame', 'embed', 'object']) {
      const answer = await w.ask({ url: `${ORIGIN}/__import/x/a.veml`, mode: 'navigate', destination });
      expect(answer?.status, destination).toBe(404);
      expect(await answer!.text(), destination).not.toContain('alert');
    }
    expect((await w.ask({ url: `${ORIGIN}/__import/x/a.veml`, mode: 'navigate', destination: '' }))?.status).toBe(404);
  });

  it('never as a script or a worker or a style: a kept .js is not code of this origin', async () => {
    const w = worker();
    w.put('/__import/x/a.js', 'alert(1)', 'text/javascript');
    for (const destination of ['script', 'worker', 'sharedworker', 'serviceworker', 'style', 'audioworklet', 'paintworklet']) {
      const answer = await w.ask({ url: `${ORIGIN}/__import/x/a.js`, destination });
      expect(answer?.status, destination).toBe(404);
    }
    // Fetched as data it is still a file, and is marked so that nothing runs it.
    expect((await w.ask({ url: `${ORIGIN}/__import/x/a.js` }))?.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('only under its own folder at the top of its scope, not wherever those letters appear in a path', async () => {
    const w = worker(`${ORIGIN}/app/`);
    w.put('/elsewhere/__import/x/a.veml', '<veml/>', 'application/xml');
    w.put('/app/__import/x/a.veml', '<veml/>', 'application/xml');
    expect(await w.ask({ url: `${ORIGIN}/elsewhere/__import/x/a.veml` })).toBeNull();
    expect(await w.ask({ url: `${ORIGIN}/app/deeper/__import/x/a.veml` })).toBeNull();
    expect((await w.ask({ url: `${ORIGIN}/app/__import/x/a.veml` }))?.status).toBe(200);
  });

  it('a file that is not kept is not found, and another site\'s request is none of its business', async () => {
    const w = worker();
    expect((await w.ask({ url: `${ORIGIN}/__import/x/missing.glb` }))?.status).toBe(404);
    expect(await w.ask({ url: 'https://elsewhere.example/__import/x/a.veml' })).toBeNull();
  });
});

describe('the isolation a page may ask for', () => {
  it('is given to the client\'s own page, which is the one that runs Blender', async () => {
    const w = worker();
    for (const url of [`${ORIGIN}/index.html?isolate=1`, `${ORIGIN}/?isolate=1`]) {
      const answer = await w.ask({ url, mode: 'navigate', destination: 'document' });
      expect(answer?.headers.get('cross-origin-opener-policy'), url).toBe('same-origin');
      expect(answer?.headers.get('cross-origin-embedder-policy'), url).toBe('require-corp');
    }
  });

  it('and to the window opened to convert a Blender file, as a window of its own', async () => {
    const w = worker();
    const url = `${ORIGIN}/import.html?blend=convert&isolate=1`;
    const answer = await w.ask({ url, mode: 'navigate', destination: 'document' });
    expect(answer?.headers.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(answer?.headers.get('cross-origin-embedder-policy')).toBe('require-corp');
  });

  it('never to that page in a frame, nor when it was not opened to convert', async () => {
    const w = worker();
    expect(await w.ask({ url: `${ORIGIN}/import.html?blend=convert&isolate=1`, mode: 'navigate', destination: 'iframe' })).toBeNull();
    for (const query of ['isolate=1', 'blend=take&isolate=1', 'blend=1&isolate=1']) {
      expect(await w.ask({ url: `${ORIGIN}/import.html?${query}`, mode: 'navigate', destination: 'document' }), query).toBeNull();
    }
    expect(w.fetched).toEqual([]);
  });

  it('and to no other page: a link cannot isolate the page around the frames, which would then load no frame', async () => {
    const w = worker();
    for (const page of ['app.html', 'frame.html', 'anything/else.html']) {
      expect(await w.ask({ url: `${ORIGIN}/${page}?isolate=1&blend=convert`, mode: 'navigate', destination: 'document' }), page).toBeNull();
    }
    expect(w.fetched).toEqual([]);
  });
});

// The worker is at the top of the address every world's frame is served from, so once registered it sees
// every request there. Whatever is in its cache, and whoever put it there, it answers for no page and no
// file of the client's: a world frame's page and its scripts always come from the network.
describe('everything of the client is left to the network, whatever the cache holds', () => {
  const CLIENT = ['frame.html', 'frame.html?bar=1', 'index.html', 'import.html', 'webverse-boot.js', 'import-sw.js', 'assets/index-abc123.js', 'boot-assets/boot-def456.js', 'webverse.config.json', ''];

  it('a world frame\'s page, the client\'s pages and its scripts, asked for as pages, scripts, workers or data', async () => {
    const w = worker();
    for (const path of CLIENT) w.put(`/${path.split('?')[0]}`, '<script>planted()</script>', 'text/html');
    for (const path of CLIENT) {
      for (const [mode, destination] of [['navigate', 'document'], ['navigate', 'iframe'], ['no-cors', 'script'], ['same-origin', 'worker'], ['cors', ''], ['no-cors', 'image']] as const) {
        expect(await w.ask({ url: `${ORIGIN}/${path}`, mode, destination }), `${path} as ${destination || 'a fetch'}`).toBeNull();
      }
    }
    expect(w.fetched).toEqual([]);
  });

  it('the only requests it answers itself are a kept file as data, and the two pages it isolates when they ask', async () => {
    const w = worker();
    w.put('/__import/x/a.veml', '<veml/>', 'application/xml');
    expect((await w.ask({ url: `${ORIGIN}/__import/x/a.veml` }))?.status).toBe(200);
    expect((await w.ask({ url: `${ORIGIN}/index.html?isolate=1`, mode: 'navigate', destination: 'document' }))?.status).toBe(200);
    expect((await w.ask({ url: `${ORIGIN}/import.html?isolate=1&blend=convert`, mode: 'navigate', destination: 'document' }))?.status).toBe(200);
    // Those two are fetched from the network and given headers: nothing of them comes from the cache.
    expect(w.fetched).toEqual([`${ORIGIN}/index.html?isolate=1`, `${ORIGIN}/import.html?isolate=1&blend=convert`]);
  });
});
