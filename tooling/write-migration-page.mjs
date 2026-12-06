#!/usr/bin/env node
// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Writes migrate.html into the build: the one-off page at StraightFour's
 * address that hands what visitors saved there to WebVerse
 * (migration-page.js). It is one inline script, the migration page's own,
 * with WebVerse's origin compiled in from `WEBVERSE_HOST_ORIGIN`, under a
 * policy that allows nothing but that script by its hash. Nothing of
 * StraightFour's is in it, and nothing is read at run time.
 *
 * With no origin given, the page it writes refuses to run. A value that is
 * not an origin (https, or http on this machine) fails the build.
 *
 *   node tooling/write-migration-page.mjs [--dir dist]
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrationPageModule } from './migration-page.js';

/** WebVerse's origin as given, checked; null when none is. */
function checkedOrigin(host) {
  if (host === null || host === undefined || host === '') return null;
  let url;
  try {
    url = new URL(host);
  } catch {
    throw new Error(`WEBVERSE_HOST_ORIGIN is not an origin: ${host}`);
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname.endsWith('.localhost');
  if (url.origin !== host || !(url.protocol === 'https:' || (url.protocol === 'http:' && local))) {
    throw new Error(`WEBVERSE_HOST_ORIGIN must be exactly an https origin (or http on this machine), with no path: ${host}`);
  }
  return host;
}

/** The page's whole text, for WebVerse at `host` (null: a page that refuses). */
export function migrationPageHtml(host) {
  const origin = checkedOrigin(host);
  const script =
    `(${migrationPageModule.toString()})().migrationPage({ win: window, storage: (function () { try { return window.localStorage; } catch (_) { return null; } })(), host: ${JSON.stringify(origin)} });`;
  const hash = createHash('sha256').update(script, 'utf8').digest('base64');
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'">`,
    '<meta name="referrer" content="no-referrer">',
    '<title>WebVerse</title>',
    '</head>',
    '<body>',
    `<script>${script}</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

function main() {
  const at = process.argv.indexOf('--dir');
  const dir = resolve(dirname(fileURLToPath(import.meta.url)), '..', at >= 0 ? process.argv[at + 1] : 'dist');
  const host = process.env.WEBVERSE_HOST_ORIGIN?.trim() || null;
  writeFileSync(join(dir, 'migrate.html'), migrationPageHtml(host));
  console.log(`[migration-page] wrote migrate.html ${host ? `for ${host}` : 'with no origin: it refuses to run'}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
