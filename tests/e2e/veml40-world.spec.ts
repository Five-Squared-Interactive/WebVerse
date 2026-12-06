// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e tier — live coverage of the 4.0 path in a REAL browser.
// The unit tier proves the routing and mapping under jsdom/NullEngine; this
// proves the BUILT shell — with the xmldom-shim alias in the bundle — fetches, parses via @fivesqd/veml-parse, and BUILDS a 4.0 world
// end-to-end. No pixel assertions.
import { expect, test, type Page } from '@playwright/test';

async function bootAndLoad(page: Page, fixtureUrl: string) {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true);
  await page.evaluate((url) => window.__webverse!.loadWorld(url), fixtureUrl);
  await page.waitForFunction(() => window.__webverse?.lastParse !== undefined);
  return page;
}

test('#47 live: the converted 4.0 example parses via the 4.0 path with zero warnings', async ({
  page,
}) => {
  await bootAndLoad(page, '/fixtures/veml40-example.veml');
  const parse = await page.evaluate(() => window.__webverse!.lastParse!);
  expect(parse.ok).toBe(true);
  expect(parse.declaredVersion).toBe('4.0');
  expect(parse.errors).toEqual([]);
  expect(parse.warnings).toEqual([]);
});

test('#47 live: the 4.0 world BUILDS — entities registered, world loaded, entry-point honored', async ({
  page,
}) => {
  await bootAndLoad(page, '/fixtures/veml40-example.veml');
  await page.waitForFunction(() => window.__webverse!.worldState.loaded === true);
  const state = await page.evaluate(() => ({
    registryCount: window.__webverse!.worldState.registryCount,
    entities: window.__webverse!.worldState.entities.map((e) => e.type),
    feet: window.__webverse!.feetPosition,
  }));
  // floor + portal + decoration — the three mapped primitives.
  expect(state.registryCount).toBeGreaterThanOrEqual(3);
  expect(state.entities.filter((t) => t.endsWith('mesh')).length).toBeGreaterThanOrEqual(3);
  // entry-point id="default" sits at (0, 0, -5) with a 90° yaw — the player
  // arrives there (x/z; y settles via grounding on the floor plane).
  expect(Math.abs(state.feet.x - 0)).toBeLessThan(0.5);
  expect(Math.abs(state.feet.z - -5)).toBeLessThan(0.5);
});
