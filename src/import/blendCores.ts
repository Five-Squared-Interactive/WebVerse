// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * How many cores Blender is told of.
 *
 * Blender's threaded build starts a worker for every core the browser
 * reports, and each holds its own copy of the runtime's glue. On a computer
 * with many cores that is more than one window may hold. A run is therefore
 * started in a worker, installed beside the runtime, that reports at most
 * this many (tooling/blender-core-cap.mjs); a computer with fewer reports
 * what it has.
 */
export const BLENDER_CORES = 4;

/** The worker a run starts in, in the runtime's folder at `runtimeUrl` (which ends in a slash). */
export function blenderRunWorker(runtimeUrl: string): string {
  return `${runtimeUrl}capped-run-worker.js?cores=${BLENDER_CORES}`;
}
