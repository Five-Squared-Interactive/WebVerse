// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Paged geometry chosen on another thread: both ends of what crosses.
 *
 * The worker holds the index, the pages and the arrays, and does all the
 * reading of them: choosing for a view, letting pages go, and turning
 * clusters into numbers to draw. The page fetches, since a page is fetched
 * as the world may fetch and only the page knows how, and it draws. So a
 * page's bytes go to the worker, and the slots a choice rewrote come back.
 * Both are handed over, not copied.
 *
 * Nothing here touches the engine.
 */

import { decodeIndex } from '@fivesqd/ingest/paged';
import { createPagedCore, type PagedArrays, type PagedCore } from './core';

/** A view to choose for. `eye` is in the primitive's own space; `scale` and `threshold` are as the core's step takes them. */
export interface PagedView {
  eye: [number, number, number];
  scale: number;
  threshold: number;
}

/** Neighbouring slots rewritten: `count` of them from slot `first`, found in an update's arrays from slot `at`. */
export interface PagedRun {
  first: number;
  count: number;
  at: number;
}

/** What a choice changed, for whoever draws. */
export interface PagedUpdate {
  /** Whether the clusters are no coarser than the glb's own geometry: until then that is what to draw. */
  ready: boolean;
  /** Pages the view wants and does not have. */
  wanted: number;
  /** Whether something wanted was not fetched because no more may be held. */
  full: boolean;
  /** How many indices to draw. */
  drawCount: number;
  /** A slot's room, in vertices and in indices. */
  vertexRoom: number;
  cornerRoom: number;
  /** Whether `arrays` are every slot, to take the place of what was drawn from before. */
  whole: boolean;
  /** Every slot when `whole`; otherwise the slots of `runs`, or nothing when there are none. */
  arrays: PagedArrays | null;
  runs: PagedRun[];
}

/** As much of a worker, or of the inside of one, as this needs. */
export interface PagedPort {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}

export interface PagedWorker extends PagedPort {
  onerror: ((event: unknown) => void) | null;
  terminate(): void;
}

type ToWorker =
  | { t: 'start'; index: ArrayBuffer; embeddedError: number; limit: number }
  | { t: 'step'; view: PagedView }
  // The page's bytes, or nothing where it did not come.
  | { t: 'page'; page: number; bytes: Uint8Array | null };

type FromWorker = { t: 'fetch'; page: number } | { t: 'update'; update: PagedUpdate };

/** How many numbers a vertex has in each array. */
const WIDTHS = { position: 3, normal: 3, uv: 2, uv2: 2, tangent: 4, color: 4 } as const;
const KINDS = Object.keys(WIDTHS) as (keyof typeof WIDTHS)[];

/** Slots in rising order, as runs of neighbours, each found where it stands. */
export function runsOf(changed: Uint32Array): PagedRun[] {
  const runs: PagedRun[] = [];
  for (let i = 0; i < changed.length; ) {
    let j = i + 1;
    while (j < changed.length && changed[j] === changed[j - 1]! + 1) j++;
    runs.push({ first: changed[i]!, count: j - i, at: changed[i]! });
    i = j;
  }
  return runs;
}

/**
 * Steps a core for a view and says what changed, the arrays being the core's
 * own. `sent` is the arrays the last whole update gave; other arrays than
 * those are a whole update again.
 */
export function advance(core: PagedCore, view: PagedView, sent: PagedArrays | undefined): PagedUpdate {
  const step = core.step(view.eye, view.scale, view.threshold);
  const whole = step.whole || core.arrays !== sent;
  const runs = whole ? [] : runsOf(step.changed);
  return {
    ready: step.ready,
    wanted: step.wanted,
    full: step.full,
    drawCount: core.drawCount,
    vertexRoom: core.vertexRoom,
    cornerRoom: core.cornerRoom,
    whole,
    arrays: whole || runs.length ? core.arrays : null,
    runs,
  };
}

/** An update whose arrays are copies holding only what it sends, and the buffers to hand over with it. */
function pack(update: PagedUpdate): { update: PagedUpdate; transfer: Transferable[] } {
  const from = update.arrays;
  if (!from) return { update, transfer: [] };
  let slots = 0;
  const runs = update.runs.map((run) => {
    const at = slots;
    slots += run.count;
    return { ...run, at };
  });
  const cut = <A extends Float32Array | Uint32Array>(array: A, room: number): A => {
    if (update.whole) return array.slice() as A;
    const out = new (array.constructor as new (n: number) => A)(slots * room);
    for (let i = 0; i < runs.length; i++) {
      const start = update.runs[i]!.first * room;
      out.set(array.subarray(start, start + runs[i]!.count * room), runs[i]!.at * room);
    }
    return out;
  };
  const arrays = { indices: cut(from.indices, update.cornerRoom) } as PagedArrays;
  const transfer: Transferable[] = [arrays.indices.buffer];
  for (const kind of KINDS) {
    const array = from[kind];
    arrays[kind] = (array ? cut(array, update.vertexRoom * WIDTHS[kind]) : null) as Float32Array;
    if (array) transfer.push(arrays[kind]!.buffer);
  }
  return { update: { ...update, arrays, runs }, transfer };
}

/** The worker's end: a core that asks the page for its pages and answers each view with what changed. */
export function servePaged(port: PagedPort): void {
  let core: PagedCore | undefined;
  let sent: PagedArrays | undefined;
  const waiting = new Map<number, { resolve(bytes: Uint8Array): void; reject(reason: Error): void }>();
  const post = (message: FromWorker, transfer?: Transferable[]): void => port.postMessage(message, transfer);
  port.onmessage = ({ data }) => {
    const message = data as ToWorker;
    if (message.t === 'start') {
      core = createPagedCore({
        index: decodeIndex(message.index),
        embeddedError: message.embeddedError,
        limit: message.limit,
        // These arrays, the page's own copy of them, and the graphics card's.
        copies: 3,
        fetchPage: (page) =>
          new Promise<Uint8Array>((resolve, reject) => {
            waiting.set(page, { resolve, reject });
            post({ t: 'fetch', page });
          }),
      });
    } else if (message.t === 'page') {
      const asked = waiting.get(message.page);
      waiting.delete(message.page);
      if (message.bytes) asked?.resolve(message.bytes);
      else asked?.reject(new Error('the page did not come'));
    } else if (core) {
      const update = advance(core, message.view, sent);
      if (update.whole) sent = core.arrays;
      const packed = pack(update);
      post({ t: 'update', update: packed.update }, packed.transfer);
    }
  };
}

export interface RemoteOptions {
  /** The index file's bytes, left as they are: the worker is sent a copy. */
  indexBytes: ArrayBuffer;
  embeddedError: number;
  limit: number;
  fetchPage(page: number): Promise<Uint8Array>;
  apply(update: PagedUpdate): void;
  /** Told once if the worker breaks; it has been stopped by then. */
  broke(): void;
}

/** The page's end. One view is out at a time: a look while the last is unanswered is dropped, and the caller looks again. */
export function remotePaged(worker: PagedWorker, options: RemoteOptions): { step(view: PagedView): void; dispose(): void } {
  let busy = false;
  let over = false;
  const post = (message: ToWorker, transfer?: Transferable[]): void => {
    if (!over) worker.postMessage(message, transfer);
  };
  const stop = (): void => {
    if (over) return;
    over = true;
    worker.terminate();
  };
  worker.onmessage = ({ data }) => {
    if (over) return;
    const message = data as FromWorker;
    if (message.t === 'fetch') {
      const { page } = message;
      options.fetchPage(page).then(
        (bytes) => post({ t: 'page', page, bytes }, [bytes.buffer]),
        () => post({ t: 'page', page, bytes: null }),
      );
    } else {
      busy = false;
      options.apply(message.update);
    }
  };
  worker.onerror = () => {
    if (over) return;
    stop();
    options.broke();
  };
  const index = options.indexBytes.slice(0);
  post({ t: 'start', index, embeddedError: options.embeddedError, limit: options.limit }, [index]);
  return {
    step(view) {
      if (busy || over) return;
      busy = true;
      post({ t: 'step', view });
    },
    dispose: stop,
  };
}
