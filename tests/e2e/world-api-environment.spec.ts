// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — the GROWTH-TIER World API (Environment sky + LightEntity type/properties
// + BaseEntity interaction state) against the BUILT dist/ on the no-fallback
// static server. Poll window.__webverse (scriptReport.testLog + worldState +
// sceneLightInfo) — NO pixel assertions (headless WebGL flakes). Fixtures staged same-origin
// by globalSetup:
//   /fixtures/api-env-world.veml — solid-color sky + light type/props + interaction state
//   /fixtures/api-sky-world.veml — a live color→panorama sky swap (SetSkyTexture)
import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
}

async function loadWorld(page: Page, url: string, match: string, timeout = 30_000): Promise<void> {
  await page.evaluate((u) => window.__webverse!.loadWorld(u), url);
  await page.waitForFunction(
    (m) => window.__webverse?.worldState?.loaded === true && !!window.__webverse.worldState.url?.includes(m),
    match,
    { timeout },
  );
}

function testLog(page: Page): Promise<string[]> {
  return page.evaluate(() => window.__webverse!.worldState.scriptReport.testLog);
}

async function waitForLog(page: Page, sentinel: string, timeout = 30_000): Promise<void> {
  await page.waitForFunction(
    (s) => (window.__webverse?.worldState?.scriptReport?.testLog ?? []).includes(s),
    sentinel,
    { timeout },
  );
}

test('AC1/AC2/AC3: a script sets the solid-color sky, swaps a light type/properties, and drives interaction state', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/api-env-world.veml', 'api-env-world');
  await waitForLog(page, 'done=1');

  const log = await testLog(page);
  // WORLD-level solid-color sky returned true (drove the environment system).
  expect(log).toContain('solidsky=true');
  // Light type swap + properties succeeded.
  expect(log).toContain('lighttype=true');
  expect(log).toContain('lightprops=true');
  // Static honored + round-trips; Hidden hides; Physical degrades (no throw).
  expect(log).toContain('static=true');
  expect(log).toContain('getstate=static');
  expect(log).toContain('hidden-vis=false');
  expect(log).toContain('physical=true');
  // Tolerance — a forged state + SetLightType on a non-light degrade to false.
  expect(log).toContain('forgedstate=false');
  expect(log).toContain('nonlight=false');

  // The solid-color sky is live on the environment (red).
  await page.waitForFunction(
    () => (window.__webverse?.worldState?.background?.clearColor?.r ?? 0) > 0.9,
    undefined,
    { timeout: 10_000 },
  );
  const bg = await page.evaluate(() => window.__webverse!.worldState.background);
  expect(bg.kind).toBe('color');
  expect(bg.clearColor.r).toBeGreaterThan(0.9);

  // The real Babylon light changed class point→DirectionalLight (readback).
  const sun = await page.evaluate(() =>
    window.__webverse!.sceneLightInfo().find((l) => l.name === 'light:sun'),
  );
  expect(sun?.type).toBe('DirectionalLight');

  // No script errors — the world stays live.
  const errs = await page.evaluate(() => window.__webverse!.worldState.scriptReport.errors.length);
  expect(errs).toBe(0);
});

test('AC1: Environment.SetSkyTexture swaps the sky to a panorama live (drives the existing panorama path)', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/api-sky-world.veml', 'api-sky-world');
  await waitForLog(page, 'skytex=true');

  // The color→panorama swap landed on the environment system.
  await page.waitForFunction(
    () => window.__webverse?.worldState?.background?.panorama === true,
    undefined,
    { timeout: 15_000 },
  );
  const bg = await page.evaluate(() => window.__webverse!.worldState.background);
  expect(bg.kind).toBe('panorama');
  expect(bg.panorama).toBe(true);

  const errs = await page.evaluate(() => window.__webverse!.worldState.scriptReport.errors.length);
  expect(errs).toBe(0);
});
