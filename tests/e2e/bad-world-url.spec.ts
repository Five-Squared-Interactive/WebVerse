// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — a world URL that fails to load SAYS so, in the built app.
//
// Without this, a typo'd `#world-url` gives a black screen,
// `worldState.loaded: true` and one line in the devtools console, which looks
// exactly like a broken renderer. For the paste-a-URL product the URL is the
// whole interface, so a bad link is the single most likely failure, and the
// response must be distinguishable from an engine fault.
import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
}

test('a model URL that 404s shows the error card and does NOT report loaded (#165)', async ({ page }) => {
  await boot(page);
  // The bare-glb path: the URL IS the world, and it does not exist.
  const outcome = await page.evaluate(async () => {
    await window.__webverse!.loadWorld('/fixtures/assets/does-not-exist.glb');
    return { loaded: window.__webverse!.worldState.loaded, failure: window.__webverse!.worldState.lastFailure };
  });
  expect(outcome.loaded, 'loaded: true with nothing loaded — a failed load and an empty world read the same').toBe(false);
  expect(outcome.failure?.url).toContain('does-not-exist.glb');

  // The user sees it: the error card, naming the problem, not a black canvas.
  const container = page.locator('#webverse-feedback');
  await expect(container.locator('[data-webverse-feedback-error-reason]')).toContainText("couldn't be found");
  await expect(container.locator('[data-webverse-feedback-error-hint]')).toContainText('does-not-exist.glb');
});

test('a file:// URL gets its own message: serve it over http, or use the desktop build (#165)', async ({ page }) => {
  await boot(page);
  const outcome = await page.evaluate(async () => {
    await window.__webverse!.loadWorld('file:///C:/somewhere/model.glb');
    return { loaded: window.__webverse!.worldState.loaded };
  });
  expect(outcome.loaded).toBe(false);
  const container = page.locator('#webverse-feedback');
  await expect(container.locator('[data-webverse-feedback-error-reason]')).toContainText('on your computer');
  await expect(container.locator('[data-webverse-feedback-error-hint]')).toContainText('http');
});
