#!/usr/bin/env node
// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * `npm run app`, with the outer page built to hand worlds to a service, or
 * to a choice of several.
 *
 *   node tooling/app-handoff.mjs [<service> ...]
 *
 * Each service is its hand-over address, or `<name>=<address>` to say what
 * the menu calls it, and may be followed by `|<what Get a link does
 * there>|<what the tick does there>`; without the last no tick is offered:
 *
 *   npm run app:handoff
 *   npm run app:handoff -- "Here=http://127.0.0.1:8787/handoff|Puts it on Here.|Only people you name." "There=http://127.0.0.1:8788/handoff"
 *
 * They are the one value a deployment gives (tooling/outer-page.mjs),
 * passed to the build as WEBVERSE_HANDOFF here, in the build's own
 * environment, so the one command works on every operating system. With
 * none it is a service on this machine at the port a local publish service
 * listens on by default. The first is the one a visitor gets until they
 * choose another in the menu.
 *
 * Each service has to list this page's origin (http://localhost:4173)
 * among the pages it takes worlds from, or it refuses the hand-over on its
 * own page.
 */
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The local publish service, with the two lines a deployment gives for its own service: what Get a link does
// there, and what the tick does there. The page has no such words of its own (tooling/outer-page.mjs).
const LOCAL_SERVICE =
  'This machine=http://127.0.0.1:8787/handoff|Get a link puts it on the service on this machine, where anyone who can reach it can walk in.|Tick it and only the people you name there can come in.';

const named = process.argv.slice(2);
const setting = (named.length > 0 ? named : [LOCAL_SERVICE]).join('; ');
console.log(`[app-handoff] building the outer page to hand worlds to ${setting}`);
const run = spawnSync('npm', ['run', 'app'], {
  cwd: resolve(dirname(fileURLToPath(import.meta.url)), '..'),
  env: { ...process.env, WEBVERSE_HANDOFF: setting },
  stdio: 'inherit',
  // npm is a script on Windows and a program elsewhere: the shell finds either.
  shell: true,
});
process.exit(run.status ?? 1);
