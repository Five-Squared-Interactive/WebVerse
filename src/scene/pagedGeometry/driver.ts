// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What draws paged geometry asks for its choosing here, and is not told
 * where it is done: on a worker where one can be made, so that reading every
 * cluster and turning pages into numbers costs no frame, and otherwise on
 * the thread that asked.
 */

import type { PagedIndex } from '@fivesqd/ingest/paged';
import { createPagedCore, type PagedArrays } from './core';
import { advance, remotePaged, type PagedUpdate, type PagedView, type PagedWorker } from './remote';

export type { PagedRun, PagedUpdate, PagedView, PagedWorker } from './remote';

export interface PagedDriverOptions {
  /** The index, read on this thread. */
  index: PagedIndex;
  /** The index file's bytes, for a worker to read for itself. */
  indexBytes: ArrayBuffer;
  /** The error of the geometry the glb itself holds. */
  embeddedError: number;
  /** The most bytes held: pages, and every copy of the arrays drawn from. */
  limit: number;
  /** A page's bytes by its number, fetched on this thread. The bytes are given up to the driver. */
  fetchPage(page: number): Promise<Uint8Array>;
  /**
   * Given what each choice changed: at once where the choosing is on this
   * thread, later where it is not. An update's arrays are the caller's to
   * keep when `whole`.
   */
  apply(update: PagedUpdate): void;
  /** Makes the worker to choose on. Absent, or failing, the choosing is done on this thread. */
  worker?(): Promise<PagedWorker>;
}

export interface PagedDriver {
  /** Asks for a choice for a view. Dropped while an earlier one is unanswered: ask again. */
  step(view: PagedView): void;
  dispose(): void;
}

type Inner = Pick<PagedDriver, 'step' | 'dispose'>;

function local(options: PagedDriverOptions): Inner {
  const core = createPagedCore({ index: options.index, embeddedError: options.embeddedError, limit: options.limit, fetchPage: options.fetchPage });
  let sent: PagedArrays | undefined;
  return {
    step(view) {
      const update = advance(core, view, sent);
      if (update.whole) sent = core.arrays;
      options.apply(update);
    },
    dispose: () => core.dispose(),
  };
}

export async function createPagedDriver(options: PagedDriverOptions): Promise<PagedDriver> {
  let disposed = false;
  let inner: Inner | undefined;
  try {
    const worker = await options.worker?.();
    if (worker)
      inner = remotePaged(worker, {
        ...options,
        // A worker that breaks takes what it held with it: this thread starts again from the first page.
        broke: () => {
          if (!disposed) inner = local(options);
        },
      });
  } catch {
    // No worker here: a page whose policy forbids one, or a place that has none.
  }
  inner ??= local(options);
  return {
    step: (view) => {
      if (!disposed) inner!.step(view);
    },
    dispose() {
      disposed = true;
      inner!.dispose();
    },
  };
}
