// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A world's files and pictures (script-interface §9): the code-split side,
 * fetched the first time a world's script calls `File.Save`, `File.Open` or
 * a camera's `Capture`, and never otherwise.
 *
 * It stands between a script and the visitor's files, and treats every
 * argument as hostile. A call is refused, with nothing shown, unless it
 * follows the visitor's press (`fileGate.ts`), names a type from the list,
 * and fits the size bounds (`fileRules.ts`). What is shown is the browser's
 * dialog or the shell's own card (`browserDialogs.ts`), under a name made
 * safe here. In a frame with no rights, which can show neither, the file is
 * handed to the frame's host to ask the visitor (`hostSave.ts`). A script gets back a yes or no, or the one file the visitor
 * picked, and never a path, a folder or a handle.
 *
 * It also keeps the pictures a world's cameras take. A picture stays on
 * this side: a script holds its id and can offer it to the visitor to save,
 * and nothing hands its contents back.
 */
import { createBrowserDialogs, type FileDialogs } from './browserDialogs';
import { createFileGate, type GateRefusal, type Press } from './fileGate';
import { hostSaveDialogs, type HostSavePort } from './hostSave';
import {
  FILE_TYPES,
  MAX_NAME_LENGTH,
  MAX_OPEN_BYTES,
  MAX_SAVE_BYTES,
  acceptOf,
  decodeText,
  openTypes,
  pickedName,
  pickedType,
  safeFileName,
  saveType,
} from './fileRules';

/** The most pictures a world holds at once. */
export const MAX_PICTURES = 4;
/** How many refusals are reported before the rest are counted in silence, so a loop cannot flood the log. */
export const REFUSALS_REPORTED = 8;

/** What a script hands over to save: text, bytes, or one of its pictures by id. */
export type SaveData = string | Uint8Array | { picture: string };

export interface OpenedFile {
  name: string;
  type: string;
  size: number;
  /** One of the two, as the script asked or the type gives. */
  text?: string;
  bytes?: Uint8Array;
}

export interface PictureInfo {
  id: string;
  width: number;
  height: number;
  type: string;
  [key: string]: string | number;
}

export interface WorldFilesDeps {
  /** The visitor's latest press on this world, or null before the first. */
  press(): Press | null;
  /** Where `press` is null, why, in a few words for the console: no click came, or only the shell's own. */
  noPress?(): string;
  /** Whether the calling scripts are the root world's: only the root world opens a dialog. */
  root: boolean;
  /** Whether the visitor is in a headset now, where no dialog can be shown. */
  presenting(): boolean;
  warn(message: string): void;
  /** Told of each refusal that is reported, with the call and why, for words a visitor or tester can read. */
  refused?(call: string, why: string): void;
  /** Told why a save that was let through answered false, for the same readers; counted with the refusals. */
  unsaved?(why: string): void;
  now?: () => number;
  /** The port of the frame's host, under one: a file to save is handed to the host, which asks the visitor. */
  host?: HostSavePort;
  /** The dialogs; absent, the host's for saving under one, else the browser's. */
  dialogs?: FileDialogs;
}

export interface WorldFiles {
  limits(): { saveBytes: number; openBytes: number; nameLength: number };
  /** Offers `data` to the visitor as a file; true once they agreed to save it. */
  save(name: unknown, data: SaveData | null, type: unknown): Promise<boolean>;
  /** Asks the visitor for one file; null when none was picked or the call was refused. */
  open(types: unknown, as: unknown): Promise<OpenedFile | null>;
  /**
   * Asks to take one picture; null while four are held or another is being taken. The caller says when it is done.
   * A picture kept meanwhile carries the press the capture followed, if it could still open a dialog then.
   */
  beginCapture(): (() => void) | null;
  /** Keeps a picture a camera took; null when four are already held. */
  keepPicture(picture: Blob, width: number, height: number): PictureInfo | null;
  releasePicture(id: string): boolean;
  dispose(): void;
}

const GATE_WORDS: Record<GateRefusal, string> = {
  'no-press': 'the visitor has not pressed anything in this world',
  late: 'the visitor’s last press was too long ago',
  'press-used': 'the visitor’s last press has already opened a dialog',
  'dialog-open': 'another of this world’s dialogs is open',
  'too-many': 'this world has opened too many dialogs in the last minute',
};

export function createWorldFiles(deps: WorldFilesDeps): WorldFiles {
  const now = deps.now ?? Date.now;
  const said = (why: string): void => unsaved(why);
  const dialogs =
    deps.dialogs ?? (deps.host ? hostSaveDialogs(deps.host, createBrowserDialogs(), undefined, said) : createBrowserDialogs(undefined, undefined, undefined, said));
  const gate = createFileGate({ now, press: deps.press });
  const pictures = new Map<string, { picture: Blob; width: number; height: number; press: Press | null }>();
  /** The press the capture being taken followed. */
  let capturePress: Press | null = null;
  let nextPicture = 1;
  let capturing = false;
  let disposed = false;
  let refusals = 0;

  const refuse = (call: string, why: string): void => {
    refusals += 1;
    if (refusals <= REFUSALS_REPORTED) {
      deps.warn(`[webverse] veml:9:file-refused: ${call} was refused: ${why}`);
      deps.refused?.(call, why);
    } else if (refusals === REFUSALS_REPORTED + 1) deps.warn('[webverse] veml:9:file-refused: this world’s further refused file calls are not reported');
  };
  /** A save let through that answered false: why, on the same terms as a refusal. */
  const unsaved = (why: string): void => {
    refusals += 1;
    if (refusals <= REFUSALS_REPORTED) {
      deps.warn(`[webverse] veml:9:file-not-saved: File.Save answered false: ${why}`);
      deps.unsaved?.(why);
    } else if (refusals === REFUSALS_REPORTED + 1) deps.warn('[webverse] veml:9:file-refused: this world’s further refused file calls are not reported');
  };

  /** The checks every dialog passes, last of all, so a call refused for its arguments does not use up the press. */
  const admit = (call: string, carried: Press | null = null): (() => void) | null => {
    if (!deps.root) {
      refuse(call, 'only the root world opens a file dialog');
      return null;
    }
    if (deps.presenting()) {
      refuse(call, 'no file dialog can be shown in a headset');
      return null;
    }
    const answer = gate.admit(carried);
    if (!answer.ok) {
      const more = answer.why === 'no-press' ? deps.noPress?.() : undefined;
      refuse(call, more ? `${GATE_WORDS[answer.why]}: ${more}` : GATE_WORDS[answer.why]);
      return null;
    }
    return answer.closed;
  };

  return {
    limits: () => ({ saveBytes: MAX_SAVE_BYTES, openBytes: MAX_OPEN_BYTES, nameLength: MAX_NAME_LENGTH }),

    async save(name, data, type) {
      if (disposed) return false;
      let blob: Blob;
      let asType: string | null;
      let carried: Press | null = null;
      if (typeof data === 'string') {
        asType = saveType(type, 'text');
        // A string is never shorter in UTF-8 than it is long, so one already past the bound is not encoded to find out.
        if (data.length > MAX_SAVE_BYTES) {
          refuse('File.Save', `the data is larger than ${MAX_SAVE_BYTES} bytes`);
          return false;
        }
        blob = new Blob([data], asType ? { type: asType } : {});
      } else if (data instanceof Uint8Array) {
        asType = saveType(type, 'bytes');
        blob = new Blob([data as Uint8Array<ArrayBuffer>], asType ? { type: asType } : {});
      } else if (data && typeof data === 'object' && typeof data.picture === 'string') {
        const held = pictures.get(data.picture);
        if (!held) {
          refuse('File.Save', 'the picture is not one this world holds');
          return false;
        }
        blob = held.picture;
        carried = held.press;
        asType = FILE_TYPES.has(blob.type) ? blob.type : null;
      } else {
        refuse('File.Save', 'the data is not a string, bytes or a picture');
        return false;
      }
      if (asType === null) {
        refuse('File.Save', 'the type is not one a world may save');
        return false;
      }
      if (blob.size > MAX_SAVE_BYTES) {
        refuse('File.Save', `the data is larger than ${MAX_SAVE_BYTES} bytes`);
        return false;
      }
      if (dialogs.canSave?.() === false) {
        refuse('File.Save', 'this page is in a frame that cannot save files');
        return false;
      }
      const closed = admit('File.Save', carried);
      if (!closed) return false;
      const kind = FILE_TYPES.get(asType)!;
      try {
        return (await dialogs.save({ name: safeFileName(name, asType), type: asType, extensions: kind.extensions, label: kind.label, data: blob })) === true;
      } catch (err) {
        unsaved(`the dialog failed (${err instanceof Error ? err.message : String(err)})`);
        return false;
      } finally {
        closed();
      }
    },

    async open(types, as) {
      if (disposed) return null;
      if (as !== undefined && as !== null && as !== 'text' && as !== 'bytes') {
        refuse('File.Open', 'its second argument is neither "text" nor "bytes"');
        return null;
      }
      const asked = openTypes(types);
      for (const d of asked.dropped) deps.warn(`[webverse] File.Open: '${d}' is not a type a world may open; it is left out`);
      if (asked.types.length === 0) {
        refuse('File.Open', 'none of its types is one a world may open');
        return null;
      }
      const closed = admit('File.Open');
      if (!closed) return null;
      try {
        const file = await dialogs.open({ accept: acceptOf(asked.types) });
        if (!file || disposed) return null;
        const name = pickedName(file.name);
        const type = pickedType(name, asked.types);
        if (type === null) {
          refuse('File.Open', 'the file picked is of none of the types asked for');
          return null;
        }
        if (!(file.size <= MAX_OPEN_BYTES)) {
          refuse('File.Open', `the file picked is larger than ${MAX_OPEN_BYTES} bytes`);
          return null;
        }
        const bytes = await file.bytes();
        // What was read, not what was promised: a file can grow between the two.
        if (disposed || bytes.length > MAX_OPEN_BYTES) return null;
        const text = as === 'text' || (as !== 'bytes' && FILE_TYPES.get(type)!.text);
        return text ? { name, type, size: bytes.length, text: decodeText(bytes) } : { name, type, size: bytes.length, bytes };
      } catch {
        return null;
      } finally {
        closed();
      }
    },

    beginCapture() {
      if (disposed) return null;
      if (capturing || pictures.size >= MAX_PICTURES) {
        refuse('Capture', capturing ? 'another picture is still being taken' : `this world already holds ${MAX_PICTURES} pictures`);
        return null;
      }
      capturing = true;
      capturePress = gate.current();
      let ended = false;
      return () => {
        if (!ended) {
          capturing = false;
          capturePress = null;
        }
        ended = true;
      };
    },

    keepPicture(picture, width, height) {
      if (disposed) return null;
      if (pictures.size >= MAX_PICTURES) {
        refuse('Capture', `this world already holds ${MAX_PICTURES} pictures`);
        return null;
      }
      const id = `picture-${nextPicture++}`;
      pictures.set(id, { picture, width, height, press: capturing ? capturePress : null });
      return { id, width, height, type: picture.type };
    },

    releasePicture(id) {
      return pictures.delete(id);
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      pictures.clear();
      dialogs.dispose();
    },
  };
}
