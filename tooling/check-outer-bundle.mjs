// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Outer-page gate: every script the page around a world frame (app.html)
 * can load on its own origin is searched for what the page's content
 * security policy forbids: code made from text (`Function(...)`,
 * `eval(...)`) and compiled code (`WebAssembly`). It is searched as well
 * for the one thing no policy can forbid and that page must still never
 * do: register a service worker on its own origin.
 *
 * The policy is `script-src 'self'` and nothing more, because that page is
 * the one a visitor trusts to say where they are, and holds their own file
 * and where it is to be sent. A dependency that builds functions from
 * strings passes every unit test, since a test page has no policy, and then
 * stops in a browser. Reading the built files is the check that sees it
 * before a visitor does, and it keeps the policy and the bundle from
 * drifting apart: if the outer page ever comes to carry such code again,
 * the build fails here and names the file.
 *
 * "Can load" is what the page names (its script tags and preloads), what
 * those import, now or later, and the workers they start by address.
 *
 * Exits non-zero on a finding. Run by `npm run build`, after the outer page
 * is built.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { entryNarrowsFirst, namedServices, policyProblems } from './outer-page.mjs';

/**
 * Service workers the outer page registers: none. A worker on that page's
 * origin would answer for every request made there, so the page registers
 * none for any reason, and `findForbidden` fails a build whose outer page
 * so much as asks the browser about one.
 */
export const OUTER_WORKERS = [];

/** `rel` against the folder of `from`, as a path under the build's root; null when it leaves the root or is not a local path. */
function under(from, rel) {
  if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(rel)) return null;
  const out = from.includes('/') ? from.slice(0, from.lastIndexOf('/')).split('/') : [];
  for (const part of rel.split(/[?#]/)[0].split('/')) {
    if (part === '..') {
      if (out.length === 0) return null;
      out.pop();
    } else if (part !== '.' && part !== '') out.push(part);
  }
  return out.join('/');
}

/**
 * Every script reachable from `page`: `read(path)` returns a file's text or
 * undefined. `extra` are scripts the page loads by a name the search cannot
 * see (the worker it registers).
 */
export function outerScripts(read, page = 'app.html', extra = []) {
  const seen = new Set();
  const walk = (path) => {
    if (path === null || seen.has(path)) return;
    const text = read(path);
    if (text === undefined) return;
    seen.add(path);
    // Static and dynamic imports, and anything named by address: `new URL("x.js", import.meta.url)`.
    for (const m of text.matchAll(/(?:from|import)\s*\(?\s*["'`]([^"'`]+\.m?js)["'`]|new URL\(\s*["'`]([^"'`]+\.m?js)["'`]/g)) {
      walk(under(path, m[1] ?? m[2]));
    }
  };
  const html = read(page) ?? '';
  for (const m of html.matchAll(/<(?:script[^>]*\ssrc|link[^>]*\shref)="([^"]+\.m?js)"/g)) walk(under(page, m[1]));
  for (const path of extra) walk(path);
  return [...seen];
}

/**
 * The most the outer page's first paint may weigh, gzipped: every script it
 * downloads before any world (what the page names, and what those import
 * statically). A count's rules, with their list of top-level domains, are
 * loaded only once a world is in; this keeps them, and anything as heavy,
 * from creeping back onto the open path.
 */
export const OUTER_FIRST_PAINT_GZIP_BYTES = 32_000;

/** The start of publicHost.ts's list of top-level domains, as it stands in any build that carries the list. */
export const ROOT_ZONE_MARKER = 'aaa aarp abb abbott';

/**
 * The scripts the outer page downloads before any world: what it names
 * (script tags and module preloads) and what those import statically. A
 * dynamic `import()` is a later download and is not followed.
 */
export function firstPaintScripts(read, page = 'app.html') {
  const seen = new Set();
  const walk = (path) => {
    if (path === null || seen.has(path)) return;
    const text = read(path);
    if (text === undefined) return;
    seen.add(path);
    // `import{a}from"./x.js"`, `export{a}from"./x.js"` and the bare `import"./x.js"`; never `import("./x.js")`.
    for (const m of text.matchAll(/from\s*["'`]([^"'`]+\.m?js)["'`]|(?<![\w$.])import\s*["'`]([^"'`]+\.m?js)["'`]/g)) {
      walk(under(path, m[1] ?? m[2]));
    }
  };
  const html = read(page) ?? '';
  for (const m of html.matchAll(/<(?:script[^>]*\ssrc|link[^>]*\srel="modulepreload"[^>]*\shref)="([^"]+\.m?js)"/g)) walk(under(page, m[1]));
  return [...seen];
}

/** What is wrong with the outer page's first paint: a script carrying the list of top-level domains, or a total over the limit. */
export function firstPaintProblems(read, page = 'app.html') {
  const scripts = firstPaintScripts(read, page);
  const problems = scripts
    .filter((path) => (read(path) ?? '').includes(ROOT_ZONE_MARKER))
    .map((path) => `${path} carries the list of top-level domains, which is loaded only once a world is in (outer/publicHost.ts)`);
  const total = scripts.reduce((sum, path) => sum + gzipSync(read(path) ?? '').length, 0);
  if (total > OUTER_FIRST_PAINT_GZIP_BYTES) {
    problems.push(`the first paint's scripts weigh ${total} bytes compressed, over the limit of ${OUTER_FIRST_PAINT_GZIP_BYTES}: ${scripts.join(', ')}`);
  }
  return problems;
}

/**
 * What `text` holds that the outer page may not carry, as short marks: what
 * its policy forbids, and any mention of the browser's service workers.
 * A name that only ends the same way (`isFunction(`, `x.eval(`) is not one.
 */
export function findForbidden(text) {
  const found = new Set();
  if (/(?<![\w$.])(?:new\s+)?Function\s*\(/.test(text)) found.add('Function(');
  if (/(?<![\w$.])eval\s*\(/.test(text)) found.add('eval(');
  if (/(?<![\w$.])eval\s*\)\s*\(/.test(text)) found.add('eval)(');
  if (/(?<![\w$])WebAssembly\s*\./.test(text)) found.add('WebAssembly.');
  if (/(?<![\w$])serviceWorker(?![\w$])/.test(text)) found.add('serviceWorker');
  return [...found];
}

function main() {
  const dist = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
  if (!existsSync(join(dist, 'app.html'))) {
    console.error('[outer-bundle] dist/app.html does not exist: build the outer page first');
    process.exit(2);
  }
  const read = (path) => (existsSync(join(dist, path)) ? readFileSync(join(dist, path), 'utf8') : undefined);
  const scripts = outerScripts(read, 'app.html', OUTER_WORKERS);
  const findings = scripts.flatMap((path) => findForbidden(read(path) ?? '').map((what) => `${path}: ${what}`));
  if (findings.length > 0) {
    console.error("[outer-bundle] the outer page can load code it may not carry (script-src 'self', no code from text, no compiled code, no service worker):");
    for (const line of findings) console.error(`[outer-bundle]   ${line}`);
    console.error('[outer-bundle] keep such code off the outer page: it belongs in a frame, which holds nothing of the visitor.');
    process.exit(1);
  }
  console.log(`[outer-bundle] OK: ${scripts.length} scripts the outer page can load, none with code from text, compiled code or a service worker`);
  const paint = firstPaintProblems(read, 'app.html');
  if (paint.length > 0) {
    for (const line of paint) console.error(`[outer-bundle] ${line}`);
    process.exit(1);
  }
  const painted = firstPaintScripts(read, 'app.html');
  const weight = painted.reduce((sum, path) => sum + gzipSync(read(path) ?? '').length, 0);
  console.log(`[outer-bundle] OK: the first paint downloads ${painted.length} scripts, ${weight} bytes compressed (limit ${OUTER_FIRST_PAINT_GZIP_BYTES}), without the list of top-level domains`);
  // The services a world is handed to, the lines of the page's policy that have to agree with them, and the
  // rest of the policy, which has to be as narrow as it was.
  const drift = policyProblems(read('app.html') ?? '');
  if (drift.length > 0) {
    for (const line of drift) console.error(`[outer-bundle] ${line}`);
    process.exit(1);
  }
  // The markup lets a form go to any https site only because the page narrows that itself, first thing. A build
  // whose entry no longer does would leave the wide policy standing with nothing behind it.
  const entry = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'outer', 'outerMain.ts');
  if (!existsSync(entry) || !entryNarrowsFirst(readFileSync(entry, 'utf8'))) {
    console.error('[outer-bundle] src/outer/outerMain.ts must narrow the page\'s policy as its first statement (narrowFormAction), before the page is built');
    process.exit(1);
  }
  const services = namedServices(read('app.html') ?? '');
  const counts = /<meta name="webverse-count" content="([^"]*)"/.exec(read('app.html') ?? '')?.[1];
  console.log(
    `[outer-bundle] OK: ${services.length > 0 ? `worlds are handed to ${services.join(' or ')}; the markup lets a form go there or to an https site, the page's first statement narrows that to the services it has, and it asks them nothing` : 'the page names no service to hand worlds to, no form may leave it, and it asks no service anything'}`,
  );
  console.log(`[outer-bundle] ${counts ? `the page counts the worlds opened in it at ${counts}, with nothing that names the visitor` : 'the page counts nothing (no webverse-count)'}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
