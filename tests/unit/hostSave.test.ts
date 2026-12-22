// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * Saving from a frame with no rights: the file is handed to the page around
 * the frame, on the port that page gave it, and that page asks the visitor.
 *
 *  - the bytes go as a buffer, handed over and not copied, never as an
 *    address;
 *  - the answer is true only when the page says the visitor saved; a
 *    decline, a page that never puts its card up, and a world that ends
 *    first are all false, and nothing ever rejects;
 *  - a world that ends takes its file back;
 *  - everything the frame checks before a dialog still runs first, and a
 *    call it refuses hands nothing up;
 *  - opening a file is still the browser's own chooser, in the frame.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileDialogs, SaveRequest } from '../../src/files/browserDialogs';
import { HOST_CARD_WAIT_MS, hostSaveDialogs, type HostSavePort } from '../../src/files/hostSave';
import type { Press } from '../../src/files/fileGate';
import { createWorldFiles } from '../../src/files/worldFilesChunk';

function fakePort() {
  const posted: Array<{ message: Record<string, unknown>; transfer: unknown[] }> = [];
  const listeners = new Set<(e: { data: unknown }) => void>();
  const port: HostSavePort = {
    postMessage: (message, transfer) => void posted.push({ message: message as Record<string, unknown>, transfer: [...(transfer ?? [])] }),
    addEventListener: (_type, listener) => void listeners.add(listener),
    removeEventListener: (_type, listener) => void listeners.delete(listener),
  };
  const say = (data: unknown): void => {
    for (const l of [...listeners]) l({ data });
  };
  return { port, posted, say, listeners };
}

const browser = (): FileDialogs & { opened: Array<{ accept: string }>; saved: SaveRequest[]; disposed: number } => {
  const d = {
    opened: [] as Array<{ accept: string }>,
    saved: [] as SaveRequest[],
    disposed: 0,
    canSave: () => false,
    save: async (r: SaveRequest) => (d.saved.push(r), true),
    open: async (r: { accept: string }) => (d.opened.push(r), null),
    dispose: () => void (d.disposed += 1),
  };
  return d;
};

const request = (over: Partial<SaveRequest> = {}): SaveRequest => ({
  name: 'telemetry.csv',
  type: 'text/csv',
  extensions: ['.csv'],
  label: 'Comma-separated values',
  data: new Blob(['a,b\n'], { type: 'text/csv' }),
  ...over,
});

/** Lets the blob be read and the message go. */
const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a file handed to the page around the frame', () => {
  it('can save, though the frame itself cannot', () => {
    const { port } = fakePort();
    expect(hostSaveDialogs(port, browser()).canSave!()).toBe(true);
  });

  it('goes on the port as its name, its type and its bytes in a buffer handed over, and never to the frame’s own dialogs', async () => {
    const { port, posted } = fakePort();
    const own = browser();
    const dialogs = hostSaveDialogs(port, own);
    void dialogs.save(request());
    await settle();
    expect(posted).toHaveLength(1);
    const { message, transfer } = posted[0]!;
    expect(Object.keys(message).sort()).toEqual(['bytes', 'id', 'mime', 'name', 'type']);
    expect(message).toMatchObject({ type: 'file', name: 'telemetry.csv', mime: 'text/csv' });
    expect(Number.isSafeInteger(message.id)).toBe(true);
    expect(Object.prototype.toString.call(message.bytes)).toBe('[object ArrayBuffer]');
    expect(new TextDecoder().decode(new Uint8Array(message.bytes as ArrayBuffer))).toBe('a,b\n');
    expect(transfer).toEqual([message.bytes]);
    expect(own.saved).toEqual([]);
  });

  it('lets go of the pointer, so the visitor can reach the card', async () => {
    const { port } = fakePort();
    const exit = vi.fn();
    const doc = { exitPointerLock: exit } as unknown as Document;
    void hostSaveDialogs(port, browser(), doc).save(request());
    await settle();
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('answers true only when the page says the visitor saved that file', async () => {
    const { port, posted, say, listeners } = fakePort();
    const dialogs = hostSaveDialogs(port, browser());
    let answer: boolean | undefined;
    void dialogs.save(request()).then((a) => (answer = a));
    await settle();
    const id = posted[0]!.message.id as number;
    say({ type: 'file', id, card: true });
    // Not this file, not an answer, not from the page's vocabulary.
    say({ type: 'file', id: id + 1, saved: true });
    say({ type: 'file', id, saved: 'yes' });
    say({ type: 'pass', pass: 'x' });
    say(null);
    await settle();
    expect(answer).toBeUndefined();
    say({ type: 'file', id, saved: true });
    await settle();
    expect(answer).toBe(true);
    expect(listeners.size).toBe(0);
  });

  it('answers false when the visitor declined', async () => {
    const { port, posted, say } = fakePort();
    let answer: boolean | undefined;
    void hostSaveDialogs(port, browser()).save(request()).then((a) => (answer = a));
    await settle();
    say({ type: 'file', id: posted[0]!.message.id, card: true });
    say({ type: 'file', id: posted[0]!.message.id, saved: false });
    await settle();
    expect(answer).toBe(false);
  });

  it('waits as long as the visitor takes once the card is up', async () => {
    const { port, posted, say } = fakePort();
    let answer: boolean | undefined;
    void hostSaveDialogs(port, browser()).save(request()).then((a) => (answer = a));
    await settle();
    say({ type: 'file', id: posted[0]!.message.id, card: true });
    await vi.advanceTimersByTimeAsync(HOST_CARD_WAIT_MS * 20);
    expect(answer).toBeUndefined();
    expect(posted).toHaveLength(1);
  });

  it('answers false, and takes the file back, when the page never puts a card up', async () => {
    const { port, posted, listeners } = fakePort();
    let answer: boolean | undefined;
    void hostSaveDialogs(port, browser()).save(request()).then((a) => (answer = a));
    await settle();
    await vi.advanceTimersByTimeAsync(HOST_CARD_WAIT_MS - 1);
    expect(answer).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(answer).toBe(false);
    expect(posted[1]!.message).toEqual({ type: 'file', id: posted[0]!.message.id });
    expect(listeners.size).toBe(0);
  });

  it('answers false, takes the file back and ends the frame’s own dialogs when the world ends', async () => {
    const { port, posted, say } = fakePort();
    const own = browser();
    const dialogs = hostSaveDialogs(port, own);
    let answer: boolean | undefined;
    void dialogs.save(request()).then((a) => (answer = a));
    await settle();
    const id = posted[0]!.message.id;
    say({ type: 'file', id, card: true });
    dialogs.dispose();
    await settle();
    expect(answer).toBe(false);
    expect(posted[1]!.message).toEqual({ type: 'file', id });
    expect(own.disposed).toBe(1);
    // A late word from the page changes nothing, and a save asked after the end hands nothing up.
    say({ type: 'file', id, saved: true });
    expect(await dialogs.save(request())).toBe(false);
    expect(posted).toHaveLength(2);
  });

  it('answers false, never rejects, when the port or the bytes fail', async () => {
    const { port } = fakePort();
    port.postMessage = () => {
      throw new Error('closed');
    };
    await expect(hostSaveDialogs(port, browser()).save(request())).resolves.toBe(false);
    const unreadable = { size: 4, type: 'text/csv', arrayBuffer: () => Promise.reject(new Error('gone')) } as unknown as Blob;
    await expect(hostSaveDialogs(fakePort().port, browser()).save(request({ data: unreadable }))).resolves.toBe(false);
  });

  it('gives each file its own number', async () => {
    const { port, posted } = fakePort();
    const dialogs = hostSaveDialogs(port, browser());
    void dialogs.save(request());
    void dialogs.save(request());
    await settle();
    expect(posted[0]!.message.id).not.toBe(posted[1]!.message.id);
  });

  it('opens a file with the browser’s own chooser, in the frame', async () => {
    const { port, posted } = fakePort();
    const own = browser();
    expect(await hostSaveDialogs(port, own).open({ accept: '.csv' })).toBeNull();
    expect(own.opened).toEqual([{ accept: '.csv' }]);
    expect(posted).toEqual([]);
  });
});

describe('the frame’s own checks run before anything is handed up', () => {
  function world() {
    const t = { now: 5_000_000 };
    const state: { press: Press | null } = { press: null };
    const warnings: string[] = [];
    const { port, posted, say } = fakePort();
    const files = createWorldFiles({ press: () => state.press, root: true, presenting: () => false, warn: (m) => warnings.push(m), now: () => t.now, host: port });
    let n = 0;
    const press = (): void => void (state.press = { id: ++n, at: t.now });
    return { t, files, press, posted, say, warnings };
  }

  it('hands a pressed-for save to the page, under a name made safe, and answers what the page answers', async () => {
    const { files, press, posted, say } = world();
    press();
    let answer: boolean | undefined;
    void files.save('../../secret/run 1', 'a,b\n', 'text/csv').then((a) => (answer = a));
    await settle();
    expect(posted).toHaveLength(1);
    expect(posted[0]!.message).toMatchObject({ type: 'file', name: 'run 1.csv', mime: 'text/csv' });
    say({ type: 'file', id: posted[0]!.message.id, card: true });
    say({ type: 'file', id: posted[0]!.message.id, saved: true });
    await settle();
    expect(answer).toBe(true);
  });

  it('hands nothing up without a press, for a type outside the list, for data past the bound, or twice for one press', async () => {
    const { files, press, posted, warnings } = world();
    expect(await files.save('a.csv', 'x', 'text/csv')).toBe(false);
    press();
    expect(await files.save('a.html', '<p>', 'text/html')).toBe(false);
    expect(await files.save('a.bin', new Uint8Array(32 * 1024 * 1024 + 1), null)).toBe(false);
    expect(posted).toEqual([]);
    void files.save('a.csv', 'x', 'text/csv');
    await settle();
    expect(posted).toHaveLength(1);
    expect(await files.save('b.csv', 'y', 'text/csv')).toBe(false);
    expect(posted).toHaveLength(1);
    expect(warnings.some((w) => w.includes('cannot save files'))).toBe(false);
  });

  it('hands up a picture the world holds as its bytes and its type', async () => {
    const { files, press, posted } = world();
    const kept = files.keepPicture(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }), 2, 2)!;
    press();
    void files.save('view', { picture: kept.id }, null);
    await settle();
    expect(posted[0]!.message).toMatchObject({ type: 'file', name: 'view.png', mime: 'image/png' });
    expect([...new Uint8Array(posted[0]!.message.bytes as ArrayBuffer)]).toEqual([137, 80, 78, 71]);
  });

  it('takes its file back when the world ends with the page’s card up', async () => {
    const { files, press, posted, say } = world();
    press();
    let answer: boolean | undefined;
    void files.save('a.csv', 'x', 'text/csv').then((a) => (answer = a));
    await settle();
    say({ type: 'file', id: posted[0]!.message.id, card: true });
    files.dispose();
    await settle();
    expect(answer).toBe(false);
    expect(posted[1]!.message).toEqual({ type: 'file', id: posted[0]!.message.id });
  });
});

describe('why a save handed up answered false, said in the frame', () => {
  /** The frame's file code under a host, with each reason it gave for a false answer. */
  function world() {
    const t = { now: 5_000_000 };
    const state: { press: Press | null } = { press: null };
    const said: string[] = [];
    const warned: string[] = [];
    const { port, posted, say } = fakePort();
    const files = createWorldFiles({
      press: () => state.press,
      root: true,
      presenting: () => false,
      warn: (m) => void warned.push(m),
      unsaved: (why) => void said.push(why),
      now: () => t.now,
      host: port,
    });
    let n = 0;
    const press = (): void => void (state.press = { id: ++n, at: t.now });
    return { files, press, posted, say, said, warned };
  }

  it('says the page refused it, when the page answers no before any card, in the console too', async () => {
    const { files, press, posted, say, said, warned } = world();
    press();
    const answer = files.save('a.csv', 'x', 'text/csv');
    await settle();
    say({ type: 'file', id: posted[0]!.message.id, saved: false });
    expect(await answer).toBe(false);
    expect(said).toEqual(['the page around this world refused to offer it']);
    expect(warned).toEqual(['[webverse] veml:9:file-not-saved: File.Save answered false: the page around this world refused to offer it']);
  });

  it('says the visitor declined, when the page’s card was answered no', async () => {
    const { files, press, posted, say, said } = world();
    press();
    const answer = files.save('a.csv', 'x', 'text/csv');
    await settle();
    say({ type: 'file', id: posted[0]!.message.id, card: true });
    say({ type: 'file', id: posted[0]!.message.id, saved: false });
    expect(await answer).toBe(false);
    expect(said).toEqual(['the visitor declined the card on the page around this world']);
  });

  it('says nothing when the visitor saved', async () => {
    const { files, press, posted, say, said } = world();
    press();
    const answer = files.save('a.csv', 'x', 'text/csv');
    await settle();
    say({ type: 'file', id: posted[0]!.message.id, card: true });
    say({ type: 'file', id: posted[0]!.message.id, saved: true });
    expect(await answer).toBe(true);
    expect(said).toEqual([]);
  });

  it('says the page did not answer, when no card came in time', async () => {
    const { files, press, said } = world();
    press();
    const answer = files.save('a.csv', 'x', 'text/csv');
    await settle();
    await vi.advanceTimersByTimeAsync(HOST_CARD_WAIT_MS);
    expect(await answer).toBe(false);
    expect(said).toEqual(['the page around this world did not answer']);
  });

  it('says the world ended, when it ends with the card up', async () => {
    const { files, press, posted, say, said } = world();
    press();
    const answer = files.save('a.csv', 'x', 'text/csv');
    await settle();
    say({ type: 'file', id: posted[0]!.message.id, card: true });
    files.dispose();
    expect(await answer).toBe(false);
    expect(said).toEqual(['the world ended before the visitor answered']);
  });

  it('says the file could not be handed over, when the port throws', async () => {
    const { port } = fakePort();
    const said: string[] = [];
    const dialogs = hostSaveDialogs(
      { ...port, postMessage: () => { throw new Error('DataCloneError'); } },
      browser(),
      { exitPointerLock: () => undefined },
      (why) => void said.push(why),
    );
    expect(await dialogs.save(request())).toBe(false);
    expect(said).toEqual(['it could not be handed to the page around this world (DataCloneError)']);
  });

  it('says a dialog that threw failed', async () => {
    const said: string[] = [];
    const files = createWorldFiles({
      press: () => ({ id: 1, at: 5_000_000 }),
      root: true,
      presenting: () => false,
      warn: () => undefined,
      unsaved: (why) => void said.push(why),
      now: () => 5_000_000,
      dialogs: { save: async () => { throw new Error('no dialog here'); }, open: async () => null, dispose: () => undefined },
    });
    expect(await files.save('a.csv', 'x', 'text/csv')).toBe(false);
    expect(said).toEqual(['the dialog failed (no dialog here)']);
  });
});
