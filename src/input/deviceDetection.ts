// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Touch-primary device detection.
 *
 * THE RULE (a browser policy; see the requirements-test header in
 * tests/requirements/fr7-mobile-locomotion.test.ts):
 *
 *   touch-primary ⇔ the PRIMARY pointer is coarse
 *                    (`matchMedia('(pointer: coarse)').matches`)
 *                 AND the device reports at least one touch point
 *                    (`navigator.maxTouchPoints > 0`)
 *
 * - A desktop with a touchscreen has a FINE primary pointer (the mouse), so
 *   `pointer: coarse` is false → desktop input. Touch-capable is not
 *   touch-primary.
 * - A coarse-pointer device with zero touch points (TV/console remotes,
 *   some kiosks) is NOT touch-primary → desktop input (degraded but
 *   functional).
 * - No user-agent sniffing and no `'ontouchstart' in window` (true on many
 *   touch-capable laptops — exactly the false positive this rule avoids).
 * - `matchMedia` absent (exotic embedders) reads as NOT coarse → desktop;
 *   `navigator` absent reads as zero touch points → desktop. Detection
 *   never throws.
 * - Detection runs ONCE at boot (main.ts). A convertible flipping to tablet
 *   mode mid-session re-detects on reload only — deliberate v1
 *   simplification (an HMR re-boot re-runs detection naturally).
 *
 * This module is MAIN-BUNDLE code (it decides which input chunk to load), so
 * it stays tiny; the touch input itself is code-split (src/input/touchInput.ts).
 */

/** The pure rule — unit-testable without a browser. */
export function isTouchPrimary(coarsePointer: boolean, maxTouchPoints: number): boolean {
  return coarsePointer && maxTouchPoints > 0;
}

/** Minimal window surface so unit tests can use plain-object doubles. */
export interface DetectionWindow {
  matchMedia?: (query: string) => { matches: boolean };
  navigator?: { maxTouchPoints?: number };
}

/** Browser adapter feeding the pure rule. Never throws. */
export function detectTouchPrimary(win: DetectionWindow): boolean {
  let coarse = false;
  try {
    coarse = win.matchMedia?.('(pointer: coarse)').matches ?? false;
  } catch {
    coarse = false; // detection must never take the boot down
  }
  return isTouchPrimary(coarse, win.navigator?.maxTouchPoints ?? 0);
}
