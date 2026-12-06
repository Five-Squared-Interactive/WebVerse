// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What a world keeps, kept apart from every other world's.
 *
 * A page keeps what every world saved in one store, because a page has one
 * store. The unit a world's values belong to is its *folder*: the origin its
 * document came from and the folder the document is in, after any redirect.
 * Exactly that folder, not the ones above or below it. An origin is too wide
 * a unit, because a host that serves many authors' worlds serves them from
 * one origin and gives each a folder.
 *
 * Every key is kept under the folder: `webverse:ls:<folder>|<the script's
 * key>`. A folder never holds a `|`, so no key a script chooses reaches
 * another folder's values. The visitor's answers to a world's requests are
 * remembered under the same unit (`capabilities/consent.ts`).
 *
 * A world made from a file on the visitor's computer is served from a
 * folder of the page's own store. What its scripts save is kept for the
 * visit only and written nowhere.
 */
import type { LocalStorageBackend } from '../sandbox/sandboxTypes';

/** What the sandbox puts before every key a script names, so a script reaches none of the page's own. */
const MARK = 'webverse:ls:';

/** Whether the document at `worldUrl` is a world made from a file: served from the folder kept for those. */
export const madeFromFile = (worldUrl: string): boolean => worldUrl.includes('/__import/');

/**
 * The folder the world whose document is at `worldUrl` belongs to, or null
 * when it has none: not a web address, or one whose path hides a slash or a
 * backslash in an escape, which a host may read as another folder than the
 * one written. An escaped letter, digit, `-`, `.`, `_` or `~` is that
 * character, so one folder spelled two ways is one folder.
 */
export function worldFolder(worldUrl: string): string | null {
  let at: URL;
  try {
    at = new URL(worldUrl);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(at.protocol) || /%(2f|5c)/i.test(at.pathname)) return null;
  const path = at.pathname.replace(/%[0-9a-f]{2}/gi, (escape) => {
    const char = String.fromCharCode(parseInt(escape.slice(1), 16));
    return /[\w.~-]/.test(char) ? char : escape.toUpperCase();
  });
  return (at.origin + path.slice(0, path.lastIndexOf('/') + 1)).replace(/\|/g, '%7C');
}

/** `backend` as the world whose document is at `worldUrl` has it: its own folder's values and no other's. */
export function sourceStorage(backend: LocalStorageBackend | undefined, worldUrl: string): LocalStorageBackend | undefined {
  const folder = worldFolder(worldUrl);
  if (!backend || folder === null) return undefined;
  let store = backend;
  if (madeFromFile(worldUrl)) {
    const visit = new Map<string, string>();
    store = { getItem: (key) => visit.get(key) ?? null, setItem: (key, value) => void visit.set(key, value), removeItem: (key) => void visit.delete(key) };
  }
  // The folder goes after the sandbox's own mark, which is at the start of every key it hands over.
  const at = (key: string): string => `${MARK}${folder}|${key.replace(MARK, '')}`;
  return {
    getItem: (key) => store.getItem(at(key)),
    setItem: (key, value) => store.setItem(at(key), value),
    removeItem: (key) => store.removeItem(at(key)),
  };
}
