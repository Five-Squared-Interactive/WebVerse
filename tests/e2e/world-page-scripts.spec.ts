// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — a world with a script, opened at its own page address under the policy a publishing host serves that page with.
//
// A world's scripts run in the script engine, which is WebAssembly. The world page's Content-Security-Policy
// once said only `script-src 'self'`, which refuses to compile WebAssembly: the engine aborted and the page stayed
// on "Loading" for good, while the same world opened fine in the app. This serves the page with the policy as
// the host sends it and checks the world becomes walkable with its script run; and that, if the engine cannot
// start at all, the world still becomes walkable with its scripts off.
import { expect, test, type Page } from '@playwright/test';

/**
 * The world page's policy as the publishing service serves it, copied here because an open package's tests never
 * import a service; that service's own test pins the same script-src.
 */
const WORLD_PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' blob: https: wss:",
  "worker-src 'self' blob:",
  "frame-src 'self' https:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const PAGE = '/fixtures/self-boot-scripted.html';

/** Serves the page with a policy on it, as the world's host would. */
async function withPolicy(page: Page, policy: string): Promise<void> {
  await page.route(`**${PAGE}`, async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': policy } });
  });
}

async function walkable(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, { timeout: 45_000 });
  await page.waitForFunction(() => window.__webverse?.everGrounded === true, undefined, { timeout: 20_000 });
}

test("a world with a script opens at its own page under the world page's policy, and its script runs", async ({ page }) => {
  const refused: string[] = [];
  page.on('console', (m) => {
    if (/Content Security Policy|WebAssembly/i.test(m.text())) refused.push(m.text());
  });
  await withPolicy(page, WORLD_PAGE_CSP);
  await page.goto(PAGE);
  await walkable(page);
  await page.waitForFunction(() => window.__webverse!.worldState.scriptReport.testLog.includes('scripted-floor ran'), undefined, { timeout: 20_000 });
  expect(refused, 'nothing the page needs is refused').toEqual([]);
});

test('if the script engine cannot start, the world still becomes walkable with its scripts off', async ({ page }) => {
  // The policy before the fix: WebAssembly may not compile, so the engine cannot start.
  await withPolicy(page, WORLD_PAGE_CSP.replace(" 'wasm-unsafe-eval'", ''));
  await page.goto(PAGE);
  await walkable(page);
  const report = await page.evaluate(() => window.__webverse!.worldState.scriptReport);
  expect(report.testLog).not.toContain('scripted-floor ran');
  expect(report.errors.map((e) => e.message).join(' ')).toMatch(/script engine did not start/);
});
