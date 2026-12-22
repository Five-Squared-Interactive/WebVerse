// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Gives `el` the keyboard: at once on a page of its own, or in a frame the visitor has already used. In a frame not
 * yet used (the WebVerse app's, whose page lets no frame take focus before the visitor has done anything in it, and
 * reports each try), at the visitor's first press instead. Where the browser cannot say whether the frame has been
 * used, at once, as before.
 */
const FIRST_PRESS = ['pointerdown', 'keydown'] as const;

export function focusWhenActive(el: HTMLElement, win: Window): void {
  const used = (win.navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive;
  if (win.parent === win || used !== false) {
    el.focus();
    return;
  }
  const first = (): void => {
    for (const type of FIRST_PRESS) win.removeEventListener(type, first, true);
    el.focus();
  };
  for (const type of FIRST_PRESS) win.addEventListener(type, first, true);
}
