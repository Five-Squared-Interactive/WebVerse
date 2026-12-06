// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A sign while a planet's ground is on its way.
 *
 * A planet's pieces come from its server, and one building them for the
 * first time may be slow; the ground meanwhile is black or missing. The
 * visitor is told: while nothing is under them yet and something is still
 * coming, or while pieces have been coming without a pause for longer than
 * a moment. It goes as soon as neither holds.
 */

/** How long pieces may keep coming, with the visitor on ground, before the sign shows. */
export const WAIT_SIGN_MS = 2000;

/** What the view knows this frame: whether anything it asked for is still coming, and whether ground is under the visitor. */
export interface WaitingNow {
  busy: boolean;
  grounded: boolean;
}

/** Steps each frame; says whether the visitor is waiting for the ground. */
export function createWaitingWatch(): { step(deltaMs: number, now: WaitingNow): boolean } {
  let busyFor = 0;
  return {
    step(deltaMs, now) {
      busyFor = now.busy ? busyFor + deltaMs : 0;
      return now.busy && (!now.grounded || busyFor >= WAIT_SIGN_MS);
    },
  };
}

/** The sign: one quiet line low on the page, over the world and taking nothing from it. */
export function createWaitingSign(doc: Document): { show(on: boolean): void; dispose(): void } {
  let el: HTMLElement | null = null;
  return {
    show(on) {
      if (!on && !el) return;
      if (!el) {
        el = doc.createElement('div');
        el.setAttribute('data-webverse-waiting', '');
        el.setAttribute('role', 'status');
        el.setAttribute('aria-live', 'polite');
        el.textContent = 'Loading the ground…';
        el.style.cssText =
          'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);padding:6px 12px;border-radius:8px;' +
          'background:rgba(0,0,0,0.6);color:#fff;font:14px/1.3 system-ui,sans-serif;pointer-events:none;z-index:40';
        doc.body.appendChild(el);
      }
      el.hidden = !on;
    },
    dispose() {
      el?.remove();
      el = null;
    },
  };
}
