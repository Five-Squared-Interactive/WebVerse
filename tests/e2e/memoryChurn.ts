// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Memory-churn harness shared constants (checked into the repo). The
// heap-plateau tolerance is a NAMED, shared constant — never an
// inline magic number in the spec — so a future silent edit reddens the
// clause-keyed requirements test (tests/requirements/nfr4-memory-churn.test.ts),
// and the navigation churn (A<->B) reuses the SAME tolerance.
//
// Pure module — NO runtime imports (Playwright, Babylon, DOM). Both the e2e
// spec (browser) and the requirements test (vitest/node) import it.

/**
 * Heap-plateau tolerance: the post-GC JS heap at the final churn cycle
 * must be within this fraction of the POST-WARMUP baseline cycle's heap.
 * 0.10 = 10%. One-sided upper bound — a heap that SHRANK is fine; growth
 * beyond 10% across the post-warmup steady-state window is a leak. The
 * A<->B navigation churn reuses THIS same tolerance.
 */
export const HEAP_PLATEAU_TOLERANCE = 0.1;

/**
 * Load + unload the representative world this many times. On a REAL precise
 * heap instrument (--enable-precise-memory-info) clean-code churn shows a
 * warmup RAMP — JIT tiering + code-split module / shader-program caches — that
 * climbs for the first ~15 cycles then SATURATES and flattens (a leak, by
 * contrast, climbs linearly and never plateaus). 10 cycles is too few: the
 * warmup is not yet saturated by cycle 10, so a cycle-10-vs-cycle-2 comparison
 * measures the warmup transient, not a leak. Churn well past saturation and
 * measure the FLAT region.
 */
export const CHURN_CYCLES = 25;

/**
 * The post-warmup baseline cycle the plateau is measured against (1-indexed).
 * The warmup ramp is saturated by ~cycle 15, so both this baseline AND the
 * final cycle (CHURN_CYCLES) sit in the flat post-warmup region — the plateau
 * assertion (`heap[CHURN_CYCLES] <= heap[PLATEAU_BASELINE_CYCLE] * 1.10`)
 * therefore measures steady-state disposal, excluding the non-leak warmup
 * transient: a late-window post-warmup sample within 10% of an earlier
 * post-warmup baseline sample, NOT cycle-2.
 */
export const PLATEAU_BASELINE_CYCLE = 15;

/**
 * The plateau predicate: the post-GC heap at the final cycle has plateaued
 * iff it is within HEAP_PLATEAU_TOLERANCE of the (post-warmup) baseline cycle's
 * heap. One-sided upper bound — a heap that SHRANK is fine.
 *
 * Extracted so the SAME comparison the real churn spec asserts is also the one
 * the proof-of-teeth self-test drives to FALSE (a gross synthetic leak). That
 * self-test is the checked-in evidence that this assertion CAN redden — the
 * anti-fake-guard requirement. Returns true = plateaued (pass),
 * false = leaked past the ceiling (the assertion the spec relies on fails).
 */
export function heapPlateaued(baselineBytes: number, finalBytes: number): boolean {
  return finalBytes <= baselineBytes * (1 + HEAP_PLATEAU_TOLERANCE);
}
