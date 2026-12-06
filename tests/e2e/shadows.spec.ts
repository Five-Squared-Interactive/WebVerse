// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Shadows and colour temperature in a real browser.
//   /fixtures/shadow-light.veml — floor + crate, a warm directional sun with
//   cast-shadows, a second directional (declined), a spot (its own generator),
//   a point (declined).
//   /fixtures/light-audio.veml  — lights without cast-shadows.
// Asserts the one cascaded generator for the directional light, the spot's
// generator, the declined lights named, the shadow chunk fetched for the
// shadowed world and never for the shadowless one, and the two-seconds
// budget on the shadowed world.
import { expect, test, type Page } from '@playwright/test';
import { entryMs } from './entryBudget';

async function boot(page: Page): Promise<void> {
  // The test browser draws in software, where the automatic quality tier is low and draws no shadows.
  // This test is about the lighting profile's shadows, so it asks for the high tier, as a visitor may.
  await page.addInitScript(() => window.localStorage.setItem('webverse:settings:v1', JSON.stringify({ graphics: { quality: 'high' } })));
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

// Run alone (@alone): this test holds the world to entering within two seconds, a promise that can only be judged on
// a worker with the machine to itself. Beside another worker's test the same world has entered in 0.8 to 3.2 s.
test('cast-shadows lights get generators (one cascaded for the directional), extras are declined, inside the budget', { tag: '@alone' }, async ({
  page,
}) => {
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));
  await boot(page);

  const startedAt = await page.evaluate(() => performance.now());
  await loadWorld(page, '/fixtures/shadow-light.veml');
  const enteredAt = await page.evaluate(
    () => window.__webverse!.lifecycleLog.find((e) => e.kind === 'world-entered' && (e.url ?? '').includes('shadow-light'))?.at,
  );
  expect(enteredAt).toBeDefined();
  // Two seconds to walkable, shadows included.
  expect(await entryMs(page, 'shadow-light', startedAt)).toBeLessThan(2_000);

  const state = await page.evaluate(() => window.__webverse!.worldState);
  expect(state.shadows.generators.map((g) => g.tag)).toEqual(['sun', 'lamp']);
  // A real engine supports cascades: the directional light's generator is the cascaded kind.
  expect(state.shadows.generators[0]!.kind).toBe('cascaded');
  expect(state.shadows.generators[1]!.kind).toBe('spot');
  // The floor and the crate cast into both.
  expect(state.shadows.generators.map((g) => g.casters)).toEqual([2, 2]);
  expect(state.shadows.declined.map((d) => d.tag)).toEqual(['moon', 'bulb']);
  expect(state.shadows.mapSize).toBe(1024);

  // The shadow-map shaders rode in their own chunk, fetched for this world.
  expect(requestedUrls.some((u) => /shadowChunk-.*\.js/.test(u))).toBe(true);

  await page.evaluate(() => window.__webverse!.unloadWorld());
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === false, undefined, { timeout: 10_000 });
  const after = await page.evaluate(() => window.__webverse!.worldState);
  expect(after.shadows.generators).toEqual([]);
});

test('a world whose lights do not cast shadows never fetches the shadow chunk', async ({ page }) => {
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));
  await boot(page);
  await loadWorld(page, '/fixtures/light-audio.veml');
  const state = await page.evaluate(() => window.__webverse!.worldState);
  expect(state.shadows.generators).toEqual([]);
  expect(requestedUrls.some((u) => /shadowChunk-.*\.js/.test(u))).toBe(false);
});
