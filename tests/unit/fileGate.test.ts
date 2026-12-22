// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * When a world's script may open a file dialog (script-interface §9.1):
 * only after the visitor's press, within five seconds of it, once per press,
 * one dialog at a time, and at most six in a minute.
 */
import { describe, expect, it } from 'vitest';
import { DIALOGS_PER_MINUTE, PRESS_WINDOW_MS, createFileGate, type Press } from '../../src/files/fileGate';

function setup() {
  const t = { now: 1_000_000 };
  const state: { press: Press | null } = { press: null };
  let n = 0;
  const gate = createFileGate({ now: () => t.now, press: () => state.press });
  const press = (): void => {
    state.press = { id: ++n, at: t.now };
  };
  return { t, gate, press, state };
}

describe('the gate a file dialog passes', () => {
  it('refuses when the visitor has pressed nothing', () => {
    const { gate } = setup();
    expect(gate.admit()).toEqual({ ok: false, why: 'no-press' });
  });

  it('admits a call that follows a press', () => {
    const { gate, press } = setup();
    press();
    expect(gate.admit().ok).toBe(true);
  });

  it('pins the window at five seconds: admitted at five, refused past it', () => {
    expect(PRESS_WINDOW_MS).toBe(5000);
    const a = setup();
    a.press();
    a.t.now += 5000;
    expect(a.gate.admit().ok).toBe(true);
    const b = setup();
    b.press();
    b.t.now += 5001;
    expect(b.gate.admit()).toEqual({ ok: false, why: 'late' });
  });

  it('refuses a press dated after now: a clock that went back opens nothing', () => {
    const { gate, state, t } = setup();
    state.press = { id: 1, at: t.now + 10 };
    expect(gate.admit()).toEqual({ ok: false, why: 'late' });
  });

  it('opens one dialog a press: a second call after the same press is refused, even once the first has closed', () => {
    const { gate, press } = setup();
    press();
    const first = gate.admit();
    expect(first.ok).toBe(true);
    if (first.ok) first.closed();
    expect(gate.admit()).toEqual({ ok: false, why: 'press-used' });
    press();
    expect(gate.admit().ok).toBe(true);
  });

  it('refuses a second dialog while one is open', () => {
    const { gate, press, state, t } = setup();
    press();
    const held = state.press;
    expect(gate.admit().ok).toBe(true);
    // The same press, or an older one put back, opens nothing while the dialog is up.
    expect(gate.admit()).toEqual({ ok: false, why: 'dialog-open' });
    state.press = { id: 'older', at: t.now - 1 };
    expect(gate.admit()).toEqual({ ok: false, why: 'dialog-open' });
    state.press = held;
    expect(gate.admit()).toEqual({ ok: false, why: 'dialog-open' });
  });

  it('takes a newer press on the world as the dialog having closed', () => {
    const { gate, press, t } = setup();
    press();
    expect(gate.admit().ok).toBe(true);
    t.now += 2000;
    press();
    expect(gate.admit().ok).toBe(true);
  });

  it('a script cannot open dialogs in a loop: a thousand calls after one press open one', () => {
    const { gate, press } = setup();
    press();
    let admitted = 0;
    for (let i = 0; i < 1000; i++) {
      const a = gate.admit();
      if (a.ok) {
        admitted++;
        a.closed();
      }
    }
    expect(admitted).toBe(1);
  });

  it('opens at most six in a minute, however often the visitor presses, and more once the minute has passed', () => {
    expect(DIALOGS_PER_MINUTE).toBe(6);
    const { gate, press, t } = setup();
    const open = (): boolean => {
      press();
      const a = gate.admit();
      if (a.ok) a.closed();
      return a.ok;
    };
    for (let i = 0; i < 6; i++) {
      expect(open(), `dialog ${i + 1}`).toBe(true);
      t.now += 1000;
    }
    press();
    expect(gate.admit()).toEqual({ ok: false, why: 'too-many' });
    // A refusal for the bound does not use the press up.
    t.now += 55_000;
    expect(gate.admit().ok).toBe(false);
    expect(open()).toBe(true);
  });
});
