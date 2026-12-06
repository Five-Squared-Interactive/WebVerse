// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What WebVerse keeps for StraightFour, as its host: each area StraightFour
 * keeps things in (host/straightFourHost.ts), lasting in the page's own
 * storage and for the tab in its tab storage, every key under a prefix of
 * its own so it is never mixed with WebVerse's own records.
 *
 * StraightFour has no rights and no storage of its own: it is handed each
 * area at start and sends every write here.
 *
 * Worlds' saved values (`world-values`) are kept by folder: the sandbox's
 * keys are `webverse:ls:<folder>|<key>` (scene/sourceStorage.ts). A
 * StraightFour is given only its own folder's. A folder keeps at most
 * `FOLDER_LIMIT` characters, and all worlds together at most `TOTAL_LIMIT`:
 * past that, the folder used least recently has its values let go first,
 * never the folder being written and never anything else WebVerse keeps.
 * Whoever made this is told which folders were let go.
 */
import { HOST_AREAS, type HostArea } from '../host/straightFourHost';

/** The prefix of every key WebVerse keeps for StraightFour: `webverse-host:<area>:<key>`. */
export const HOST_KEY_PREFIX = 'webverse-host:';
/** The most one folder's saved values may take, keys and values, in characters. */
export const FOLDER_LIMIT = 1_000_000;
/** The most all worlds' saved values may take together, in characters. */
export const TOTAL_LIMIT = 4_000_000;

/** When each folder's values were last used, kept beside them (never given to StraightFour: it is no area). */
const USED_KEY = `${HOST_KEY_PREFIX}~used`;
/** The sandbox's mark at the start of a world value's key. */
const VALUE_MARK = 'webverse:ls:';

/** A store as WebVerse reaches it. */
export interface AreaStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
  readonly length: number;
}

export interface HostAreas {
  /**
   * The area as kept now: every key StraightFour wrote to it, and its value.
   * For worlds' saved values, only `folder`'s, which counts as using them.
   */
  snapshot(lasting: boolean, area: HostArea, folder?: string): Record<string, string>;
  /** Keep a write from StraightFour: a value, or null to remove the key. */
  write(lasting: boolean, area: HostArea, key: string, value: string | null): void;
  /** Forget everything kept for StraightFour. */
  forgetAll(): void;
}

const AREAS = new Set<string>(HOST_AREAS);

/** The folder a world value's key is kept under, or null for a key not of that form. */
function folderOfValue(key: string): string | null {
  if (!key.startsWith(VALUE_MARK)) return null;
  const bar = key.indexOf('|', VALUE_MARK.length);
  return bar < 0 ? null : key.slice(VALUE_MARK.length, bar);
}

/**
 * The areas over `lasting` and `tab`, either of which may be missing (a
 * browser that gives none). `now` dates each use; `dropped` hears which
 * folders' values were let go to make room.
 */
export function createHostAreas(
  lasting: AreaStorage | null,
  tab: AreaStorage | null,
  o: { now?: () => number; dropped?: (folders: string[]) => void } = {},
): HostAreas {
  const now = o.now ?? Date.now;
  const storeOf = (isLasting: boolean): AreaStorage | null => (isLasting ? lasting : tab);
  const keyOf = (area: HostArea, key: string): string => `${HOST_KEY_PREFIX}${area}:${key}`;
  /** Every key under the prefix in `store`, read before any is changed. */
  const ours = (store: AreaStorage): string[] => {
    const out: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (k !== null && k.startsWith(HOST_KEY_PREFIX)) out.push(k);
    }
    return out;
  };
  const valuesPrefix = `${HOST_KEY_PREFIX}world-values:`;

  /** When each folder's values were last used. */
  const usedOf = (store: AreaStorage): Record<string, number> => {
    try {
      const v = JSON.parse(store.getItem(USED_KEY) ?? '{}') as unknown;
      return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, number>) : {};
    } catch {
      return {};
    }
  };
  const markUsed = (store: AreaStorage, folder: string): void => {
    const used = usedOf(store);
    used[folder] = now();
    try {
      store.setItem(USED_KEY, JSON.stringify(used));
    } catch {
      // Storage full or refused: the order of use is lost, not the values.
    }
  };

  /** Each folder's world values in `store`: their kept keys and the characters they take. */
  const folders = (store: AreaStorage): Map<string, { keys: string[]; size: number }> => {
    const out = new Map<string, { keys: string[]; size: number }>();
    for (const k of ours(store)) {
      if (!k.startsWith(valuesPrefix)) continue;
      const folder = folderOfValue(k.slice(valuesPrefix.length)) ?? '';
      const entry = out.get(folder) ?? { keys: [], size: 0 };
      entry.keys.push(k);
      entry.size += k.length + (store.getItem(k)?.length ?? 0);
      out.set(folder, entry);
    }
    return out;
  };

  /** Keep a world value in the lasting store, within the folder's limit and the total, letting go of the least used. */
  const writeValue = (store: AreaStorage, key: string, value: string): void => {
    const folder = folderOfValue(key) ?? '';
    const stored = keyOf('world-values', key);
    const all = folders(store);
    const before = store.getItem(stored);
    const delta = stored.length + value.length - (before === null ? 0 : stored.length + before.length);
    if ((all.get(folder)?.size ?? 0) + delta > FOLDER_LIMIT) return;
    let total = [...all.values()].reduce((s, f) => s + f.size, 0) + delta;
    const dropped: string[] = [];
    if (total > TOTAL_LIMIT) {
      // Which folders to let go of is worked out first, and nothing is removed unless the write then fits: a write
      // refused never costs another folder its values.
      const used = usedOf(store);
      const others = [...all.keys()].filter((f) => f !== folder).sort((x, y) => (used[x] ?? 0) - (used[y] ?? 0));
      for (const f of others) {
        if (total <= TOTAL_LIMIT) break;
        total -= all.get(f)!.size;
        dropped.push(f);
      }
      if (total > TOTAL_LIMIT) return;
      for (const f of dropped) for (const k of all.get(f)!.keys) store.removeItem(k);
      const left = usedOf(store);
      for (const f of dropped) delete left[f];
      store.setItem(USED_KEY, JSON.stringify(left));
    }
    store.setItem(stored, value);
    markUsed(store, folder);
    if (dropped.length > 0) o.dropped?.(dropped);
  };

  return {
    snapshot(isLasting, area, folder) {
      const store = storeOf(isLasting);
      const out: Record<string, string> = {};
      if (store === null || !AREAS.has(area)) return out;
      const prefix = `${HOST_KEY_PREFIX}${area}:`;
      // A world's saved values: only its own folder's.
      const own = area === 'world-values' && folder !== undefined ? `${prefix}${VALUE_MARK}${folder}|` : prefix;
      try {
        for (const k of ours(store)) {
          if (!k.startsWith(own)) continue;
          const v = store.getItem(k);
          if (v !== null) out[k.slice(prefix.length)] = v;
        }
        if (area === 'world-values' && folder !== undefined && isLasting) markUsed(store, folder);
      } catch {
        // Storage refused meanwhile: what was read stands.
      }
      return out;
    },
    write(isLasting, area, key, value) {
      const store = storeOf(isLasting);
      if (store === null || !AREAS.has(area)) return;
      try {
        if (value === null) store.removeItem(keyOf(area, key));
        else if (area === 'world-values' && isLasting) writeValue(store, key, value);
        else store.setItem(keyOf(area, key), value);
      } catch {
        // Storage refused or full: the write holds for this StraightFour only.
      }
    },
    forgetAll() {
      for (const store of [lasting, tab]) {
        if (store === null) continue;
        try {
          for (const k of ours(store)) store.removeItem(k);
        } catch {
          // Storage refused: nothing more to forget.
        }
      }
    },
  };
}
