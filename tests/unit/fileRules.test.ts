// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The rules a world's files are held to (script-interface §9.2, §9.3, §9.5),
 * against a hostile script's arguments:
 *
 *  - a name is one file's name: no path, no control or direction-turning
 *    characters, no reserved device name, at most 100 characters, and always
 *    ending in an extension of its type;
 *  - the types are a list of six, none of them run or shown as a page;
 *  - a picked file is of an asked type by its extension, or of none;
 *  - the size bounds meet the floor the spec gives.
 */
import { describe, expect, it } from 'vitest';
import {
  ANY_FILE,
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
} from '../../src/files/fileRules';

describe('a saved file’s name', () => {
  it('keeps an ordinary name as it is', () => {
    expect(safeFileName('telemetry.csv', 'text/csv')).toBe('telemetry.csv');
    expect(safeFileName('Pass list 2026-12-14.txt', 'text/plain')).toBe('Pass list 2026-12-14.txt');
    expect(safeFileName('IMG.JPG', 'image/jpeg')).toBe('IMG.JPG');
    expect(safeFileName('view.jpeg', 'image/jpeg')).toBe('view.jpeg');
  });

  it('keeps only what follows the last slash or backslash', () => {
    expect(safeFileName('../../etc/passwd', 'text/plain')).toBe('passwd.txt');
    expect(safeFileName('C:\\Windows\\System32\\drivers\\hosts.txt', 'text/plain')).toBe('hosts.txt');
    expect(safeFileName('/absolute/report.csv', 'text/csv')).toBe('report.csv');
    expect(safeFileName('a/b\\c/../d.json', 'application/json')).toBe('d.json');
    expect(safeFileName('folder/', 'text/plain')).toBe('file.txt');
  });

  it('never yields a name that climbs or hides: no dots or spaces at either end', () => {
    expect(safeFileName('..', 'text/plain')).toBe('file.txt');
    expect(safeFileName('.', 'text/plain')).toBe('file.txt');
    expect(safeFileName('...hidden', 'text/plain')).toBe('hidden.txt');
    expect(safeFileName('  spaced  ', 'text/plain')).toBe('spaced.txt');
    expect(safeFileName('trailing. . .', 'text/plain')).toBe('trailing.txt');
    expect(safeFileName('.txt', 'text/plain')).toBe('txt.txt');
  });

  it('removes control characters and the characters a file system keeps', () => {
    expect(safeFileName('a\u0000b\nc\td\u007fe\u0085f.txt', 'text/plain')).toBe('abcdef.txt');
    expect(safeFileName('a<b>c:d"e|f?g*h.txt', 'text/plain')).toBe('abcdefgh.txt');
    for (let code = 0; code < 0x20; code++) {
      expect(safeFileName(`x${String.fromCharCode(code)}y`, 'text/plain')).toBe('xy.txt');
    }
  });

  it('removes the characters that turn the direction of text, so an extension cannot be dressed as another', () => {
    // Shown right to left, `gpj.exe` after U+202E reads as `exe.jpg`.
    expect(safeFileName('photo\u202egpj.exe', 'image/jpeg')).toBe('photogpj.exe.jpg');
    for (const c of ['\u061c', '\u200e', '\u200f', '\u202a', '\u202b', '\u202c', '\u202d', '\u202e', '\u2066', '\u2067', '\u2068', '\u2069']) {
      expect(safeFileName(`a${c}b`, 'text/plain')).toBe('ab.txt');
    }
  });

  it('always ends in an extension of its type, whatever extension the name claims', () => {
    expect(safeFileName('setup.exe', 'text/plain')).toBe('setup.exe.txt');
    expect(safeFileName('page.html', 'text/plain')).toBe('page.html.txt');
    expect(safeFileName('run.bat', ANY_FILE)).toBe('run.bat.bin');
    expect(safeFileName('picture.svg', 'image/png')).toBe('picture.svg.png');
    expect(safeFileName('data.csv', 'application/json')).toBe('data.csv.json');
    expect(safeFileName('orbit.oem', 'text/plain')).toBe('orbit.oem.txt');
    expect(safeFileName('shortcut.txt.lnk', 'text/plain')).toBe('shortcut.txt.lnk.txt');
    for (const [type, kind] of FILE_TYPES) {
      const name = safeFileName('anything.exe', type);
      expect(kind.extensions.some((e) => name.toLowerCase().endsWith(e)), `${type}: ${name}`).toBe(true);
    }
  });

  it('changes a name a system keeps for a device', () => {
    expect(safeFileName('CON', 'text/plain')).toBe('_CON.txt');
    expect(safeFileName('nul.txt', 'text/plain')).toBe('_nul.txt');
    expect(safeFileName('com1.csv', 'text/csv')).toBe('_com1.csv');
    expect(safeFileName('LPT9.tar', 'text/plain')).toBe('_LPT9.tar.txt');
    expect(safeFileName('console.txt', 'text/plain')).toBe('console.txt');
  });

  it('is at most 100 characters, its extension included, cut from the end of its stem', () => {
    const long = safeFileName('a'.repeat(5000) + '.csv', 'text/csv');
    expect(long).toHaveLength(MAX_NAME_LENGTH);
    expect(long.endsWith('.csv')).toBe(true);
    expect(MAX_NAME_LENGTH).toBe(100);
    expect(safeFileName('b'.repeat(100), 'text/plain')).toBe('b'.repeat(96) + '.txt');
    // Characters of several bytes each: also held under what a file system takes for one name.
    const wide = safeFileName('\u{1F680}'.repeat(300), 'text/plain');
    expect(Array.from(wide).length).toBeLessThanOrEqual(MAX_NAME_LENGTH);
    expect(new TextEncoder().encode(wide).length).toBeLessThanOrEqual(200);
    expect(wide.endsWith('.txt')).toBe(true);
  });

  it('gives a name with nothing left, or that is no string at all, the name `file`', () => {
    expect(safeFileName('', 'text/plain')).toBe('file.txt');
    expect(safeFileName('///', 'text/csv')).toBe('file.csv');
    expect(safeFileName('\u0000\u0001', 'image/png')).toBe('file.png');
    for (const v of [null, undefined, 42, {}, [], true, () => 'x']) expect(safeFileName(v, 'text/plain')).toBe('file.txt');
    expect(safeFileName('\ud800', 'text/plain')).toBe('file.txt');
  });
});

describe('the types a world may save and open', () => {
  it('are these six, and none is a program, a script or a page', () => {
    expect([...FILE_TYPES.keys()]).toEqual(['text/plain', 'text/csv', 'application/json', 'image/png', 'image/jpeg', 'application/octet-stream']);
    const extensions = [...FILE_TYPES.values()].flatMap((t) => t.extensions);
    expect(extensions).toEqual(['.txt', '.csv', '.json', '.png', '.jpg', '.jpeg', '.bin']);
  });

  it('saves under the type asked, or the default for the data when none is asked', () => {
    expect(saveType(undefined, 'text')).toBe('text/plain');
    expect(saveType(null, 'bytes')).toBe('application/octet-stream');
    expect(saveType('text/csv', 'text')).toBe('text/csv');
    expect(saveType(' Image/PNG ', 'bytes')).toBe('image/png');
  });

  it('refuses a type outside the list', () => {
    for (const t of ['text/html', 'image/svg+xml', 'application/javascript', 'application/x-msdownload', 'application/xhtml+xml', 'text/xml', '', 'constructor', '__proto__', 'toString', 7, {}, ['text/plain']]) {
      expect(saveType(t, 'text'), String(t)).toBeNull();
    }
  });

  it('offers the asked types that are in the list, drops the rest, and offers all of it when none is asked', () => {
    expect(openTypes(undefined).types).toHaveLength(6);
    expect(openTypes([]).types).toHaveLength(6);
    expect(openTypes('text/csv')).toEqual({ types: ['text/csv'], dropped: [] });
    expect(openTypes(['text/csv', 'text/html', 'TEXT/CSV', 'application/json', 9])).toEqual({ types: ['text/csv', 'application/json'], dropped: ['text/html', 'number'] });
    expect(openTypes(['text/html', 'application/x-sh']).types).toEqual([]);
  });

  it('a picked file is of an asked type by its extension, of any file when that is asked, or of none', () => {
    expect(pickedType('Log.CSV', ['text/plain', 'text/csv'])).toBe('text/csv');
    expect(pickedType('photo.jpeg', ['image/png', 'image/jpeg'])).toBe('image/jpeg');
    expect(pickedType('notes.txt', ['text/csv'])).toBeNull();
    expect(pickedType('passwords.kdbx', ['text/plain', 'text/csv', 'application/json'])).toBeNull();
    expect(pickedType('.csv', ['text/csv'])).toBeNull();
    expect(pickedType('orbit.oem', [ANY_FILE])).toBe(ANY_FILE);
    expect(pickedType('orbit.oem', ['text/csv', ANY_FILE])).toBe(ANY_FILE);
    expect(pickedType('a.csv', ['text/csv', ANY_FILE])).toBe('text/csv');
  });

  it('tells the file chooser what to offer', () => {
    expect(acceptOf(['text/csv', 'image/jpeg'])).toBe('.csv,text/csv,.jpg,.jpeg,image/jpeg');
    expect(acceptOf(['text/csv', ANY_FILE])).toBe('');
  });
});

describe('what a script is told of a picked file', () => {
  it('is its own name, never a path', () => {
    expect(pickedName('C:\\Users\\someone\\Documents\\plan.csv')).toBe('plan.csv');
    expect(pickedName('/home/someone/plan.csv')).toBe('plan.csv');
    expect(pickedName('plan\u0000.csv')).toBe('plan.csv');
    expect(pickedName(undefined)).toBe('');
  });

  it('reads text as UTF-8, drops a byte-order mark, and reads what is not UTF-8 as U+FFFD', () => {
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69]))).toBe('hi');
    expect(decodeText(new TextEncoder().encode('naïve ✓'))).toBe('naïve ✓');
    expect(decodeText(new Uint8Array([0x61, 0xff, 0x62]))).toBe('a\ufffdb');
  });
});

describe('the size bounds', () => {
  it('meet the 8 MiB floor each way', () => {
    expect(MAX_SAVE_BYTES).toBeGreaterThanOrEqual(8 * 1024 * 1024);
    expect(MAX_OPEN_BYTES).toBeGreaterThanOrEqual(8 * 1024 * 1024);
    expect(MAX_SAVE_BYTES).toBe(32 * 1024 * 1024);
    expect(MAX_OPEN_BYTES).toBe(8 * 1024 * 1024);
  });
});
