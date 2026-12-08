// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * A Blender file handed to a page under a host. Converting on the page
 * itself loads the page again, and a host lets go of a frame that does:
 * so the file is refused in words, before anything is fetched or loaded.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UNDER_HOST, importBlend, underHost } from '../../src/import/blendImport';

const realOrigin = Object.getOwnPropertyDescriptor(window, 'origin');

afterEach(() => {
  if (realOrigin) Object.defineProperty(window, 'origin', realOrigin);
  else Reflect.deleteProperty(window, 'origin');
  document.body.innerHTML = '';
});

describe('a Blender file handed to a page under a host', () => {
  it('a page with no rights is one a host runs', () => {
    expect(underHost({ origin: 'null' })).toBe(true);
    expect(underHost({ origin: 'https://site.example' })).toBe(false);
    expect(underHost({})).toBe(false);
  });

  it('is refused in words before anything is fetched or loaded again', async () => {
    Object.defineProperty(window, 'origin', { value: 'null', configurable: true });
    const before = window.location.href;
    const fetched = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('not asked'));
    try {
      await importBlend(document, { name: 'room.blend', bytes: new Uint8Array(4) } as never, new Map(), {} as never);
      expect(fetched).not.toHaveBeenCalled();
      expect(document.body.textContent).toContain('Cannot open room.blend here');
      expect(document.body.textContent).toContain(UNDER_HOST);
      expect(window.location.href).toBe(before);
    } finally {
      fetched.mockRestore();
    }
  });
});
