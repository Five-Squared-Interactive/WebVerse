// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT
// e2e: a model with paged geometry (specs/asset-pipeline/paged-geometry-v0.md)
// in a world, against the BUILT dist/ on the static server. The fixture is
// made in globalSetup by the ingest's own builder: /fixtures/paged/model.glb
// with its index and pages beside it, stood at z=-8 in
// /fixtures/paged-world.veml. The world declares no entry point, so the
// app-url `spawn=` parameter places the visitor near the model or far from it.
//
// What is drawn cannot be read from outside the world's frame, so the test
// reads what the page asked the server for: the index once, then pages by
// their hashed names, more of them near than far, and none of them before the
// glb itself.
import { expect, test, type Page } from '@playwright/test';

const INDEX = /\/fixtures\/paged\/paged-[0-9a-f]{10}\.index\.bin$/;
const PAGE = /\/fixtures\/paged\/[0-9a-f]{64}\.bin$/;

async function bootAndLoad(page: Page, spawn: string): Promise<void> {
  // The default resource-timing buffer holds 250 entries; the client's chunks could fill it first.
  await page.addInitScript(() => performance.setResourceTimingBufferSize(5000));
  await page.goto(`/?spawn=${spawn}`);
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  await page.evaluate((u) => window.__webverse!.loadWorld(u), '/fixtures/paged-world.veml');
  await page.waitForFunction(
    () => window.__webverse?.worldState?.loaded === true && window.__webverse.worldState.url?.includes('paged-world.veml'),
    undefined,
    { timeout: 30_000 },
  );
}

/**
 * Every request for a file of the paged model, with when it was made, once no new one has come for two seconds.
 *
 * The count starts at the first page, which is asked for from any distance. A world is loaded before whoever
 * chooses has started, and on a busy machine a worker takes longer to start than any pause between pages.
 */
async function settledRequests(page: Page): Promise<Array<{ name: string; at: number }>> {
  const read = (): Promise<Array<{ name: string; at: number }>> =>
    page.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .filter((r) => r.name.includes('/fixtures/paged/'))
        .map((r) => ({ name: r.name, at: r.startTime })),
    );
  await expect.poll(async () => (await read()).some((r) => PAGE.test(r.name)), { timeout: 60_000 }).toBe(true);
  let last = await read();
  for (let quiet = 0; quiet < 8; ) {
    await page.waitForTimeout(250);
    const now = await read();
    quiet = now.length === last.length ? quiet + 1 : 0;
    last = now;
  }
  return last;
}

test('near the model: the glb, then its index and pages from beside it, each asked for once and after the glb', async ({ page }) => {
  await bootAndLoad(page, '0,0,0');
  const requests = await settledRequests(page);
  const state = await page.evaluate(() => window.__webverse!.worldState);
  expect(state.lastFailure).toBeNull();
  expect(state.entities.map((e) => e.tag)).toEqual(expect.arrayContaining(['heavy']));

  expect(requests.filter((r) => r.name.endsWith('/fixtures/paged/model.glb')).length).toBeGreaterThanOrEqual(1);
  expect(requests.filter((r) => INDEX.test(r.name))).toHaveLength(1);
  const pages = requests.filter((r) => PAGE.test(r.name));
  // Close to it, the view wants more than the first page. How many more is the model's and the visitor's
  // quality level's affair; that it is fewer from far off is the other test.
  expect(pages.length).toBeGreaterThan(1);
  // No page was asked for twice.
  expect(new Set(pages.map((p) => p.name)).size).toBe(pages.length);
  // Nothing but the glb, its index and its pages was asked for under the model's folder.
  for (const r of requests) expect(r.name.endsWith('/model.glb') || INDEX.test(r.name) || PAGE.test(r.name)).toBe(true);

  // Detail is fetched behind the model, never ahead of it: the glb is what a visitor waits for.
  const glbAt = requests.find((r) => r.name.endsWith('/model.glb'))!.at;
  for (const r of [...pages, ...requests.filter((x) => INDEX.test(x.name))]) expect(r.at).toBeGreaterThan(glbAt);

  // The choosing was done on a worker, started from code the shell carries and not from a file of its own. A
  // page past the first is fetched only when whoever chooses asks for it, so the pages above came at its asking.
  const workers = page.workers().map((w) => w.url());
  expect(workers.length).toBeGreaterThanOrEqual(1);
  // A worker that breaks is stopped and the choosing carries on in the page: one still there did not break.
  expect(workers.some((url) => url.startsWith('blob:') || url.startsWith('data:'))).toBe(true);
});

test('far from the model: fewer pages than near', async ({ page, browser }) => {
  await bootAndLoad(page, '0,0,600');
  const far = (await settledRequests(page)).filter((r) => PAGE.test(r.name)).length;
  const other = await browser.newPage();
  try {
    await bootAndLoad(other, '0,0,0');
    const near = (await settledRequests(other)).filter((r) => PAGE.test(r.name)).length;
    expect(far).toBeLessThan(near);
  } finally {
    await other.close();
  }
  const state = await page.evaluate(() => window.__webverse!.worldState);
  expect(state.lastFailure).toBeNull();
});
