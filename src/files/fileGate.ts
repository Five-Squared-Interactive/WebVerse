// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Whether a world's script may open a file dialog now (script-interface
 * §9.1). A dialog follows the visitor's own press, so a script cannot raise
 * one by itself, on a timer, or in a loop:
 *
 *  - there has been a press, and it was at most `PRESS_WINDOW_MS` ago;
 *  - that press has not already opened a dialog;
 *  - no dialog of the world's is open;
 *  - the world has opened fewer than `DIALOGS_PER_MINUTE` in the last minute.
 *
 * A picture's save may instead use the press its capture followed (`carried`),
 * for `CARRIED_PRESS_MS` from that press: drawing a picture can outlast the
 * window. The press still opens one dialog only, and a press older than one
 * that has opened a dialog counts as used.
 *
 * What counts as a press is decided where presses are seen (the input
 * dispatcher and the session); this only reads the latest one. Pure: the
 * clock and the press are handed in.
 */

/** How long after a press a dialog may still be opened, in milliseconds. */
export const PRESS_WINDOW_MS = 5000;
/** The most dialogs a world opens in any minute. */
export const DIALOGS_PER_MINUTE = 6;
/** How long after a press a picture taken after it may still be saved under it, in milliseconds. */
export const CARRIED_PRESS_MS = 30_000;

/** The visitor's latest press on the world: which one it was, and when. */
export interface Press {
  readonly id: number | string;
  readonly at: number;
}

export type GateRefusal = 'no-press' | 'late' | 'press-used' | 'dialog-open' | 'too-many';

export type GateAnswer = { ok: true; closed(): void } | { ok: false; why: GateRefusal };

export interface FileGate {
  /**
   * Asks to open one dialog: after the latest press, or, where that one cannot open it, after `carried`, a press a
   * picture was taken under. Admitted, the caller says when the dialog has closed.
   */
  admit(carried?: Press | null): GateAnswer;
  /** The latest press, while it could still open a dialog; otherwise null. A picture taken now carries it. */
  current(): Press | null;
}

export function createFileGate(o: { now(): number; press(): Press | null; windowMs?: number; perMinute?: number }): FileGate {
  const windowMs = o.windowMs ?? PRESS_WINDOW_MS;
  const perMinute = o.perMinute ?? DIALOGS_PER_MINUTE;
  let used: Press['id'] | undefined;
  /** When the latest press that opened a dialog was made: presses before it are spent too. */
  let usedAt = -Infinity;
  let open: { press: Press['id']; at: number } | undefined;
  let opened: number[] = [];

  /** Why `press` cannot open a dialog within `within` of it, or null when it can. */
  const unusable = (press: Press, within: number, now: number): GateRefusal | null => {
    if (press.id === used || press.at < usedAt) return 'press-used';
    const age = now - press.at;
    return age >= 0 && age <= within ? null : 'late';
  };

  return {
    current() {
      const press = o.press();
      return press && !unusable(press, windowMs, o.now()) ? press : null;
    },
    admit(carried) {
      const latest = o.press();
      if (!latest && !carried) return { ok: false, why: 'no-press' };
      const now = o.now();
      if (open) {
        // A dialog holds the visitor's input until it closes, so a newer press on the world means it has closed,
        // whether or not the browser said so.
        if (latest && latest.id !== open.press && latest.at > open.at) open = undefined;
        else return { ok: false, why: 'dialog-open' };
      }
      let press: Press;
      const why = latest ? unusable(latest, windowMs, now) : 'no-press';
      if (!why) press = latest!;
      else if (carried && !unusable(carried, Math.max(windowMs, CARRIED_PRESS_MS), now)) press = carried;
      else return { ok: false, why };
      opened = opened.filter((t) => now - t < 60_000);
      if (opened.length >= perMinute) return { ok: false, why: 'too-many' };
      used = press.id;
      usedAt = Math.max(usedAt, press.at);
      opened.push(now);
      const mine = { press: press.id, at: now };
      open = mine;
      return {
        ok: true,
        closed() {
          if (open === mine) open = undefined;
        },
      };
    },
  };
}
