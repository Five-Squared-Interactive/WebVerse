// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A short note in the corner when Auto changes the quality: what it changed
 * to, and where the visitor can choose for themselves. It goes by itself.
 */
import type { QualityTier } from './quality';

export const QUALITY_NOTE_MS = 6000;
export const QUALITY_NOTE_ID = 'webverse-quality-note';

/** Shows the note for a step of Auto's tier, replacing one already shown. */
export function showQualityNote(
  doc: Document,
  tier: QualityTier,
  step: 'down' | 'up',
  // Called as plain functions: a browser refuses setTimeout called as a method of any other object.
  timers: { set: (fn: () => void, ms: number) => unknown; clear: (handle: unknown) => void } = {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  },
): void {
  let note = doc.getElementById(QUALITY_NOTE_ID);
  if (!note) {
    note = doc.createElement('div');
    note.id = QUALITY_NOTE_ID;
    note.setAttribute('role', 'status');
    note.style.cssText =
      'position:fixed;right:16px;bottom:88px;z-index:30;max-width:280px;padding:8px 12px;border-radius:8px;' +
      'background:rgba(20,20,24,.82);color:#f4f2ec;font:14px/1.35 system-ui,sans-serif;pointer-events:none;';
    doc.body.appendChild(note);
  }
  note.textContent =
    step === 'down'
      ? `Quality lowered to ${tier} to keep this smooth. Choose it in Settings.`
      : `Quality raised to ${tier}. Choose it in Settings.`;
  const held = note as HTMLElement & { _gone?: unknown };
  if (held._gone !== undefined) timers.clear(held._gone);
  held._gone = timers.set(() => held.remove(), QUALITY_NOTE_MS);
}
