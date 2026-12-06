// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — the QuickJS sandbox core, against the BUILT dist/ on the
// no-fallback static server. Poll window.__webverse (no pixel assertions —
// headless WebGL flakes to black). Fixtures staged same-origin by
// globalSetup (incl. the .js script sidecars):
//   /fixtures/scripted-world.veml  — 4 scripts: a, b, throw, timers
//   /fixtures/primitives-only.veml — a scriptless world (the negative direction)
//   /fixtures/runaway-world.veml   — a while(true){} script (the runaway test)
//
// Proves, in a REAL browser:
//  (a) a scripted world FETCHES the code-split QuickJS chunk, runs scripts in
//      DECLARATION ORDER (observed via the Logging output on scriptReport.testLog),
//      reports a script error WITHOUT killing the world, and still enters.
//  (b) a scriptless world NEVER fetches the QuickJS chunk (both directions).
//  (c) a while(true){} script is interrupted by the cooperative deadline and
//      reported; the tab is NOT frozen — the render loop keeps advancing and
//      another world still loads (the headline).
//  (d) sandbox.tick drives a deferred callback (setTimeout) + a setInterval
//      timer each frame.
//  (e) navigating away disposes the sandbox; the registry churns to zero and a
//      reload rebuilds cleanly (the churn-plateau guard).
import { expect, test, type Page } from '@playwright/test';

const QUICKJS_CHUNK = /sandboxChunk-.*\.js/;

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, {
    timeout: 30_000,
  });
}

async function loadWorld(page: Page, url: string, timeout = 30_000): Promise<void> {
  await page.evaluate((u) => window.__webverse!.loadWorld(u), url);
  await page.waitForFunction(
    (u) =>
      window.__webverse?.worldState?.loaded === true &&
      window.__webverse.worldState.url?.includes(u.replace(/^\//, '')),
    url,
    { timeout },
  );
}

async function unloadWorld(page: Page): Promise<void> {
  await page.evaluate(() => window.__webverse!.unloadWorld());
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === false, undefined, {
    timeout: 10_000,
  });
}

test('AC1: a scripted world fetches the QuickJS chunk, runs scripts in order, reports an error, and still loads', async ({
  page,
}) => {
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));

  await boot(page);
  await loadWorld(page, '/fixtures/scripted-world.veml');

  const report = await page.evaluate(() => window.__webverse!.worldState.scriptReport);
  // The world entered (a script error does NOT kill the world).
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);
  // The code-split QuickJS chunk WAS fetched (positive direction).
  expect(report.chunkLoaded).toBe(true);
  expect(requestedUrls.some((u) => QUICKJS_CHUNK.test(u))).toBe(true);
  expect(report.scriptCount).toBe(4);

  // Declaration order: a → b → (throw logs before-throw) → timers-setup. The
  // throwing script did NOT stop the later timers script from running.
  expect(report.testLog.slice(0, 4)).toEqual(['a', 'b', 'before-throw', 'timers-setup']);

  // The throw was captured — one error, naming the source, world alive.
  expect(report.errors.length).toBe(1);
  const throwError = report.errors[0]!;
  expect(throwError.source).toMatch(/script-throw\.js$/);
  expect(throwError.message).toMatch(/deliberate script error/);
  expect(throwError.interrupted).toBeFalsy();

  // Same-origin hygiene: the QuickJS WASM loaded same-origin (no CDN).
  const origin = new URL(page.url()).origin;
  const offOrigin = requestedUrls.filter(
    (u) => /^https?:/i.test(u) && new URL(u).origin !== origin,
  );
  expect(offOrigin).toEqual([]);
});

test('AC3: sandbox.tick drives a deferred callback and a setInterval timer each frame', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/scripted-world.veml');

  // The deferred one-shot (setTimeout 0) fires on the next tick; the interval
  // (16 ms) fires repeatedly as frames advance.
  await page.waitForFunction(
    () => {
      const log = window.__webverse?.worldState?.scriptReport?.testLog ?? [];
      return log.includes('deferred') && log.filter((m) => m === 'interval').length >= 3;
    },
    undefined,
    { timeout: 10_000 },
  );

  const report = await page.evaluate(() => window.__webverse!.worldState.scriptReport);
  // The deferred one-shot fired EXACTLY once (not repeated).
  expect(report.testLog.filter((m) => m === 'deferred').length).toBe(1);
  // The interval keeps firing (repeats).
  expect(report.testLog.filter((m) => m === 'interval').length).toBeGreaterThanOrEqual(3);
});

test('AC1 both-directions: a scriptless world NEVER fetches the QuickJS chunk', async ({
  page,
}) => {
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));

  await boot(page);
  await loadWorld(page, '/fixtures/primitives-only.veml');

  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);
  const report = await page.evaluate(() => window.__webverse!.worldState.scriptReport);
  expect(report.chunkLoaded).toBe(false);
  expect(report.scriptCount).toBe(0);
  // The code-split negative direction: the QuickJS chunk (and its emscripten WASM
  // module) were NEVER fetched for a scriptless world.
  expect(requestedUrls.some((u) => QUICKJS_CHUNK.test(u))).toBe(false);
  expect(requestedUrls.some((u) => /emscripten-module\.browser-.*\.js/.test(u))).toBe(false);
});

test('AC2 / NFR5: a while(true){} script is interrupted by the deadline and the tab is NOT frozen', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await boot(page);

  const frameBefore = await page.evaluate(() => window.__webverse!.frame);

  // The load RESOLVES (proving the hung script did not hang the tab forever —
  // it is bounded by the cooperative deadline). Allow generous time for the
  // one-time script-budget window (the synchronous while(true) is interrupted
  // after the deadline, then the load completes).
  await loadWorld(page, '/fixtures/runaway-world.veml', 30_000);

  const report = await page.evaluate(() => window.__webverse!.worldState.scriptReport);
  // The runaway was interrupted and reported — the world still loaded.
  expect(report.chunkLoaded).toBe(true);
  expect(report.errors.length).toBe(1);
  const runawayError = report.errors[0]!;
  expect(runawayError.interrupted).toBe(true);
  expect(runawayError.message).toMatch(/interrupt/i);
  // The script started (proving it ran) before being cut off.
  expect(report.testLog).toContain('runaway-start');

  // The render loop is ALIVE after the interrupt — frames keep advancing.
  const frameAfterLoad = await page.evaluate(() => window.__webverse!.frame);
  expect(frameAfterLoad).toBeGreaterThan(frameBefore);
  await page.waitForFunction(
    (f) => (window.__webverse?.frame ?? 0) > f + 5,
    frameAfterLoad,
    { timeout: 10_000 },
  );

  // The tab is FULLY alive: a normal world still loads afterward.
  await loadWorld(page, '/fixtures/primitives-only.veml');
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);
});

test('AC4: navigating away disposes the sandbox; the registry churns to zero and reloads cleanly', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await boot(page);

  // Load a scripted world (sandbox created), then a scriptless world (swap
  // disposes the outgoing sandbox), then back — a leaked runtime would break
  // the churn plateau.
  await loadWorld(page, '/fixtures/scripted-world.veml');
  expect(await page.evaluate(() => window.__webverse!.worldState.scriptReport.chunkLoaded)).toBe(
    true,
  );

  // Explicit unload → no-world state → registry to zero.
  await unloadWorld(page);
  expect(await page.evaluate(() => window.__webverse!.worldState.registryCount)).toBe(0);
  expect(await page.evaluate(() => window.__webverse!.worldState.scriptReport.chunkLoaded)).toBe(
    false,
  );

  // A fresh load builds a FRESH sandbox (each world gets its own) and the
  // render loop is still alive.
  await loadWorld(page, '/fixtures/scripted-world.veml');
  const report = await page.evaluate(() => window.__webverse!.worldState.scriptReport);
  expect(report.chunkLoaded).toBe(true);
  expect(report.testLog.slice(0, 2)).toEqual(['a', 'b']);
});
