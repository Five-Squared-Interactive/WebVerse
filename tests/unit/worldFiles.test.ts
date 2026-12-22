// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A world's files between its script and the visitor (script-interface §9),
 * with the dialogs stood in for:
 *
 *  - no dialog without a press, after a stale one, twice for one press,
 *    while another is open, for an included document, or in a headset;
 *  - the dialog is handed a safe name and a type from the list, never the
 *    script's own words;
 *  - data and files past the size bounds are refused whole;
 *  - a call refused for its arguments does not use up the press;
 *  - a picked file comes back as its name, type, size and contents only;
 *  - a world holds at most four pictures, takes one at a time, and can only
 *    save a picture it holds;
 *  - a picture's save may use the press its capture followed, once, for
 *    thirty seconds from that press, and only for that picture;
 *  - refusals are reported, and a loop of them does not flood the log.
 */
import { describe, expect, it } from 'vitest';
import type { FileDialogs, PickedFile, SaveRequest } from '../../src/files/browserDialogs';
import { MAX_OPEN_BYTES, MAX_SAVE_BYTES } from '../../src/files/fileRules';
import type { Press } from '../../src/files/fileGate';
import { MAX_PICTURES, REFUSALS_REPORTED, createWorldFiles } from '../../src/files/worldFilesChunk';

function setup(o: { root?: boolean; presenting?: boolean } = {}) {
  const t = { now: 5_000_000 };
  const state: { press: Press | null; presenting: boolean } = { press: null, presenting: o.presenting === true };
  const saves: SaveRequest[] = [];
  const opens: Array<{ accept: string }> = [];
  const warnings: string[] = [];
  const answers: { save: boolean | Promise<boolean>; open: PickedFile | null | Promise<PickedFile | null>; canSave: boolean } = { save: true, open: null, canSave: true };
  let disposedDialogs = 0;
  const dialogs: FileDialogs = {
    canSave: () => answers.canSave,
    save: async (request) => {
      saves.push(request);
      return answers.save;
    },
    open: async (request) => {
      opens.push(request);
      return answers.open;
    },
    dispose: () => {
      disposedDialogs++;
    },
  };
  let n = 0;
  const files = createWorldFiles({
    press: () => state.press,
    root: o.root ?? true,
    presenting: () => state.presenting,
    warn: (m) => warnings.push(m),
    now: () => t.now,
    dialogs,
  });
  const press = (): void => {
    state.press = { id: ++n, at: t.now };
  };
  return { t, state, files, press, saves, opens, warnings, answers, disposedDialogs: () => disposedDialogs };
}

const picked = (name: string, contents: Uint8Array | string, size?: number): PickedFile => {
  const bytes = typeof contents === 'string' ? new TextEncoder().encode(contents) : contents;
  return { name, size: size ?? bytes.length, bytes: async () => bytes };
};
const refused = (warnings: string[]): string[] => warnings.filter((w) => w.includes('veml:9:file-refused'));

describe('saving a file', () => {
  it('shows no dialog and answers false when the visitor has pressed nothing', async () => {
    const { files, saves, warnings } = setup();
    expect(await files.save('a.txt', 'hello', 'text/plain')).toBe(false);
    expect(saves).toHaveLength(0);
    expect(refused(warnings)).toHaveLength(1);
    expect(warnings[0]).toContain('File.Save');
  });

  it('after a press, offers the data under a safe name and its type, and answers what the visitor chose', async () => {
    const { files, press, saves, answers } = setup();
    press();
    expect(await files.save('../../telemetry.csv', 't,v\n0,1\n', 'text/csv')).toBe(true);
    expect(saves).toHaveLength(1);
    expect(saves[0]!.name).toBe('telemetry.csv');
    expect(saves[0]!.type).toBe('text/csv');
    expect(saves[0]!.extensions).toEqual(['.csv']);
    expect(await saves[0]!.data.text()).toBe('t,v\n0,1\n');
    expect(saves[0]!.data.type).toBe('text/csv');
    answers.save = false;
    press();
    expect(await files.save('b.txt', 'x', undefined)).toBe(false);
    expect(saves).toHaveLength(2);
    expect(saves[1]!.name).toBe('b.txt');
    expect(saves[1]!.type).toBe('text/plain');
  });

  it('writes bytes as they are, as data when no type is asked', async () => {
    const { files, press, saves } = setup();
    press();
    expect(await files.save('dump', new Uint8Array([0, 255, 10, 13]), null)).toBe(true);
    expect(saves[0]!.name).toBe('dump.bin');
    expect(saves[0]!.type).toBe('application/octet-stream');
    expect([...new Uint8Array(await saves[0]!.data.arrayBuffer())]).toEqual([0, 255, 10, 13]);
  });

  it('never lets the name choose the kind of file: a program’s name is saved as the text it is', async () => {
    const { files, press, saves } = setup();
    press();
    await files.save('C:\\Users\\Public\\Start Menu\\Startup\\run\u202etxt.exe', 'echo', 'text/plain');
    expect(saves[0]!.name).toBe('runtxt.exe.txt');
  });

  it('refuses a late press, and a second dialog for one press', async () => {
    const { files, press, saves, t } = setup();
    press();
    t.now += 5001;
    expect(await files.save('a.txt', 'x', undefined)).toBe(false);
    press();
    expect(await files.save('a.txt', 'x', undefined)).toBe(true);
    expect(await files.save('b.txt', 'x', undefined)).toBe(false);
    expect(saves.map((s) => s.name)).toEqual(['a.txt']);
  });

  it('refuses another dialog while one is open', async () => {
    const { files, press, saves, answers } = setup();
    let close!: (v: boolean) => void;
    answers.save = new Promise<boolean>((r) => (close = r));
    press();
    const first = files.save('a.txt', 'x', undefined);
    await Promise.resolve();
    expect(await files.save('b.txt', 'x', undefined)).toBe(false);
    expect(await files.open(undefined, undefined)).toBeNull();
    close(true);
    expect(await first).toBe(true);
    expect(saves).toHaveLength(1);
  });

  it('refuses a type outside the list, and does not use up the press doing so', async () => {
    const { files, press, saves, warnings } = setup();
    press();
    for (const type of ['text/html', 'image/svg+xml', 'application/javascript', 'application/x-msdownload', 7]) {
      expect(await files.save('a', 'x', type)).toBe(false);
    }
    expect(saves).toHaveLength(0);
    expect(refused(warnings)).toHaveLength(5);
    expect(await files.save('a', 'x', 'text/plain')).toBe(true);
    expect(saves).toHaveLength(1);
  });

  it('refuses data that is no string, bytes or picture', async () => {
    const { files, press, saves } = setup();
    press();
    expect(await files.save('a', null, undefined)).toBe(false);
    expect(await files.save('a', { picture: 'picture-99' }, undefined)).toBe(false);
    expect(await files.save('a', {} as never, undefined)).toBe(false);
    expect(saves).toHaveLength(0);
  });

  it('refuses data past the bound whole: bytes, text by its UTF-8 length, and a long string unencoded', async () => {
    const { files, press, saves } = setup();
    press();
    expect(await files.save('big.bin', new Uint8Array(MAX_SAVE_BYTES + 1), undefined)).toBe(false);
    // Three bytes a character: under the bound in characters, over it in bytes.
    expect(await files.save('wide.txt', '\u20ac'.repeat(Math.floor(MAX_SAVE_BYTES / 3) + 1), undefined)).toBe(false);
    expect(await files.save('long.txt', 'a'.repeat(MAX_SAVE_BYTES + 1), undefined)).toBe(false);
    expect(saves).toHaveLength(0);
    expect(await files.save('fits.bin', new Uint8Array(MAX_SAVE_BYTES), undefined)).toBe(true);
    expect(saves[0]!.data.size).toBe(MAX_SAVE_BYTES);
  });

  it('opens no dialog for an included document, or in a headset', async () => {
    const included = setup({ root: false });
    included.press();
    expect(await included.files.save('a', 'x', undefined)).toBe(false);
    expect(await included.files.open(undefined, undefined)).toBeNull();
    expect(included.saves.length + included.opens.length).toBe(0);
    const headset = setup({ presenting: true });
    headset.press();
    expect(await headset.files.save('a', 'x', undefined)).toBe(false);
    expect(await headset.files.open(undefined, undefined)).toBeNull();
    expect(headset.saves.length + headset.opens.length).toBe(0);
    // Out of the headset the same press, unused, opens one.
    headset.state.presenting = false;
    expect(await headset.files.save('a', 'x', undefined)).toBe(true);
  });

  it('says no, and shows nothing, on a page that cannot save files', async () => {
    const { files, press, saves, warnings, answers } = setup();
    answers.canSave = false;
    press();
    expect(await files.save('a', 'x', undefined)).toBe(false);
    expect(saves).toHaveLength(0);
    expect(warnings[0]).toContain('cannot save files');
    // The press is not used up: where saving becomes possible, it still opens one.
    answers.canSave = true;
    expect(await files.save('a', 'x', undefined)).toBe(true);
  });

  it('answers false when the dialog itself fails', async () => {
    const { files, press, answers } = setup();
    answers.save = Promise.reject(new Error('no dialog'));
    press();
    expect(await files.save('a', 'x', undefined)).toBe(false);
    answers.save = true;
    press();
    expect(await files.save('a', 'x', undefined)).toBe(true);
  });
});

describe('opening a file', () => {
  it('shows no dialog and answers null when the visitor has pressed nothing', async () => {
    const { files, opens, warnings, answers } = setup();
    answers.open = picked('a.txt', 'secret');
    expect(await files.open(undefined, undefined)).toBeNull();
    expect(opens).toHaveLength(0);
    expect(refused(warnings)).toHaveLength(1);
  });

  it('after a press, answers the picked file’s name, type, size and text, and nothing else', async () => {
    const { files, press, opens, answers } = setup();
    answers.open = picked('C:\\Users\\someone\\Desktop\\Plan.CSV', 'a,b\n1,2\n');
    press();
    const file = await files.open(['text/csv', 'application/json'], undefined);
    expect(opens).toEqual([{ accept: '.csv,text/csv,.json,application/json' }]);
    expect(file).toEqual({ name: 'Plan.CSV', type: 'text/csv', size: 8, text: 'a,b\n1,2\n' });
    expect(Object.keys(file!).sort()).toEqual(['name', 'size', 'text', 'type']);
  });

  it('answers bytes for a type that is not text, and either on request', async () => {
    const { files, press, answers } = setup();
    answers.open = picked('shot.png', new Uint8Array([137, 80, 78, 71]));
    press();
    expect(await files.open('image/png', undefined)).toEqual({ name: 'shot.png', type: 'image/png', size: 4, bytes: new Uint8Array([137, 80, 78, 71]) });
    answers.open = picked('notes.txt', 'hi');
    press();
    expect(await files.open('text/plain', 'bytes')).toEqual({ name: 'notes.txt', type: 'text/plain', size: 2, bytes: new Uint8Array([104, 105]) });
    answers.open = picked('orbit.oem', 'CCSDS_OEM_VERS = 2.0');
    press();
    expect(await files.open('application/octet-stream', 'text')).toEqual({ name: 'orbit.oem', type: 'application/octet-stream', size: 20, text: 'CCSDS_OEM_VERS = 2.0' });
  });

  it('answers null when the visitor picks nothing', async () => {
    const { files, press, opens } = setup();
    press();
    expect(await files.open(undefined, undefined)).toBeNull();
    expect(opens).toHaveLength(1);
  });

  it('does not answer a picked file of none of the asked types', async () => {
    const { files, press, answers, warnings } = setup();
    answers.open = picked('keys.kdbx', 'x');
    press();
    expect(await files.open(['text/csv'], undefined)).toBeNull();
    expect(refused(warnings)).toHaveLength(1);
  });

  it('drops a type outside the list with a warning, and refuses when none is left', async () => {
    const a = setup();
    a.answers.open = picked('a.csv', 'x');
    a.press();
    expect((await a.files.open(['text/html', 'text/csv'], undefined))?.type).toBe('text/csv');
    expect(a.warnings.some((w) => w.includes("'text/html'"))).toBe(true);
    const b = setup();
    b.press();
    expect(await b.files.open(['text/html', 'application/x-sh'], undefined)).toBeNull();
    expect(b.opens).toHaveLength(0);
    // Refused for its arguments: the press is still good.
    expect(await b.files.open('nonsense', 'neither')).toBeNull();
    b.answers.open = picked('a.txt', 'x');
    expect((await b.files.open('text/plain', undefined))?.name).toBe('a.txt');
  });

  it('refuses a file past the bound without reading it, and one that reads longer than it said', async () => {
    const { files, press, answers } = setup();
    let read = 0;
    answers.open = {
      name: 'huge.bin',
      size: MAX_OPEN_BYTES + 1,
      bytes: async () => {
        read++;
        return new Uint8Array(1);
      },
    };
    press();
    expect(await files.open('application/octet-stream', undefined)).toBeNull();
    expect(read).toBe(0);
    answers.open = picked('grew.bin', new Uint8Array(MAX_OPEN_BYTES + 1), 10);
    press();
    expect(await files.open('application/octet-stream', undefined)).toBeNull();
    answers.open = picked('fits.bin', new Uint8Array(MAX_OPEN_BYTES));
    press();
    expect((await files.open('application/octet-stream', undefined))?.size).toBe(MAX_OPEN_BYTES);
  });

  it('refuses a second argument that is neither text nor bytes', async () => {
    const { files, press, opens } = setup();
    press();
    expect(await files.open('text/plain', 'handle')).toBeNull();
    expect(opens).toHaveLength(0);
  });
});

describe('a world’s pictures', () => {
  const blob = (type = 'image/png', size = 4): Blob => new Blob([new Uint8Array(size)], { type });

  it('keeps a picture under an id, and saves it as the image it is whatever type is asked', async () => {
    const { files, press, saves } = setup();
    const done = files.beginCapture()!;
    const info = files.keepPicture(blob('image/jpeg'), 640, 360)!;
    done();
    expect(info).toEqual({ id: 'picture-1', width: 640, height: 360, type: 'image/jpeg' });
    press();
    expect(await files.save('view.exe', { picture: info.id }, 'text/plain')).toBe(true);
    expect(saves[0]!.name).toBe('view.exe.jpg');
    expect(saves[0]!.type).toBe('image/jpeg');
    expect(saves[0]!.data.size).toBe(4);
  });

  it('needs a press to save a picture, as any file does', async () => {
    const { files, saves } = setup();
    const info = files.keepPicture(blob(), 64, 64)!;
    expect(await files.save('p', { picture: info.id }, undefined)).toBe(false);
    expect(saves).toHaveLength(0);
  });

  /** A picture taken over `ms` milliseconds, as a camera's capture is: begun, then kept, then done. */
  const take = (files: ReturnType<typeof setup>['files'], t: { now: number }, ms: number) => {
    const done = files.beginCapture()!;
    t.now += ms;
    const info = files.keepPicture(blob(), 64, 64)!;
    done();
    return info;
  };

  it('may be saved under the press its capture followed, though drawing it took longer than five seconds', async () => {
    const { files, press, saves, t } = setup();
    press();
    const info = take(files, t, 8000);
    expect(await files.save('p', { picture: info.id }, undefined)).toBe(true);
    expect(saves).toHaveLength(1);
  });

  it('carries the press to that picture only: other calls after it still need a press of their own', async () => {
    const { files, press, saves, t } = setup();
    press();
    const info = take(files, t, 8000);
    expect(await files.save('a.txt', 'x', undefined)).toBe(false);
    expect(await files.open(['text/plain'], undefined)).toBeNull();
    expect(await files.save('p', { picture: info.id }, undefined)).toBe(true);
    expect(saves.map((s) => s.name)).toEqual(['p.png']);
  });

  it('still opens one dialog for one press: a press already used, or used by the picture, opens no second', async () => {
    const first = setup();
    first.press();
    const done = first.files.beginCapture()!;
    expect(await first.files.save('a.txt', 'x', undefined)).toBe(true);
    first.t.now += 8000;
    const info = first.files.keepPicture(blob(), 64, 64)!;
    done();
    expect(await first.files.save('p', { picture: info.id }, undefined)).toBe(false);
    const second = setup();
    second.press();
    const shot = take(second.files, second.t, 8000);
    expect(await second.files.save('p', { picture: shot.id }, undefined)).toBe(true);
    expect(await second.files.save('q', { picture: shot.id }, undefined)).toBe(false);
    expect(second.saves).toHaveLength(1);
  });

  it('carries no press for a capture with none, or one already more than five seconds old', async () => {
    const none = setup();
    const info = take(none.files, none.t, 100);
    expect(await none.files.save('p', { picture: info.id }, undefined)).toBe(false);
    const stale = setup();
    stale.press();
    stale.t.now += 5001;
    const late = take(stale.files, stale.t, 100);
    expect(await stale.files.save('p', { picture: late.id }, undefined)).toBe(false);
    expect([...none.saves, ...stale.saves]).toHaveLength(0);
  });

  it('carries the press for thirty seconds from the press, and no longer', async () => {
    const inTime = setup();
    inTime.press();
    const a = take(inTime.files, inTime.t, 30_000);
    expect(await inTime.files.save('p', { picture: a.id }, undefined)).toBe(true);
    const late = setup();
    late.press();
    const b = take(late.files, late.t, 30_001);
    expect(await late.files.save('p', { picture: b.id }, undefined)).toBe(false);
    expect(refused(late.warnings).join(' ')).toContain('too long ago');
  });

  it('counts the carried press as spent once a newer press has opened a dialog', async () => {
    const { files, press, saves, t } = setup();
    press();
    const done = files.beginCapture()!;
    t.now += 1000;
    press();
    expect(await files.save('a.txt', 'x', undefined)).toBe(true);
    t.now += 7000;
    const info = files.keepPicture(blob(), 64, 64)!;
    done();
    expect(await files.save('p', { picture: info.id }, undefined)).toBe(false);
    expect(saves).toHaveLength(1);
  });

  it('holds at most four, takes one at a time, and has room again after a release', () => {
    const { files } = setup();
    expect(MAX_PICTURES).toBe(4);
    const first = files.beginCapture();
    expect(first).not.toBeNull();
    expect(files.beginCapture()).toBeNull();
    first!();
    const ids = [1, 2, 3, 4].map(() => files.keepPicture(blob(), 64, 64)!.id);
    expect(files.keepPicture(blob(), 64, 64)).toBeNull();
    expect(files.beginCapture()).toBeNull();
    expect(files.releasePicture(ids[0]!)).toBe(true);
    expect(files.releasePicture(ids[0]!)).toBe(false);
    expect(files.beginCapture()).not.toBeNull();
  });

  it('cannot save a released picture, or one whose image is of no type in the list', async () => {
    const { files, press, saves } = setup();
    const a = files.keepPicture(blob(), 64, 64)!;
    files.releasePicture(a.id);
    const b = files.keepPicture(blob('image/svg+xml'), 64, 64)!;
    press();
    expect(await files.save('a', { picture: a.id }, undefined)).toBe(false);
    expect(await files.save('b', { picture: b.id }, undefined)).toBe(false);
    expect(saves).toHaveLength(0);
  });
});

describe('what a hostile world gets', () => {
  it('reports refusals with their diagnostic, and stops after eight so a loop cannot flood the log', async () => {
    const { files, warnings, saves } = setup();
    for (let i = 0; i < 500; i++) await files.save('a', 'x', undefined);
    expect(saves).toHaveLength(0);
    expect(REFUSALS_REPORTED).toBe(8);
    expect(warnings).toHaveLength(REFUSALS_REPORTED + 1);
    expect(refused(warnings)).toHaveLength(REFUSALS_REPORTED + 1);
    expect(warnings[REFUSALS_REPORTED]).toContain('not reported');
  });

  it('states its limits', () => {
    expect(setup().files.limits()).toEqual({ saveBytes: MAX_SAVE_BYTES, openBytes: MAX_OPEN_BYTES, nameLength: 100 });
  });

  it('gives everything up when the world goes: no dialog, no picture, and the dialogs taken down', async () => {
    const { files, press, saves, answers, disposedDialogs } = setup();
    const info = files.keepPicture(new Blob(['x'], { type: 'image/png' }), 64, 64)!;
    files.dispose();
    expect(disposedDialogs()).toBe(1);
    press();
    answers.open = picked('a.txt', 'x');
    expect(await files.save('a', 'x', undefined)).toBe(false);
    expect(await files.save('a', { picture: info.id }, undefined)).toBe(false);
    expect(await files.open(undefined, undefined)).toBeNull();
    expect(files.beginCapture()).toBeNull();
    expect(files.keepPicture(new Blob(['x']), 1, 1)).toBeNull();
    expect(saves).toHaveLength(0);
  });
});
