// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tests: the Enter-VR DOM shell control
// (src/xr/enterVrButton.ts). Support-gated visibility (hidden when VR is
// unavailable → nothing else changes), world-loaded enablement, the
// Enter/Exit label flip, and focus-restore to the canvas. DOM-only.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEnterVrButton,
  ENTER_VR_BUTTON_ID,
  type EnterVrButton,
} from '../../src/xr/enterVrButton';

let btn: EnterVrButton | undefined;

function el(): HTMLButtonElement {
  const node = document.getElementById(ENTER_VR_BUTTON_ID) as HTMLButtonElement | null;
  if (!node) throw new Error('button missing');
  return node;
}

beforeEach(() => {
  document.body.innerHTML = '<canvas id="renderCanvas" tabindex="0"></canvas>';
});

afterEach(() => {
  btn?.dispose();
  btn = undefined;
  document.body.innerHTML = '';
});

describe('enterVrButton gating (NFR8 + FR16)', () => {
  it('is hidden until WebXR is available (nothing else changes)', () => {
    btn = createEnterVrButton(document, { onEnter: () => {}, onExit: () => {} });
    expect(el().style.display).toBe('none');
    expect(el().getAttribute('data-webverse-xr-state')).toBe('hidden');
  });

  it('is shown but disabled when available with no world loaded', () => {
    btn = createEnterVrButton(document, { onEnter: () => {}, onExit: () => {} });
    btn.setAvailable(true);
    expect(el().style.display).not.toBe('none');
    expect(el().disabled).toBe(true);
    expect(el().getAttribute('aria-disabled')).toBe('true');
    expect(el().getAttribute('data-webverse-xr-state')).toBe('disabled');
  });

  it('is enabled once available AND a world is loaded', () => {
    btn = createEnterVrButton(document, { onEnter: () => {}, onExit: () => {} });
    btn.setAvailable(true);
    btn.setWorldLoaded(true);
    expect(el().disabled).toBe(false);
    expect(el().getAttribute('aria-disabled')).toBe('false');
    expect(el().getAttribute('data-webverse-xr-state')).toBe('ready');
    expect(el().textContent).toBe('Enter VR');
  });

  it('re-hides (setAvailable false) even with a world loaded — WebGPU/no-XR path', () => {
    btn = createEnterVrButton(document, { onEnter: () => {}, onExit: () => {} });
    btn.setAvailable(true);
    btn.setWorldLoaded(true);
    btn.setAvailable(false);
    expect(el().style.display).toBe('none');
  });
});

describe('enterVrButton actions + label', () => {
  it('fires onEnter on click when enabled', () => {
    const onEnter = vi.fn();
    btn = createEnterVrButton(document, { onEnter, onExit: () => {} });
    btn.setAvailable(true);
    btn.setWorldLoaded(true);
    el().click();
    expect(onEnter).toHaveBeenCalledOnce();
  });

  it('does NOT fire onEnter when disabled (no world)', () => {
    const onEnter = vi.fn();
    btn = createEnterVrButton(document, { onEnter, onExit: () => {} });
    btn.setAvailable(true);
    el().click();
    expect(onEnter).not.toHaveBeenCalled();
  });

  it('flips to "Exit VR" while presenting and fires onExit on click', () => {
    const onEnter = vi.fn();
    const onExit = vi.fn();
    btn = createEnterVrButton(document, { onEnter, onExit });
    btn.setAvailable(true);
    btn.setWorldLoaded(true);
    btn.setPresenting(true);
    expect(el().textContent).toBe('Exit VR');
    expect(el().getAttribute('data-webverse-xr-state')).toBe('presenting');
    el().click();
    expect(onExit).toHaveBeenCalledOnce();
    expect(onEnter).not.toHaveBeenCalled();
  });

  it('restores focus to the canvas when it hides while focused', () => {
    btn = createEnterVrButton(document, { onEnter: () => {}, onExit: () => {} });
    btn.setAvailable(true);
    btn.setWorldLoaded(true);
    el().focus();
    expect(document.activeElement).toBe(el());
    btn.setAvailable(false); // hides
    expect(document.activeElement).toBe(document.getElementById('renderCanvas'));
  });

  it('a throwing handler does not escape (shell stays alive)', () => {
    btn = createEnterVrButton(document, {
      onEnter: () => {
        throw new Error('handler boom');
      },
      onExit: () => {},
    });
    btn.setAvailable(true);
    btn.setWorldLoaded(true);
    expect(() => el().click()).not.toThrow();
  });

  it('dispose removes the button from the DOM', () => {
    btn = createEnterVrButton(document, { onEnter: () => {}, onExit: () => {} });
    btn.dispose();
    btn = undefined;
    expect(document.getElementById(ENTER_VR_BUTTON_ID)).toBeNull();
  });
});
