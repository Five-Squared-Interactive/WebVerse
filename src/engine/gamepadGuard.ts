// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A browser that refuses this page its gamepads.
 *
 * The engine asks the browser for its gamepads as each scene is made and
 * again as it draws, and does not expect to be refused. A browser may
 * refuse a page in a frame (it throws), and then no scene can be made at
 * all. So the browser is asked once, before the engine starts: where it
 * refuses, the page answers for it from then on that there are none.
 * Zero imports.
 */
export function guardGamepads(nav: { getGamepads?: () => unknown }): boolean {
  if (typeof nav.getGamepads !== 'function') return false;
  try {
    nav.getGamepads();
    return false;
  } catch {
    try {
      Object.defineProperty(nav, 'getGamepads', { value: () => [], configurable: true, writable: true });
      return true;
    } catch {
      return false;
    }
  }
}
