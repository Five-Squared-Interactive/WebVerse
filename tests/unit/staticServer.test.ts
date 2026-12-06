// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The local static server as a stand-in for the hosts of the web app: one
 * directory answered under any host name, with the header a world frame's
 * host must send. And as the page a test suite reaches through: one path
 * prefix sent on to a server of the suite's.
 */
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStaticServer } from '../../tooling/static-server.mjs';

const FIXTURES = join(process.cwd(), 'tests', 'fixtures');
const servers: Server[] = [];

async function serve(options: { cors?: boolean; corsFor?: string; cacheLikePages?: boolean; seen?: (answer: { host: string; path: string; status: number }) => void; proxy?: { prefix: string; target: string }; overlayDir?: string } = {}): Promise<number> {
  const server = createStaticServer({ rootDir: FIXTURES, ...options }) as Server;
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

function get(port: number, path: string, host?: string): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, headers: host ? { Host: host } : {} }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
});

describe('the static server', () => {
  it('answers the same files whatever host name it is asked under', async () => {
    const port = await serve();
    const plain = await get(port, '/primitives-only.veml');
    const frame = await get(port, '/primitives-only.veml', `zoyygctjuwomfpzajcc3crqn62e2aw4hscxkkr7rt7huleicotea.localhost:${port}`);
    const other = await get(port, '/primitives-only.veml', 'anything.example');
    expect(plain.status).toBe(200);
    expect(frame.status).toBe(200);
    expect(other.status).toBe(200);
    expect(frame.body).toBe(plain.body);
    expect(other.body).toBe(plain.body);
  });

  it('keeps every document in its own agent cluster, on every answer', async () => {
    const port = await serve();
    expect((await get(port, '/primitives-only.veml')).headers['origin-agent-cluster']).toBe('?1');
    expect((await get(port, '/no-such-file')).headers['origin-agent-cluster']).toBe('?1');
  });

  it('sends no cross-origin header unless started to stand in for a world host', async () => {
    const plain = await serve();
    expect((await get(plain, '/primitives-only.veml')).headers['access-control-allow-origin']).toBeUndefined();
    const worlds = await serve({ cors: true });
    expect((await get(worlds, '/primitives-only.veml')).headers['access-control-allow-origin']).toBe('*');
  });

  it('can send the cross-origin header for one host name only: StraightFour’s, whose own files a frame with no rights fetches', async () => {
    const port = await serve({ corsFor: 'frame.localhost' });
    expect((await get(port, '/primitives-only.veml', `frame.localhost:${port}`)).headers['access-control-allow-origin']).toBe('*');
    // The page's own host serves the same files without it: nothing planted in them becomes readable elsewhere.
    expect((await get(port, '/primitives-only.veml', `localhost:${port}`)).headers['access-control-allow-origin']).toBeUndefined();
    expect((await get(port, '/primitives-only.veml')).headers['access-control-allow-origin']).toBeUndefined();
  });

  it('keeps nothing by default, and can answer as GitHub Pages does: kept ten minutes, with a tag, and 304 for the same tag', async () => {
    const plain = await serve();
    expect((await get(plain, '/primitives-only.veml')).headers['cache-control']).toBe('no-store');
    const pages = await serve({ cacheLikePages: true });
    const first = await get(pages, '/primitives-only.veml');
    expect(first.headers['cache-control']).toBe('max-age=600');
    const tag = first.headers['etag'];
    expect(tag).toMatch(/^"[^"]+"$/);
    const again = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: pages, path: '/primitives-only.veml', headers: { 'If-None-Match': tag! } }, (res) => {
        let body = '';
        res.on('data', (c: string) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      });
      req.on('error', reject);
      req.end();
    });
    expect(again).toEqual({ status: 304, body: '' });
  });

  it('tells whoever started it each answer it gave: the host asked, the path and the status', async () => {
    const answers: Array<{ host: string; path: string; status: number }> = [];
    const port = await serve({ cacheLikePages: true, seen: (a) => answers.push(a) });
    const first = await get(port, '/primitives-only.veml', `frame.localhost:${port}`);
    await get(port, '/no-such-file');
    await new Promise<void>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: '/primitives-only.veml', headers: { 'If-None-Match': first.headers['etag']! } }, (res) => {
        res.resume();
        res.on('end', resolve);
      });
      req.on('error', reject);
      req.end();
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(answers).toEqual([
      { host: 'frame.localhost', path: '/primitives-only.veml', status: 200 },
      { host: '127.0.0.1', path: '/no-such-file', status: 404 },
      { host: '127.0.0.1', path: '/primitives-only.veml', status: 304 },
    ]);
  });

  it('still has no fallback page and does not leave its directory', async () => {
    const port = await serve();
    expect((await get(port, '/no-such-file')).status).toBe(404);
    expect((await get(port, '/..%2f..%2fpackage.json')).status).toBe(403);
    expect((await get(port, '/%zz')).status).toBe(400);
  });
});

/** What an upstream server was asked, as it saw it. */
interface Asked {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}

/** A server that records each request and answers with `answer`. */
async function upstream(
  answer: { status: number; headers?: Record<string, string>; body?: string },
): Promise<{ origin: string; asked: Asked[] }> {
  const asked: Asked[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => (body += chunk));
    req.on('end', () => {
      asked.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });
      res.writeHead(answer.status, answer.headers ?? {});
      res.end(answer.body ?? '');
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked };
}

function ask(
  port: number,
  options: { path: string; method?: string; headers?: Record<string, string>; body?: string },
): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: options.path, method: options.method ?? 'GET', headers: options.headers ?? {} }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end(options.body);
  });
}

describe('the static server sending one path prefix on to another server', () => {
  const PREFIX = '/veml-suite/';

  it('sends a request under the prefix on with its method, path, query, headers and body as they came', async () => {
    const there = await upstream({ status: 200, body: 'ok' });
    const port = await serve({ proxy: { prefix: PREFIX, target: there.origin } });
    await ask(port, {
      path: '/veml-suite/account?via=a%20b&x=1',
      method: 'POST',
      headers: { Host: `localhost:${port}`, Cookie: 'veml_suite_session=abc; other=1', 'X-Veml-Suite-Runner': 'token', 'Content-Type': 'text/plain' },
      body: 'what was sent',
    });
    expect(there.asked).toHaveLength(1);
    const seen = there.asked[0]!;
    expect(seen.method).toBe('POST');
    expect(seen.url).toBe('/veml-suite/account?via=a%20b&x=1');
    expect(seen.headers.cookie).toBe('veml_suite_session=abc; other=1');
    expect(seen.headers['x-veml-suite-runner']).toBe('token');
    // The name the browser asked under, not the upstream server's own.
    expect(seen.headers.host).toBe(`localhost:${port}`);
    expect(seen.body).toBe('what was sent');
  });

  it('sends the answer back as it came, with nothing of its own added', async () => {
    const there = await upstream({ status: 401, headers: { 'Content-Type': 'application/json', 'X-From': 'upstream' }, body: '{"error":"sign in required"}' });
    const port = await serve({ cors: true, proxy: { prefix: PREFIX, target: there.origin } });
    const answer = await ask(port, { path: '/veml-suite/account' });
    expect(answer.status).toBe(401);
    expect(answer.body).toBe('{"error":"sign in required"}');
    expect(answer.headers['x-from']).toBe('upstream');
    expect(answer.headers['origin-agent-cluster']).toBeUndefined();
    expect(answer.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('hands a redirect back to whoever asked, and does not follow it', async () => {
    const there = await upstream({ status: 302, headers: { Location: 'http://127.0.0.1:1/world.veml' } });
    const port = await serve({ proxy: { prefix: PREFIX, target: there.origin } });
    const answer = await ask(port, { path: '/veml-suite/redirect/world/world.veml' });
    expect(answer.status).toBe(302);
    expect(answer.headers.location).toBe('http://127.0.0.1:1/world.veml');
    expect(there.asked).toHaveLength(1);
  });

  it("sends a socket's opening request on as the request it is, cookie included", async () => {
    const there = await upstream({ status: 401, body: 'no' });
    const port = await serve({ proxy: { prefix: PREFIX, target: there.origin } });
    const answer = await ask(port, {
      path: '/veml-suite/account?via=sync',
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        Cookie: 'veml_suite_session=abc',
      },
    });
    expect(answer.status).toBe(401);
    expect(there.asked).toHaveLength(1);
    expect(there.asked[0]!.url).toBe('/veml-suite/account?via=sync');
    expect(there.asked[0]!.headers.cookie).toBe('veml_suite_session=abc');
    expect(there.asked[0]!.headers.upgrade).toBe('websocket');
  });

  it('still answers every other path from its directory', async () => {
    const there = await upstream({ status: 200, body: 'upstream' });
    const port = await serve({ proxy: { prefix: PREFIX, target: there.origin } });
    expect((await ask(port, { path: '/primitives-only.veml' })).headers['origin-agent-cluster']).toBe('?1');
    expect((await ask(port, { path: '/veml-suite' })).status).toBe(404);
    expect((await ask(port, { path: '/other/veml-suite/account' })).status).toBe(404);
    expect(there.asked).toEqual([]);
  });

  it('answers 502 while nothing listens upstream, and goes on serving', async () => {
    const there = await upstream({ status: 200 });
    const gone = servers.pop()!;
    await new Promise((resolve) => gone.close(resolve));
    const port = await serve({ proxy: { prefix: PREFIX, target: there.origin } });
    expect((await ask(port, { path: '/veml-suite/account' })).status).toBe(502);
    expect((await ask(port, { path: '/primitives-only.veml' })).status).toBe(200);
  });

  it('sends nothing on unless started with a prefix', async () => {
    const port = await serve();
    expect((await ask(port, { path: '/veml-suite/account' })).status).toBe(404);
  });
});

describe('the static server with a second directory laid over the first', () => {
  const over = mkdtempSync(join(tmpdir(), 'static-overlay-'));
  afterAll(() => rmSync(over, { recursive: true, force: true }));

  it('answers a file from the overlay when it has one, as it would its own, and from its directory when it has not', async () => {
    writeFileSync(join(over, 'primitives-only.veml'), 'the overlay copy');
    writeFileSync(join(over, 'only-here.html'), '<!doctype html><title>only here</title>');
    const port = await serve({ overlayDir: over });
    const laid = await ask(port, { path: '/primitives-only.veml' });
    expect(laid.status).toBe(200);
    expect(laid.body).toBe('the overlay copy');
    expect(laid.headers['origin-agent-cluster']).toBe('?1');
    expect(laid.headers['content-type']).toBe('application/xml');
    expect((await ask(port, { path: '/only-here.html' })).body).toContain('only here');
    expect((await ask(port, { path: '/portal-b.veml' })).status).toBe(200);
    expect((await ask(port, { path: '/no-such-file' })).status).toBe(404);
  });

  it('reads the overlay at each request: a file written after the start is served', async () => {
    const port = await serve({ overlayDir: over });
    expect((await ask(port, { path: '/written-later.txt' })).status).toBe(404);
    writeFileSync(join(over, 'written-later.txt'), 'now');
    expect((await ask(port, { path: '/written-later.txt' })).body).toBe('now');
  });

  it('does not leave the overlay either', async () => {
    const port = await serve({ overlayDir: over });
    expect((await ask(port, { path: '/..%2f..%2fpackage.json' })).status).toBe(403);
  });
});
