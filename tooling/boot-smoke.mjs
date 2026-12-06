#!/usr/bin/env node
// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Boot smoke: the shell's dev server starts and serves its
 * index — a script-level liveness check, deliberately NOT a pixel test (the
 * Playwright e2e tier owns rendering and runs via `pnpm test:e2e`, outside
 * the default CI gate). Spawns vite on a fixed strict port, polls `/` until
 * it answers 200 with the app mount point, then tears the server down.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.SMOKE_PORT ?? 5177);
const DEADLINE_MS = 60_000;

// vite 8 does not export ./bin/* — locate the bin through its package.json.
const vitePkgPath = require.resolve('vite/package.json', { paths: [appRoot] });
const vitePkg = require(vitePkgPath);
const viteBin = resolve(
  dirname(vitePkgPath),
  typeof vitePkg.bin === 'string' ? vitePkg.bin : vitePkg.bin.vite,
);
const server = spawn(process.execPath, [viteBin, '--port', String(PORT), '--strictPort'], {
  cwd: appRoot,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverOutput = '';
server.stdout.on('data', (d) => (serverOutput += d));
server.stderr.on('data', (d) => (serverOutput += d));

const fail = (msg) => {
  console.error(`boot-smoke: FAIL — ${msg}`);
  if (serverOutput) console.error(serverOutput.slice(-2000));
  server.kill();
  process.exit(1);
};

server.on('exit', (code) => {
  if (!done) fail(`vite exited early (code ${code})`);
});

let done = false;
const started = Date.now();
const poll = async () => {
  if (Date.now() - started > DEADLINE_MS) return fail(`no 200 from :${PORT} within ${DEADLINE_MS} ms`);
  try {
    const res = await fetch(`http://localhost:${PORT}/`);
    if (res.ok) {
      const html = await res.text();
      if (!html.includes('id="renderCanvas"')) {
        return fail('index answered 200 but does not contain the shell render canvas');
      }
      done = true;
      console.log(`boot-smoke: OK — dev server served its index on :${PORT} in ${Date.now() - started} ms`);
      server.kill();
      process.exit(0);
    }
  } catch {
    /* not up yet */
  }
  setTimeout(poll, 500);
};
void poll();
