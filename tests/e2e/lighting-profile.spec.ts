// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — the VEML 4.0 `lighting` profile, against the BUILT dist/
// (specs/veml/profiles/lighting.md). Two directions in a REAL browser:
//  (a) /fixtures/embedded-light-40.veml declares <profile>lighting</profile> →
//      the glb's KHR_lights_punctual point light ('EmbeddedGlbLight') IS in the
//      scene and the default rig STOOD DOWN (opt-in honored).
//  (b) /fixtures/embedded-light.veml (the profile-less 3.1 fixture, unchanged)
//      still strips the same glb's light and injects the default rig — the
//      core default is untouched by the profile work (anti-regression).
import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, {
    timeout: 30_000,
  });
}

async function loadWorld(page: Page, url: string): Promise<void> {
  await page.evaluate((u) => window.__webverse!.loadWorld(u), url);
  await page.waitForFunction(
    (u) =>
      window.__webverse?.worldState?.loaded === true &&
      window.__webverse.worldState.url?.includes(u.replace(/^\//, '')),
    url,
    { timeout: 30_000 },
  );
}

test('a <profile>lighting</profile> world delivers its glb light and the default rig stands down', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/embedded-light-40.veml');

  const state = await page.evaluate(() => window.__webverse!.worldState);
  const byTag = Object.fromEntries(state.entities.map((e) => [e.tag, e]));
  expect(byTag['lit-glb']!.type).toBe('mesh');
  expect(byTag['lit-glb']!.status).toBe('loaded');

  const lights = await page.evaluate(() => window.__webverse!.sceneLightInfo());
  const names = lights.map((l) => l.name);
  expect(names).toContain('EmbeddedGlbLight');
  expect(names).not.toContain('defaultLightingHemispheric');
  expect(names).not.toContain('defaultLightingKey');

  const bg = await page.evaluate(() => window.__webverse!.worldState.background);
  expect(bg.defaultLightingProfileApplied).toBe(false);
});

test('the profile-less world keeps the core default: glb light stripped, default rig injected (E.9 pin)', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/embedded-light.veml');

  const lights = await page.evaluate(() => window.__webverse!.sceneLightInfo());
  const names = lights.map((l) => l.name).sort();
  expect(names).toEqual(['defaultLightingHemispheric', 'defaultLightingKey']);

  const bg = await page.evaluate(() => window.__webverse!.worldState.background);
  expect(bg.defaultLightingProfileApplied).toBe(true);
});
