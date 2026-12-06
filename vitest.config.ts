// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts', 'tests/requirements/**/*.test.ts'],
    // No unit test reaches the network: an address a test did not stub is refused.
    setupFiles: ['tests/helpers/noNetwork.ts'],
    // Per-test budget: 60s, set from measurement. On a four-core CI runner
    // the heaviest sandbox/worldApi tests take 21-36s (6-14s on a twelve-core
    // workstation), and CPU-bound tests such as the 5000-deep nesting parse
    // slow further under worker contention. 60s covers the slowest observed
    // (36s) with margin for a busier machine.
    //
    // This is patience, not a threshold: nothing that times out asserts on
    // elapsed time. The tests that DO carry wall-clock caps ("bounded, not a
    // hang" at 1.5-2s) are unaffected by this number - they pass or fail on
    // their own cap.
    testTimeout: 60_000,
  },
});
