// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT
// e2e — deferral by declared bounds (VEML 4.0 §4.8) against the BUILT dist/
// on the static server. A glb and an include each declare a box far from
// where the visitor arrives; neither is requested until the visitor is placed
// near them with the app-url `spawn=` parameter. Poll-based waitForFunction on
// window.__webverse only — no pixel assertions.
//   /fixtures/bounds-root.veml — a glb at z=-200 and an include at x=200, both with bounds
import { expect, test, type Page } from '@playwright/test';

async function bootAndLoad(page: Page, spawn: string): Promise<string[]> {
  const requested: string[] = [];
  page.on('request', (req) => requested.push(req.url()));
  await page.goto(`/?spawn=${spawn}`);
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  await page.evaluate((u) => window.__webverse!.loadWorld(u), '/fixtures/bounds-root.veml');
  await page.waitForFunction(
    () => window.__webverse?.worldState?.loaded === true && window.__webverse.worldState.url?.includes('bounds-root.veml'),
    undefined,
    { timeout: 30_000 },
  );
  return requested;
}

test('far from both: the world is entered with neither requested, and the report says what is waiting', async ({ page }) => {
  const requested = await bootAndLoad(page, '0,0,0');
  // Let the first frames run: the camera looks along +z, away from both.
  await page.waitForTimeout(1000);
  const state = await page.evaluate(() => window.__webverse!.worldState);
  expect(state.deferred).toEqual(
    expect.arrayContaining([
      { entityId: 'statue', tag: 'statue', kind: 'asset', status: 'waiting' },
      { entityId: 'annex', tag: 'annex', kind: 'include', status: 'waiting' },
    ]),
  );
  expect(state.includes.settled).toBe(true);
  expect(state.includes.entries).toEqual([expect.objectContaining({ entityId: 'annex', status: 'deferred' })]);
  expect(requested.some((u) => u.endsWith('/fixtures/assets/box.glb'))).toBe(false);
  expect(requested.some((u) => u.endsWith('/fixtures/include-annex.veml'))).toBe(false);
  expect(state.lastFailure).toBeNull();
});

test('placed next to the statue, facing it: it loads; the annex, still far, does not', async ({ page }) => {
  // The camera faces +z; the statue at z=-200 is ahead of a visitor at z=-230.
  const requested = await bootAndLoad(page, '0,0,-230');
  await page.waitForFunction(
    () => window.__webverse?.worldState?.deferred?.find((d) => d.entityId === 'statue')?.status === 'loaded',
    undefined,
    { timeout: 30_000 },
  );
  const state = await page.evaluate(() => window.__webverse!.worldState);
  expect(state.entities.find((e) => e.tag === 'statue')?.status).toBe('loaded');
  expect(requested.filter((u) => u.endsWith('/fixtures/assets/box.glb'))).toHaveLength(1);
  expect(state.deferred.find((d) => d.entityId === 'annex')?.status).toBe('waiting');
  expect(requested.some((u) => u.endsWith('/fixtures/include-annex.veml'))).toBe(false);
});
