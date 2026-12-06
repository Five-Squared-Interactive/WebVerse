// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The note Auto shows when it changes the quality. It runs inside the render loop's frame, so it must never throw:
 * a throw there stops every frame after it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QUALITY_NOTE_ID, showQualityNote } from '../../src/settings/qualityNote';

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('the quality note (test 1)', () => {
  it('uses the page timers as a browser requires: called on the window, never as a method of another object', () => {
    // A browser's setTimeout refuses to be called with any `this` but the window: "Illegal invocation".
    const real = globalThis.setTimeout;
    const strict = function (this: unknown, fn: () => void, ms?: number) {
      if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
      return real(fn, ms);
    };
    vi.stubGlobal('setTimeout', strict);
    expect(() => showQualityNote(document, 'low', 'down')).not.toThrow();
    expect(document.getElementById(QUALITY_NOTE_ID)?.textContent).toContain('low');
  });
});
