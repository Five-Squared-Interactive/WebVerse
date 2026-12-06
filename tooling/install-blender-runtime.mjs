#!/usr/bin/env node
// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Puts the Blender-in-WebAssembly runtime beside the built app, at
 * dist/blender-runtime/, for the .blend import. Only the threaded build is
 * copied (the single-threaded one cannot export glTF today), with the
 * loader that boots it, the workers, the brotli decoder the loader uses to
 * read the compressed files, and the runtime's licence texts. Two small
 * workers of ours are written beside them, which cap the cores Blender is
 * told of (blender-core-cap.mjs). The runtime
 * is a separate program served by address; nothing of it is bundled into
 * the app. Run after `vite build`; `npm run build` does.
 *
 * Off unless the build asks: the runtime is GPL-3.0-or-later and shipping it
 * beside the app is a decision taken once, after a legal read;
 * `WEBVERSE_BLENDER_RUNTIME=1` is how a build says it was taken.
 * Without the runtime, a `.blend` import says it is not enabled here.
 *
 * `--local` installs it for a build that stays on this machine (`npm run
 * app`), where nothing is shipped to anyone: running a GPL program yourself
 * is not distributing it. It is an argument and not the variable so that no
 * build made for others can pick it up from a shell that happens to have it
 * set, and so one command works on every operating system.
 */
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cappedWorkerFiles } from './blender-core-cap.mjs';

if (process.env.WEBVERSE_BLENDER_RUNTIME !== '1' && !process.argv.includes('--local')) {
  console.log('[blender-runtime] not installed: set WEBVERSE_BLENDER_RUNTIME=1 to ship Blender in WebAssembly beside the app');
  process.exit(0);
}

const require = createRequire(import.meta.url);
const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkgJson = require.resolve('@knervous/blender-web/package.json', { paths: [appRoot] });
const pkg = dirname(pkgJson);
const version = require(pkgJson).version;
const dest = join(appRoot, 'dist', 'blender-runtime');

const copy = (from, to) => {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
};

for (const f of ['manifest.json', 'run-worker.js', 'session-worker.js', 'brotli-decode.wasm']) copy(join(pkg, 'runtime', f), join(dest, f));
for (const f of readdirSync(join(pkg, 'runtime', 'mt'))) copy(join(pkg, 'runtime', 'mt', f), join(dest, 'mt', f));
for (const f of ['index.js', 'brotli.js']) copy(join(pkg, 'dist', 'browser', f), join(dest, 'loader', 'browser', f));
copy(join(pkg, 'dist', 'project', 'protocol.generated.js'), join(dest, 'loader', 'project', 'protocol.generated.js'));
for (const f of ['LICENSE', 'THIRD-PARTY-LICENSES.md']) copy(join(pkg, f), join(dest, f));
// The workers a run starts in, which tell Blender of a few cores at most (blender-core-cap.mjs).
for (const [name, text] of Object.entries(cappedWorkerFiles())) writeFileSync(join(dest, name), text);
writeFileSync(join(dest, 'VERSION'), `@knervous/blender-web ${version}\n`);
console.log(`[blender-runtime] installed ${version} (threaded build) into dist/blender-runtime/`);
