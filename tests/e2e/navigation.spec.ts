// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e tier — hash-based navigation + the NavigationController seam,
// live against the BUILT dist/ on the plain static server (no SPA fallback —
// fragments never reach the server). The browser's OWN chrome is the UI: we
// drive page.goto (address bar), page.goBack/goForward (Back/Forward),
// page.reload, and a second page (copy-link) — there is no in-page chrome to
// click. No pixel assertions (headless WebGL flakes): poll window.__webverse, and use
// __webverse.lifecycleLog to count 'load-started' events (the double-fire
// assertion surface).
import { expect, test, type Page } from '@playwright/test';

const CONTAINER = '#webverse-feedback';
const STATE_ATTR = 'data-webverse-feedback-state';

// Two distinct, self-contained fixtures (no external glb/png fetches — fast,
// robust). They differ in registry count + world title so a clean swap is
// observable.
const A = '/fixtures/primitives-only.veml';
const B = '/fixtures/spawn-tag.veml';

const hashFor = (url: string): string => `#world-url=${encodeURIComponent(url)}`;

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

const countStarts = (page: Page): Promise<number> =>
  page.evaluate(
    () => (window.__webverse?.lifecycleLog ?? []).filter((e) => e.kind === 'load-started').length,
  );

// ---------------------------------------------------------------------------
// (a) Boot-from-hash: a fresh tab with #world-url= auto-enters the world.
// ---------------------------------------------------------------------------

test('(a) boot-from-hash: opening the app WITH #world-url= auto-loads that world', async ({
  page,
}) => {
  await page.goto('/' + hashFor(A));
  await ready(page);
  await waitLoaded(page, 'primitives-only.veml');
  // The feedback surface was driven by the load's own lifecycle (not a
  // premature bootCompleted) and ends hidden on enter.
  await expect(page.locator(CONTAINER)).toHaveAttribute(STATE_ATTR, 'hidden');
  // Exactly one transition for the boot load (no double-fire from the initial
  // hash being present).
  expect(await countStarts(page)).toBe(1);
});

// ---------------------------------------------------------------------------
// (b) Programmatic navigate A→B: hash updates, ONE transition, clean
//     registry swap.
// ---------------------------------------------------------------------------

test('(b) programmatic navigate A→B updates the hash, performs ONE transition, swaps the registry clean', async ({
  page,
}) => {
  await page.goto('/' + hashFor(A));
  await ready(page);
  await waitLoaded(page, 'primitives-only.veml');
  const countA = await page.evaluate(() => window.__webverse!.worldState.registryCount);
  const startsAfterA = await countStarts(page);

  await page.evaluate((b) => void window.__webverse!.loadWorld(b), B);
  await waitLoaded(page, 'spawn-tag.veml');

  // The hash now names B (shareable link tracks the live world).
  expect(page.url()).toContain(hashFor(B));
  // Exactly one NEW load-started (the navigate's own hashchange echo did NOT
  // fire a second load — the double-fire guard).
  expect(await countStarts(page)).toBe(startsAfterA + 1);
  // Registry swapped clean: B's entities only, none of A's linger.
  const countB = await page.evaluate(() => window.__webverse!.worldState.registryCount);
  expect(countB).toBeGreaterThan(0);
  expect(countB).not.toBe(countA);
});

// ---------------------------------------------------------------------------
// (c) Native Back/Forward route through the seam, never a double-fire.
// ---------------------------------------------------------------------------

test('(c) browser Back returns to A and Forward returns to B — one transition each, no double-fire', async ({
  page,
}) => {
  await page.goto('/' + hashFor(A));
  await ready(page);
  await waitLoaded(page, 'primitives-only.veml');
  await page.evaluate((b) => void window.__webverse!.loadWorld(b), B);
  await waitLoaded(page, 'spawn-tag.veml');
  const startsBeforeBack = await countStarts(page);

  await page.goBack();
  await waitLoaded(page, 'primitives-only.veml');
  expect(page.url()).toContain(hashFor(A));
  expect(await countStarts(page)).toBe(startsBeforeBack + 1); // exactly one

  await page.goForward();
  await waitLoaded(page, 'spawn-tag.veml');
  expect(page.url()).toContain(hashFor(B));
  expect(await countStarts(page)).toBe(startsBeforeBack + 2); // exactly one more
});

// ---------------------------------------------------------------------------
// (d) Copy-link semantics: the address bar after enter reopens the same
//     world in a fresh page/context.
// ---------------------------------------------------------------------------

test('(d) copy-link: the live address bar reopens the same world in a NEW page', async ({
  page,
  context,
}) => {
  await page.goto('/' + hashFor(A));
  await ready(page);
  await waitLoaded(page, 'primitives-only.veml');
  await page.evaluate((b) => void window.__webverse!.loadWorld(b), B);
  await waitLoaded(page, 'spawn-tag.veml');
  const shared = page.url(); // "copy the address bar"

  const fresh = await context.newPage();
  await fresh.goto(shared);
  await ready(fresh);
  await waitLoaded(fresh, 'spawn-tag.veml');
  expect(await fresh.evaluate(() => window.__webverse!.worldState.url)).toContain(
    'spawn-tag.veml',
  );
  await fresh.close();
});

// ---------------------------------------------------------------------------
// (e) Reload re-enters the current world.
// ---------------------------------------------------------------------------

test('(e) page reload re-enters the current world', async ({ page }) => {
  await page.goto('/' + hashFor(A));
  await ready(page);
  await waitLoaded(page, 'primitives-only.veml');

  await page.reload();
  await ready(page);
  await waitLoaded(page, 'primitives-only.veml');
  // A fresh page instance → a fresh lifecycleLog with exactly one start.
  expect(await countStarts(page)).toBe(1);
  await expect(page.locator(CONTAINER)).toHaveAttribute(STATE_ATTR, 'hidden');
});

// ---------------------------------------------------------------------------
// (f) A malformed hash lands on the error card; the app stays usable.
// ---------------------------------------------------------------------------

test('(f) a malformed #world-url= value shows the error card, and the app recovers', async ({
  page,
}) => {
  // An undecodable/garbage value passes through the lenient codec as a
  // garbage TARGET; the session's fetch failure paints the 4.1 error card —
  // never a crash.
  await page.goto('/#world-url=http%3A%2F%2F%zz-not-a-host');
  await ready(page);
  const container = page.locator(CONTAINER);
  await expect(container).toHaveAttribute(STATE_ATTR, 'error');

  // The app is still usable afterwards: a valid navigation recovers.
  await page.evaluate((a) => void window.__webverse!.loadWorld(a), A);
  await waitLoaded(page, 'primitives-only.veml');
  await expect(container).toHaveAttribute(STATE_ATTR, 'hidden');
});

// ---------------------------------------------------------------------------
// (g) Back to the app's initial no-hash state → the no-world test scene.
// ---------------------------------------------------------------------------

test('(g) Back to the no-hash initial entry unloads to the no-world scene', async ({ page }) => {
  await page.goto('/'); // no hash — the app's neutral home (no-world test scene)
  await ready(page);
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(false);

  // A hook load pushes a hash history entry...
  await page.evaluate((a) => void window.__webverse!.loadWorld(a), A);
  await waitLoaded(page, 'primitives-only.veml');
  expect(page.url()).toContain(hashFor(A));

  // ...and Back traverses to the hash-less entry → unload to the no-world
  // scene (DECIDED: no-hash IS the no-world state).
  await page.goBack();
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === false, undefined, {
    timeout: 30_000,
  });
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(false);
  // The no-world test scene still renders (a real scene, not a blank page).
  expect(await page.evaluate(() => window.__webverse!.meshCount)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__webverse!.ready)).toBe(true);
  // The hash is empty (no dangling '#world-url=').
  expect(page.url()).not.toContain('world-url');
});
