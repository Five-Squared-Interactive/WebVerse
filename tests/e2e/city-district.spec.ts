// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// A baked district in a real browser.
//   /fixtures/city-district/index.veml — sixteen tiles of ground, each one
//   model holding its roads, buildings and trees, each with the box it fills.
// Asserts the two-seconds budget on arrival, that the tiles away from the
// visitor were not fetched before arrival, and that the visitor comes to
// stand on the road the document's entry point names. A district drawn
// mirrored would have no road under that point.
import { expect, test, type Page } from '@playwright/test';
import { entryMs } from './entryBudget';

const WORLD = '/fixtures/city-district/index.veml';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
}

// Run alone (@alone): this test holds the world to entering within two seconds, a promise that can only be judged on
// a worker with the machine to itself. Beside another worker's test the same world has entered in 0.8 to 3.2 s.
test('a baked district is walkable inside two seconds, and the visitor stands on its road', { tag: '@alone' }, async ({ page }) => {
  const tileRequests: { url: string; at: number }[] = [];
  page.on('request', (req) => {
    if (/city-district\/tiles\/.*\.glb/.test(req.url())) tileRequests.push({ url: req.url(), at: Date.now() });
  });
  await boot(page);

  const startedAt = await page.evaluate(() => performance.now());
  const wallStart = Date.now();
  await page.evaluate((u) => window.__webverse!.loadWorld(u), WORLD);
  await page.waitForFunction(
    () => window.__webverse?.worldState?.loaded === true && window.__webverse.worldState.url?.includes('city-district'),
    undefined,
    { timeout: 30_000 },
  );
  const enteredAt = await page.evaluate(
    () => window.__webverse!.lifecycleLog.find((e) => e.kind === 'world-entered' && (e.url ?? '').includes('city-district'))?.at,
  );
  expect(enteredAt).toBeDefined();
  // Two seconds to walkable, for a district of two hundred buildings.
  expect(await entryMs(page, 'city-district', startedAt)).toBeLessThan(2_000);

  // The document names sixteen tiles. Arrival did not wait for all of them.
  const enteredWall = wallStart + (enteredAt! - startedAt);
  expect(tileRequests.filter((r) => r.at <= enteredWall).length).toBeLessThan(16);

  // The entry point is on the street at (240, 3.26, 60). Once the ground under it has loaded, that is where the visitor stands.
  await page.waitForFunction(() => window.__webverse?.everGrounded === true, undefined, { timeout: 30_000 });
  const feet = await page.evaluate(() => {
    const p = window.__webverse!.feetPosition;
    return { x: p.x, y: p.y, z: p.z };
  });
  expect(Math.abs(feet.x - 240)).toBeLessThan(0.5);
  expect(Math.abs(feet.z - 60)).toBeLessThan(0.5);
  expect(Math.abs(feet.y - 3.26)).toBeLessThan(0.15);
});
