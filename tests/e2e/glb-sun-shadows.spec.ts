// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// A Blender-style sun inside a glb casts shadows by default under the
// lighting profile, and the world is still walkable inside the budget.
//   /fixtures/sunlit-40.veml — written by globalSetup: a lighting-profile
//   world whose only light is its glb's directional "Sun".
import { expect, test, type Page } from '@playwright/test';
import { entryMs } from './entryBudget';

async function boot(page: Page): Promise<void> {
  // The test browser draws in software, where the automatic quality tier is low and draws no shadows.
  // This test is about the lighting profile's shadows, so it asks for the high tier, as a visitor may.
  await page.addInitScript(() => window.localStorage.setItem('webverse:settings:v1', JSON.stringify({ graphics: { quality: 'high' } })));
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
}

// Run alone (@alone): this test holds the world to entering within two seconds, a promise that can only be judged on
// a worker with the machine to itself. Beside another worker's test the same world has entered in 0.8 to 3.2 s.
test('a glb sun gets the cascaded generator without being asked, inside two seconds', { tag: '@alone' }, async ({ page }) => {
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));
  await boot(page);

  const startedAt = await page.evaluate(() => performance.now());
  await page.evaluate(() => window.__webverse!.loadWorld('/fixtures/sunlit-40.veml'));
  await page.waitForFunction(
    () => window.__webverse?.worldState?.loaded === true && window.__webverse.worldState.url?.includes('sunlit-40.veml'),
    undefined,
    { timeout: 30_000 },
  );
  const enteredAt = await page.evaluate(
    () => window.__webverse!.lifecycleLog.find((e) => e.kind === 'world-entered' && (e.url ?? '').includes('sunlit-40'))?.at,
  );
  expect(enteredAt).toBeDefined();
  expect(await entryMs(page, 'sunlit-40', startedAt)).toBeLessThan(2_000);

  const state = await page.evaluate(() => window.__webverse!.worldState);
  expect(state.entities.find((e) => e.tag === 'lit-glb')?.status).toBe('loaded');
  // The glb's sun, by its glTF name, with the cascaded generator a real engine gives a directional light.
  expect(state.shadows.generators).toEqual([expect.objectContaining({ tag: 'Sun', kind: 'cascaded' })]);
  // The floor and the glb's mesh cast into it.
  expect(state.shadows.generators[0]!.casters).toBeGreaterThanOrEqual(2);
  expect(state.shadows.declined).toEqual([]);
  expect(requestedUrls.some((u) => /shadowChunk-.*\.js/.test(u))).toBe(true);
});
