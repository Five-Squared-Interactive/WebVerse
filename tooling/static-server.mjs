// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Dumb static file server for dist/ — deliberately has NO SPA fallback and no
 * special routing: unknown paths 404 with plain text. This is the proof
 * server (the app must render when served by any plain static file server)
 * and the e2e
 * webServer. Zero dependencies.
 *
 * It must also not be killable by a stray request: one malformed URL crashing
 * the process would take the whole e2e suite down with it.
 *
 * It never reads the Host header, so one process answers for every name that
 * reaches it: `localhost`, `127.0.0.1`, and the world frame's
 * `frame.localhost`, which browsers resolve to this machine. Every answer
 * carries `Origin-Agent-Cluster: ?1`, which asks the browser to keep the
 * frame address's documents apart from the pages of the hosts beside it.
 *
 * `--cors` adds `Access-Control-Allow-Origin: *`: the server then also
 * stands in for a host of worlds, which a world frame on another origin can
 * only read with that header.
 *
 * `--proxy <prefix>=<origin>` sends every request whose path starts with
 * `<prefix>` on to `<origin>` instead of the directory: method, path, query,
 * headers (the cookie among them) and body as they came, and the answer back
 * as it came. A test suite uses it to stand behind one path of the page's own
 * origin. It is done here, in the server, so that it holds for every request
 * a browser makes to that path: a redirect's second hop, a frame's
 * navigation and a socket's opening request as much as a fetch.
 *
 * `--overlay <dir>` lays a second directory over the first: a file found
 * there is served in place of the one at the same path, and every other path
 * is answered as before. It is read at each request. A test that needs the
 * client's page with one line changed writes that page there, so the browser
 * gets it from this server like any other. (A page a browser driver rewrites
 * on its way in has no network address behind it, and a browser treats such
 * a document as one from the public network, whose requests to this machine
 * it then refuses.)
 *
 * Usage: node tooling/static-server.mjs [--port 4173] [--dir dist] [--cors]
 *          [--proxy /prefix/=http://127.0.0.1:4177] [--overlay <dir>]
 */
import { createServer, request } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.veml': 'application/xml',
};

function argValue(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

/**
 * `--proxy`'s value as `{ prefix, target }`, or undefined when it is not
 * `<prefix>=<origin>` with a prefix that starts with `/`.
 */
export function parseProxy(value) {
  const at = typeof value === 'string' ? value.indexOf('=') : -1;
  if (at < 1 || !value.startsWith('/')) return undefined;
  try {
    return { prefix: value.slice(0, at), target: new URL(value.slice(at + 1)).origin };
  } catch {
    return undefined;
  }
}

/**
 * The server for `rootDir`, not yet listening. `cors` adds the header that
 * lets a page on another origin read what is served. `proxy` sends requests
 * under its `prefix` on to its `target`, an `http:` origin. `overlayDir`
 * is a directory whose files are served in place of `rootDir`'s. `corsFor`
 * adds the same header only to what is asked for under that host name: the
 * StraightFour address, whose own files a frame with no rights (origin
 * "null") fetches, as GitHub Pages sends it there; the page's own host
 * serves the same files without it.
 *
 * `cacheLikePages` answers as GitHub Pages does: kept ten minutes, with a
 * tag, and a 304 for the same tag; otherwise nothing is kept. `seen` hears
 * each answer once it is given: the host asked (no port), the path, the
 * status.
 *
 * @param {{ rootDir: string, cors?: boolean, corsFor?: string, cacheLikePages?: boolean, seen?: (answer: { host: string, path: string, status: number }) => void, proxy?: { prefix: string, target: string }, overlayDir?: string }} options
 */
export function createStaticServer({ rootDir, cors = false, corsFor, cacheLikePages = false, seen, proxy, overlayDir }) {
  const always = { 'Origin-Agent-Cluster': '?1', ...(cors ? { 'Access-Control-Allow-Origin': '*' } : {}) };

  function deny(res, status) {
    res.writeHead(status, { 'Content-Type': 'text/plain', ...always });
    res.end(String(status));
  }

  /** Send `req` on to the proxy's target and its answer back, neither changed. */
  function sendOn(req, res) {
    const target = new URL(proxy.target);
    // A connection of its own for each request: the server behind may be
    // stopped and started again on the same port between two of them.
    const onward = request(
      { host: target.hostname, port: target.port, method: req.method, path: req.url, headers: req.headers, agent: false },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      },
    );
    onward.on('error', () => {
      // Nothing is listening there, or it went away mid-answer.
      if (!res.headersSent) deny(res, 502);
      else res.destroy();
    });
    req.pipe(onward);
  }

  return createServer((req, res) => {
    if (seen) {
      res.on('finish', () => seen({ host: (req.headers.host ?? '').split(':')[0], path: (req.url ?? '/').split('?')[0], status: res.statusCode }));
    }
    try {
      if (proxy && (req.url ?? '').startsWith(proxy.prefix)) return sendOn(req, res);
      // Only for the one host name, and never on what is passed on from elsewhere (above).
      if (corsFor && (req.headers.host ?? '').split(':')[0] === corsFor) res.setHeader('Access-Control-Allow-Origin', '*');
      let urlPath;
      try {
        urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
      } catch {
        return deny(res, 400); // malformed percent-encoding
      }
      if (urlPath.includes('\0')) {
        return deny(res, 400);
      }
      let filePath = normalize(join(rootDir, urlPath));

      // Path-traversal guard. `rootDir + sep` so a SIBLING directory sharing the
      // prefix (dist2/, dist-old/) cannot be reached via `..` sequences.
      if (filePath !== rootDir && !filePath.startsWith(rootDir + sep)) {
        return deny(res, 403);
      }
      if (existsSync(filePath) && statSync(filePath).isDirectory()) {
        filePath = join(filePath, 'index.html');
      }
      if (overlayDir) {
        // The same path in the overlay, when it holds a file there.
        const laid = join(overlayDir, filePath.slice(rootDir.length));
        if (laid.startsWith(overlayDir + sep) && existsSync(laid) && statSync(laid).isFile()) filePath = laid;
      }
      if (!existsSync(filePath)) {
        // NO SPA fallback — a plain 404, exactly like any dumb static host.
        return deny(res, 404);
      }
      // As GitHub Pages answers, where asked: kept ten minutes, with a tag of the file's size and time; the same
      // tag again is a 304 with no body. Otherwise nothing is kept.
      if (cacheLikePages) {
        const st = statSync(filePath);
        const tag = `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
        if (req.headers['if-none-match'] === tag) {
          res.writeHead(304, { 'Cache-Control': 'max-age=600', ETag: tag, ...always });
          return res.end();
        }
        res.writeHead(200, { 'Content-Type': MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'max-age=600', ETag: tag, ...always });
      } else {
        res.writeHead(200, {
          'Content-Type': MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream',
          'Cache-Control': 'no-store',
          ...always,
        });
      }
      const stream = createReadStream(filePath);
      stream.on('error', () => {
        // File vanished between the exists check and the read (e.g. a rebuild
        // wiped dist/) — kill this response, never the process.
        res.destroy();
      });
      stream.pipe(res);
    } catch (err) {
      // Any other per-request failure (fs race, bad path) is that request's
      // problem, not the process's.
      console.error('[static] request error:', err?.message ?? err);
      if (!res.headersSent) deny(res, 500);
      else res.destroy();
    }
  });
}

function main() {
  const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const rootDir = resolve(projectRoot, argValue('--dir', 'dist'));
  const port = Number(argValue('--port', process.env.PORT ?? '4173'));
  const cors = process.argv.includes('--cors');
  const corsFor = argValue('--cors-for', undefined);
  const cacheLikePages = process.argv.includes('--cache-like-pages');
  const proxyArg = argValue('--proxy', undefined);
  const proxy = parseProxy(proxyArg);
  const overlayArg = argValue('--overlay', undefined);
  const overlayDir = overlayArg === undefined ? undefined : resolve(overlayArg);

  if (proxyArg !== undefined && proxy === undefined) {
    console.error(`[static] invalid --proxy value: expected /prefix/=http://host:port.`);
    process.exit(2);
  }
  if (!existsSync(rootDir)) {
    console.error(`[static] ${rootDir} does not exist — run \`npm run build\` first.`);
    process.exit(2);
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`[static] invalid --port value.`);
    process.exit(2);
  }

  const server = createStaticServer({ rootDir, cors, corsFor, cacheLikePages, proxy, overlayDir });
  server.on('error', (err) => {
    console.error(`[static] server error: ${err.message}`);
    process.exit(2);
  });
  server.listen(port, () => {
    const sent = proxy ? `, ${proxy.prefix} sent on to ${proxy.target}` : '';
    console.log(`[static] serving ${rootDir} at http://127.0.0.1:${port} (no SPA fallback${cors ? ', readable from any origin' : ''}${sent})`);
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
