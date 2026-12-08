// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Putting away what a start had made, last made first.
 *
 * A start that fails partway leaves things half made, and putting one of
 * them away can fail too: an engine disposing a scene that never finished
 * being made. That second failure must not stand in for the first, nor stop
 * the rest being put away, so each step is tried on its own and a failure
 * is only said. Zero imports.
 */
export function runTeardown(steps: Array<() => void>, warn: (what: string, err: unknown) => void): void {
  while (steps.length > 0) {
    try {
      steps.pop()!();
    } catch (err) {
      warn('[webverse] a step of the clean-up failed:', err);
    }
  }
}
