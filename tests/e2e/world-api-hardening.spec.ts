// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — async error channel + job-pump hardening for the modern scripting
// tier, against the BUILT dist/ on the no-fallback static server. Poll
// window.__webverse (no pixel assertions). Fixture staged same-origin by
// globalSetup: /fixtures/hardening-world.veml (+ hardening.js).
//
// Proves in a REAL browser: (a) an AWAITED *Async whose glb load 404s REJECTS
// catchably (the NEW host→script error channel — it does not resolve to a dead
// handle / stall the awaiting async fn); (b) an async handler that throws is
// SURFACED via console.error (internal-catch fallback — the engine tracker's setter
// is absent); (c) a FIRE-AND-FORGET failing *Async surfaces as an "Uncaught (in
// promise)" line; the world survives all of it.
import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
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

async function waitForLog(page: Page, needle: string, timeout = 20_000): Promise<void> {
  await page.waitForFunction(
    (n) => window.__webverse!.worldState.scriptReport.testLog.some((l) => l.includes(n)),
    needle,
    { timeout },
  );
}

test('6.6(a): an awaited *Async whose glb load 404s REJECTS catchably (error channel)', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/hardening-world.veml');
  await waitForLog(page, 'awaited-rejected=yes');
  const log = await testLog(page);
  expect(log).toContain('awaited-rejected=yes');
  expect(log).not.toContain('NOREJECT-awaited'); // never resolved to a dead handle
});

test('6.6(b)+(c): an async handler throw + a fire-and-forget *Async failure surface via console.error', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  await boot(page);
  await loadWorld(page, '/fixtures/hardening-world.veml');
  // (b) the async timer handler throw is surfaced.
  await waitForLog(page, 'async-handler-boom');
  const log = await testLog(page);
  expect(log.some((l) => l.includes('async-handler-boom'))).toBe(true);
  // (c) at least one fire-and-forget rejection surfaced as an Uncaught line.
  expect(log.some((l) => l.includes('Uncaught (in promise)'))).toBe(true);
  // warn/error forward to the browser console (default runtime level = warn).
  expect(errors.some((m) => m.includes('async-handler-boom'))).toBe(true);
});

test('6.6: the world survives all the async failures and keeps running', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/hardening-world.veml');
  await waitForLog(page, 'hardening-alive');
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);
  const f0 = await page.evaluate(() => window.__webverse!.frame);
  await page.waitForFunction((prev) => window.__webverse!.frame > prev + 3, f0, { timeout: 10_000 });
  expect(await page.evaluate(() => window.__webverse!.frame)).toBeGreaterThan(f0);
});
