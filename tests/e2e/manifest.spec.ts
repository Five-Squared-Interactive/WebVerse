// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT
// e2e — `manifest` (VEML 4.0 §6.3) against the BUILT dist/ on the static
// server. A world names its glb and its included document by logical names;
// one small JSON file maps them to addresses. The manifest is fetched once,
// before the glb; a name the manifest lacks fails that one reference and
// nothing else. Poll-based waitForFunction on window.__webverse only.
//   /fixtures/manifest-root.veml — manifest:hero (box.glb), manifest:ghost (absent), manifest:annex (include)
//   /fixtures/manifest.json      — the map, with two invalid entries the client must ignore
import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
}

test('logical names resolve through one fetch of the manifest; an absent name fails its reference alone', async ({ page }) => {
  const requested: string[] = [];
  page.on('request', (req) => requested.push(req.url()));
  await boot(page);
  await page.evaluate((u) => window.__webverse!.loadWorld(u), '/fixtures/manifest-root.veml');
  await page.waitForFunction(
    () => window.__webverse?.worldState?.loaded === true && window.__webverse.worldState.url?.includes('manifest-root.veml'),
    undefined,
    { timeout: 30_000 },
  );
  await page.waitForFunction(() => window.__webverse?.worldState?.includes?.settled === true, undefined, { timeout: 30_000 });

  const state = await page.evaluate(() => window.__webverse!.worldState);
  expect(state.manifest).toEqual({
    url: 'http://127.0.0.1:4173/fixtures/manifest.json',
    status: 'resolved',
    unresolved: ['manifest:ghost'],
  });
  expect(requested.filter((u) => u.endsWith('/fixtures/manifest.json'))).toHaveLength(1);
  expect(requested.indexOf('http://127.0.0.1:4173/fixtures/manifest.json')).toBeLessThan(
    requested.indexOf('http://127.0.0.1:4173/fixtures/assets/box.glb'),
  );
  expect(requested.some((u) => u.startsWith('manifest:'))).toBe(false);

  const byTag = Object.fromEntries(state.entities.map((e) => [e.tag, e]));
  expect(byTag['hero']?.status).toBe('loaded');
  expect(byTag['ghost']?.status).toBe('errored');
  expect(byTag['ghost']?.assetUrl).toBe('manifest:ghost');
  expect(byTag['annex-cube']).toBeDefined();
  expect(state.includes.entries[0]).toEqual(expect.objectContaining({ url: 'http://127.0.0.1:4173/fixtures/include-annex.veml', status: 'composed' }));
  expect(state.lastFailure).toBeNull();
});
