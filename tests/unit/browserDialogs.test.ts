// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The dialogs a world's files go through, in a page (script-interface §9.2,
 * §9.3):
 *
 *  - saving uses the browser's own save dialog where there is one, offering
 *    the safe name and the one type;
 *  - where there is none, or it refuses, the shell's own card names the file
 *    and its size, and only the visitor's click on Save starts the download;
 *    Cancel, Escape, the backdrop and a made-up click save nothing;
 *  - the name is only ever shown as text;
 *  - opening uses the browser's file chooser, for one file, and answers
 *    null when the visitor cancels or the browser says they have not acted.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canSaveFrom, createBrowserDialogs, type SaveRequest } from '../../src/files/browserDialogs';

const request = (over: Partial<SaveRequest> = {}): SaveRequest => ({
  name: 'telemetry.csv',
  type: 'text/csv',
  extensions: ['.csv'],
  label: 'Comma-separated values',
  data: new Blob(['a,b\n'], { type: 'text/csv' }),
  ...over,
});

const card = (): HTMLElement | null => document.querySelector('[data-webverse-file-save]');
const click = (selector: string): void => {
  document.querySelector<HTMLElement>(selector)!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
};
const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A window with or without the browser's save dialog, and downloads recorded instead of started. */
function page(o: { picker?: (options: unknown) => Promise<unknown>; activation?: boolean } = {}) {
  const downloads: Array<{ name: string; href: string }> = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ name: this.download, href: this.href });
  });
  const made: Blob[] = [];
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => (made.push(b), 'blob:test/1'), revokeObjectURL: () => undefined }));
  const win = {
    ...(o.picker ? { showSaveFilePicker: o.picker } : {}),
    navigator: o.activation === undefined ? {} : { userActivation: { isActive: o.activation } },
  } as unknown as Window;
  Object.assign(win, { top: win, self: win });
  return { downloads, made, win };
}

describe('whether a page can save a file', () => {
  it('can, as a page of its own; cannot, as a frame in another page, with an origin or without', () => {
    const top = { origin: 'https://w.example' } as unknown as Window;
    Object.assign(top, { top, self: top });
    expect(canSaveFrom(top)).toBe(true);
    const framed = { origin: 'https://frame.example', top } as unknown as Window;
    Object.assign(framed, { self: framed });
    expect(canSaveFrom(framed)).toBe(false);
    const sandboxed = { origin: 'null', top } as unknown as Window;
    Object.assign(sandboxed, { self: sandboxed });
    expect(canSaveFrom(sandboxed)).toBe(false);
    expect(createBrowserDialogs(document, sandboxed).canSave!()).toBe(false);
    expect(createBrowserDialogs(document, top).canSave!()).toBe(true);
  });

  it('cannot, where the page may not even ask', () => {
    const closed = {
      get top(): Window {
        throw new Error('denied');
      },
    } as unknown as Window;
    expect(canSaveFrom(closed)).toBe(false);
  });
});

describe('saving through the browser’s own dialog', () => {
  it('offers the name and the one type, writes the data, and answers true', async () => {
    const written: Blob[] = [];
    let closed = 0;
    const picker = vi.fn(async () => ({
      createWritable: async () => ({ write: async (b: Blob) => void written.push(b), close: async () => void closed++ }),
    }));
    const { win, downloads } = page({ picker });
    const dialogs = createBrowserDialogs(document, win, () => true);
    const data = new Blob(['a,b\n']);
    expect(await dialogs.save(request({ data }))).toBe(true);
    expect(picker).toHaveBeenCalledWith({ suggestedName: 'telemetry.csv', types: [{ description: 'Comma-separated values', accept: { 'text/csv': ['.csv'] } }] });
    expect(written).toEqual([data]);
    expect(closed).toBe(1);
    expect(card()).toBeNull();
    expect(downloads).toHaveLength(0);
  });

  it('answers false when the visitor closes it, and shows nothing of its own', async () => {
    const { win, downloads } = page({ picker: async () => Promise.reject(Object.assign(new Error('closed'), { name: 'AbortError' })) });
    expect(await createBrowserDialogs(document, win, () => true).save(request())).toBe(false);
    expect(card()).toBeNull();
    expect(downloads).toHaveLength(0);
  });

  it('answers false when the file cannot be written', async () => {
    const { win } = page({ picker: async () => ({ createWritable: async () => Promise.reject(new Error('disk full')) }) });
    expect(await createBrowserDialogs(document, win, () => true).save(request())).toBe(false);
    expect(card()).toBeNull();
  });

  it('falls to the shell’s own card when the browser refuses to show its dialog', async () => {
    const { win, downloads } = page({ picker: async () => Promise.reject(Object.assign(new Error('not allowed'), { name: 'SecurityError' })) });
    const saving = createBrowserDialogs(document, win, () => true).save(request());
    await settle();
    expect(card()).not.toBeNull();
    expect(downloads).toHaveLength(0);
    click('[data-webverse-file-cancel]');
    expect(await saving).toBe(false);
  });
});

describe('saving through the shell’s own card', () => {
  it('names the file and its size, and downloads nothing until Save is clicked', async () => {
    const { win, downloads, made } = page();
    const data = new Blob([new Uint8Array(2048)]);
    const saving = createBrowserDialogs(document, win, () => true).save(request({ data }));
    await settle();
    expect(card()!.querySelector('[role="dialog"]')!.getAttribute('aria-modal')).toBe('true');
    expect(document.querySelector('[data-webverse-file-name]')!.textContent).toBe('telemetry.csv');
    expect(document.querySelector('[data-webverse-file-detail]')!.textContent).toBe('Comma-separated values, 2.0 KB');
    expect(downloads).toHaveLength(0);
    click('[data-webverse-file-confirm]');
    expect(await saving).toBe(true);
    expect(downloads).toEqual([{ name: 'telemetry.csv', href: 'blob:test/1' }]);
    expect(made).toEqual([data]);
    expect(card()).toBeNull();
    expect(document.querySelector('a')).toBeNull();
  });

  it('saves nothing on Cancel, on Escape, or on a click on the backdrop', async () => {
    for (const decline of [
      () => click('[data-webverse-file-cancel]'),
      () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
      () => click('[data-webverse-file-save]'),
    ]) {
      const { win, downloads } = page();
      const saving = createBrowserDialogs(document, win, () => true).save(request());
      await settle();
      decline();
      expect(await saving).toBe(false);
      expect(downloads).toHaveLength(0);
      expect(card()).toBeNull();
      vi.restoreAllMocks();
    }
  });

  it('does not save on a click the browser does not vouch for', async () => {
    const { win, downloads } = page();
    // The default: only a click the browser marks as the visitor's own. One made by code is not.
    const dialogs = createBrowserDialogs(document, win);
    const saving = dialogs.save(request());
    await settle();
    click('[data-webverse-file-confirm]');
    await settle();
    expect(downloads).toHaveLength(0);
    expect(card()).not.toBeNull();
    dialogs.dispose();
    expect(await saving).toBe(false);
    expect(card()).toBeNull();
  });

  it('shows the name as text, never as markup', async () => {
    const { win } = page();
    const saving = createBrowserDialogs(document, win, () => true).save(request({ name: '<img src=x onerror=alert(1)>.txt' }));
    await settle();
    expect(document.querySelector('[data-webverse-file-name]')!.textContent).toBe('<img src=x onerror=alert(1)>.txt');
    expect(document.querySelector('img')).toBeNull();
    click('[data-webverse-file-cancel]');
    await saving;
  });

  it('puts the focus on Cancel, so a key pressed by habit declines', async () => {
    const { win } = page();
    const saving = createBrowserDialogs(document, win, () => true).save(request());
    await settle();
    expect(document.activeElement).toBe(document.querySelector('[data-webverse-file-cancel]'));
    click('[data-webverse-file-cancel]');
    await saving;
  });
});

describe('opening through the browser’s file chooser', () => {
  const chooser = (): HTMLInputElement | null => document.querySelector('input[type="file"]');

  it('asks for one file of the types offered, and answers its name, size and bytes', async () => {
    const { win } = page({ activation: true });
    const clicked = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    const opening = createBrowserDialogs(document, win).open({ accept: '.csv,text/csv' });
    const input = chooser()!;
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(input.accept).toBe('.csv,text/csv');
    expect(input.multiple).toBe(false);
    const file = new File(['a,b\n'], 'plan.csv', { type: 'text/csv' });
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new Event('change'));
    const picked = (await opening)!;
    expect(picked.name).toBe('plan.csv');
    expect(picked.size).toBe(4);
    expect(new TextDecoder().decode(await picked.bytes())).toBe('a,b\n');
    expect(chooser()).toBeNull();
  });

  it('answers null when the visitor cancels', async () => {
    const { win } = page({ activation: true });
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    const opening = createBrowserDialogs(document, win).open({ accept: '' });
    expect(chooser()!.hasAttribute('accept')).toBe(false);
    chooser()!.dispatchEvent(new Event('cancel'));
    expect(await opening).toBeNull();
    expect(chooser()).toBeNull();
  });

  it('opens no chooser where the browser says the visitor has not just acted', async () => {
    const { win } = page({ activation: false });
    const clicked = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    expect(await createBrowserDialogs(document, win).open({ accept: '' })).toBeNull();
    expect(clicked).not.toHaveBeenCalled();
    expect(chooser()).toBeNull();
  });

  it('answers null for a chooser still waiting when the world goes', async () => {
    const { win } = page({ activation: true });
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    const dialogs = createBrowserDialogs(document, win);
    const opening = dialogs.open({ accept: '' });
    dialogs.dispose();
    expect(await opening).toBeNull();
    expect(chooser()).toBeNull();
  });
});

describe('why a save answered false, said to the file code', () => {
  const saidBy = (win: Window, said: string[]) => createBrowserDialogs(document, win, () => true, (why) => void said.push(why));

  it('says the browser’s dialog was closed, and that the file could not be written', async () => {
    const said: string[] = [];
    expect(await saidBy(page({ picker: async () => Promise.reject(Object.assign(new Error('closed'), { name: 'AbortError' })) }).win, said).save(request())).toBe(false);
    expect(await saidBy(page({ picker: async () => ({ createWritable: async () => Promise.reject(Object.assign(new Error('full'), { name: 'QuotaExceededError' })) }) }).win, said).save(request())).toBe(false);
    expect(said).toEqual([
      'the browser’s save dialog was closed without saving (AbortError)',
      'the file could not be written where the visitor chose (QuotaExceededError)',
    ]);
  });

  it('says how the visitor declined the client’s card, and that a world closed under it', async () => {
    const said: string[] = [];
    for (const decline of [
      () => click('[data-webverse-file-cancel]'),
      () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
      () => click('[data-webverse-file-save]'),
    ]) {
      const saving = saidBy(page().win, said).save(request());
      await settle();
      decline();
      expect(await saving).toBe(false);
      vi.restoreAllMocks();
    }
    const dialogs = saidBy(page().win, said);
    const saving = dialogs.save(request());
    await settle();
    dialogs.dispose();
    expect(await saving).toBe(false);
    expect(said).toEqual([
      'the visitor declined the client’s save card (Cancel)',
      'the visitor declined the client’s save card (Escape)',
      'the visitor declined the client’s save card (a click beside the card)',
      'the world closed before the visitor answered the client’s save card',
    ]);
  });

  it('says nothing when the file was saved', async () => {
    const said: string[] = [];
    const saving = saidBy(page().win, said).save(request());
    await settle();
    click('[data-webverse-file-confirm]');
    expect(await saving).toBe(true);
    expect(said).toEqual([]);
  });
});
