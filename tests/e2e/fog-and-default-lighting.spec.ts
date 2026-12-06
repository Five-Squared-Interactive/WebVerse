// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — fog + the default lighting profile, against the
// BUILT dist/ on the no-fallback static server. Poll window.__webverse (no pixel
// assertions — headless WebGL flakes to black). Fixtures staged
// same-origin by globalSetup:
//   /fixtures/background-fog.veml    — color + lite-fog + NO lights (fog ON + profile applied)
//   /fixtures/background-color.veml  — color, no effects, no lights (no-fog; profile applied)
//   /fixtures/light-audio.veml       — color + declared lights (profile NOT applied)
//
// Asserts, in a REAL browser:
//  (a) FOG: a lite-fog world → scene fog EXP with the parsed color/density; a
//      no-fog world → fog none.
//  (b) DEFAULT PROFILE: a color + zero-lights world → the injected hemispheric +
//      directional key are present + the neutral IBL is present.
//  (c) NOT APPLIED: a color + declared-lights world → only the world's lights,
//      NO injected default key.
//  (d) CHURN: load(fog world)→unload→load returns the registry to 0 + fog off,
//      and re-applies fog + profile on reload.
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

async function unloadWorld(page: Page): Promise<void> {
  await page.evaluate(() => window.__webverse!.unloadWorld());
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === false, undefined, {
    timeout: 10_000,
  });
}

test('AC1: a lite-fog world sets exponential scene fog with the parsed color + density; a no-fog world has none', async ({
  page,
}) => {
  await boot(page);

  await loadWorld(page, '/fixtures/background-fog.veml');
  const fog = await page.evaluate(() => window.__webverse!.worldState.background.fog);
  expect(fog.enabled).toBe(true);
  expect(fog.mode).toBe('exp'); // VEML lite-fog is exponential → Babylon FOGMODE_EXP
  expect(fog.density).toBeCloseTo(0.03, 4);
  // #9098a8ff → r=0x90/255, g=0x98/255, b=0xa8/255.
  expect(fog.color.r).toBeCloseTo(0x90 / 255, 2);
  expect(fog.color.g).toBeCloseTo(0x98 / 255, 2);
  expect(fog.color.b).toBeCloseTo(0xa8 / 255, 2);

  await loadWorld(page, '/fixtures/background-color.veml');
  const noFog = await page.evaluate(() => window.__webverse!.worldState.background.fog);
  expect(noFog.enabled).toBe(false);
  expect(noFog.mode).toBe('none');
});

test('AC2: a color-background world with NO declared lights gets the default lighting profile (hemispheric + directional key + neutral IBL)', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/background-fog.veml'); // color + zero lights

  const bg = await page.evaluate(() => window.__webverse!.worldState.background);
  expect(bg.kind).toBe('color');
  expect(bg.defaultLightingProfileApplied).toBe(true);
  expect(bg.hasEnvironmentTexture).toBe(true); // the neutral IBL

  const lights = await page.evaluate(() => window.__webverse!.sceneLightInfo());
  const hemi = lights.find((l) => l.name === 'defaultLightingHemispheric');
  const key = lights.find((l) => l.name === 'defaultLightingKey');
  expect(hemi?.type).toBe('HemisphericLight');
  expect(key?.type).toBe('DirectionalLight');
  // The world declares no lights → the ONLY scene lights are the injected profile.
  expect(lights.some((l) => l.name.startsWith('light:'))).toBe(false);
});

test('AC3: the same kind of world WITH a declared light does NOT get the default profile — the world lights are authoritative', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/light-audio.veml'); // color background + declared lights

  const bg = await page.evaluate(() => window.__webverse!.worldState.background);
  expect(bg.kind).toBe('color');
  expect(bg.defaultLightingProfileApplied).toBe(false);

  const lights = await page.evaluate(() => window.__webverse!.sceneLightInfo());
  // The world's declared lights are present…
  expect(lights.some((l) => l.name.startsWith('light:'))).toBe(true);
  // …and NO injected default-profile light exists (the negative direction).
  expect(lights.some((l) => l.name === 'defaultLightingHemispheric')).toBe(false);
  expect(lights.some((l) => l.name === 'defaultLightingKey')).toBe(false);
});

test('AC1/AC2/NFR4: fog + default lights reset to baseline on unload and re-apply on reload (churn)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await boot(page);

  for (let cycle = 1; cycle <= 3; cycle++) {
    await loadWorld(page, '/fixtures/background-fog.veml');
    const loaded = await page.evaluate(() => window.__webverse!.worldState);
    expect(loaded.registryCount, `cycle ${cycle} loaded`).toBeGreaterThan(0);
    expect(loaded.background.fog.mode, `cycle ${cycle} fog`).toBe('exp');
    expect(loaded.background.defaultLightingProfileApplied, `cycle ${cycle} profile`).toBe(true);
    const lights = await page.evaluate(() => window.__webverse!.sceneLightInfo());
    expect(lights.some((l) => l.name === 'defaultLightingKey')).toBe(true);

    await unloadWorld(page);
    const unloaded = await page.evaluate(() => window.__webverse!.worldState);
    expect(unloaded.registryCount, `cycle ${cycle} unloaded → 0`).toBe(0);
    // No-world scene is active again — the world's fog/profile are gone.
    expect(unloaded.background.fog.mode).toBe('none');
    expect(unloaded.background.defaultLightingProfileApplied).toBe(false);
  }
});
