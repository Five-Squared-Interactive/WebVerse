// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — memory-churn harness. Load + unload the
// representative world (tests/fixtures/memory-churn.veml — primitives + glb +
// audio + UI-with-textures + lights, every deterministic-disposal path)
// CHURN_CYCLES (25) times against the BUILT dist/ on the no-fallback static
// server, forcing a real GC between cycles, and assert the post-GC JS heap
// PLATEAUS in the flat region AFTER warmup saturates: the final cycle (25) is
// within the checked-in tolerance of a POST-WARMUP baseline cycle (15).
//
// Why not cycle-2? On a real precise heap instrument (--enable-precise-memory-
// info) clean disposal shows a warmup RAMP (JIT tiering + code-split module /
// shader-program caches) that climbs for ~15 cycles then flattens; a cycle-2
// baseline measures that warmup transient, not a leak. Baselining AFTER
// saturation isolates steady-state disposal. A genuine per-cycle leak climbs
// linearly and never flattens, so it STILL breaches the plateau (verified by
// the proof-of-teeth test below + the deterministic unit tier).
//
// Belt-and-suspenders: `registryCount === 0` after EVERY unload is a
// deterministic invariant that must hold even if the heap number is noisy —
// so a registry-teardown regression reddens regardless of GC timing. No pixel
// assertions (headless WebGL flakes to black).
import { expect, test, type Page } from '@playwright/test';
import {
  CHURN_CYCLES,
  HEAP_PLATEAU_TOLERANCE,
  PLATEAU_BASELINE_CYCLE,
  heapPlateaued,
} from './memoryChurn';

const CHURN_WORLD = '/fixtures/memory-churn.veml';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, {
    timeout: 30_000,
  });
}

async function loadWorld(page: Page, url: string): Promise<void> {
  await page.evaluate((u) => window.__webverse!.loadWorld(u), url);
  await page.waitForFunction(
    (u) =>
      window.__webverse?.worldState?.loaded === true &&
      window.__webverse.worldState.url?.includes(u.replace(/^\//, '')),
    url,
    { timeout: 30_000 },
  );
}

async function unloadWorld(page: Page): Promise<void> {
  await page.evaluate(() => window.__webverse!.unloadWorld());
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === false, undefined, {
    timeout: 30_000,
  });
}

/**
 * Force a REAL collection. `--js-flags=--expose-gc` (playwright.config.ts) makes
 * `window.gc()` available; call it twice with a short settle so a single pass
 * that misses just-detached nodes still gets collected on the second.
 */
async function forceGc(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { gc: () => void }).gc());
  await page.waitForTimeout(60);
  await page.evaluate(() => (window as unknown as { gc: () => void }).gc());
  await page.waitForTimeout(60);
}

/** Chromium-only `performance.memory.usedJSHeapSize`; the e2e project is Chromium. */
async function readHeapBytes(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (performance as unknown as { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize,
  );
}

test('AC2/NFR4: post-warmup load/unload cycles plateau the JS heap and always tear the registry to zero', async ({
  page,
}) => {
  // 25 cold-ish chunk loads (glTF + audio) under churn — give it real headroom.
  test.setTimeout(240_000);

  await boot(page);

  // GC must be REAL, not a silent no-op: if the launch flag didn't take, fail
  // loudly rather than green-stamp (a no-op GC would make this test a fake guard
  // that can never catch a leak).
  const gcAvailable = await page.evaluate(
    () => typeof (window as unknown as { gc?: unknown }).gc === 'function',
  );
  expect(gcAvailable, 'window.gc must be exposed via --js-flags=--expose-gc').toBe(true);

  const heaps: number[] = []; // 1-indexed via heaps[cycle]
  heaps.push(NaN); // index 0 unused

  for (let cycle = 1; cycle <= CHURN_CYCLES; cycle++) {
    await loadWorld(page, CHURN_WORLD);
    await unloadWorld(page);

    // Deterministic per-cycle invariant: every registry entity was torn down.
    const registryCount = await page.evaluate(
      () => window.__webverse!.worldState.registryCount,
    );
    expect(registryCount, `registry must return to 0 after unload (cycle ${cycle})`).toBe(0);

    await forceGc(page);
    const heap = await readHeapBytes(page);
    expect(Number.isFinite(heap), `heap read must be a finite number (cycle ${cycle})`).toBe(true);
    heaps.push(heap);
  }

  const baseline = heaps[PLATEAU_BASELINE_CYCLE]!;
  const final = heaps[CHURN_CYCLES]!;
  const ceiling = baseline * (1 + HEAP_PLATEAU_TOLERANCE);

  // Log the full curve so a failure shows WHERE the heap climbed (and that the
  // warmup ramp saturated before the post-warmup baseline cycle).
  console.log(
    `[memory-churn] post-GC heap (MB) by cycle:`,
    heaps
      .slice(1)
      .map((b, i) => `#${i + 1}=${(b / 1_000_000).toFixed(1)}`)
      .join(' '),
  );
  console.log(
    `[memory-churn] post-warmup baseline(cycle ${PLATEAU_BASELINE_CYCLE})=${(baseline / 1_000_000).toFixed(1)}MB ` +
      `final(cycle ${CHURN_CYCLES})=${(final / 1_000_000).toFixed(1)}MB ` +
      `ceiling(+${HEAP_PLATEAU_TOLERANCE * 100}%)=${(ceiling / 1_000_000).toFixed(1)}MB`,
  );

  // The heap plateau: one-sided upper bound (a heap that shrank is fine).
  // Both cycles sit in the flat post-warmup region, so this measures
  // steady-state disposal, not the warmup transient. Same predicate the
  // proof-of-teeth self-test below drives to FALSE.
  expect(
    heapPlateaued(baseline, final),
    `cycle ${CHURN_CYCLES} heap ${(final / 1_000_000).toFixed(1)}MB must be within ` +
      `${HEAP_PLATEAU_TOLERANCE * 100}% of the post-warmup cycle ${PLATEAU_BASELINE_CYCLE} baseline ` +
      `${(baseline / 1_000_000).toFixed(1)}MB (ceiling ${(ceiling / 1_000_000).toFixed(1)}MB)`,
  ).toBe(true);
});

// PROOF-OF-TEETH (anti-fake-guard). The churn test above passes
// because a clean disposal path plateaus the heap — but a passing assertion is
// only meaningful if it CAN fail. Chromium quantizes `performance.memory` into
// coarse buckets, so a few-KB-per-cycle leak is invisible to the e2e heap read
// (the deterministic UNIT tier is the discriminator for subtle leaks, by
// design). This test proves the e2e heap read + GC + plateau predicate DO have
// teeth against a GROSS leak: retain tens of MB, force the same real GC, and
// assert the EXACT `heapPlateaued(...)` predicate the churn test relies on
// returns FALSE. Without this, "the heap plateaued" is indistinguishable from
// "the assertion can never fail". This is the e2e-tier analogue of the unit
// tier's deliberate-leak proof.
test('proof-of-teeth: the heap-plateau predicate DOES redden on a gross retained leak', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await boot(page);

  const gcAvailable = await page.evaluate(
    () => typeof (window as unknown as { gc?: unknown }).gc === 'function',
  );
  expect(gcAvailable, 'window.gc must be exposed via --js-flags=--expose-gc').toBe(true);

  // Post-GC baseline, before any deliberate retention.
  await forceGc(page);
  const baseline = await readHeapBytes(page);
  expect(Number.isFinite(baseline)).toBe(true);

  // Retain ~1M small objects on a window global so GC canNOT reclaim them —
  // a deliberate, gross (tens-of-MB) leak, far above Chromium's heap-bucket
  // resolution and well past the +10% ceiling over a ~10 MB baseline.
  await page.evaluate(() => {
    const retained: Array<{ a: number; b: number; c: string }> = [];
    for (let i = 0; i < 1_000_000; i++) retained.push({ a: i, b: i * 2, c: 'leak' + i });
    (window as unknown as { __leak: unknown }).__leak = retained;
  });

  // Force the SAME real GC the churn loop uses; the retained objects survive it.
  await forceGc(page);
  const leaked = await readHeapBytes(page);
  expect(Number.isFinite(leaked)).toBe(true);

  const ceiling = baseline * (1 + HEAP_PLATEAU_TOLERANCE);
  console.log(
    `[memory-churn proof-of-teeth] baseline=${(baseline / 1_000_000).toFixed(1)}MB ` +
      `after-gross-leak=${(leaked / 1_000_000).toFixed(1)}MB ` +
      `ceiling(+${HEAP_PLATEAU_TOLERANCE * 100}%)=${(ceiling / 1_000_000).toFixed(1)}MB`,
  );

  // The heap must actually have grown past the ceiling (the read + GC observed
  // the retention), and the plateau predicate the churn spec asserts must be
  // FALSE here — proving that assertion has real teeth against a gross leak.
  expect(leaked, 'gross retained leak must be visible above the +10% ceiling').toBeGreaterThan(
    ceiling,
  );
  expect(
    heapPlateaued(baseline, leaked),
    'the plateau predicate MUST return false on a gross retained leak (else the churn assertion is a fake guard)',
  ).toBe(false);

  // Release the retention so the test leaves no residue.
  await page.evaluate(() => {
    delete (window as unknown as { __leak?: unknown }).__leak;
  });
});
