// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Saving a world's file from a frame with no rights (script-interface §9.2).
 *
 * Such a frame can neither show the browser's save dialog nor start a
 * download. Under a host, the file is handed to the host instead, on the one
 * port the host gave at start, and the host asks the visitor in a card of
 * its own. The frame learns only whether the visitor saved it.
 *
 * On the port, from the frame:
 *
 *   { type: 'file', id, name, mime, bytes }   a file to offer. `bytes` is an
 *                                             ArrayBuffer, handed over, not
 *                                             copied. Never an address.
 *   { type: 'file', id }                      the frame takes that file back
 *                                             (its world ended).
 *
 * and from the host:
 *
 *   { type: 'file', id, card: true }          the host's card is up.
 *   { type: 'file', id, saved }               the visitor saved it (true),
 *                                             or it was declined or refused.
 *
 * Whether a file may be offered at all (the visitor's press, the type, the
 * size, the name) is decided before this is reached (`worldFilesChunk.ts`),
 * and the host checks all of it again: it trusts nothing a frame says.
 * Opening a file is not handed up: it stays the browser's own file chooser,
 * asked for in the frame after the visitor's press there.
 */
import type { FileDialogs } from './browserDialogs';

/** How long the host has to put its card up, in ms. A host that does not know this message never answers. */
export const HOST_CARD_WAIT_MS = 10_000;

/** The host's port, as the file code uses it. */
export interface HostSavePort {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  addEventListener(type: 'message', listener: (e: { data: unknown }) => void): void;
  removeEventListener(type: 'message', listener: (e: { data: unknown }) => void): void;
}

/**
 * The dialogs of a frame under a host: saving through the host on `port`, opening with `own`, the frame's own.
 * `said` hears why a save answered false: the host refused it before showing a card, did not answer, the visitor
 * declined its card, the world ended first, or the file could not be read or handed over.
 */
export function hostSaveDialogs(
  port: HostSavePort,
  own: FileDialogs,
  doc: Pick<Document, 'exitPointerLock'> = document,
  said: (why: string) => void = () => undefined,
): FileDialogs {
  const waiting = new Set<() => void>();
  let next = 1;
  let ended = false;

  return {
    canSave: () => true,

    async save(request) {
      let bytes: ArrayBuffer;
      try {
        bytes = await request.data.arrayBuffer();
      } catch {
        said('its bytes could not be read');
        return false;
      }
      if (ended) {
        said('the world ended before it was handed up');
        return false;
      }
      const id = next++;
      return new Promise<boolean>((resolve) => {
        let done = false;
        let carded = false;
        const finish = (saved: boolean): void => {
          if (done) return;
          done = true;
          clearTimeout(unanswered);
          port.removeEventListener('message', hear);
          waiting.delete(takeBack);
          resolve(saved);
        };
        const takeBack = (): void => {
          if (done) return;
          try {
            port.postMessage({ type: 'file', id });
          } catch {
            // The port is gone, and the host's card with it.
          }
          finish(false);
        };
        const hear = (e: { data: unknown }): void => {
          const d = e.data as { type?: unknown; id?: unknown; card?: unknown; saved?: unknown } | null;
          if (d === null || typeof d !== 'object' || d.type !== 'file' || d.id !== id) return;
          // The card is the visitor's to answer in their own time.
          if (d.card === true) {
            carded = true;
            clearTimeout(unanswered);
          } else if (typeof d.saved === 'boolean') {
            if (!d.saved) said(carded ? 'the visitor declined the card on the page around this world' : 'the page around this world refused to offer it');
            finish(d.saved);
          }
        };
        const unanswered = setTimeout(() => {
          if (!done) said('the page around this world did not answer');
          takeBack();
        }, HOST_CARD_WAIT_MS);
        port.addEventListener('message', hear);
        waiting.add(takeBack);
        try {
          // The card is outside the frame: a pointer held here could not reach it.
          doc.exitPointerLock?.();
          port.postMessage({ type: 'file', id, name: request.name, mime: request.type, bytes }, [bytes]);
        } catch (err) {
          said(`it could not be handed to the page around this world (${err instanceof Error ? err.message : String(err)})`);
          finish(false);
        }
      });
    },

    open: (request) => own.open(request),

    dispose() {
      ended = true;
      for (const takeBack of [...waiting]) {
        said('the world ended before the visitor answered');
        takeBack();
      }
      own.dispose();
    },
  };
}
