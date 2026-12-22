// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Blender's windows on the host kept for a visitor's files: the one that
 * takes the file and converts it, and the one that gives the world back.
 * Each is opened by the page around the frames, takes or gives exactly one
 * thing, and trusts nothing about who opened it.
 */
import { describe, expect, it } from 'vitest';
import {
  BLEND_PARAM,
  BLEND_PROGRESS,
  HANDBACK_FOR_MS,
  MAX_NOTE_ERRORS,
  MAX_NOTE_LINE,
  STOPPED_AFTER_MS,
  blendWindowMode,
  blendWindowUrl,
  handbackAnswer,
  handbackNote,
  readHandbackNote,
  type BlendProgress,
} from '../../src/import/blendHandback';
import { WRITE_GIVE_UP_MS, aliveUrl, awaitBlendFile, handBackWorld, keepProgress, watchForTrouble, watchdogSource, type BlendStore } from '../../src/import/blendWindow';
import { importHandoff, importModels, importSignal, readImportHandoff, readImportSignal } from '../../src/import/importHandoff';
import { isIsolationRequest } from '../../src/import/isolation';
import { stashOpenedWorld, stashPendingImport, takePendingImport } from '../../src/import/pendingImport';

const SCOPE = 'https://import.frames.example/';
const OUTER = 'https://outer.example';
const NOTE = `${SCOPE}__import/pending/handback.json`;
const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
/** A note as the converting window writes it: who the world is for, when, and the stage, said at that same moment. */
const noteOf = (origin: string, at: number, stage: BlendProgress = 'ready'): string => handbackNote({ origin, at, stage, beat: at });

function fakeStore(): BlendStore & { kept: Map<string, Uint8Array>; cleared: number } {
  const kept = new Map<string, Uint8Array>();
  const made = {
    kept,
    cleared: 0,
    put: async (url: string, body: Uint8Array) => void kept.set(url, body),
    get: async (url: string) => kept.get(url) ?? null,
    delete: async (url: string) => void kept.delete(url),
    clear: async () => {
      made.cleared += 1;
      kept.clear();
    },
  };
  return made;
}

type Listener = (event: { source: unknown; origin: string; data: unknown }) => void;
function fakeWindow(opener: unknown) {
  const listeners = new Set<Listener>();
  return {
    opener,
    addEventListener: (_: 'message', fn: Listener) => void listeners.add(fn),
    removeEventListener: (_: 'message', fn: Listener) => void listeners.delete(fn),
    hear: (data: unknown, source: unknown, origin = OUTER) => [...listeners].forEach((fn) => fn({ source, origin, data })),
    listening: () => listeners.size,
  };
}
function fakeOpener() {
  const got: Array<{ message: unknown; target: string }> = [];
  return { got, postMessage: (message: unknown, target: string) => void got.push({ message, target }) };
}
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 5));

describe("the addresses of Blender's two windows", () => {
  it('are the page kept for files, with one word saying which window this is', () => {
    const convert = blendWindowUrl('https://import.frames.example/client/import.html', 'convert');
    expect(convert).toBe(`https://import.frames.example/client/import.html?${BLEND_PARAM}=convert`);
    expect(blendWindowMode(convert)).toBe('convert');
    expect(blendWindowMode(blendWindowUrl('https://import.frames.example/import.html', 'take'))).toBe('take');
    // The window opens plain, so that the page that opened it can still hand it the file.
    expect(isIsolationRequest(convert)).toBe(false);
  });

  it('carry nothing else of the address they are made from, and any other word is no window', () => {
    expect(blendWindowUrl('https://import.frames.example/import.html?world=x#y', 'take')).toBe(`https://import.frames.example/import.html?${BLEND_PARAM}=take`);
    for (const href of ['https://import.frames.example/import.html', `https://import.frames.example/import.html?${BLEND_PARAM}=1`, 'not an address']) {
      expect(blendWindowMode(href), href).toBeNull();
    }
  });
});

describe('the two words a window says to the page that opened it', () => {
  it('are five: waiting for the file, and four answers to being asked for the world; anything else is no word', () => {
    for (const word of ['waiting', 'empty', 'converting', 'failed', 'stopped'] as const) expect(readImportSignal(importSignal(word))).toBe(word);
    // A word and nothing else: no reason, no name, no text of the window's own rides with it.
    expect(Object.keys(importSignal('failed')).sort()).toEqual(['blend', 'worldImport']);
    for (const data of [null, 'waiting', { blend: 'waiting' }, { worldImport: 1, blend: 'converted' }, { worldImport: 2, blend: 'empty' }, [importSignal('empty')]]) {
      expect(readImportSignal(data), JSON.stringify(data)).toBeNull();
    }
    expect(readImportSignal(new Proxy({}, { get: () => { throw new Error('no'); } }))).toBeNull();
  });

  it('a word is not a world, and a world is not a word', () => {
    expect(readImportHandoff(importSignal('empty'))).toBeNull();
    expect(readImportSignal(importHandoff('Loft', [{ path: 'index.veml', bytes: bytes('<veml/>') }]))).toBeNull();
  });
});

describe('the note of who the world is for, and how far the work has got', () => {
  it('reads back the site that gave the file, when, the stage and when the window last said so, and nothing else', () => {
    expect(readHandbackNote(noteOf(OUTER, 1000), 2000)).toEqual({ origin: OUTER, at: 1000, stage: 'ready', beat: 1000 });
    expect(readHandbackNote(JSON.stringify({ origin: OUTER, at: 1000, stage: 'converting', beat: 1500, extra: 'x' }), 2000)).toEqual({ origin: OUTER, at: 1000, stage: 'converting', beat: 1500 });
    expect(readHandbackNote(handbackNote({ origin: OUTER, at: 1000, stage: 'loading', beat: 1200, percent: 40 }), 2000)).toEqual({ origin: OUTER, at: 1000, stage: 'loading', beat: 1200, percent: 40 });
    expect(readHandbackNote(handbackNote({ origin: OUTER, at: 1000, stage: 'failed', beat: 1200, why: 'Blender could not be loaded' }), 2000)?.why).toBe('Blender could not be loaded');
  });

  it('every stage of the work has a word, in the order it happens', () => {
    // Blender done and the world being put in the store are steps of their own: the window that stopped between
    // them and `ready` says where.
    expect(BLEND_PROGRESS).toEqual(['waiting', 'kept', 'isolated', 'loading', 'starting', 'converting', 'converted', 'staging', 'ready', 'failed']);
    for (const stage of BLEND_PROGRESS) expect(readHandbackNote(noteOf(OUTER, 1000, stage), 2000)?.stage, stage).toBe(stage);
    expect(readHandbackNote(JSON.stringify({ origin: OUTER, at: 1000, stage: 'done', beat: 1000 }), 2000)).toBeNull();
    expect(readHandbackNote(JSON.stringify({ origin: OUTER, at: 1000 }), 2000)).toBeNull();
  });

  it('a window still waiting for its file has nobody to name yet, and only then', () => {
    expect(readHandbackNote(handbackNote({ origin: null, at: 1000, stage: 'waiting', beat: 1000 }), 2000)).toEqual({ origin: null, at: 1000, stage: 'waiting', beat: 1000 });
    for (const stage of ['kept', 'converting', 'ready', 'failed'] as const) {
      expect(readHandbackNote(JSON.stringify({ origin: null, at: 1000, stage, beat: 1000 }), 2000), stage).toBeNull();
    }
  });

  it('is no note when a finished world is too old, when it is from the future, or names no site a window could be on', () => {
    expect(readHandbackNote(noteOf(OUTER, 0), HANDBACK_FOR_MS + 1)).toBeNull();
    expect(readHandbackNote(noteOf(OUTER, 5000), 1000)).toBeNull();
    for (const origin of ['null', '*', 'https://outer.example/', 'https://outer.example/path', 'javascript:alert(1)', 'file://', '']) {
      expect(readHandbackNote(JSON.stringify({ origin, at: 1000, stage: 'ready', beat: 1000 }), 2000), origin).toBeNull();
    }
    for (const text of [null, '', 'not json', '[]', JSON.stringify({ origin: OUTER, stage: 'ready', beat: 1 }), JSON.stringify({ origin: OUTER, at: '1000', stage: 'ready', beat: 1 })]) {
      expect(readHandbackNote(text, 2000), String(text)).toBeNull();
    }
  });

  it('what it says of how far, and why it failed, is a number and one short line', () => {
    expect(readHandbackNote(JSON.stringify({ origin: OUTER, at: 1, stage: 'loading', beat: 1, percent: 'lots' }), 2)).toEqual({ origin: OUTER, at: 1, stage: 'loading', beat: 1 });
    expect(readHandbackNote(JSON.stringify({ origin: OUTER, at: 1, stage: 'loading', beat: 1, percent: 140 }), 2)?.percent).toBe(100);
    expect(readHandbackNote(handbackNote({ origin: OUTER, at: 1, stage: 'failed', beat: 1, why: `line one\nline two ${'x'.repeat(500)}` }), 2)?.why).toHaveLength(300);
    expect(readHandbackNote(handbackNote({ origin: OUTER, at: 1, stage: 'failed', beat: 1, why: 'a\nb' }), 2)?.why).toBe('a b');
  });

  it("says Blender's last line, how many it has said, and a handful of errors, each one short line", () => {
    const note = handbackNote({ origin: OUTER, at: 1, stage: 'converting', beat: 1, last: `Baking\n${'y'.repeat(400)}`, lines: 12, errors: ['a\nb', 'c'.repeat(400)] });
    const read = readHandbackNote(note, 2)!;
    expect(read.last).toMatch(/^Baking y+$/);
    expect(read.last!.length).toBeLessThanOrEqual(MAX_NOTE_LINE);
    expect(read.lines).toBe(12);
    expect(read.errors).toEqual(['a b', 'c'.repeat(MAX_NOTE_LINE)]);
  });

  it('read as a stranger\'s: errors are strings, no more than a handful; a count is a whole number', () => {
    const read = readHandbackNote(JSON.stringify({ origin: OUTER, at: 1, stage: 'converting', beat: 1, errors: ['one', 2, null, 'two', 'three', 'four', 'five', 'six', 'seven'], lines: -3, last: 7 }), 2)!;
    expect(read.errors).toEqual(['one', 'two', 'three', 'four', 'five']);
    expect(read.errors!.length).toBe(MAX_NOTE_ERRORS);
    expect(read.lines).toBeUndefined();
    expect(read.last).toBeUndefined();
    expect(readHandbackNote(JSON.stringify({ origin: OUTER, at: 1, stage: 'converting', beat: 1, errors: 'boom' }), 2)?.errors).toBeUndefined();
  });
});

describe('what the note answers when the visitor asks for the world', () => {
  const at = (stage: (typeof BLEND_PROGRESS)[number], beat: number) => readHandbackNote(handbackNote({ origin: stage === 'waiting' ? null : OUTER, at: 1000, stage, beat }), beat);

  it('ready when the world is there, failed when the window said it failed, whenever it is asked', () => {
    expect(handbackAnswer(at('ready', 1000), 1000 + 10 * STOPPED_AFTER_MS)).toBe('ready');
    expect(handbackAnswer(at('failed', 1000), 1000 + 10 * STOPPED_AFTER_MS)).toBe('failed');
  });

  it('still converting while the window has said so lately, at any stage before the end', () => {
    for (const stage of ['waiting', 'kept', 'isolated', 'loading', 'starting', 'converting', 'converted', 'staging'] as const) {
      expect(handbackAnswer(at(stage, 1000), 1000 + STOPPED_AFTER_MS), stage).toBe('converting');
    }
  });

  it('stopped when the window has said nothing for a while: it was closed, or it is stuck', () => {
    for (const stage of ['waiting', 'kept', 'isolated', 'loading', 'starting', 'converting'] as const) {
      expect(handbackAnswer(at(stage, 1000), 1001 + STOPPED_AFTER_MS), stage).toBe('stopped');
    }
    expect(STOPPED_AFTER_MS).toBeGreaterThanOrEqual(60_000);
  });

  it('empty when there is no note', () => {
    expect(handbackAnswer(null, 1000)).toBe('empty');
  });
});

describe('the window that takes the file', () => {
  const blend = importModels([{ name: 'room.blend', bytes: bytes('BLENDER') }, { name: 'wood.png', bytes: bytes('png') }]);

  it('says it is waiting, to the page that opened it and to nobody else', () => {
    const opener = fakeOpener();
    const win = fakeWindow(opener);
    awaitBlendFile(win, async () => ({ store: fakeStore(), scopeUrl: SCOPE }), () => 1000, () => undefined);
    expect(opener.got.map((g) => readImportSignal(g.message))).toEqual(['waiting']);
  });

  it('keeps the file it is handed, with the site that handed it, and says it is kept', async () => {
    const opener = fakeOpener();
    const win = fakeWindow(opener);
    const store = fakeStore();
    const outcomes: string[] = [];
    awaitBlendFile(win, async () => ({ store, scopeUrl: SCOPE }), () => 1000, (o) => void outcomes.push(o));
    win.hear(blend, opener);
    await settle();
    expect(outcomes).toEqual(['kept']);
    const noteAt = [...store.kept.keys()].find((url) => url.endsWith('handback.json'))!;
    expect(readHandbackNote(new TextDecoder().decode(store.kept.get(noteAt)!), 1000)).toEqual({ origin: OUTER, at: 1000, stage: 'kept', beat: 1000 });
    const pending = await takePendingImport(store, SCOPE);
    expect(pending?.model.name).toBe('room.blend');
    expect([...pending!.sidecars.keys()]).toEqual(['wood.png']);
  });

  it('forgets whatever an earlier file left before it keeps this one', async () => {
    const opener = fakeOpener();
    const win = fakeWindow(opener);
    const store = fakeStore();
    await store.put(`${SCOPE}__import/old/index.veml`, bytes('<veml/>'), 'application/xml');
    awaitBlendFile(win, async () => ({ store, scopeUrl: SCOPE }), () => 1000, () => undefined);
    win.hear(blend, opener);
    await settle();
    expect(store.kept.has(`${SCOPE}__import/old/index.veml`)).toBe(false);
  });

  it('takes a file from the page that opened it only: any other window is not heard', async () => {
    const opener = fakeOpener();
    const win = fakeWindow(opener);
    const store = fakeStore();
    const outcomes: string[] = [];
    awaitBlendFile(win, async () => ({ store, scopeUrl: SCOPE }), () => 1000, (o) => void outcomes.push(o));
    win.hear(blend, fakeOpener());
    win.hear(blend, null);
    win.hear(blend, win);
    await settle();
    expect(outcomes).toEqual([]);
    expect(store.kept.size).toBe(0);
  });

  it('takes one file, once: a second is not heard, and what is not a file is not counted as the one', async () => {
    const opener = fakeOpener();
    const win = fakeWindow(opener);
    const store = fakeStore();
    const outcomes: string[] = [];
    awaitBlendFile(win, async () => ({ store, scopeUrl: SCOPE }), () => 1000, (o) => void outcomes.push(o));
    win.hear({ hello: 1 }, opener);
    win.hear(importSignal('waiting'), opener);
    expect(win.listening()).toBe(1);
    win.hear(blend, opener);
    expect(win.listening()).toBe(0);
    win.hear(importModels([{ name: 'other.blend', bytes: bytes('OTHER') }]), opener);
    await settle();
    expect(outcomes).toEqual(['kept']);
    expect((await takePendingImport(store, SCOPE))?.model.name).toBe('room.blend');
  });

  it('refuses what is not a Blender file, and a file from a page with no site of its own to give the world back to', async () => {
    for (const [data, origin] of [
      [importModels([{ name: 'loft.glb', bytes: bytes('glTF') }]), OUTER],
      [blend, 'null'],
    ] as const) {
      const opener = fakeOpener();
      const win = fakeWindow(opener);
      const store = fakeStore();
      const outcomes: string[] = [];
      awaitBlendFile(win, async () => ({ store, scopeUrl: SCOPE }), () => 1000, (o) => void outcomes.push(o));
      win.hear(data, opener, origin);
      await settle();
      expect(outcomes, origin).toEqual(['refused']);
      expect(store.kept.size, origin).toBe(0);
    }
  });

  it('opened by nobody, it waits for nothing', () => {
    const win = fakeWindow(null);
    const outcomes: string[] = [];
    awaitBlendFile(win, async () => ({ store: fakeStore(), scopeUrl: SCOPE }), () => 1000, (o) => void outcomes.push(o));
    expect(outcomes).toEqual(['nobody']);
    expect(win.listening()).toBe(0);
  });

  it('says so when the file could not be kept', async () => {
    const opener = fakeOpener();
    const win = fakeWindow(opener);
    const outcomes: string[] = [];
    awaitBlendFile(win, async () => { throw new Error('no cache'); }, () => 1000, (o) => void outcomes.push(o));
    win.hear(blend, opener);
    await settle();
    expect(outcomes).toEqual(['failed']);
  });
});

describe('the converting window says how far it has got, in the note, as it goes', () => {
  /** A clock the test moves, and the one call the keeper makes every so often. */
  function clock() {
    let now = 1000;
    const ticks: Array<() => void> = [];
    return {
      now: () => now,
      every: (_ms: number, run: () => void) => {
        ticks.push(run);
        return () => void ticks.splice(0, ticks.length);
      },
      pass: (ms: number) => {
        now += ms;
        for (const run of [...ticks]) run();
      },
      ticking: () => ticks.length > 0,
    };
  }
  const noteIn = (store: ReturnType<typeof fakeStore>, now: number) => readHandbackNote(new TextDecoder().decode(store.kept.get(NOTE)!), now);

  it('writes each stage as it is reached, with who the world is for', async () => {
    const store = fakeStore();
    const time = clock();
    const progress = keepProgress({ store, scopeUrl: SCOPE }, OUTER, 500, time);
    progress.set('isolated');
    await progress.settled();
    expect(noteIn(store, 1000)).toEqual({ origin: OUTER, at: 500, stage: 'isolated', beat: 1000 });
    progress.set('loading', { percent: 40 });
    await progress.settled();
    expect(noteIn(store, 1000)).toEqual({ origin: OUTER, at: 500, stage: 'loading', beat: 1000, percent: 40 });
    progress.set('converting');
    await progress.settled();
    expect(noteIn(store, 1000)?.stage).toBe('converting');
    expect(noteIn(store, 1000)?.percent).toBeUndefined();
  });

  it('says it is still there every so often, so a window that was closed can be told from one at work', async () => {
    const store = fakeStore();
    const time = clock();
    const progress = keepProgress({ store, scopeUrl: SCOPE }, OUTER, 500, time);
    progress.set('converting');
    time.pass(5000);
    await progress.settled();
    expect(noteIn(store, 6000)).toEqual({ origin: OUTER, at: 500, stage: 'converting', beat: 6000 });
    expect(handbackAnswer(noteIn(store, 6000), 6000 + STOPPED_AFTER_MS)).toBe('converting');
  });

  it('writes the note again after the world is staged, which empties the store: ready, dated from then', async () => {
    const store = fakeStore();
    const time = clock();
    const progress = keepProgress({ store, scopeUrl: SCOPE }, OUTER, 500, time);
    progress.set('converting');
    await progress.settled();
    await store.clear?.();
    time.pass(3000);
    progress.set('ready');
    await progress.settled();
    expect(noteIn(store, 4000)).toEqual({ origin: OUTER, at: 4000, stage: 'ready', beat: 4000 });
    expect(time.ticking()).toBe(false);
  });

  it('writes why it failed, in one line, and stops there: nothing after a failure changes the note', async () => {
    const store = fakeStore();
    const time = clock();
    const progress = keepProgress({ store, scopeUrl: SCOPE }, OUTER, 500, time);
    progress.set('loading', { percent: 10 });
    progress.set('failed', { why: 'Blender could not be loaded: TypeError\n at x' });
    progress.set('converting');
    time.pass(5000);
    await progress.settled();
    expect(noteIn(store, 6000)).toMatchObject({ stage: 'failed', why: 'Blender could not be loaded: TypeError at x' });
    expect(time.ticking()).toBe(false);
  });

  it('a store that will not take the note does not stop the work', async () => {
    const store = fakeStore();
    store.put = async () => {
      throw new Error('no cache');
    };
    const progress = keepProgress({ store, scopeUrl: SCOPE }, OUTER, 500, clock());
    progress.set('converting');
    await expect(progress.settled()).resolves.toBeUndefined();
  });

  it("Blender's lines cost no write each: the last one, and how many, ride on the next beat", async () => {
    const store = fakeStore();
    let puts = 0;
    const put = store.put;
    store.put = async (...args) => {
      puts += 1;
      return put(...args);
    };
    const time = clock();
    const progress = keepProgress({ store, scopeUrl: SCOPE }, OUTER, 500, time);
    progress.set('converting');
    await progress.settled();
    const before = puts;
    for (let i = 1; i <= 1000; i += 1) progress.line(`Fra:1 Mem:12M | Baking ${i} of 1000`);
    await progress.settled();
    expect(puts).toBe(before);
    time.pass(5000);
    await progress.settled();
    expect(noteIn(store, 6000)).toMatchObject({ stage: 'converting', beat: 6000, last: 'Fra:1 Mem:12M | Baking 1000 of 1000', lines: 1000 });
  });

  it('a write that never finishes does not stop the beat: it is given up, said, and the next one goes', async () => {
    const store = fakeStore();
    const put = store.put;
    let hang = true;
    store.put = (...args) => {
      if (hang) {
        hang = false;
        return new Promise<void>(() => undefined);
      }
      return put(...args);
    };
    const time = clock();
    const progress = keepProgress({ store, scopeUrl: SCOPE }, OUTER, 500, time);
    progress.set('converting');
    // Beats while that write hangs wait for it; once it has hung too long it is let go, and the note goes again.
    time.pass(5000);
    time.pass(WRITE_GIVE_UP_MS);
    await progress.settled();
    const note = noteIn(store, time.now());
    expect(note).toMatchObject({ stage: 'converting', beat: time.now() });
    expect(note?.errors?.[0]).toMatch(/did not finish/);
  });

  it('a write that fails is said among the errors by the next one that does not', async () => {
    const store = fakeStore();
    const put = store.put;
    let fail = true;
    store.put = async (...args) => {
      if (fail) {
        fail = false;
        throw new Error('QuotaExceededError: the quota has been exceeded');
      }
      return put(...args);
    };
    const time = clock();
    const progress = keepProgress({ store, scopeUrl: SCOPE }, OUTER, 500, time);
    progress.set('converting');
    await progress.settled();
    time.pass(5000);
    await progress.settled();
    expect(noteIn(store, 6000)?.errors).toEqual(['the note could not be written: QuotaExceededError: the quota has been exceeded']);
  });

  it('errors are noted at once, a handful at most, the first ones kept since the first is most often the cause', async () => {
    const store = fakeStore();
    const time = clock();
    const progress = keepProgress({ store, scopeUrl: SCOPE }, OUTER, 500, time);
    progress.set('converting');
    for (let i = 1; i <= 9; i += 1) progress.error(`error ${i}\n${'z'.repeat(400)}`);
    await progress.settled();
    const errors = noteIn(store, 1000)?.errors ?? [];
    expect(errors).toHaveLength(MAX_NOTE_ERRORS);
    expect(errors[0]).toMatch(/^error 1 z+$/);
    expect(errors[0]!.length).toBeLessThanOrEqual(MAX_NOTE_LINE);
    expect(errors.at(-1)).toMatch(/^error 5 /);
  });

  it('one write at a time: stages set while one is going are written once, as they stand, after it', async () => {
    const store = fakeStore();
    const put = store.put;
    const going: Array<() => void> = [];
    let puts = 0;
    store.put = (...args) => {
      puts += 1;
      return new Promise<void>((resolve) => going.push(() => void put(...args).then(resolve)));
    };
    const progress = keepProgress({ store, scopeUrl: SCOPE }, OUTER, 500, clock());
    progress.set('isolated');
    progress.set('loading', { percent: 10 });
    progress.set('loading', { percent: 50 });
    progress.set('starting');
    expect(puts).toBe(1);
    going.shift()!();
    await settle();
    expect(puts).toBe(2);
    going.shift()!();
    await progress.settled();
    expect(puts).toBe(2);
    expect(noteIn(store, 1000)?.stage).toBe('starting');
  });
});

describe('the converting window notes what goes wrong around Blender, since nobody can see it', () => {
  type Handler = (event: Record<string, unknown>) => void;
  function troubledWindow() {
    const handlers = new Map<string, Handler[]>();
    const on = (type: string, fn: Handler) => handlers.set(type, [...(handlers.get(type) ?? []), fn]);
    const fire = (type: string, event: Record<string, unknown>) => (handlers.get(type) ?? []).forEach((fn) => fn(event));
    const workers: FakeWorker[] = [];
    class FakeWorker {
      readonly url: string;
      readonly listeners = new Map<string, Handler[]>();
      constructor(url: string | URL) {
        this.url = String(url);
        workers.push(this);
      }
      addEventListener(type: string, fn: Handler) {
        this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
      }
      fire(type: string, event: Record<string, unknown>) {
        (this.listeners.get(type) ?? []).forEach((fn) => fn(event));
      }
    }
    let observed: ((list: { getEntries(): unknown[] }) => void) | null = null;
    class FakeObserver {
      constructor(fn: (list: { getEntries(): unknown[] }) => void) {
        observed = fn;
      }
      observe() {}
      disconnect() {}
    }
    const win = {
      location: { origin: 'https://import.frames.example' },
      Worker: FakeWorker as unknown,
      PerformanceObserver: FakeObserver as unknown,
      addEventListener: on,
      removeEventListener: () => undefined,
    };
    return { win, fire, workers, resources: (entries: unknown[]) => observed?.({ getEntries: () => entries }) };
  }

  it("the window's own errors and promises let fall, each as one line", () => {
    const { win, fire } = troubledWindow();
    const said: string[] = [];
    watchForTrouble(win as never, (line) => said.push(line));
    fire('error', { message: 'Uncaught RangeError: Array buffer allocation failed', filename: 'https://import.frames.example/blender-runtime/loader/browser/index.js', lineno: 9 });
    fire('unhandledrejection', { reason: new Error('Blender worker failed') });
    expect(said[0]).toMatch(/RangeError: Array buffer allocation failed/);
    expect(said[0]).toMatch(/index\.js:9/);
    expect(said[1]).toMatch(/Blender worker failed/);
  });

  it('every worker the window starts says when it fails, or cannot read a message', () => {
    const { win, workers } = troubledWindow();
    const said: string[] = [];
    watchForTrouble(win as never, (line) => said.push(line));
    const Started = win.Worker as new (url: string) => unknown;
    new Started('https://import.frames.example/blender-runtime/run-worker.js');
    expect(workers).toHaveLength(1);
    workers[0]!.fire('error', { message: '' });
    workers[0]!.fire('messageerror', {});
    expect(said).toHaveLength(2);
    expect(said[0]).toMatch(/run-worker\.js/);
    expect(said[1]).toMatch(/run-worker\.js.*message/);
  });

  it('a file of this host answered with an error is noted, by its address and status; anything else is not', () => {
    const { win, resources } = troubledWindow();
    const said: string[] = [];
    watchForTrouble(win as never, (line) => said.push(line));
    resources([
      { name: 'https://import.frames.example/blender-runtime/mt/blender.js', responseStatus: 404 },
      { name: 'https://import.frames.example/blender-runtime/manifest.json', responseStatus: 200 },
      { name: 'https://elsewhere.example/x.js', responseStatus: 500 },
      // A deployment that serves no config is the usual case, and nothing went wrong.
      { name: 'https://import.frames.example/webverse.config.json', responseStatus: 404 },
    ]);
    expect(said).toEqual(['/blender-runtime/mt/blender.js was answered 404']);
    resources([{ name: 'https://import.frames.example/webverse.config.json', responseStatus: 500 }]);
    expect(said.at(-1)).toBe('/webverse.config.json was answered 500');
  });

  it('a window the browser freezes says so before it stops', () => {
    const { win, fire } = troubledWindow();
    const said: string[] = [];
    watchForTrouble(win as never, (line) => said.push(line));
    fire('freeze', {});
    expect(said).toEqual(['the browser froze this window']);
  });

  it('a window that is going away, by a navigation, a reload or a close, says so as it goes', () => {
    const { win, fire } = troubledWindow();
    const said: string[] = [];
    watchForTrouble(win as never, (line) => said.push(line));
    fire('beforeunload', {});
    fire('pagehide', { persisted: false });
    expect(said).toEqual(['the window is about to leave this page', 'the window left this page']);
  });
});

describe('a second heart, in a worker, so a window whose page is stuck can be told from one that is gone', () => {
  /** Runs the watchdog's own text as a worker would, with a cache and a clock the test holds. */
  function runWatchdog(source: string) {
    const puts: Array<{ url: string; body: string }> = [];
    const ticks: Array<() => void> = [];
    let now = 5000;
    const scope = {
      caches: {
        open: async (name: string) => ({
          put: async (url: string, response: Response) => void puts.push({ url: `${name} ${url}`, body: await response.text() }),
        }),
      },
      setInterval: (run: () => void) => void ticks.push(run),
      Date: { now: () => now },
      Response,
    };
    new Function('self', 'caches', 'setInterval', 'Date', 'Response', source)(scope, scope.caches, scope.setInterval, scope.Date, Response);
    return { puts, tick: (ms: number) => ((now += ms), ticks.forEach((run) => run())) };
  }

  it('writes when it was last alive, to a file of its own beside the note, every few seconds', async () => {
    const dog = runWatchdog(watchdogSource(SCOPE));
    await settle();
    dog.tick(5000);
    await settle();
    const alive = `webverse-import ${SCOPE}__import/pending/alive.json`;
    expect(dog.puts.map((p) => p.url)).toEqual([alive, alive]);
    expect(JSON.parse(dog.puts.at(-1)!.body)).toEqual({ alive: 10_000 });
    expect(aliveUrl(SCOPE)).toBe(`${SCOPE}__import/pending/alive.json`);
  });

  it('is plain text with nothing of the page in it: the scope is its only input, written as a string', () => {
    const scope = 'https://x.example/"; alert(1); "/';
    const source = watchdogSource(scope);
    expect(source).toContain(JSON.stringify(aliveUrl(scope)));
    expect(source).not.toContain('"; alert(1)');
  });
});

describe('the window that gives the world back', () => {
  const WORLD = { title: 'room', files: [{ path: 'index.veml', bytes: bytes('<veml/>') }, { path: 'assets/model.glb', bytes: bytes('glTF') }] };
  /** A store as the converting window leaves it: the world staged, and the note of who it is for. */
  async function converted(at = 1000, origin = OUTER) {
    const store = fakeStore();
    const files = WORLD.files.map((f) => ({ path: f.path, url: `${SCOPE}__import/w1/${f.path}` }));
    for (const [i, f] of files.entries()) await store.put(f.url, WORLD.files[i]!.bytes, 'application/octet-stream');
    await stashOpenedWorld(store, SCOPE, { documentUrl: files[0]!.url, title: WORLD.title, modelName: 'room.blend', lines: [], files });
    await store.put(NOTE, bytes(noteOf(origin, at)), 'application/json');
    return store;
  }
  /** A store as the converting window has it part way: the file taken to work on, and the note at `stage`. */
  async function working(stage: BlendProgress, beat = 1000, why?: string) {
    const store = fakeStore();
    await store.put(NOTE, bytes(handbackNote({ origin: stage === 'waiting' ? null : OUTER, at: 1000, stage, beat, ...(why === undefined ? {} : { why }) })), 'application/json');
    return store;
  }
  const said = (opener: ReturnType<typeof fakeOpener>): unknown[] => opener.got.map((g) => readImportSignal(g.message));

  it('posts the world to the page that opened it, at the site that gave the file and at no other', async () => {
    const opener = fakeOpener();
    const store = await converted();
    expect(await handBackWorld({ opener }, { store, scopeUrl: SCOPE }, 2000)).toBe('sent');
    expect(opener.got).toHaveLength(1);
    expect(opener.got[0]!.target).toBe(OUTER);
    expect(opener.got[0]!.target).not.toBe('*');
    const world = readImportHandoff(opener.got[0]!.message);
    expect(world?.title).toBe('room');
    expect(world?.files.map((f) => [f.path, new TextDecoder().decode(f.bytes)])).toEqual([['index.veml', '<veml/>'], ['assets/model.glb', 'glTF']]);
  });

  it('posts what Blender wrote with the world, so the page can have the world made again without Blender', async () => {
    const opener = fakeOpener();
    const store = await converted();
    const out = [
      { path: '/out/scene.glb', url: `${SCOPE}__import/pending/blender/scene.glb`, bytes: bytes('glTF') },
      { path: '/out/report.json', url: `${SCOPE}__import/pending/blender/report.json`, bytes: bytes('{}') },
    ];
    for (const f of out) await store.put(f.url, f.bytes, 'application/octet-stream');
    const files = WORLD.files.map((f) => ({ path: f.path, url: `${SCOPE}__import/w1/${f.path}` }));
    await stashOpenedWorld(store, SCOPE, { documentUrl: files[0]!.url, title: WORLD.title, modelName: 'room.blend', lines: [], files, blender: out.map((f) => ({ path: f.path, url: f.url })) });
    expect(await handBackWorld({ opener }, { store, scopeUrl: SCOPE }, 2000)).toBe('sent');
    const world = readImportHandoff(opener.got[0]!.message);
    expect(world?.blender?.map((f) => [f.path, new TextDecoder().decode(f.bytes)])).toEqual([
      ['/out/scene.glb', 'glTF'],
      ['/out/report.json', '{}'],
    ]);
    expect(store.kept.size).toBe(0);
  });

  it('forgets the world once it is taken: a second window finds nothing', async () => {
    const store = await converted();
    await handBackWorld({ opener: fakeOpener() }, { store, scopeUrl: SCOPE }, 2000);
    expect(store.kept.size).toBe(0);
    const again = fakeOpener();
    expect(await handBackWorld({ opener: again }, { store, scopeUrl: SCOPE }, 2000)).toBe('empty');
    expect(again.got.map((g) => readImportSignal(g.message))).toEqual(['empty']);
  });

  it('says still converting while Blender is working, at every stage, and touches nothing that is kept', async () => {
    for (const stage of ['waiting', 'kept', 'isolated', 'loading', 'starting', 'converting'] as const) {
      const opener = fakeOpener();
      const store = await working(stage);
      await stashPendingImport(store, SCOPE, { name: 'room.blend', bytes: bytes('BLENDER') }, new Map());
      const before = new Map(store.kept);
      expect(await handBackWorld({ opener }, { store, scopeUrl: SCOPE }, 2000), stage).toBe('converting');
      expect(said(opener), stage).toEqual(['converting']);
      // An early press leaves a conversion in progress exactly as it was: the file, and the note.
      expect(new Map(store.kept), stage).toEqual(before);
      expect(store.cleared, stage).toBe(0);
      expect((await takePendingImport(store, SCOPE))?.model.name, stage).toBe('room.blend');
    }
  });

  it('says it failed when the window said so, and the reason stays on the files host: only the word goes out', async () => {
    const opener = fakeOpener();
    const store = await working('failed', 1000, 'Blender could not be loaded: no such file');
    expect(await handBackWorld({ opener }, { store, scopeUrl: SCOPE }, 2000)).toBe('failed');
    expect(said(opener)).toEqual(['failed']);
    expect(JSON.stringify(opener.got)).not.toContain('could not be loaded');
    expect(store.kept.has(NOTE)).toBe(true);
  });

  it('says the window stopped when it has said nothing for a while', async () => {
    const opener = fakeOpener();
    const store = await working('converting', 1000);
    expect(await handBackWorld({ opener }, { store, scopeUrl: SCOPE }, 1001 + STOPPED_AFTER_MS)).toBe('stopped');
    expect(said(opener)).toEqual(['stopped']);
    expect(store.cleared).toBe(0);
  });

  it('a note that says ready with no world behind it is nothing to give', async () => {
    const opener = fakeOpener();
    const store = await working('ready');
    expect(await handBackWorld({ opener }, { store, scopeUrl: SCOPE }, 2000)).toBe('empty');
    expect(said(opener)).toEqual(['empty']);
  });

  it('a world kept too long is forgotten, not given', async () => {
    const opener = fakeOpener();
    const store = await converted(1000);
    expect(await handBackWorld({ opener }, { store, scopeUrl: SCOPE }, 1000 + HANDBACK_FOR_MS + 1)).toBe('empty');
    expect(opener.got.map((g) => readImportSignal(g.message))).toEqual(['empty']);
    expect(store.kept.size).toBe(0);
  });

  it('with no note of who it is for, or nobody to give it to, gives nothing', async () => {
    const opener = fakeOpener();
    const store = await converted();
    await store.delete(NOTE);
    expect(await handBackWorld({ opener }, { store, scopeUrl: SCOPE }, 2000)).toBe('empty');
    expect(opener.got.every((g) => readImportHandoff(g.message) === null)).toBe(true);
    const kept = await converted();
    const size = kept.kept.size;
    expect(await handBackWorld({ opener: null }, { store: kept, scopeUrl: SCOPE }, 2000)).toBe('empty');
    expect(kept.kept.size).toBe(size);
  });
});
