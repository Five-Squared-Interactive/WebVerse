// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Loading the page again: its own to do on its own, its host's to do under
 * one, and nowhere in the app done any other way.
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createLoadAgain } from '../../src/host/loadAgain';
import { frameMessage, readFrameMessage } from '../../src/frame/frameMessages';

const src = join(__dirname, '../../src');
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function hostedWindow(top = false) {
  const posted: Array<{ raw: unknown; target: string }> = [];
  const reload = vi.fn();
  const win = { parent: { postMessage: (raw: unknown, target: string) => void posted.push({ raw, target }) } as unknown, location: { reload } };
  if (top) win.parent = win;
  return { win, posted, reload };
}

describe('on its own', () => {
  it('the page loads itself again, and tells nobody', () => {
    const { win, posted, reload } = hostedWindow();
    expect(createLoadAgain(win, false)()).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(posted).toEqual([]);
  });
});

describe('under a host', () => {
  it('the page never loads itself: it asks the page around it, in one word', async () => {
    const { win, posted, reload } = hostedWindow();
    expect(createLoadAgain(win, true)()).toBe(true);
    await settle();
    expect(reload).not.toHaveBeenCalled();
    expect(posted.map((p) => readFrameMessage(p.raw))).toEqual([{ type: 'again' }]);
    expect(posted[0]!.target).toBe('*');
  });

  it('for VR the word says so', async () => {
    const { win, posted, reload } = hostedWindow();
    expect(createLoadAgain(win, true, async () => frameMessage)({ vr: true })).toBe(true);
    await settle();
    expect(reload).not.toHaveBeenCalled();
    expect(posted.map((p) => readFrameMessage(p.raw))).toEqual([{ type: 'again', vr: true }]);
  });

  it('with no page around it there is nobody to ask, and it says so', async () => {
    const { win, posted, reload } = hostedWindow(true);
    expect(createLoadAgain(win, true)()).toBe(false);
    await settle();
    expect(reload).not.toHaveBeenCalled();
    expect(posted).toEqual([]);
  });

  it('a page around it that refuses the word is survived', async () => {
    const win = {
      parent: {
        postMessage: () => {
          throw new Error('gone');
        },
      },
      location: { reload: vi.fn() },
    };
    expect(createLoadAgain(win, true)()).toBe(true);
    await settle();
    expect(win.location.reload).not.toHaveBeenCalled();
  });
});

describe('each fresh start the app asks for goes that one way', () => {
  const main = readFileSync(join(src, 'main.ts'), 'utf8');

  it('the one way is made from how the page was started, before anything can ask', () => {
    expect(main).toContain("loadAgain = createLoadAgain(window, startMode.mode === 'hosted');");
  });

  it('a load that failed with no address to try again', () => {
    expect(main).toMatch(/onReload: \(failedUrl\) => \{[\s\S]{0,600}\} else \{\s*loadAgain\(\);\s*\}/);
  });

  it('a picture that stopped, at the same quality or at low', () => {
    expect(main).toMatch(/reload: \(low\) => \{\s*if \(low\) settingsController\.saveUserSettings\(\{ graphics: \{ quality: 'low' \} \}\);\s*loadAgain\(\);\s*\}/);
  });

  it('a device that changed between touch and a mouse', () => {
    expect(main).toContain('m.offerReloadOnSwitch(document, window, touchPrimary, () => void loadAgain())');
    expect(readFileSync(join(src, 'input/touchSwitch.ts'), 'utf8')).not.toMatch(/location/);
  });

  it('Enter VR where VR does not present', () => {
    expect(main).toContain('m.askHostForVr(document, () => loadAgain({ vr: true }))');
  });
});

describe('nothing else in the app loads its page again', () => {
  /** Every place a page is loaded again or sent elsewhere, outside the page that hosts (outer/), by file. */
  const found = new Map<string, number>();
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        if (relative(src, full).replace(/\\/g, '/') !== 'outer') walk(full);
      } else if (name.endsWith('.ts')) {
        // Code only: a comment may name them.
        const code = readFileSync(full, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
        const hits = code.match(/location\s*\.\s*(reload|replace|assign)\s*\(|location(\.href)?\s*=[^=]/g);
        if (hits) found.set(relative(src, full).replace(/\\/g, '/'), hits.length);
      }
    }
  };
  walk(src);

  it('but these, each a page that is never under a host when it does', () => {
    expect(Object.fromEntries([...found].sort(([a], [b]) => a.localeCompare(b)))).toEqual({
      // A published world's own page: it is the top page, with no host. The third is Reload on its bar in a headset.
      'boot/selfBootCore.ts': 3,
      // The one way: loading again, and loading again at the address with the word for WebGL2.
      'host/loadAgain.ts': 2,
      // The converter, in the window of its own or on the app's page on its own. A frame under a host is refused
      // before either (below).
      'import/blendImport.ts': 2,
      'import/blendWindow.ts': 1,
      // VR on a page on its own; under a host the app asks instead (above).
      'xr/vrReload.ts': 1,
    });
  });
});

describe('again in WebGL2, after a start that failed on WebGPU', () => {
  it('on its own the page loads again at its address with the word for that engine, its place kept', () => {
    const went: string[] = [];
    const win = { parent: null as unknown, location: { href: 'https://site.example/app.html?bar=1#world-url=x', reload: vi.fn(), replace: (to: string) => void went.push(to) } };
    win.parent = win;
    expect(createLoadAgain(win, false)({ webgl2: true })).toBe(true);
    expect(went).toEqual(['https://site.example/app.html?bar=1&engine=webgl2#world-url=x']);
    expect(win.location.reload).not.toHaveBeenCalled();
  });

  it('under a host it asks, and the word says so', async () => {
    const { win, posted, reload } = hostedWindow();
    expect(createLoadAgain(win, true)({ webgl2: true })).toBe(true);
    await settle();
    expect(reload).not.toHaveBeenCalled();
    expect(posted.map((p) => readFrameMessage(p.raw))).toEqual([{ type: 'again', webgl2: true }]);
  });
});
