// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The rules a world's files are held to (script-interface §9): which types a
 * world may save and open, what a file may be called, and how large it may
 * be. Pure: no page, no dialog.
 *
 * Every value here comes from a world's script, which may be hostile. A name
 * is reduced to something that names one file in whatever folder the visitor
 * chooses, and always ends in the extension of a type that is only ever read,
 * never run or shown as a page.
 */

/** The most bytes saved in one file. */
export const MAX_SAVE_BYTES = 32 * 1024 * 1024;
/** The largest file handed to a script. */
export const MAX_OPEN_BYTES = 8 * 1024 * 1024;
/** The longest name offered, in characters, its extension included. */
export const MAX_NAME_LENGTH = 100;
/** The longest name offered, in UTF-8 bytes: under the 255 most file systems allow. */
const MAX_NAME_BYTES = 200;

export interface FileType {
  /** The extensions a file of this type ends in; a saved name without one gets the first. */
  readonly extensions: readonly string[];
  /** Whether an opened file of this type is handed over as text unless the script asks for bytes. */
  readonly text: boolean;
  /** What the save dialog calls the type. */
  readonly label: string;
}

export const ANY_FILE = 'application/octet-stream';

/** The types a world may save and open. None is run by a system or shown as a page by a browser. */
export const FILE_TYPES: ReadonlyMap<string, FileType> = new Map<string, FileType>([
  ['text/plain', { extensions: ['.txt'], text: true, label: 'Text' }],
  ['text/csv', { extensions: ['.csv'], text: true, label: 'Comma-separated values' }],
  ['application/json', { extensions: ['.json'], text: true, label: 'JSON' }],
  ['image/png', { extensions: ['.png'], text: false, label: 'PNG image' }],
  ['image/jpeg', { extensions: ['.jpg', '.jpeg'], text: false, label: 'JPEG image' }],
  [ANY_FILE, { extensions: ['.bin'], text: false, label: 'Data' }],
]);

const typeName = (v: unknown): string | null => (typeof v === 'string' ? v.trim().toLowerCase() : null);

/** The type a file is saved under: the one asked, the default for the kind of data when none is, or null for one outside the list. */
export function saveType(asked: unknown, data: 'text' | 'bytes'): string | null {
  if (asked === undefined || asked === null) return data === 'text' ? 'text/plain' : ANY_FILE;
  const t = typeName(asked);
  return t !== null && FILE_TYPES.has(t) ? t : null;
}

/** The types an open dialog offers: those asked that are in the list, or all of it when none is asked. */
export function openTypes(asked: unknown): { types: string[]; dropped: string[] } {
  const list = asked === undefined || asked === null ? [] : Array.isArray(asked) ? asked : [asked];
  if (list.length === 0) return { types: [...FILE_TYPES.keys()], dropped: [] };
  const types: string[] = [];
  const dropped: string[] = [];
  for (const entry of list.slice(0, 32)) {
    const t = typeName(entry);
    if (t !== null && FILE_TYPES.has(t)) {
      if (!types.includes(t)) types.push(t);
    } else {
      dropped.push(typeof entry === 'string' ? entry.slice(0, 80) : typeof entry);
    }
  }
  return { types, dropped };
}

/** The first of the asked types a picked file is of, by its name's extension; null when it is of none. */
export function pickedType(name: string, asked: readonly string[]): string | null {
  const lower = name.toLowerCase();
  for (const t of asked) {
    if (t === ANY_FILE) return t;
    if (FILE_TYPES.get(t)?.extensions.some((ext) => lower.endsWith(ext) && lower.length > ext.length)) return t;
  }
  return null;
}

/** What a file input accepts for these types; empty for any file. */
export function acceptOf(types: readonly string[]): string {
  if (types.includes(ANY_FILE)) return '';
  return types.flatMap((t) => [...(FILE_TYPES.get(t)?.extensions ?? []), t]).join(',');
}

// Control characters, the characters that turn the direction of text (which can make `gpj.exe` read as `exe.jpg`),
// and the characters a file system keeps for itself.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069<>:"|?*]/g;
const EDGES = /^[\s.]+|[\s.]+$/g;
/** Names a system keeps for devices, whatever follows a dot. */
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;

const utf8Length = (s: string): number => new TextEncoder().encode(s).length;

/**
 * The name a file is offered under: one file's name, no path, nothing that hides or runs, ending in an extension of
 * `type`, at most `MAX_NAME_LENGTH` characters. `type` is one of `FILE_TYPES`.
 */
export function safeFileName(name: unknown, type: string): string {
  const extensions = FILE_TYPES.get(type)?.extensions ?? FILE_TYPES.get(ANY_FILE)!.extensions;
  let s = typeof name === 'string' ? name.slice(0, 4096) : '';
  s = s.slice(Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')) + 1);
  // Whole characters only: half of a pair is not a character a file system can hold.
  s = Array.from(s)
    .filter((c) => c.length === 2 || c < '\ud800' || c > '\udfff')
    .join('')
    .replace(UNSAFE, '')
    .replace(EDGES, '');
  const lower = s.toLowerCase();
  let ext = extensions.find((e) => lower.endsWith(e) && lower.length > e.length);
  let stem: string;
  if (ext) {
    // The name's own spelling of the extension is kept (`.JPG`).
    ext = s.slice(s.length - ext.length);
    stem = s.slice(0, s.length - ext.length);
  } else {
    ext = extensions[0]!;
    stem = s;
  }
  stem = stem.replace(EDGES, '');
  if (DEVICE.test(stem)) stem = `_${stem}`;
  let chars = Array.from(stem).slice(0, MAX_NAME_LENGTH - ext.length);
  while (chars.length > 0 && utf8Length(chars.join('') + ext) > MAX_NAME_BYTES) chars = chars.slice(0, -1);
  stem = chars.join('').replace(EDGES, '');
  return (stem === '' ? 'file' : stem) + ext;
}

/** A picked file's own name as a script is given it: never a path, no control characters, bounded. */
export function pickedName(name: unknown): string {
  const s = typeof name === 'string' ? name : '';
  const base = s.slice(Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')) + 1).replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
  return Array.from(base).slice(0, 255).join('');
}

/** A file's bytes as text: UTF-8, a byte-order mark at the start dropped, anything that is not UTF-8 read as U+FFFD. */
export function decodeText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes);
}
