// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The dialogs a world's files go through, in a browser (script-interface
 * §9.2, §9.3).
 *
 * Saving uses the browser's own save dialog where it has one. Where it does
 * not, or refuses, the shell asks in a card of its own that names the file
 * and its size, and the download starts from the visitor's click on Save:
 * a file is never written on a script's word alone. Opening always uses the
 * browser's own file chooser.
 *
 * Nothing here decides whether a dialog may be shown (`fileGate.ts`) or what
 * the file may be called (`fileRules.ts`); the name it is given is already
 * safe, and is still only ever set as text.
 */

/** A file the visitor picked: its own name, its length, and its bytes when asked for. */
export interface PickedFile {
  readonly name: string;
  readonly size: number;
  bytes(): Promise<Uint8Array>;
}

export interface SaveRequest {
  /** The name offered, already made safe. */
  name: string;
  type: string;
  extensions: readonly string[];
  /** What the dialog calls the type. */
  label: string;
  data: Blob;
}

export interface FileDialogs {
  /** Whether a file can be saved from this page at all. Absent: it can. */
  canSave?(): boolean;
  /** Offers the file; true once the visitor agreed to save it. */
  save(request: SaveRequest): Promise<boolean>;
  /** Asks for one file; null when the visitor picked none. */
  open(request: { accept: string }): Promise<PickedFile | null>;
  /** Takes down anything still showing. */
  dispose(): void;
}

interface SavePickerWindow {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types: Array<{ description: string; accept: Record<string, string[]> }>;
  }) => Promise<{ createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }> }>;
}

/**
 * Whether this page can hand the browser a file to save. A framed page may be sandboxed, and a sandboxed frame's
 * downloads are dropped without a word unless its host allowed them, which the page cannot find out; the browser's
 * own save dialog is refused to a frame of another origin as well. So a framed page is taken as unable to save, and
 * a world is told no rather than told a file was saved that was not.
 */
export function canSaveFrom(win: Window): boolean {
  try {
    return win.top === win.self;
  } catch {
    return false;
  }
}

const sizeWords = (bytes: number): string =>
  bytes < 1024 ? `${bytes} bytes` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

export function createBrowserDialogs(
  doc: Document = document,
  win: Window = window,
  // Whether a click is the visitor's own: one a script made up is not. A test, which can only make clicks up, says so.
  trusted: (ev: Event) => boolean = (ev) => ev.isTrusted,
  /** Hears why a save answered false, in a few words: what closed which dialog, or what failed. */
  said: (why: string) => void = () => undefined,
): FileDialogs {
  const showing = new Set<() => void>();
  const nameOf = (err: unknown): string => (err as { name?: string } | null)?.name || (err instanceof Error ? err.message : String(err));

  /** The shell's own card: the file's name and size, Save and Cancel. Resolves true on Save, from inside that click. */
  const askToSave = (request: SaveRequest): Promise<boolean> =>
    new Promise<boolean>((resolve) => {
      const el = (tag: string, attrs: Record<string, string>, text?: string): HTMLElement => {
        const node = doc.createElement(tag);
        for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
        if (text !== undefined) node.textContent = text;
        return node;
      };
      // The backdrop takes every press while the card is up, so nothing behind it is pressed by mistake.
      const backdrop = el('div', { 'data-webverse-file-save': '' });
      backdrop.style.cssText = 'position:fixed;inset:0;z-index:40;background:rgba(0,0,0,0.45);pointer-events:auto;';
      const card = el('div', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'This world offers a file to save' });
      card.style.cssText =
        'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:min(420px,92vw);box-sizing:border-box;' +
        'padding:14px 16px;border-radius:8px;background:var(--webverse-feedback-bg,#101014);' +
        'color:var(--webverse-feedback-fg,#dfe3ea);border:1px solid rgba(223,227,234,0.35);' +
        'font:14px/1.45 system-ui,sans-serif;text-align:left;box-shadow:0 8px 30px rgba(0,0,0,0.5);';
      const heading = el('p', {}, 'This world offers a file to save:');
      heading.style.cssText = 'margin:0 0 8px;';
      const name = el('p', { 'data-webverse-file-name': '' }, request.name);
      name.style.cssText = 'margin:0 0 4px;font-weight:600;overflow-wrap:anywhere;';
      const detail = el('p', { 'data-webverse-file-detail': '' }, `${request.label}, ${sizeWords(request.data.size)}`);
      detail.style.cssText = 'margin:0 0 12px;font-size:12px;opacity:0.75;';
      const buttons = el('div', {});
      buttons.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;';
      const button = (attr: string, text: string): HTMLElement => {
        const b = el('button', { type: 'button', [attr]: '' }, text);
        b.style.cssText =
          'font:inherit;color:inherit;background:transparent;border:1px solid currentColor;border-radius:4px;' +
          'padding:3px 14px;cursor:pointer;';
        return b;
      };
      const cancel = button('data-webverse-file-cancel', 'Cancel');
      const save = button('data-webverse-file-confirm', 'Save');
      buttons.append(cancel, save);
      card.append(heading, name, detail, buttons);
      backdrop.appendChild(card);

      let done = false;
      const onKey = (ev: Event): void => {
        if ((ev as KeyboardEvent).key === 'Escape') decline('Escape');
      };
      const finish = (agreed: boolean): void => {
        if (done) return;
        done = true;
        showing.delete(takeDown);
        doc.removeEventListener('keydown', onKey, true);
        backdrop.remove();
        resolve(agreed);
      };
      const decline = (how: string): void => {
        if (done) return;
        said(`the visitor declined the client’s save card (${how})`);
        finish(false);
      };
      const takeDown = (): void => {
        if (!done) said('the world closed before the visitor answered the client’s save card');
        finish(false);
      };
      cancel.addEventListener('click', () => decline('Cancel'));
      backdrop.addEventListener('click', (ev) => {
        if (ev.target === backdrop) decline('a click beside the card');
      });
      save.addEventListener('click', (ev) => {
        if (!trusted(ev)) return;
        const url = URL.createObjectURL(request.data);
        const link = doc.createElement('a');
        link.href = url;
        link.download = request.name;
        link.rel = 'noopener';
        link.style.display = 'none';
        doc.body.appendChild(link);
        link.click();
        link.remove();
        // The browser reads the address as the download starts; it is given up once that has had time to happen.
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        finish(true);
      });
      doc.addEventListener('keydown', onKey, true);
      showing.add(takeDown);
      doc.body.appendChild(backdrop);
      // Cancel has the focus, so a key pressed by habit declines.
      cancel.focus();
    });

  return {
    canSave: () => canSaveFrom(win),

    async save(request) {
      const picker = (win as unknown as SavePickerWindow).showSaveFilePicker;
      if (typeof picker === 'function') {
        let handle;
        try {
          handle = await picker.call(win, {
            suggestedName: request.name,
            types: [{ description: request.label, accept: { [request.type]: [...request.extensions] } }],
          });
        } catch (err) {
          // The visitor closed the browser's dialog: declined. Any other failure (no such dialog in this frame, or
          // the browser did not count the press) falls to the shell's own card, which asks again.
          if ((err as { name?: string } | null)?.name === 'AbortError') {
            said('the browser’s save dialog was closed without saving (AbortError)');
            return false;
          }
          handle = undefined;
        }
        if (handle) {
          try {
            const writable = await handle.createWritable();
            await writable.write(request.data);
            await writable.close();
            return true;
          } catch (err) {
            said(`the file could not be written where the visitor chose (${nameOf(err)})`);
            return false;
          }
        }
      }
      return askToSave(request);
    },

    open(request) {
      // Where the browser says the visitor has not just acted, its chooser would not open and nothing would ever
      // answer: nothing is picked.
      const activation = (win.navigator as { userActivation?: { isActive?: boolean } } | undefined)?.userActivation;
      if (activation && activation.isActive === false) return Promise.resolve(null);
      return new Promise<PickedFile | null>((resolve) => {
        const input = doc.createElement('input');
        input.type = 'file';
        if (request.accept) input.accept = request.accept;
        input.style.display = 'none';
        let done = false;
        const finish = (file: PickedFile | null): void => {
          if (done) return;
          done = true;
          showing.delete(takeDown);
          input.remove();
          resolve(file);
        };
        const takeDown = (): void => finish(null);
        input.addEventListener('change', () => {
          const file = input.files?.[0];
          if (!file) return finish(null);
          finish({
            name: file.name,
            size: file.size,
            bytes: async () => new Uint8Array(await file.arrayBuffer()),
          });
        });
        input.addEventListener('cancel', () => finish(null));
        showing.add(takeDown);
        doc.body.appendChild(input);
        input.click();
      });
    },

    dispose() {
      for (const takeDown of [...showing]) takeDown();
    },
  };
}
