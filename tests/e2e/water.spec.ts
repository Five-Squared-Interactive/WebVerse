// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — the water profile, against the BUILT dist/ in a real browser.
// Fixture staged same-origin by globalSetup: /fixtures/water-40.veml (a lake
// with a bed 3 m down and a shore; the visitor enters over the water).
//
// Asserts:
//  (a) the body builds one surface, the code-split water chunk IS fetched,
//      and its material compiled (the inline-shader guard — headless pixels
//      flake to black, so the ready flag is the evidence, as for the sky);
//  (b) the visitor spawned over the body is swimming within two seconds of
//      entry: under the surface, not standing on the lakebed;
//  (c) a world without water never fetches the water chunk (the budget
//      guarantee, both directions).
import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
}

async function loadWorld(page: Page, url: string): Promise<void> {
  await page.evaluate((u) => window.__webverse!.loadWorld(u), url);
  await page.waitForFunction(
    (u) => window.__webverse?.worldState?.loaded === true && window.__webverse.worldState.url?.includes(u.replace(/^\//, '')),
    url,
    { timeout: 30_000 },
  );
}

test('a water body draws a surface from the code-split chunk, and the visitor over it swims', async ({ page }) => {
  test.setTimeout(90_000);
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));

  await boot(page);
  await loadWorld(page, '/fixtures/water-40.veml');

  const water = await page.evaluate(() => window.__webverse!.worldState.water);
  expect(water.bodies).toBe(1);
  expect(water.blockers).toBe(1);
  expect(water.surfaces).toBe(1);
  expect(requestedUrls.some((u) => /waterChunk-.*\.js/.test(u))).toBe(true);

  await page.waitForFunction(() => window.__webverse!.worldState.water.material === 'shader', undefined, {
    timeout: 15_000,
  });

  // Within two seconds of entry the visitor is in the water, not on the bed.
  await page.waitForFunction(() => window.__webverse!.worldState.water.swimming === true, undefined, {
    timeout: 2_000,
  });
  const feet = await page.evaluate(() => window.__webverse!.feetPosition);
  expect(feet.y).toBeLessThan(0);
  expect(feet.y).toBeGreaterThan(-2.5);
});

test('a world without water never fetches the water chunk', async ({ page }) => {
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));

  await boot(page);
  await loadWorld(page, '/fixtures/background-color.veml');

  const water = await page.evaluate(() => window.__webverse!.worldState.water);
  expect(water.bodies).toBe(0);
  expect(requestedUrls.some((u) => /waterChunk-.*\.js/.test(u))).toBe(false);
});
