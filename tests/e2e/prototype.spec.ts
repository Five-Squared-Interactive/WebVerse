// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT
// e2e — `prototype`/`instance` (VEML 4.0 §6.4) against the BUILT dist/ on
// the static server. An inline prototype expands at parse time; a fetched
// one arrives after entry and brings a real glb with it, resolved against
// the definition's URL. Poll-based waitForFunction on window.__webverse
// only — no pixel assertions.
//   /fixtures/prototype-root.veml   — two inline lamp instances + two chair instances
//   /fixtures/prototype-chair.vemlp — the fetched chair (assets/box.glb)
import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
}

test('inline instances expand on entry; a fetched prototype expands after it, once', async ({ page }) => {
  const requested: string[] = [];
  page.on('request', (req) => requested.push(req.url()));
  await boot(page);

  await page.evaluate((u) => window.__webverse!.loadWorld(u), '/fixtures/prototype-root.veml');
  await page.waitForFunction(
    () => window.__webverse?.worldState?.loaded === true && window.__webverse.worldState.url?.includes('prototype-root.veml'),
    undefined,
    { timeout: 30_000 },
  );
  // The inline lamps are there the moment the world is entered.
  const atEntry = await page.evaluate(() => window.__webverse!.worldState.entities.map((e) => e.tag));
  expect(atEntry.filter((t) => t === 'bulb')).toHaveLength(2);

  await page.waitForFunction(() => window.__webverse?.worldState?.prototypes?.settled === true, undefined, {
    timeout: 30_000,
  });
  const state = await page.evaluate(() => window.__webverse!.worldState);
  expect(state.prototypes.entries).toEqual([
    expect.objectContaining({ name: 'chair', status: 'composed', instances: 2 }),
  ]);
  expect(state.prototypes.entries[0]?.url).toMatch(/\/fixtures\/prototype-chair\.vemlp$/);
  expect(requested.filter((u) => u.endsWith('/fixtures/prototype-chair.vemlp'))).toHaveLength(1);

  // Both seats loaded their glb, which the definition names relative to
  // itself; the registry records an asset URL only for a failed mesh, so the
  // request log is where the resolved address shows.
  const seats = state.entities.filter((e) => e.tag === 'seat');
  expect(seats).toHaveLength(2);
  for (const seat of seats) expect(seat.status).toBe('loaded');
  expect(requested.some((u) => u.endsWith('/fixtures/assets/box.glb'))).toBe(true);
  expect(state.lastFailure).toBeNull();
});
