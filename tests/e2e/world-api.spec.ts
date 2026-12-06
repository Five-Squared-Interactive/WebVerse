// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — the legacy World-API surface, against the BUILT dist/ on the
// no-fallback static server. Poll window.__webverse.worldState.scriptReport
// (no pixel assertions — headless WebGL flakes). Fixtures staged same-origin by globalSetup:
//   /fixtures/api-types-world.veml   — WorldTypes math + statics + Logging levels
//   /fixtures/api-time-world.veml    — Time.SetInterval (closure + name-string) + StopInterval + SetTimeout
//   /fixtures/api-context-a.veml     — DefineContext (file 1) + GetContext (file 2)
//   /fixtures/api-storage-a.veml / -b.veml — WorldStorage (world-scoped) vs LocalStorage (cross-world)
//   /fixtures/api-bigint-world.veml  — the bigint boundary coercion degrades sanely
//
// Proves, in a REAL browser: (a) types math + statics run in-sandbox and report
// via Logging; (b) Logging.LogWarning/LogError reach the runtime logger →
// console; (c) Time intervals fire tick-driven (closure + name-string) +
// StopInterval halts + SetTimeout once; (d) Context is shared across a world's
// script files; (e) WorldStorage is world-scoped vs LocalStorage cross-world;
// (f) a bigint to a host bridge does not crash. The API rides the CODE-SPLIT
// sandbox chunk (main-bundle first-paint unaffected).
import { expect, test, type Page } from '@playwright/test';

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

function testLog(page: Page): Promise<string[]> {
  return page.evaluate(() => window.__webverse!.worldState.scriptReport.testLog);
}

test('AC1(a): WorldTypes math + statics compute in-sandbox and report via Logging', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/api-types-world.veml');

  const log = await testLog(page);
  expect(log).toContain('zero=(0, 0, 0)');
  expect(log).toContain('norm=(0, 1, 0)');
  expect(log).toContain('dot=32');
  expect(log).toContain('cross=(0, 0, 1)');
  expect(log).toContain('qid=1'); // Quaternion.identity.w
  expect(log).toContain('red=1,0,0'); // Color.red
  expect(log).toContain('uuidlen=36'); // a real v4 UUID string
  // The world entered normally.
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);
});

test('AC1(b): Logging.LogWarning/LogError reach the runtime logger (console)', async ({ page }) => {
  const consoleWarnings: string[] = [];
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'warning') consoleWarnings.push(msg.text());
    else if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await boot(page);
  await loadWorld(page, '/fixtures/api-types-world.veml');

  // The runtime logger forwards warn/error verbatim to console (with the
  // [webverse] script: prefix) — the runtime logger's console-spy contract.
  expect(consoleWarnings.some((m) => m.includes('a warning from script'))).toBe(true);
  expect(consoleErrors.some((m) => m.includes('an error from script'))).toBe(true);
});

test('AC1(c): Time.SetInterval fires tick-driven (closure + name-string), StopInterval halts, SetTimeout once', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/api-time-world.veml');

  // Intervals fire as frames advance; the closure interval self-stops after 3.
  await page.waitForFunction(
    () => {
      const log = window.__webverse?.worldState?.scriptReport?.testLog ?? [];
      return (
        log.includes('stopped') &&
        log.includes('timeout-once') &&
        log.filter((m) => m === 'named-tick').length >= 3
      );
    },
    undefined,
    { timeout: 10_000 },
  );

  const log = await testLog(page);
  // The closure interval fired EXACTLY 3 times then stopped (StopInterval works).
  expect(log.filter((m) => m === 'closure-tick').length).toBe(3);
  // The name-string interval (the legacy API's function-name form) fired (still running).
  expect(log.filter((m) => m === 'named-tick').length).toBeGreaterThanOrEqual(3);
  // SetTimeout fired exactly once.
  expect(log.filter((m) => m === 'timeout-once').length).toBe(1);
});

test('AC1(d): Context.DefineContext in one script file is readable via GetContext in another', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/api-context-a.veml');

  const log = await testLog(page);
  expect(log).toEqual(['defined', 'ctx-n=42', 'ctx-label=hello']);
});

test('AC1(e): WorldStorage is world-scoped; LocalStorage is cross-world', async ({ page }) => {
  await boot(page);

  // World A writes both stores.
  await loadWorld(page, '/fixtures/api-storage-a.veml');
  const logA = await testLog(page);
  expect(logA).toContain('A-wrote ws=world-A-value ls=local-A-value');

  // Navigate to world B (a fresh sandbox = a fresh per-world WorldStorage Map,
  // but the SAME persistent browser localStorage).
  await loadWorld(page, '/fixtures/api-storage-b.veml');
  const logB = await testLog(page);
  // WorldStorage is world-scoped → not visible in B.
  expect(logB).toContain('B-ws=null');
  // LocalStorage is cross-world → persists into B.
  expect(logB).toContain('B-ls=local-A-value');
});

test('AC1(f): a bigint passed to a host bridge degrades sanely (no crash)', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/api-bigint-world.veml');

  const log = await testLog(page);
  expect(log).toContain('typeof-bigint=bigint');
  // The bigint was string-coerced by the boundary before crossing to WorldStorage.
  expect(log).toContain('bk=10');
  expect(log).toContain('survived');
  // The world loaded WITHOUT a script error (the host did not crash).
  const report = await page.evaluate(() => window.__webverse!.worldState.scriptReport);
  expect(report.errors).toEqual([]);
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);
});
