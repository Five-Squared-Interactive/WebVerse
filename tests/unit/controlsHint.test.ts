// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The controls hint. Shell chrome, DOM only: on a world's first visit
 * in this browser it says how to look, move, jump and fly, from the LIVE
 * bindings; the first click or key puts it away for good (remembered); the
 * `help` binding brings it back. A setting turns it off for embedders.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SHELL_SETTINGS, type ShellSettings } from '../../src/settings/shellSettings';
import {
  CONTROLS_HINT_ID,
  CONTROLS_HINT_SEEN_KEY,
  controlsHintLines,
  createControlsHint,
  keyLabel,
} from '../../src/feedback/controlsHint';

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => (m.has(k) ? (m.get(k) as string) : null),
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

const withSettings = (over: Partial<ShellSettings> = {}): ShellSettings => ({ ...DEFAULT_SHELL_SETTINGS, ...over });
const shown = (): boolean => {
  const el = document.getElementById(CONTROLS_HINT_ID);
  return el !== null && el.getAttribute('data-webverse-hint-state') === 'shown';
};

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('the controls hint lines (#380)', () => {
  it('names keys the way a person reads them', () => {
    expect(keyLabel('KeyW')).toBe('W');
    expect(keyLabel('Space')).toBe('Space');
    expect(keyLabel('ShiftLeft')).toBe('Shift');
    expect(keyLabel('Digit1')).toBe('1');
    expect(keyLabel('Backquote')).toBe('`');
  });

  it('comes from the live bindings: a rebound key shows as rebound', () => {
    const plain = controlsHintLines(DEFAULT_SHELL_SETTINGS.bindings, false).join('\n');
    expect(plain).toMatch(/W A S D/);
    expect(plain).toMatch(/Space/);
    expect(plain).toMatch(/\bF\b.*fly/i);
    expect(plain).toMatch(/Esc/);
    expect(plain).toMatch(/Shift to run/);
    expect(plain).toMatch(/\bH\b/);
    const rebound = controlsHintLines({ ...DEFAULT_SHELL_SETTINGS.bindings, forward: ['KeyZ'], flyToggle: ['KeyG'] }, false).join('\n');
    expect(rebound).toMatch(/Z A S D/);
    expect(rebound).toMatch(/\bG\b.*fly/i);
    expect(rebound).not.toMatch(/\bF\b.*fly/i);
  });

  it('says it the touch way on a touch device', () => {
    const touch = controlsHintLines(DEFAULT_SHELL_SETTINGS.bindings, true).join('\n');
    expect(touch).toMatch(/stick/i); // looking is the right stick, not a drag
    expect(touch).not.toMatch(/W A S D/);
  });
});

describe('when the hint shows (#380)', () => {
  it('first-visit: shows on the first world, not after the seen mark', () => {
    const storage = memoryStorage();
    const hint = createControlsHint(document, { settings: () => withSettings(), storage, touch: false });
    hint.onWorldEntered();
    expect(shown()).toBe(true);
    hint.dismiss();
    expect(shown()).toBe(false);
    expect(storage.getItem(CONTROLS_HINT_SEEN_KEY)).not.toBeNull();
    hint.dispose();

    const again = createControlsHint(document, { settings: () => withSettings(), storage, touch: false });
    again.onWorldEntered();
    expect(shown()).toBe(false);
    again.toggle(); // the help key brings it back
    expect(shown()).toBe(true);
    again.dispose();
  });

  it('never: shows nothing, even on the help key', () => {
    const hint = createControlsHint(document, {
      settings: () => withSettings({ hints: { controls: 'never' } }),
      storage: memoryStorage(),
      touch: false,
    });
    hint.onWorldEntered();
    hint.toggle();
    expect(shown()).toBe(false);
  });

  it('always: shows on every world, seen mark or not', () => {
    const storage = memoryStorage();
    storage.setItem(CONTROLS_HINT_SEEN_KEY, '1');
    const hint = createControlsHint(document, {
      settings: () => withSettings({ hints: { controls: 'always' } }),
      storage,
      touch: false,
    });
    hint.onWorldEntered();
    expect(shown()).toBe(true);
  });

  it('works with no storage at all (private window): shows, and dismiss does not throw', () => {
    const hint = createControlsHint(document, { settings: () => withSettings(), storage: undefined, touch: false });
    hint.onWorldEntered();
    expect(shown()).toBe(true);
    expect(() => hint.dismiss()).not.toThrow();
  });

  it('the first click or key dismisses it, and the event still reaches the page', () => {
    const hint = createControlsHint(document, { settings: () => withSettings(), storage: memoryStorage(), touch: false });
    hint.onWorldEntered();
    let reached = 0;
    document.addEventListener('keydown', () => reached++);
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', bubbles: true }));
    expect(shown()).toBe(false);
    expect(reached).toBe(1);
  });

  it('the help key (live binding) opens and closes it, and never counts as a dismissal', () => {
    const storage = memoryStorage();
    storage.setItem(CONTROLS_HINT_SEEN_KEY, '1');
    let bindings = DEFAULT_SHELL_SETTINGS.bindings;
    const hint = createControlsHint(document, { settings: () => withSettings({ bindings }), storage, touch: false });
    hint.onWorldEntered();
    expect(shown()).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyH', bubbles: true }));
    expect(shown()).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyH', bubbles: true }));
    expect(shown()).toBe(false);
    bindings = { ...bindings, help: ['Slash'] };
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Slash', bubbles: true }));
    expect(shown()).toBe(true);
  });
});

// On touch, looking is the right stick, not a drag. The touch hint names
// both sticks and the buttons above them.
describe('the touch hint is true (#425 test 4)', () => {
  it('names the look stick and the buttons, and never says drag', () => {
    const text = controlsHintLines(DEFAULT_SHELL_SETTINGS.bindings, true).join(' ');
    expect(text).not.toMatch(/drag/i);
    expect(text).toMatch(/right stick/i);
    expect(text).toMatch(/left stick/i);
    expect(text).toMatch(/Jump/);
    expect(text).toMatch(/Chat/);
  });
});
