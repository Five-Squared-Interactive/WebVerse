// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e tier — the generic loader (`#world-url=`) + the reserved-param
// model (world-url/spawn/log/debug/limits) + the world's-own-query pass-through
// + the app-url-vs-inside-world-url PLACEMENT BOUNDARY (the crux) + the
// wv-pos→spawn rename. Live against the BUILT dist/ on the plain static server
// (no SPA fallback). The MAIN index doubles as the generic loader (it boots
// from the hash) — there is no separate loader.html. No pixel assertions
// (headless WebGL flakes): poll window.__webverse. Fixtures staged same-origin by
// globalSetup.ts. A = a walkable, self-contained-enough world with no
// spawn/tag (so the spawn resolution chain reaches the override/origin).
import { expect, test, type Page } from '@playwright/test';

const A = '/fixtures/entity-scene.veml';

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

// ---------------------------------------------------------------------------
// (a) The loader loads ANY .veml by #world-url= and the world is walkable.
// ---------------------------------------------------------------------------

test('(a) the loader boots any .veml by #world-url= and the world is walkable', async ({ page }) => {
  await page.goto('/' + hashFor(A));
  await ready(page);
  await waitLoaded(page, 'entity-scene.veml');
  // Walkable: the player settles onto the world's floor (grounding latches).
  await page.waitForFunction(() => window.__webverse?.everGrounded === true, undefined, {
    timeout: 20_000,
  });
  const st = await page.evaluate(() => window.__webverse!.worldState);
  expect(st.loaded).toBe(true);
  expect(st.registryCount).toBeGreaterThan(0);
});

// ---------------------------------------------------------------------------
// (b) The world's OWN ?query rides inside world-url and reaches the world.
// ---------------------------------------------------------------------------

test("(b) the world's own ?query (encoded inside world-url) survives to the fetched world URL", async ({
  page,
}) => {
  await page.goto('/' + hashFor(A + '?level=3'));
  await ready(page);
  await waitLoaded(page, 'entity-scene.veml?level=3');
  const st = await page.evaluate(() => window.__webverse!.worldState);
  // The world URL reached the runtime WITH its own query intact.
  expect(st.url).toContain('?level=3');
  // No reserved loader names leaked into the world URL.
  expect(st.url).not.toContain('spawn=');
  expect(st.url).not.toContain('log=');
});

// ---------------------------------------------------------------------------
// (c) The placement boundary (THE CRUX).
// ---------------------------------------------------------------------------

test('(c1) `spawn` on the APP url is consumed as the override; the world url stays clean', async ({
  page,
}) => {
  // spawn on the app hash, alongside (outside) the encoded world-url value.
  await page.goto('/' + hashFor(A) + '&spawn=0,2,0');
  await ready(page);
  await waitLoaded(page, 'entity-scene.veml');
  await page.waitForFunction(
    () => window.__webverse?.worldState?.spawn?.source === 'spawn-param',
    undefined,
    { timeout: 20_000 },
  );
  const st = await page.evaluate(() => window.__webverse!.worldState);
  expect(st.spawn.source).toBe('spawn-param');
  expect(st.spawn.feet.x).toBeCloseTo(0, 3);
  expect(st.spawn.feet.y).toBeCloseTo(2, 3);
  expect(st.spawn.feet.z).toBeCloseTo(0, 3);
  // The world url never saw the loader's spawn param.
  expect(st.url).not.toContain('spawn');
});

test('(c2) `spawn` INSIDE world-url is the WORLD own param (passed through, NOT consumed)', async ({
  page,
}) => {
  // spawn encoded INSIDE the world-url value — the world's own query; no app spawn.
  await page.goto('/' + hashFor(A + '?spawn=9,9,9'));
  await ready(page);
  await waitLoaded(page, 'entity-scene.veml?spawn=9,9,9');
  const st = await page.evaluate(() => window.__webverse!.worldState);
  // NOT consumed as the override (the chain fell through to origin/auto-frame).
  expect(st.spawn.source).not.toBe('spawn-param');
  expect(st.spawn.feet.x).not.toBeCloseTo(9, 1);
  // The world DID receive its own spawn param (rode inside world-url).
  expect(st.url).toContain('spawn=9,9,9');
});

// ---------------------------------------------------------------------------
// (d) The rename works AND the old wv-pos no longer overrides. Two
// independent tests (each a fresh page = a fresh boot; the spawn override is a
// boot-time session constant, and a hash-only re-goto would NOT re-boot).
// ---------------------------------------------------------------------------

test('(d1) `spawn` on the app url overrides (the rename works)', async ({ page }) => {
  await page.goto('/' + hashFor(A) + '&spawn=3,0,3');
  await ready(page);
  await waitLoaded(page, 'entity-scene.veml');
  await page.waitForFunction(
    () => window.__webverse?.worldState?.spawn?.source === 'spawn-param',
    undefined,
    { timeout: 20_000 },
  );
  const withSpawn = await page.evaluate(() => window.__webverse!.worldState.spawn);
  expect(withSpawn.source).toBe('spawn-param');
  expect(withSpawn.feet.x).toBeCloseTo(3, 3);
});

test('(d2) the retired `wv-pos` on the app url does NOT override (clean rename)', async ({ page }) => {
  await page.goto('/' + hashFor(A) + '&wv-pos=3,0,3');
  await ready(page);
  await waitLoaded(page, 'entity-scene.veml');
  await page.waitForFunction(() => window.__webverse?.everGrounded === true, undefined, {
    timeout: 20_000,
  });
  const withWvPos = await page.evaluate(() => window.__webverse!.worldState.spawn);
  expect(withWvPos.source).not.toBe('spawn-param');
});

// ---------------------------------------------------------------------------
// (e) reserved params post-consolidation: `log` (search) + `debug` (hash) work.
// ---------------------------------------------------------------------------

test('(e) `log=debug` (search) emits the verbose load trace; `debug=1` (hash) opens the HUD', async ({
  page,
}) => {
  const debugLines: string[] = [];
  page.on('console', (msg) => {
    const t = msg.text();
    if (t.includes('[webverse] load:')) debugLines.push(t);
  });
  // log on the SEARCH query; debug on the HASH (the shareable nav unit) — both
  // routed through the reserved-param registry (search + hash).
  await page.goto('/?log=debug' + hashFor(A) + '&debug=1');
  await ready(page);
  // debug=1 (hash) opened the code-split HUD.
  await page.waitForSelector('[data-webverse-hud]', { timeout: 10_000 });
  await waitLoaded(page, 'entity-scene.veml');
  // log=debug (search) flipped the logger verbose → the per-asset load trace
  // (main.ts logProgressDebug at debug level) reached the console.
  await page.waitForFunction(() => window.__webverse?.everGrounded === true, undefined, {
    timeout: 20_000,
  });
  expect(debugLines.length).toBeGreaterThan(0);
});
