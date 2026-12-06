// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The two small scripts that keep Blender from being told of more cores
 * than a few, installed beside the Blender runtime.
 *
 * Blender's threaded build starts a worker for every core the browser
 * reports, and each worker holds its own copy of the runtime's glue. On a
 * computer with twelve cores that came to about six gigabytes in one window,
 * and the browser ended the window. With four reported it stays under three,
 * and converts as it does on a four-core computer.
 *
 * The runtime's own run worker takes no setting for this, so the run starts
 * in `capped-run-worker.js`, which reports the cap and then loads the
 * runtime's run worker; and every thread worker Blender starts from there
 * begins in `capped-thread.js`, which reports the same and then loads the
 * glue. The cap is in each script's address (`?cores=4`), and neither ever
 * reports more cores than the computer has.
 *
 * Both scripts run in one worker with the runtime's code, which is
 * GPL-3.0-or-later, so as installed they carry that licence and not this
 * file's. Nothing of the app imports them: the page names the first by
 * address (src/import/blendCores.ts).
 */

export const RUN_WORKER_FILE = 'capped-run-worker.js';
export const THREAD_FILE = 'capped-thread.js';

/** The worker a run starts in. Served from the runtime's folder, beside `run-worker.js`. */
export const CAPPED_RUN_WORKER = `const asked = Number(new URL(self.location.href).searchParams.get("cores"));
const cores = asked >= 1 ? Math.min(Math.floor(asked), self.navigator.hardwareConcurrency || 1) : 0;
if (cores) {
  Object.defineProperty(self.navigator, "hardwareConcurrency", { get: () => cores, configurable: true });
  // Each thread worker has a navigator of its own: it starts from the script that caps that one too.
  const RealWorker = self.Worker;
  const threadScript = (glue) => {
    const url = new URL("${THREAD_FILE}", self.location.href);
    url.search = "";
    url.searchParams.set("cores", String(cores));
    url.searchParams.set("glue", glue);
    return url.href;
  };
  self.Worker = function (url, options) {
    return new RealWorker(typeof url === "string" ? threadScript(url) : url, options);
  };
  self.Worker.prototype = RealWorker.prototype;
}
importScripts(new URL("run-worker.js", self.location.href).href);
`;

/** What each of Blender's thread workers starts from: the cap, then the glue it was going to load. */
export const CAPPED_THREAD = `const at = new URL(self.location.href);
const folder = new URL(".", at).href;
const glue = new URL(String(at.searchParams.get("glue")), at).href;
// Only the runtime's own glue, from the folder this script is served in.
if (!glue.startsWith(folder)) throw new Error("capped-thread: the glue is not in this folder");
const asked = Number(at.searchParams.get("cores"));
const cores = asked >= 1 ? Math.min(Math.floor(asked), self.navigator.hardwareConcurrency || 1) : 0;
if (cores) Object.defineProperty(self.navigator, "hardwareConcurrency", { get: () => cores, configurable: true });
importScripts(glue);
`;

const header = (what) =>
  `/* SPDX-License-Identifier: GPL-3.0-or-later */\n/* ${what} Written by Five Squared Interactive; it runs in one worker with the Blender runtime beside it and is offered under that runtime's licence (see LICENSE in this folder). */\n`;

/** The files to write into the runtime's folder: name to text. */
export function cappedWorkerFiles() {
  return {
    [RUN_WORKER_FILE]: header('Starts a Blender run with a cap on the cores it is told of.') + CAPPED_RUN_WORKER,
    [THREAD_FILE]: header("Starts one of Blender's thread workers with the same cap.") + CAPPED_THREAD,
  };
}
