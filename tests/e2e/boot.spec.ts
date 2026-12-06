// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * e2e boot smoke: the BUILT dist/, served by a dumb static server with
 * no SPA fallback, renders the lit test scene and logs the engine path.
 *
 * No pixel assertions headlessly (screenshots flake
 * to black even when isReady()===true); poll a test hook via waitForFunction.
 */
import { expect, test } from '@playwright/test';

test('static dist/ boots, renders the test scene, and logs the engine path', async ({ page }) => {
  const consoleLines: string[] = [];
  const failedRequests: string[] = [];

  page.on('console', (msg) => consoleLines.push(msg.text()));
  page.on('response', (res) => {
    if (res.status() >= 400) failedRequests.push(`${res.status()} ${res.url()}`);
  });
  // HTTP-level failures fire 'response'; net-level failures (connection reset,
  // aborted fetch, MIME-blocked module) never do — catch those too.
  page.on('requestfailed', (req) => {
    failedRequests.push(`FAILED ${req.failure()?.errorText ?? '?'} ${req.url()}`);
  });

  await page.goto('/');

  // Poll the boot hook instead of asserting pixels.
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, {
    timeout: 30_000,
  });

  const state = await page.evaluate(() => window.__webverse);
  expect(state?.engineKind).toMatch(/^(webgpu|webgl2)$/);
  // Scratch scene: ground + box + sphere.
  expect(state?.meshCount).toBeGreaterThanOrEqual(3);

  // The engine path is logged.
  expect(consoleLines.some((l) => /^\[webverse\] engine: (webgpu|webgl2)$/.test(l))).toBe(true);

  // Deploy-integrity: nothing 404'd — a missing shader chunk or asset would
  // surface here as a failed request against the no-fallback static server.
  expect(failedRequests).toEqual([]);
});

test('unknown paths 404 (no SPA fallback — NFR1)', async ({ page }) => {
  const res = await page.goto('/definitely/not/a/route');
  expect(res?.status()).toBe(404);
});
