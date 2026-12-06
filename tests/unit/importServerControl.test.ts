// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A page that only reads the files kept for an import (the window that hands a converted world back) needs the
 * import server's store, not its control of the page. A worker already active never claims a page it did not
 * control when that page loaded, so waiting for control there waits for ever.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ensureImportServer } from '../../src/import/importServer';

afterEach(() => vi.unstubAllGlobals());

/** A secure page whose import worker is active but does not control it, and never will. */
function uncontrolledPage(): Window {
  vi.stubGlobal('caches', { open: async () => ({}) });
  const serviceWorker = {
    controller: null,
    register: async () => ({ scope: 'https://blender.example/' }),
    ready: Promise.resolve({}),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  return { navigator: { serviceWorker }, isSecureContext: true, document: { baseURI: 'https://blender.example/import.html' } } as unknown as Window;
}

const within = <T,>(p: Promise<T>, ms: number): Promise<T | 'waited'> =>
  Promise.race([p, new Promise<'waited'>((r) => setTimeout(() => r('waited'), ms))]);

describe('the import server for a page that only reads what was kept (test 1)', () => {
  it('is ready at once without control of the page', async () => {
    const got = await within(ensureImportServer(uncontrolledPage(), { control: false }), 200);
    expect(got).not.toBe('waited');
    expect((got as { scopeUrl: string }).scopeUrl).toBe('https://blender.example/');
  });

  it('still waits for control by default, where the page fetches through the worker', async () => {
    expect(await within(ensureImportServer(uncontrolledPage()), 200)).toBe('waited');
  });
});
