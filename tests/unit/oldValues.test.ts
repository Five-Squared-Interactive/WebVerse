// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT
/** @vitest-environment jsdom */

/**
 * Moving what visitors saved at StraightFour's address, from before it ran
 * with no rights, to WebVerse, which keeps it now, and removing it there.
 *
 * A one-off page at StraightFour's address (migrate.html: one inline script,
 * no StraightFour code) holds WebVerse's origin from its build. It stays idle
 * until WebVerse, its parent at exactly that origin, sends a start with a
 * fresh nonce; it then hands over only values whose keys have a known shape,
 * capped, and removes, on an acknowledgement from the same parent carrying
 * the same nonce, the keys WebVerse filed or already had, where each still
 * holds what was sent, and every old pass, answer and value it does not move.
 * WebVerse reads everything it is handed as a stranger's.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { migrationPage, movedArea, MIGRATION_CAPS } from '../../tooling/migration-page.js';
import { fileOldValues, migrateOldValues } from '../../src/outer/oldValuesHost';
import { createHostAreas } from '../../src/outer/hostAreas';

const HOST = 'https://webverse.example';
const FRAMES = 'https://straightfour.example';
const FOLDER = 'https://worlds.example/a/';

/** A store as the browser's. */
function store(initial: Record<string, string> = {}) {
  const kept = new Map(Object.entries(initial));
  return {
    kept,
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
    key: (i: number) => [...kept.keys()][i] ?? null,
    get length() {
      return kept.size;
    },
  };
}

type Heard = { source: unknown; origin: string; data: unknown };
/** The window migrate.html runs in: its parent, what it hears, what it posts. */
function pageWindow(o: { top?: boolean; ancestor?: string | null } = {}) {
  const listeners = new Set<(e: Heard) => void>();
  const posted: Array<{ to: string; data: unknown; target: string }> = [];
  const parent = { postMessage: (data: unknown, target: string) => void posted.push({ to: 'parent', data, target }) };
  const other = { postMessage: (data: unknown, target: string) => void posted.push({ to: 'other', data, target }) };
  const win: Record<string, unknown> = {
    parent,
    top: other,
    opener: other,
    location: o.ancestor === null ? {} : { ancestorOrigins: { 0: o.ancestor ?? HOST, length: 1 } },
    addEventListener: (_: string, l: (e: Heard) => void) => void listeners.add(l),
    removeEventListener: (_: string, l: (e: Heard) => void) => void listeners.delete(l),
  };
  if (o.top) win.parent = win;
  const say = (data: unknown, from: { source?: unknown; origin?: string } = {}) => {
    for (const l of [...listeners]) l({ source: from.source === undefined ? parent : from.source, origin: from.origin ?? HOST, data });
  };
  return { win, posted, say };
}
const turns = async (n = 6) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};
const START = (nonce: string) => ({ type: 'old-values-start', nonce });
const ack = (nonce: string, filed: string[], skipped: string[] = []) => ({ type: 'old-values-filed', nonce, filed, skipped });

describe('which old values move, and where to', () => {
  it('world values keyed by a folder, the name and the known settings move; passes, answers and the rest do not', () => {
    expect(movedArea(`webverse:ls:${FOLDER}|score`)).toBe('world-values');
    expect(movedArea('webverse.visitorName')).toBe('visitor');
    expect(movedArea('webverse:settings:v1')).toBe('settings');
    expect(movedArea('webverse:placements-edit-keys')).toBe('settings');
    expect(movedArea('webverse:planet-edit-bar:https://w.example/blocks')).toBe('settings');
    expect(movedArea('webverse:hints:controls-seen:v1')).toBe('settings');
    // Not moved: passes are bearer tokens and an answer is a grant; whole-origin and source-less world values would
    // hand one author's values to another; anything else is of no known shape.
    for (const key of [
      'webverse:planet-session:["https://id.example","c","https://w.example"]',
      'webverse:pass-issuers-used',
      `webverse:consent:${FOLDER}|microphone`,
      'webverse:ls:https://worlds.example|score',
      'webverse:ls:score',
      'webverse:ls:not a url/|k',
      'someone-elses',
    ]) expect(movedArea(key), key).toBeNull();
  });
});

describe('migrate.html, at StraightFour’s address', () => {
  it('does nothing as a page of its own, with no host built in, or under a page that is not the host', async () => {
    for (const [o, host] of [
      [{ top: true }, HOST],
      [{}, null],
      [{}, ''],
      [{ ancestor: FRAMES }, HOST],
    ] as const) {
      const values = store({ 'webverse:settings:v1': '{}' });
      const w = pageWindow(o);
      expect(migrationPage({ win: w.win, storage: values, host })).toMatch(/^refused/);
      w.say(START('n1'));
      await turns();
      expect(w.posted).toEqual([]);
      expect(values.kept.size).toBe(1);
    }
  });

  it('stays idle until its parent, at exactly the host, starts it; then hands over only moved values, once, to the parent at the host', async () => {
    const consent = `webverse:consent:${FOLDER}|microphone`;
    const values = store({
      'webverse:settings:v1': '{"a":1}',
      [`webverse:ls:${FOLDER}|k`]: 'v',
      [consent]: 'granted',
      'webverse:planet-session:["i","c","w"]': 'token',
      'webverse:ls:https://worlds.example|whole': 'x',
    });
    const w = pageWindow();
    expect(migrationPage({ win: w.win, storage: values, host: HOST })).toBe('waiting');
    await turns();
    expect(w.posted).toEqual([]);
    // A start from anyone else, or another window, or with no nonce: nothing.
    w.say(START('n1'), { origin: FRAMES });
    w.say(START('n1'), { source: {} });
    w.say({ type: 'old-values-start' });
    await turns();
    expect(w.posted).toEqual([]);
    w.say(START('n1'));
    await turns();
    expect(w.posted).toHaveLength(1);
    expect(w.posted[0]).toMatchObject({ to: 'parent', target: HOST });
    const offer = w.posted[0]!.data as { type: string; nonce: string; values: Record<string, string> };
    expect(offer).toEqual({ type: 'old-values', nonce: 'n1', values: { 'webverse:settings:v1': '{"a":1}', [`webverse:ls:${FOLDER}|k`]: 'v' } });
    // A planted answer never arrives, nor a pass.
    expect(JSON.stringify(offer)).not.toContain('microphone');
    expect(JSON.stringify(offer)).not.toContain('token');
    w.say(START('n2'));
    await turns();
    expect(w.posted).toHaveLength(1);
  });

  it('hands over no value past the cap, nor past the total', async () => {
    const big = 'x'.repeat(MIGRATION_CAPS.value + 1);
    const values = store({ [`webverse:ls:${FOLDER}|big`]: big, 'webverse:settings:v1': 's' });
    const w = pageWindow();
    migrationPage({ win: w.win, storage: values, host: HOST });
    w.say(START('n1'));
    await turns();
    expect((w.posted[0]!.data as { values: Record<string, string> }).values).toEqual({ 'webverse:settings:v1': 's' });
    expect(MIGRATION_CAPS.total).toBeGreaterThanOrEqual(MIGRATION_CAPS.value);
  });

  it('on the acknowledgement, removes what WebVerse filed or already had, where it still holds what was sent, and every pass, answer and value it does not move', async () => {
    const values = store({
      'webverse:settings:v1': 's',
      [`webverse:ls:${FOLDER}|k`]: 'v',
      'webverse.visitorName': 'Ann',
      [`webverse:consent:${FOLDER}|microphone`]: 'granted',
      'webverse:planet-session:["i","c","w"]': 'token',
      'webverse:ls:https://worlds.example|whole': 'x',
    });
    const w = pageWindow();
    migrationPage({ win: w.win, storage: values, host: HOST });
    w.say(START('n1'));
    await turns();
    // Changed by another tab since it was sent: kept, for the next run.
    values.setItem('webverse.visitorName', 'Bo');
    w.say(ack('n1', ['webverse:settings:v1', 'webverse.visitorName'], [`webverse:ls:${FOLDER}|k`]));
    await turns();
    expect([...values.kept.entries()]).toEqual([['webverse.visitorName', 'Bo']]);
    expect(w.posted.at(-1)).toMatchObject({ to: 'parent', target: HOST, data: { type: 'old-values-done', nonce: 'n1' } });
  });

  it('removes nothing on an acknowledgement it cannot trust: forged, replayed from another run, partial in what it names, or a second one', async () => {
    const start = { 'webverse:settings:v1': 's', [`webverse:ls:${FOLDER}|k`]: 'v', 'webverse:planet-session:["i","c","w"]': 't' };
    const forged: Array<{ data: unknown; from?: { source?: unknown; origin?: string } }> = [
      { data: ack('n1', ['webverse:settings:v1']), from: { origin: FRAMES } },
      { data: ack('n1', ['webverse:settings:v1']), from: { source: {} } },
      { data: ack('old-run', ['webverse:settings:v1']) },
      { data: ack('n1', ['webverse:settings:v1', 'never-sent']) },
      { data: { type: 'old-values-filed', nonce: 'n1', filed: 'webverse:settings:v1' } },
    ];
    for (const f of forged) {
      const values = store(start);
      const w = pageWindow();
      migrationPage({ win: w.win, storage: values, host: HOST });
      w.say(START('n1'));
      await turns();
      w.say(f.data, f.from);
      await turns();
      expect(values.kept.size, JSON.stringify(f)).toBe(3);
    }
    // An acknowledgement before the start removes nothing; after the first, no second is acted on.
    const values = store(start);
    const w = pageWindow();
    migrationPage({ win: w.win, storage: values, host: HOST });
    w.say(ack('n1', ['webverse:settings:v1']));
    await turns();
    expect(values.kept.size).toBe(3);
    w.say(START('n1'));
    await turns();
    w.say(ack('n1', ['webverse:settings:v1']));
    await turns();
    w.say(ack('n1', [`webverse:ls:${FOLDER}|k`]));
    await turns();
    expect([...values.kept.keys()]).toEqual([`webverse:ls:${FOLDER}|k`]);
  });
});

describe('WebVerse filing what it is handed', () => {
  it('checks each as a stranger’s, keeps each in its area never over one it has, reads each back, and says what it filed and skipped', () => {
    const lasting = store({ 'webverse-host:settings:webverse:settings:v1': 'newer' });
    const areas = createHostAreas(lasting, null);
    const read = (area: string, key: string) => lasting.getItem(`webverse-host:${area}:${key}`);
    const result = fileOldValues(
      {
        'webverse:settings:v1': 'older',
        [`webverse:ls:${FOLDER}|k`]: 'v',
        'webverse.visitorName': 'Ann',
        [`webverse:consent:${FOLDER}|microphone`]: 'granted',
        'webverse:planet-session:["i","c","w"]': 'token',
        [`webverse:ls:${FOLDER}|big`]: 'x'.repeat(MIGRATION_CAPS.value + 1),
        [`webverse:ls:${FOLDER}|odd`]: 7 as unknown as string,
      },
      areas,
      read,
    );
    expect(result.filed.sort()).toEqual([`webverse:ls:${FOLDER}|k`, 'webverse.visitorName'].sort());
    expect(result.skipped).toEqual(['webverse:settings:v1']);
    expect(read('settings', 'webverse:settings:v1')).toBe('newer');
    expect(read('world-values', `webverse:ls:${FOLDER}|k`)).toBe('v');
    expect(read('visitor', 'webverse.visitorName')).toBe('Ann');
    expect([...lasting.kept.keys()].some((k) => /consent|planet-session|\|big|\|odd/.test(k))).toBe(false);
    // Handed something that is not a record of text: nothing filed.
    expect(fileOldValues(['x'] as unknown as Record<string, string>, areas, read)).toEqual({ filed: [], skipped: [] });
  });
});

describe('WebVerse running the migration', () => {
  const made: HTMLIFrameElement[] = [];
  afterEach(() => {
    for (const f of made.splice(0)) f.remove();
  });

  it('embeds migrate.html hidden with scripts and its own origin only, starts it with a fresh nonce, files, acknowledges, and is gone', async () => {
    const lasting = store();
    const areas = createHostAreas(lasting, null);
    const run = migrateOldValues({ win: window, doc: document, frameBase: `${FRAMES}/`, areas, read: (a, k) => lasting.getItem(`webverse-host:${a}:${k}`), nonce: () => 'fresh', timeoutMs: 5_000 });
    const frame = document.querySelector<HTMLIFrameElement>('iframe[data-migration]')!;
    made.push(frame);
    expect(frame.src).toBe(`${FRAMES}/migrate.html`);
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(frame.style.display).toBe('none');
    const sent: Array<{ data: unknown; target: string }> = [];
    Object.defineProperty(frame, 'contentWindow', { value: { postMessage: (data: unknown, target: string) => void sent.push({ data, target }) } });
    frame.dispatchEvent(new Event('load'));
    expect(sent).toEqual([{ data: START('fresh'), target: FRAMES }]);
    const from = frame.contentWindow as unknown as MessageEventSource;
    // Handed over by anyone but that page at its address, or with another nonce: nothing filed.
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'old-values', nonce: 'fresh', values: { 'webverse:settings:v1': 'x' } }, origin: 'https://elsewhere.example', source: from }));
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'old-values', nonce: 'stale', values: { 'webverse:settings:v1': 'x' } }, origin: FRAMES, source: from }));
    expect(lasting.kept.size).toBe(0);
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'old-values', nonce: 'fresh', values: { 'webverse:settings:v1': 's' } }, origin: FRAMES, source: from }));
    expect(lasting.getItem('webverse-host:settings:webverse:settings:v1')).toBe('s');
    expect(sent[1]).toEqual({ data: ack('fresh', ['webverse:settings:v1'], []), target: FRAMES });
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'old-values-done', nonce: 'fresh' }, origin: FRAMES, source: from }));
    expect(await run).toBe('done');
    expect(document.querySelector('iframe[data-migration]')).toBeNull();
  });

  it('gives up after a while, the frame gone, to try again at the next start', async () => {
    const run = migrateOldValues({ win: window, doc: document, frameBase: `${FRAMES}/`, areas: createHostAreas(store(), null), read: () => null, nonce: () => 'n', timeoutMs: 20 });
    made.push(document.querySelector<HTMLIFrameElement>('iframe[data-migration]')!);
    expect(await run).toBe('gave up');
    expect(document.querySelector('iframe[data-migration]')).toBeNull();
  });
});
