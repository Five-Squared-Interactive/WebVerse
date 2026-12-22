// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A file a world hands up to save, and the card that asks the visitor.
 *
 * A world's frame has no rights: it cannot show a save dialog or start a
 * download. It hands the file to this page on its port (files/hostSave.ts
 * has the messages), and this page asks the visitor in a card of its own.
 * Fetched the first time a frame hands a file up, never with the page's
 * first paint.
 *
 * The frame is not trusted. Whatever it checked, this page checks again:
 *
 *  - the file is heard only for the frame on show (the caller hears the
 *    port of that frame alone, and `from` says whether it still is);
 *  - the type is one of the list a world may save, exactly as written there;
 *  - the bytes are a buffer, no larger than the most a world may save;
 *  - the name is one the naming rules produce: a name they would change is
 *    not from the client's own code, and is refused, not repaired;
 *  - one card at a time, and only so many in a minute.
 *
 * The card says where the place is in this page's own words, shows the
 * name as text, and saves nothing but on the visitor's own click on Save:
 * not a click a script made up, not one that lands as the card appears, and
 * not once the frame's world is no longer the one the card named.
 */
import './fileHandUp.css';
import { SAVE_STRINGS as S } from './fileHandUpStrings';
import { FILE_TYPES, MAX_SAVE_BYTES, safeFileName } from '../files/fileRules';

/** The most cards shown in any minute. */
export const CARDS_PER_MINUTE = 6;
/** How long a card is up before Save takes a click, in ms: a click already on its way to the world saves nothing. */
export const SAVE_ARMS_AFTER_MS = 500;
/** How long the address made for a download is kept, in ms: the browser reads it as the download starts. */
const ADDRESS_KEPT_MS = 60_000;

/** What the page says back on the frame's port. */
export type HandUpAnswer = { type: 'file'; id: number; card: true } | { type: 'file'; id: number; saved: boolean };

export interface HandUps {
  /**
   * Something `frame` sent on its port. `from` is the site of the world on show in that frame, in the page's own
   * knowledge, or null once that frame is not the one on show; it is asked again when the visitor clicks Save.
   * `port` is that frame's: what the page says back is posted on it.
   */
  heard(frame: object, data: unknown, from: () => string | null, port: { post(message: HandUpAnswer): unknown }): void;
  /** The world on show was closed or replaced: its card is taken down, declined. */
  drop(): void;
}

const sizeWords = (bytes: number): string =>
  bytes < 1024 ? S.bytes(bytes) : bytes < 1024 * 1024 ? S.kilobytes((bytes / 1024).toFixed(1)) : S.megabytes((bytes / (1024 * 1024)).toFixed(1));

/** Whether `value` is a buffer of bytes, whichever window made it. */
const isBuffer = (value: unknown): value is ArrayBuffer => Object.prototype.toString.call(value) === '[object ArrayBuffer]';

export function createHandUps(
  doc: Document,
  o: {
    now?: () => number;
    // Whether a click is the visitor's own: one a script made up is not. A test, which can only make clicks up, says so.
    trusted?: (ev: Event) => boolean;
    /** Why a file was refused without a card, for this page's console: the frame is told only that it was not saved. */
    warn?: (message: string) => void;
  } = {},
): HandUps {
  const now = o.now ?? Date.now;
  const trusted = o.trusted ?? ((ev: Event) => ev.isTrusted);
  const warn = o.warn ?? ((message: string) => console.warn(message));
  let up: { frame: object; id: number; finish(saved: boolean): void } | null = null;
  let shown: number[] = [];

  const show = (frame: object, id: number, name: string, mime: string, bytes: ArrayBuffer, site: string, from: () => string | null, answer: (message: HandUpAnswer) => void): void => {
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, id: string, parent: Element, text: string): HTMLElementTagNameMap[K] => {
      const node = doc.createElement(tag);
      node.id = id;
      // Text, never markup: the name is a world's.
      node.textContent = text;
      parent.appendChild(node);
      return node;
    };
    const back = doc.createElement('div');
    back.id = 'outer-file-back';
    const card = el('div', 'outer-file-card', back, '');
    card.className = 'outer-glass';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', 'outer-file-lead');
    card.setAttribute('aria-describedby', 'outer-file-name outer-file-detail');
    el('p', 'outer-file-lead', card, S.lead(site));
    el('p', 'outer-file-name', card, name);
    el('p', 'outer-file-detail', card, `${FILE_TYPES.get(mime)!.label}, ${sizeWords(bytes.byteLength)}`);
    const cancel = el('button', 'outer-file-cancel', card, S.cancel);
    cancel.type = 'button';
    cancel.className = 'outer-quiet';
    const save = el('button', 'outer-file-save', card, S.save);
    save.type = 'button';
    save.className = 'outer-primary';

    const since = now();
    let done = false;
    const finish = (saved: boolean): void => {
      if (done) return;
      done = true;
      up = null;
      doc.removeEventListener('keydown', onKey, true);
      back.remove();
      answer({ type: 'file', id, saved });
    };
    // Heard before the page's own keys, and kept from them: Escape here declines the file and does nothing else.
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        finish(false);
      } else if (ev.key === 'Tab') {
        // The keyboard stays in the card while it is up.
        ev.preventDefault();
        ev.stopPropagation();
        (doc.activeElement === cancel ? save : cancel).focus();
      }
    };
    cancel.addEventListener('click', () => finish(false));
    back.addEventListener('click', (ev) => {
      if (ev.target === back) finish(false);
    });
    save.addEventListener('click', (ev) => {
      if (!trusted(ev) || now() - since < SAVE_ARMS_AFTER_MS) return;
      // The card named a place: if the frame is no longer showing it, the file is no longer that place's to offer.
      if (from() !== site) return finish(false);
      const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
      const link = doc.createElement('a');
      link.href = url;
      link.download = name;
      link.rel = 'noopener';
      link.hidden = true;
      doc.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), ADDRESS_KEPT_MS);
      finish(true);
    });

    up = { frame, id, finish };
    shown.push(since);
    doc.addEventListener('keydown', onKey, true);
    (doc.getElementById('outer') ?? doc.body).appendChild(back);
    try {
      // A pointer the world still holds could not reach the card.
      doc.exitPointerLock?.();
    } catch {
      // Nothing was held.
    }
    // Cancel has the keyboard, so a key pressed by habit declines.
    cancel.focus();
    answer({ type: 'file', id, card: true });
  };

  return {
    heard(frame, data, from, port) {
      const answer = (message: HandUpAnswer): void => void port.post(message);
      if (data === null || typeof data !== 'object') return;
      const { type, id, name, mime, bytes } = data as Record<string, unknown>;
      if (type !== 'file' || typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0) return;
      // With no bytes, the frame takes back the file its card is for.
      if (bytes === undefined) {
        if (up !== null && up.frame === frame && up.id === id) up.finish(false);
        return;
      }
      const site = from();
      if (site === null) return warn("[webverse] a world's file was not offered: its frame is no longer the one on show");
      const refuse = (why: string): void => {
        warn(`[webverse] a world's file was not offered: ${why}`);
        answer({ type: 'file', id, saved: false });
      };
      if (typeof mime !== 'string' || !FILE_TYPES.has(mime)) return refuse('its type is not one a world may save');
      if (!isBuffer(bytes) || bytes.byteLength > MAX_SAVE_BYTES) return refuse('its bytes are not a buffer, or too many');
      if (typeof name !== 'string' || name === '' || safeFileName(name, mime) !== name) return refuse('its name is not one the naming rules give');
      if (up !== null) return refuse('another file’s card is up');
      const at = now();
      shown = shown.filter((t) => at - t < 60_000);
      if (shown.length >= CARDS_PER_MINUTE) return refuse(`${CARDS_PER_MINUTE} cards have been shown in the last minute`);
      show(frame, id, name, mime, bytes, site, from, answer);
    },
    drop() {
      up?.finish(false);
    },
  };
}
