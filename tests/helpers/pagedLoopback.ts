// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// A stand-in for the worker paged geometry is chosen on: the worker's own code, served in this thread over a
// channel that behaves as a real one does. Each message is cloned, what is handed over is taken from its sender,
// and it lands later, never within the call that sent it.

import { servePaged, type PagedPort, type PagedWorker } from '../../src/scene/pagedGeometry/remote';

export interface Loopback {
  worker: PagedWorker;
  /** Every message sent each way, as it was sent. */
  toWorker: { t: string }[];
  fromWorker: { t: string }[];
  terminated: boolean;
  /** Breaks the worker as a script error in it would. */
  fail(): void;
}

export function pagedLoopback(): Loopback {
  let far: PagedPort;
  const out: Loopback = {
    toWorker: [],
    fromWorker: [],
    terminated: false,
    fail: () => out.worker.onerror?.(new Error('worker broke')),
    worker: {
      onmessage: null,
      onerror: null,
      postMessage(message, transfer) {
        out.toWorker.push(message as { t: string });
        const data: unknown = structuredClone(message, { transfer: transfer ?? [] });
        setTimeout(() => {
          if (!out.terminated) far.onmessage?.({ data });
        }, 0);
      },
      terminate() {
        out.terminated = true;
      },
    },
  };
  far = {
    onmessage: null,
    postMessage(message, transfer) {
      out.fromWorker.push(message as { t: string });
      const data: unknown = structuredClone(message, { transfer: transfer ?? [] });
      setTimeout(() => {
        if (!out.terminated) out.worker.onmessage?.({ data });
      }, 0);
    },
  };
  servePaged(far);
  return out;
}
