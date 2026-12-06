// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — background color + panorama, against the BUILT
// dist/ on the no-fallback static server. Poll window.__webverse (no pixel
// assertions — headless WebGL flakes to black). Fixtures staged
// same-origin by globalSetup:
//   /fixtures/background-color.veml    — a solid-color world (+ floor, cube, glb)
//   /fixtures/background-panorama.veml — a panorama world (+ floor, glb)
//
// Asserts, in a REAL browser:
//  (a) color world → scene.clearColor matches the parsed color + an
//      environmentTexture (neutral IBL) is present; the panorama chunk is
//      NEVER fetched (the code-split negative direction).
//  (b) panorama world → the code-split PhotoDome chunk IS fetched, an
//      environmentTexture (skybox IBL) is present, and every PhotoDome mesh is
//      isPickable=false (never pickable); the player grounds on the floor, not
//      the sky (never walkable).
//  (c) load(panorama)→unload→load(panorama) churn → registryCount returns to 0
//      each cycle and the world rebuilds (PhotoDome + IBL disposed and remade).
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

test('AC1: a color-background world sets the clear color + neutral IBL and NEVER fetches the panorama chunk', async ({
  page,
}) => {
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));

  await boot(page);
  await loadWorld(page, '/fixtures/background-color.veml');

  const bg = await page.evaluate(() => window.__webverse!.worldState.background);
  expect(bg.kind).toBe('color');
  expect(bg.panorama).toBe(false);
  // #4080c0ff → r=0x40/255, g=0x80/255, b=0xc0/255, alpha forced to 1.
  expect(bg.clearColor.r).toBeCloseTo(0x40 / 255, 3);
  expect(bg.clearColor.g).toBeCloseTo(0x80 / 255, 3);
  expect(bg.clearColor.b).toBeCloseTo(0xc0 / 255, 3);
  expect(bg.clearColor.a).toBe(1);
  // A neutral IBL (environmentTexture) is present so PBR (the glb) is lit.
  expect(bg.hasEnvironmentTexture).toBe(true);

  // Code-split negative direction: a color-only world NEVER fetches the PhotoDome
  // chunk (and never the background shaders).
  expect(requestedUrls.some((u) => /photoDomeChunk-.*\.js/.test(u))).toBe(false);
  expect(requestedUrls.some((u) => /background\.(vertex|fragment)-.*\.js/.test(u))).toBe(false);
  // (It DOES fetch the glTF chunk — it has a glb mesh — but that is a different
  // chunk; the panorama split is the one under test.)
  expect(requestedUrls.some((u) => /gltfChunk-.*\.js/.test(u))).toBe(true);
});

test('AC2: a panorama world builds a non-pickable PhotoDome + skybox IBL and DOES fetch the panorama chunk', async ({
  page,
}) => {
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));

  await boot(page);
  await loadWorld(page, '/fixtures/background-panorama.veml');

  const bg = await page.evaluate(() => window.__webverse!.worldState.background);
  expect(bg.kind).toBe('panorama');
  expect(bg.panorama).toBe(true);
  expect(bg.hasEnvironmentTexture).toBe(true); // skybox-derived IBL

  // Positive direction: the code-split PhotoDome chunk WAS fetched, same-origin.
  expect(requestedUrls.some((u) => /photoDomeChunk-.*\.js/.test(u))).toBe(true);
  // The panorama image was fetched same-origin.
  expect(requestedUrls.some((u) => /\/fixtures\/assets\/panorama\.png/.test(u))).toBe(true);

  // EVERY PhotoDome mesh is isPickable=false (the dome + its unnamed
  // backdrop). Find them by the dome name prefix and assert none is pickable.
  const meshes = await page.evaluate(() => window.__webverse!.activeMeshInfo());
  const domeMeshes = meshes.filter((m) => m.name.toLowerCase().includes('panoramadome'));
  expect(domeMeshes.length).toBeGreaterThan(0);
  expect(domeMeshes.every((m) => m.isPickable === false)).toBe(true);

  // Non-walkable: the player grounds on the floor (~eye height 1.77), NOT
  // on the 1000-unit sky dome (it would otherwise stand at y=500 on it). The
  // dome is not a registry entity, so the grounding probe never sees it.
  await page.waitForFunction(() => window.__webverse!.everGrounded === true, undefined, {
    timeout: 10_000,
  });
  const feetY = await page.evaluate(() => window.__webverse!.feetPosition.y);
  expect(Math.abs(feetY)).toBeLessThan(5); // on the floor, not up the dome

  // Same-origin hygiene (no CDN chunk slipped in).
  const origin = new URL(page.url()).origin;
  const offOrigin = requestedUrls.filter(
    (u) => /^https?:/i.test(u) && new URL(u).origin !== origin,
  );
  expect(offOrigin).toEqual([]);
});

test('AC2/NFR4: panorama load → unload → load returns the registry to zero and rebuilds (churn)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await boot(page);

  for (let cycle = 1; cycle <= 3; cycle++) {
    await loadWorld(page, '/fixtures/background-panorama.veml');
    const loaded = await page.evaluate(() => window.__webverse!.worldState);
    expect(loaded.registryCount, `cycle ${cycle} loaded`).toBeGreaterThan(0);
    expect(loaded.background.panorama).toBe(true);
    expect(loaded.background.hasEnvironmentTexture).toBe(true);

    await unloadWorld(page);
    const unloaded = await page.evaluate(() => window.__webverse!.worldState);
    expect(unloaded.registryCount, `cycle ${cycle} unloaded → 0`).toBe(0);
    // After unload the no-world scene is active again — the panorama env is gone.
    expect(unloaded.background.panorama).toBe(false);
  }
});
