// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — a world's PAGE address opens that world, in the built app.
//
// The address people share for a published world is its page, and a door in
// another world names that page. The page carries no veml-* markup of its
// own, only a `<veml-world src>` pointer to the document beside it. Before
// this, loading the page address parsed the pointer element as an empty
// world: the visitor stepped through a door into darkness and stayed there.
import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
}

test("loading a world's page address follows its pointer to the document and builds that world", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.__webverse!.loadWorld('/fixtures/page-pointer.html'));
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, { timeout: 30_000 });
  const outcome = await page.evaluate(() => ({
    parse: window.__webverse!.lastParse,
    meshCount: window.__webverse!.meshCount,
  }));
  // What loaded is the DOCUMENT the page points at, and references resolve against it.
  expect(outcome.parse?.ok).toBe(true);
  expect(outcome.parse?.url).toContain('/fixtures/embedded-light.veml');
  expect(outcome.parse?.title).toBe('Embedded Light World');
  expect(outcome.parse?.entityCount).toBeGreaterThan(0);
  expect(outcome.meshCount, 'the pointed-at world is built, not an empty page').toBeGreaterThan(0);
  // No error card: the visitor is in the world.
  await expect(page.locator('#webverse-feedback [data-webverse-feedback-error-reason]')).toHaveCount(0);
});
