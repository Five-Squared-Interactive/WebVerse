// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT
// e2e — `include` (VEML 4.0 §6.2) against the BUILT dist/ on the static
// server. A root world includes one document that exists and one that does
// not; the world enters, the included entities arrive under their include
// entity, and the missing one is reported and omitted. Poll-based
// waitForFunction on window.__webverse only — no pixel assertions.
//   /fixtures/include-root.veml   — floor + two include containers
//   /fixtures/include-annex.veml  — the included cube (+ an inert script and binding)
import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
}

test('an included document composes after entry; a missing one is omitted', async ({ page }) => {
  const requested: string[] = [];
  page.on('request', (req) => requested.push(req.url()));
  await boot(page);

  await page.evaluate((u) => window.__webverse!.loadWorld(u), '/fixtures/include-root.veml');
  await page.waitForFunction(
    () => window.__webverse?.worldState?.loaded === true && window.__webverse.worldState.url?.includes('include-root.veml'),
    undefined,
    { timeout: 30_000 },
  );
  await page.waitForFunction(() => window.__webverse?.worldState?.includes?.settled === true, undefined, {
    timeout: 30_000,
  });

  const state = await page.evaluate(() => window.__webverse!.worldState);
  const byId = Object.fromEntries(state.includes.entries.map((e) => [e.entityId, e]));
  expect(byId['annex']).toMatchObject({ status: 'composed', depth: 1 });
  expect(byId['annex']?.url).toMatch(/\/fixtures\/include-annex\.veml$/);
  expect(byId['gone']).toMatchObject({ status: 'omitted', reason: 'fetch' });

  const tags = state.entities.map((e) => e.tag);
  expect(tags).toEqual(expect.arrayContaining(['floor', 'annex', 'gone', 'annex-cube']));

  // The included document's script is inert: never fetched, never run.
  expect(requested.some((u) => u.endsWith('/fixtures/include-annex.js'))).toBe(false);
  expect(state.scriptReport.scriptCount).toBe(0);
  expect(state.lastFailure).toBeNull();
});
