// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Makes the worker paged geometry is chosen on.
 *
 * Its code is carried inside this module and started from there, not from a
 * file of its own beside the page: a worker's file must come from the page's
 * own origin, and the shell also runs in pages that have none, or that took
 * it from another site. Where a page's policy forbids even that, making the
 * worker fails and the choosing is done on the page's thread.
 */

import PagedGeometryWorker from './worker?worker&inline';
import type { PagedWorker } from './remote';

export function spawnPagedWorker(): PagedWorker {
  return new PagedGeometryWorker() as unknown as PagedWorker;
}
