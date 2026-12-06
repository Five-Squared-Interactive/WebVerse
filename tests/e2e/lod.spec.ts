// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT
// e2e — `lod` (VEML 4.0 §4.10) in a world that also uses `include` and a
// fetched `prototype`, against the BUILT dist/ on the static server. The
// fixture declares no entry point, so the app-url `spawn=` parameter places
// the viewer: near the lod, then far from it. The repository has no
// time-to-walkable harness, so the two-seconds rule is checked as the
// ordering it rests on: by the page's own clock (resource timing against the
// stamped `world-entered` lifecycle entry), nothing composed after entry was
// requested before it. Poll-based waitForFunction on window.__webverse
// only — no pixel assertions.
//   /fixtures/lod-root.veml — lod at z=-10 (near sphere / mid glb / far cube),
//                             an include, a fetched chair prototype
import { expect, test, type Page } from '@playwright/test';

async function bootAndLoad(page: Page, spawn: string): Promise<void> {
  // The default resource-timing buffer holds 250 entries; the client's chunks
  // could fill it before the world's requests, which would then be missing.
  await page.addInitScript(() => performance.setResourceTimingBufferSize(5000));
  await page.goto(`/?spawn=${spawn}`);
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  await page.evaluate((u) => window.__webverse!.loadWorld(u), '/fixtures/lod-root.veml');
  await page.waitForFunction(
    () => window.__webverse?.worldState?.loaded === true && window.__webverse.worldState.url?.includes('lod-root.veml'),
    undefined,
    { timeout: 30_000 },
  );
}

/** When the world was entered, and when each resource was requested, on the page's clock. */
async function timeline(page: Page): Promise<{ enteredAt: number; requests: Array<{ name: string; at: number }> }> {
  return page.evaluate(() => {
    const entered = window.__webverse!.lifecycleLog.find(
      (e) => e.kind === 'world-entered' && (e.url ?? '').includes('lod-root.veml'),
    );
    const requests = performance
      .getEntriesByType('resource')
      .map((r) => ({ name: r.name, at: r.startTime }));
    return { enteredAt: entered?.at ?? Number.NaN, requests };
  });
}

test('near the lod: the near level on entry, the mid glb never fetched; include and definition after entry', async ({ page }) => {
  await bootAndLoad(page, '0,0,4');
  await page.waitForFunction(
    () => window.__webverse?.worldState?.includes?.settled === true && window.__webverse.worldState.prototypes?.settled === true,
    undefined,
    { timeout: 30_000 },
  );

  const { enteredAt, requests } = await timeline(page);
  expect(Number.isFinite(enteredAt)).toBe(true);
  const at = (suffix: string) => requests.filter((r) => r.name.endsWith(suffix)).map((r) => r.at);
  // Composed after entry, requested after entry.
  expect(at('/fixtures/include-annex.veml')).toHaveLength(1);
  expect(at('/fixtures/include-annex.veml')[0]!).toBeGreaterThan(enteredAt);
  expect(at('/fixtures/prototype-chair.vemlp')).toHaveLength(1);
  expect(at('/fixtures/prototype-chair.vemlp')[0]!).toBeGreaterThan(enteredAt);
  // The viewer stayed near: the mid level's glb was never requested at all.
  expect(at('/golden-materials.glb')).toEqual([]);

  const state = await page.evaluate(() => window.__webverse!.worldState);
  expect(state.spawn.source).toBe('spawn-param');
  expect(state.lods).toEqual([{ entityId: 'hero', active: 0, built: [0] }]);
  const tags = state.entities.map((e) => e.tag);
  expect(tags).toEqual(expect.arrayContaining(['plinth', 'hero-near', 'annex-cube', 'seat']));
  expect(tags).not.toContain('hero-mid');
  expect(tags).not.toContain('hero-far');
  expect(state.lastFailure).toBeNull();
});

test('far from the lod: the far level is the one built, and the near one is never built', async ({ page }) => {
  await bootAndLoad(page, '0,0,200');
  const state = await page.evaluate(() => window.__webverse!.worldState);
  expect(state.spawn.source).toBe('spawn-param');
  expect(state.lods).toEqual([{ entityId: 'hero', active: 2, built: [2] }]);
  const tags = state.entities.map((e) => e.tag);
  expect(tags).toContain('hero-far');
  expect(tags).not.toContain('hero-near');
});
