// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — navigation-churn harness. The NAVIGATION variant of the
// memory-churn guard: instead of load/unload the SAME world, this
// drives the REAL portal browse loop — pick the dead-ahead portal
// (portal.update()'s raycast) -> activate (navigation.navigate via the seam)
// -> the worldSession LOAD-THEN-SWAP path — alternating A<->B for CHURN_CYCLES
// transitions against the BUILT dist/ on the no-fallback static server, forcing
// a real GC between transitions, and asserting the post-GC JS heap PLATEAUS in
// the flat post-warmup region (final cycle within the SHARED tolerance of the
// post-warmup baseline cycle). This is the standing guard that the
// load-then-swap + portal interaction are LEAK-FREE under sustained navigation
// (a per-transition leak — an undisposed old Scene, a retained portal observer,
// the emissive-save state accumulating — would climb the heap and never flatten).
//
// It REUSES the memory churn's shared constants + predicate (tests/e2e/memoryChurn.ts)
// and the precise-heap instrument (--enable-precise-memory-info + --expose-gc,
// playwright.config.ts) — NO forked tolerance (a requirements test pins this).
// "Ten times A->B->A" is the human framing; the harness runs CHURN_CYCLES (25)
// individual swap transitions (~12 A->B->A round-trips) so the plateau is
// measured across the identical post-warmup window (baseline
// cycle 15, final cycle 25) — a 10-transition run would be pre-saturation, the
// cycle count the memory churn rejects.
//
// Belt-and-suspenders: after EVERY swap the active registryCount === the new
// world's exact entity count (2 = floor + portal) — a deterministic invariant
// that reddens on accumulation even if the heap number is noisy (the navigation
// analogue of the memory churn's post-unload registryCount === 0). No pixel
// assertions (headless WebGL flakes). Copyright (c) 2019-2026 Five Squared Interactive.
import { expect, test, type Page } from '@playwright/test';
import {
  CHURN_CYCLES,
  HEAP_PLATEAU_TOLERANCE,
  PLATEAU_BASELINE_CYCLE,
  heapPlateaued,
} from './memoryChurn';

const A = '/fixtures/portal-a.veml';
const hashFor = (url: string): string => `#world-url=${encodeURIComponent(url)}`;

// Both checked-in fixtures declare exactly two buildable entities: a `floor`
// cubemesh + one portal cubemesh. So the active registry is 2 after EVERY swap,
// forever — a departed world leaking onto a shared index would climb it.
const EXPECTED_REGISTRY_COUNT = 2;

async function ready(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, {
    timeout: 30_000,
  });
}

async function waitLoaded(page: Page, urlSuffix: string): Promise<void> {
  await page.waitForFunction(
    (suffix) => {
      const st = window.__webverse?.worldState;
      return st?.loaded === true && typeof st.url === 'string' && st.url.endsWith(suffix);
    },
    urlSuffix,
    { timeout: 30_000 },
  );
}

// Move the OS cursor to the canvas centre (where the dead-ahead portal projects)
// and wait until the render loop's portal.update() raycast focuses it — the
// REAL portal pick running every frame.
async function aimCentreAndFocus(page: Page, expectTag: string): Promise<void> {
  const box = await page.locator('#renderCanvas').boundingBox();
  if (!box) throw new Error('no #renderCanvas');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForFunction(
    (tag) => window.__webverse?.portalFocus()?.tag === tag,
    expectTag,
    { timeout: 30_000 },
  );
}

/**
 * Force a REAL collection (same idiom as the same-world churn): `--expose-gc`
 * makes `window.gc()` available; call it twice with a short settle so a single
 * pass that misses just-detached nodes still gets collected on the second.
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

test('Story 4.5: A<->B navigation churn plateaus the JS heap and tears down each departed world', async ({
  page,
}) => {
  // 25 real portal swaps (each a fresh Scene build + old-world teardown) under
  // churn — give it the same real headroom as the same-world churn.
  test.setTimeout(240_000);

  // No off-origin fetches during churn (all fixtures are same-origin; the
  // portals fetch same-origin siblings only). A regression that reached a CDN
  // (e.g. a stray shader fetch) or an off-origin href at load would trip this.
  // The static server (playwright.config.ts webServer) is 127.0.0.1:4173.
  const BASE_ORIGIN = 'http://127.0.0.1:4173';
  const offOrigin: string[] = [];
  page.on('request', (req) => {
    const u = req.url();
    if (/^https?:/i.test(u) && new URL(u).origin !== BASE_ORIGIN) offOrigin.push(u);
  });

  await page.goto('/' + hashFor(A));
  await ready(page);

  // GC must be REAL, not a silent no-op: if the launch flag didn't take, fail
  // loudly rather than green-stamp a leak. Same guard as the memory churn.
  const gcAvailable = await page.evaluate(
    () => typeof (window as unknown as { gc?: unknown }).gc === 'function',
  );
  expect(gcAvailable, 'window.gc must be exposed via --js-flags=--expose-gc').toBe(true);

  await waitLoaded(page, 'portal-a.veml');

  const heaps: number[] = []; // 1-indexed via heaps[cycle]
  heaps.push(NaN); // index 0 unused

  for (let cycle = 1; cycle <= CHURN_CYCLES; cycle++) {
    // Odd cycles depart A->B, even depart B->A. The portal leading OUT is tagged
    // for its destination (A's `portal-b` -> B; B's `portal-a` -> A).
    const inA = cycle % 2 === 1;
    const outTag = inA ? 'portal-b' : 'portal-a';
    const dest = inA ? 'portal-b.veml' : 'portal-a.veml';

    // REAL pick (raycast focus) + REAL activation (the 4.2 seam + load-then-swap).
    await aimCentreAndFocus(page, outTag);
    await page.evaluate(() => window.__webverse!.activatePortal());
    await waitLoaded(page, dest);

    // Deterministic per-transition invariant: the departed world is fully torn
    // down and the new active registry is EXACTLY the new world's entity count —
    // no accumulation across transitions (the navigation analogue of 2.8's
    // post-unload registryCount === 0).
    const registryCount = await page.evaluate(
      () => window.__webverse!.worldState.registryCount,
    );
    expect(
      registryCount,
      `active registry must be ${EXPECTED_REGISTRY_COUNT} after swap ${cycle} -> ${dest}`,
    ).toBe(EXPECTED_REGISTRY_COUNT);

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
    `[navigation-churn] post-GC heap (MB) by A<->B transition:`,
    heaps
      .slice(1)
      .map((b, i) => `#${i + 1}=${(b / 1_000_000).toFixed(1)}`)
      .join(' '),
  );
  console.log(
    `[navigation-churn] post-warmup baseline(cycle ${PLATEAU_BASELINE_CYCLE})=${(baseline / 1_000_000).toFixed(1)}MB ` +
      `final(cycle ${CHURN_CYCLES})=${(final / 1_000_000).toFixed(1)}MB ` +
      `ceiling(+${HEAP_PLATEAU_TOLERANCE * 100}%)=${(ceiling / 1_000_000).toFixed(1)}MB`,
  );

  expect(offOrigin, `no off-origin fetches during churn (got: ${offOrigin.join(', ')})`).toEqual(
    [],
  );

  // The heap plateau (SHARED predicate + tolerance): one-sided upper bound (a
  // heap that shrank is fine). Both cycles sit in the flat post-warmup region,
  // so this measures steady-state navigation disposal, not the warmup transient.
  expect(
    heapPlateaued(baseline, final),
    `navigation churn: cycle ${CHURN_CYCLES} heap ${(final / 1_000_000).toFixed(1)}MB must be within ` +
      `${HEAP_PLATEAU_TOLERANCE * 100}% of the post-warmup cycle ${PLATEAU_BASELINE_CYCLE} baseline ` +
      `${(baseline / 1_000_000).toFixed(1)}MB (ceiling ${(ceiling / 1_000_000).toFixed(1)}MB)`,
  ).toBe(true);
});

// PROOF-OF-TEETH (anti-fake-guard) — the navigation analogue of the
// same-world churn's proof-of-teeth. The plateau above passes because clean
// load-then-swap disposal flattens the heap — but a passing assertion is only
// meaningful if it CAN fail. This proves the SAME `heapPlateaued(...)` predicate
// the navigation-churn test relies on DOES redden on a gross retained leak.
test('proof-of-teeth: the navigation-churn plateau predicate DOES redden on a gross retained leak', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.goto('/' + hashFor(A));
  await ready(page);

  const gcAvailable = await page.evaluate(
    () => typeof (window as unknown as { gc?: unknown }).gc === 'function',
  );
  expect(gcAvailable, 'window.gc must be exposed via --js-flags=--expose-gc').toBe(true);

  await forceGc(page);
  const baseline = await readHeapBytes(page);
  expect(Number.isFinite(baseline)).toBe(true);

  // Retain ~1M small objects on a window global so GC canNOT reclaim them — a
  // deliberate, gross (tens-of-MB) leak, far above Chromium's heap-bucket
  // resolution and well past the +10% ceiling over the baseline.
  await page.evaluate(() => {
    const retained: Array<{ a: number; b: number; c: string }> = [];
    for (let i = 0; i < 1_000_000; i++) retained.push({ a: i, b: i * 2, c: 'leak' + i });
    (window as unknown as { __leak: unknown }).__leak = retained;
  });

  await forceGc(page);
  const leaked = await readHeapBytes(page);
  expect(Number.isFinite(leaked)).toBe(true);

  const ceiling = baseline * (1 + HEAP_PLATEAU_TOLERANCE);
  console.log(
    `[navigation-churn proof-of-teeth] baseline=${(baseline / 1_000_000).toFixed(1)}MB ` +
      `after-gross-leak=${(leaked / 1_000_000).toFixed(1)}MB ` +
      `ceiling(+${HEAP_PLATEAU_TOLERANCE * 100}%)=${(ceiling / 1_000_000).toFixed(1)}MB`,
  );

  expect(leaked, 'gross retained leak must be visible above the +10% ceiling').toBeGreaterThan(
    ceiling,
  );
  expect(
    heapPlateaued(baseline, leaked),
    'the plateau predicate MUST return false on a gross retained leak (else the navigation-churn assertion is a fake guard)',
  ).toBe(false);

  await page.evaluate(() => {
    delete (window as unknown as { __leak?: unknown }).__leak;
  });
});
