// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * A file a world hands up to the page around its frame, as that page takes
 * it. The page trusts nothing the frame says:
 *
 *  - a file that is too large, of a type outside the list, or under a name
 *    the rules would not have produced is refused, with nothing shown;
 *  - the card is the page's own: the site the page worked out, the name as
 *    text, the type in the page's words, the size;
 *  - nothing is downloaded before the visitor's own click on Save, and the
 *    click of a script, or one that lands as the card appears, saves nothing;
 *  - Cancel and Escape decline; Cancel has the keyboard;
 *  - one card at a time, and only so many in a minute;
 *  - the card goes when the world does, and a card whose world has changed
 *    saves nothing;
 *  - the address made for the download is given up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CARDS_PER_MINUTE, SAVE_ARMS_AFTER_MS, createHandUps } from '../../src/outer/fileHandUp';
import { SAVE_STRINGS } from '../../src/outer/fileHandUpStrings';
import { MAX_SAVE_BYTES, safeFileName } from '../../src/files/fileRules';

const FRAME = { frame: 1 };
/** Every set of hand-ups a test made: a card left up would go on hearing the next test's keys. */
const made: Array<{ drop(): void }> = [];
const bytesOf = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer as ArrayBuffer;
const file = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ type: 'file', id: 1, name: 'telemetry.csv', mime: 'text/csv', bytes: bytesOf('a,b\n'), ...over });

function setup(o: { trusted?: (ev: Event) => boolean } = {}) {
  const t = { now: 1_000_000 };
  const world: { host: string | null } = { host: 'worlds.example' };
  const answers: unknown[] = [];
  const downloads: Array<{ name: string; href: string; rel: string }> = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ name: this.download, href: this.href, rel: this.rel });
  });
  const blobs: Blob[] = [];
  const revoked: string[] = [];
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => (blobs.push(b), `blob:test/${blobs.length}`), revokeObjectURL: (u: string) => void revoked.push(u) }));
  const handUps = createHandUps(document, { now: () => t.now, trusted: o.trusted ?? (() => true) });
  made.push(handUps);
  const hand = (data: unknown, frame: object = FRAME): void => handUps.heard(frame, data, () => world.host, { post: (a) => void answers.push(a) });
  return { t, world, answers, downloads, made: blobs, revoked, handUps, hand };
}

const card = (): HTMLElement | null => document.getElementById('outer-file-card');
const click = (id: string): void => void document.getElementById(id)!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const key = (k: string): void => void (document.activeElement?.isConnected ? document.activeElement : document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

beforeEach(() => {
  document.body.innerHTML = '<div id="outer"></div>';
  vi.useFakeTimers();
});
afterEach(() => {
  for (const each of made.splice(0)) each.drop();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('what the page refuses, whatever the frame says', () => {
  it('refuses a file over the size bound, and shows nothing', () => {
    const { hand, answers } = setup();
    hand(file({ bytes: new ArrayBuffer(MAX_SAVE_BYTES + 1) }));
    expect(card()).toBeNull();
    expect(answers).toEqual([{ type: 'file', id: 1, saved: false }]);
  });

  it('takes a file exactly at the bound', () => {
    const { hand } = setup();
    hand(file({ bytes: new ArrayBuffer(MAX_SAVE_BYTES) }));
    expect(card()).not.toBeNull();
  });

  it.each([['text/html'], ['application/x-msdownload'], ['image/svg+xml'], ['TEXT/CSV'], [''], [undefined], [7]])('refuses the type %s', (mime) => {
    const { hand, answers } = setup();
    hand(file({ mime }));
    expect(card()).toBeNull();
    expect(answers).toEqual([{ type: 'file', id: 1, saved: false }]);
  });

  it.each([
    ['../../etc/passwd.csv'],
    ['C:\\Users\\me\\run.csv'],
    ['report.exe'],
    ['report'],
    ['re\u202Etxt.csv'],
    ['a<b>.csv'],
    ['con.csv'],
    [' padded .csv'],
    ['.csv'],
    [`${'x'.repeat(200)}.csv`],
    [''],
    [undefined],
    [42],
  ])('refuses the name %j, which the rules would not have produced', (name) => {
    const { hand, answers } = setup();
    hand(file({ name }));
    expect(card()).toBeNull();
    expect(answers).toEqual([{ type: 'file', id: 1, saved: false }]);
  });

  it('refuses a type outside the list under a name that would pass for plain data', () => {
    const { hand, answers } = setup();
    hand(file({ name: 'page.bin', mime: 'text/html' }));
    expect(card()).toBeNull();
    expect(answers).toEqual([{ type: 'file', id: 1, saved: false }]);
  });

  it('refuses a name whose ending is another type’s', () => {
    const { hand, answers } = setup();
    hand(file({ name: 'picture.png', mime: 'text/csv' }));
    expect(card()).toBeNull();
    expect(answers).toEqual([{ type: 'file', id: 1, saved: false }]);
  });

  it.each([['a string of bytes'], [[1, 2, 3]], [{ byteLength: 4 }], [null], [new Uint8Array(4)]])('refuses bytes that are not a buffer: %j', (bytes) => {
    const { hand, answers } = setup();
    hand(file({ bytes }));
    expect(card()).toBeNull();
    expect(answers).toEqual([{ type: 'file', id: 1, saved: false }]);
  });

  it.each([[null], ['file'], [{ type: 'store' }], [{ type: 'file' }], [{ type: 'file', id: -1, bytes: bytesOf('x') }], [{ type: 'file', id: 1.5 }], [{ type: 'file', id: '1' }]])('hears nothing in %j, and says nothing back', (data) => {
    const { hand, answers } = setup();
    hand(data);
    expect(card()).toBeNull();
    expect(answers).toEqual([]);
  });

  it('hears nothing from a frame whose world is not the one open', () => {
    const { hand, answers, world } = setup();
    world.host = null;
    hand(file());
    expect(card()).toBeNull();
    expect(answers).toEqual([]);
  });

  it('every name the rules produce is one the page takes', () => {
    for (const [name, mime] of [
      ['../../etc/passwd', 'text/plain'],
      ['con', 'application/json'],
      ['  .hidden.  ', 'text/csv'],
      ['é'.repeat(300), 'image/png'],
      ['shot.JPG', 'image/jpeg'],
      ['', 'application/octet-stream'],
      ['a\u202Eb<c>:d', 'text/plain'],
      [`${'x'.repeat(99)} .txt`, 'text/plain'],
    ] as const) {
      const once = safeFileName(name, mime);
      expect(safeFileName(once, mime)).toBe(once);
    }
  });
});

describe('the card is the page’s own', () => {
  it('names the site the page worked out, the file as text, its type in the page’s words and its size, and says the card is up', () => {
    const { hand, answers } = setup();
    hand(file({ name: 'b-i-b.csv', bytes: new ArrayBuffer(2048) }));
    expect(answers).toEqual([{ type: 'file', id: 1, card: true }]);
    const shown = card()!;
    expect(shown.getAttribute('role')).toBe('dialog');
    expect(shown.getAttribute('aria-modal')).toBe('true');
    expect(shown.closest('#outer')).not.toBeNull();
    expect(document.getElementById('outer-file-lead')!.textContent).toBe(SAVE_STRINGS.lead('worlds.example'));
    expect(SAVE_STRINGS.lead('worlds.example')).toContain('worlds.example');
    expect(document.getElementById('outer-file-name')!.textContent).toBe('b-i-b.csv');
    expect(document.getElementById('outer-file-detail')!.textContent).toBe('Comma-separated values, 2.0 KB');
    expect(document.getElementById('outer-file-cancel')!.textContent).toBe(SAVE_STRINGS.cancel);
    expect(document.getElementById('outer-file-save')!.textContent).toBe(SAVE_STRINGS.save);
  });

  it('shows a name that reads as markup as text, and builds no element from it', () => {
    const { hand } = setup();
    const name = '&lt;b&gt;bold&amp;&#x3c;i&#x3e;.txt';
    expect(safeFileName(name, 'text/plain')).toBe(name);
    hand(file({ name, mime: 'text/plain' }));
    const shownName = document.getElementById('outer-file-name')!;
    expect(shownName.textContent).toBe(name);
    expect(shownName.children).toHaveLength(0);
    expect(card()!.querySelector('b, i')).toBeNull();
  });

  it('puts the keyboard on Cancel', () => {
    const { hand } = setup();
    hand(file());
    expect(document.activeElement).toBe(document.getElementById('outer-file-cancel'));
  });
});

describe('nothing is saved without the visitor’s click on Save', () => {
  it('starts no download while the card is up, and one on Save: the bytes handed up, under the name shown, and says so', async () => {
    const { hand, answers, downloads, made, t } = setup();
    hand(file());
    t.now += SAVE_ARMS_AFTER_MS;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(downloads).toEqual([]);
    expect(made).toEqual([]);
    click('outer-file-save');
    expect(downloads).toEqual([{ name: 'telemetry.csv', href: 'blob:test/1', rel: 'noopener' }]);
    expect(made).toHaveLength(1);
    expect(made[0]!.type).toBe('text/csv');
    expect(made[0]!.size).toBe(4);
    expect(card()).toBeNull();
    expect(answers).toEqual([
      { type: 'file', id: 1, card: true },
      { type: 'file', id: 1, saved: true },
    ]);
    expect(document.querySelector('a[download]')).toBeNull();
  });

  it('gives up the address it made for the download', async () => {
    const { hand, revoked, t } = setup();
    hand(file());
    t.now += SAVE_ARMS_AFTER_MS;
    click('outer-file-save');
    expect(revoked).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(revoked).toEqual(['blob:test/1']);
  });

  it('a click a script made up saves nothing, and the card stays', () => {
    const { hand, downloads, answers, t } = setup({ trusted: (ev) => ev.isTrusted });
    hand(file());
    t.now += SAVE_ARMS_AFTER_MS;
    click('outer-file-save');
    expect(downloads).toEqual([]);
    expect(card()).not.toBeNull();
    expect(answers).toEqual([{ type: 'file', id: 1, card: true }]);
  });

  it('a click that lands as the card appears saves nothing', () => {
    const { hand, downloads, t } = setup();
    hand(file());
    t.now += SAVE_ARMS_AFTER_MS - 1;
    click('outer-file-save');
    expect(downloads).toEqual([]);
    expect(card()).not.toBeNull();
    t.now += 1;
    click('outer-file-save');
    expect(downloads).toHaveLength(1);
  });

  it('Cancel declines, with no download', () => {
    const { hand, downloads, answers } = setup();
    hand(file());
    click('outer-file-cancel');
    expect(card()).toBeNull();
    expect(downloads).toEqual([]);
    expect(answers[answers.length - 1]).toEqual({ type: 'file', id: 1, saved: false });
  });

  it('Escape declines, with no download, and is not heard by the page behind', () => {
    const { hand, downloads, answers } = setup();
    hand(file());
    const behind = vi.fn();
    document.addEventListener('keydown', behind);
    key('Escape');
    document.removeEventListener('keydown', behind);
    expect(card()).toBeNull();
    expect(downloads).toEqual([]);
    expect(answers[answers.length - 1]).toEqual({ type: 'file', id: 1, saved: false });
    expect(behind).not.toHaveBeenCalled();
  });

  it('Tab stays between the card’s two buttons', () => {
    const { hand } = setup();
    hand(file());
    key('Tab');
    expect(document.activeElement).toBe(document.getElementById('outer-file-save'));
    key('Tab');
    expect(document.activeElement).toBe(document.getElementById('outer-file-cancel'));
  });

  it('saves nothing when the frame’s world is no longer the one the card named', () => {
    const { hand, downloads, answers, world, t } = setup();
    hand(file());
    t.now += SAVE_ARMS_AFTER_MS;
    world.host = 'other.example';
    click('outer-file-save');
    expect(downloads).toEqual([]);
    expect(card()).toBeNull();
    expect(answers[answers.length - 1]).toEqual({ type: 'file', id: 1, saved: false });
  });
});

describe('one card at a time, and only so many', () => {
  it('refuses a second file while a card is up, and leaves the first as it was', () => {
    const { hand, answers } = setup();
    hand(file());
    hand(file({ id: 2, name: 'second.csv' }));
    expect(answers).toEqual([
      { type: 'file', id: 1, card: true },
      { type: 'file', id: 2, saved: false },
    ]);
    expect(document.querySelectorAll('#outer-file-card')).toHaveLength(1);
    expect(document.getElementById('outer-file-name')!.textContent).toBe('telemetry.csv');
  });

  it(`shows ${CARDS_PER_MINUTE} cards in a minute and refuses the next, until a minute has passed`, () => {
    const { hand, answers, t } = setup();
    for (let id = 1; id <= CARDS_PER_MINUTE; id++) {
      hand(file({ id }));
      expect(card()).not.toBeNull();
      click('outer-file-cancel');
      t.now += 1000;
    }
    hand(file({ id: 99 }));
    expect(card()).toBeNull();
    expect(answers[answers.length - 1]).toEqual({ type: 'file', id: 99, saved: false });
    t.now += 60_000;
    hand(file({ id: 100 }));
    expect(card()).not.toBeNull();
  });

  it('a refused file does not count toward the minute', () => {
    const { hand, t } = setup();
    for (let id = 1; id <= CARDS_PER_MINUTE * 3; id++) hand(file({ id, mime: 'text/html' }));
    t.now += 1;
    hand(file({ id: 500 }));
    expect(card()).not.toBeNull();
  });
});

describe('the card goes when its world does', () => {
  it('is taken down, declined, when the world is closed or replaced', () => {
    const { hand, handUps, answers, downloads } = setup();
    hand(file());
    handUps.drop();
    expect(card()).toBeNull();
    expect(document.getElementById('outer-file-back')).toBeNull();
    expect(downloads).toEqual([]);
    expect(answers[answers.length - 1]).toEqual({ type: 'file', id: 1, saved: false });
    // Nothing is up: dropping again does nothing.
    handUps.drop();
    expect(answers).toHaveLength(2);
  });

  it('is taken down when the frame takes its file back, and only by the frame and the file it was for', () => {
    const { hand, answers } = setup();
    hand(file({ id: 7 }));
    hand({ type: 'file', id: 8 });
    hand({ type: 'file', id: 7 }, { another: 'frame' });
    expect(card()).not.toBeNull();
    hand({ type: 'file', id: 7 });
    expect(card()).toBeNull();
    expect(answers[answers.length - 1]).toEqual({ type: 'file', id: 7, saved: false });
  });

  it('Escape after the card has gone is the page’s own again', () => {
    const { hand } = setup();
    hand(file());
    click('outer-file-cancel');
    const behind = vi.fn();
    document.addEventListener('keydown', behind);
    key('Escape');
    document.removeEventListener('keydown', behind);
    expect(behind).toHaveBeenCalledTimes(1);
  });
});

describe('why the page refused a file, in its own console', () => {
  function warnedSetup() {
    const warned: string[] = [];
    const answers: unknown[] = [];
    const handUps = createHandUps(document, { now: () => 1_000_000, trusted: () => true, warn: (m) => void warned.push(m) });
    made.push(handUps);
    const host: { now: string | null } = { now: 'worlds.example' };
    const hand = (data: unknown): void => handUps.heard(FRAME, data, () => host.now, { post: (a) => void answers.push(a) });
    return { warned, answers, hand, host };
  }

  it('names each reason a file gets no card', () => {
    const { warned, hand, host } = warnedSetup();
    hand(file({ id: 1, mime: 'text/html' }));
    hand(file({ id: 2, bytes: new ArrayBuffer(MAX_SAVE_BYTES + 1) }));
    hand(file({ id: 3, name: 'run.png' }));
    hand(file({ id: 4 }));
    hand(file({ id: 5 }));
    host.now = null;
    hand(file({ id: 6 }));
    expect(warned).toEqual([
      expect.stringContaining('its type is not one a world may save'),
      expect.stringContaining('its bytes are not a buffer, or too many'),
      expect.stringContaining('its name is not one the naming rules give'),
      expect.stringContaining('another file’s card is up'),
      expect.stringContaining('its frame is no longer the one on show'),
    ]);
  });

  it('says nothing of a file it shows a card for', () => {
    const { warned, hand } = warnedSetup();
    hand(file());
    expect(card()).not.toBeNull();
    expect(warned).toEqual([]);
  });
});
