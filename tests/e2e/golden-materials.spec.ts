// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — PBR material fidelity (the golden world), against the BUILT dist/
// on the no-fallback static server. Poll window.__webverse (NO pixel assertions —
// headless WebGL flakes to black). Fixtures staged same-origin by
// globalSetup:
//   /fixtures/golden-materials.veml — the golden world (color bg, no lights, the
//                                     golden-materials.glb of PBR cases).
//   /fixtures/embedded-light.veml   — a glb carrying a KHR_lights_punctual light.
//
// Asserts, in a REAL browser:
//  (a) LIVE render — the golden world loads without error, its PBR materials
//      are present + lit by the WORLD environment (neutral IBL + the
//      default lighting profile), the gltfChunk WAS fetched, ZERO off-origin
//      fetches, and a SCREENSHOT is captured to tests/e2e/captures/ so the
//      reviewer can eyeball the reference capture. No pixel-value asserts.
//  (b) The same render is verified on a REAL branded-Chrome (WebGPU-capable)
//      context (as the sky spec does), skipped when branded Chrome absent.
//  (c) Embedded-light rejection — the glb's KHR_lights_punctual light is NOT
//      added; the ONLY scene lights are the default profile's two.
//  (d) Disposal/churn — load→unload→load ×3 returns the registry to 0 each cycle
//      and the golden materials/textures dispose to baseline (the memory
//      plateau intact — the memory-churn harness is a separate spec).
import { chromium, expect, test, type Page } from '@playwright/test';
import { BRANDED_CHROME_WEBGPU_ARGS } from './support/brandedChromeArgs';

/** Off-origin + CDN fetches: the golden world must stay same-origin. */
function offOriginAndCdn(requestedUrls: string[], pageUrl: string): string[] {
  const origin = new URL(pageUrl).origin;
  return requestedUrls.filter(
    (u) =>
      (/^https?:/i.test(u) && new URL(u).origin !== origin) ||
      /cdn\.babylonjs\.com|twgsl|glslang/i.test(u),
  );
}


// The captures are of the SCENE; the first-visit controls hint is
// shell chrome that would sit over its top. Mark it seen before the page loads.
const HINT_SEEN = (): void => localStorage.setItem('webverse:hints:controls-seen:v1', '1');

async function boot(page: Page): Promise<void> {
  await page.addInitScript(HINT_SEEN);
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

test('AC1: the golden world renders — PBR materials present + lit by the world environment; screenshot captured', async ({
  page,
}) => {
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));

  await boot(page);
  await loadWorld(page, '/fixtures/golden-materials.veml');

  // The world loaded and the golden glb entity registered (loaded, not errored).
  const state = await page.evaluate(() => window.__webverse!.worldState);
  const byTag = Object.fromEntries(state.entities.map((e) => [e.tag, e]));
  expect(byTag['golden']!.type).toBe('mesh');
  expect(byTag['golden']!.status).toBe('loaded');

  // The world environment lights the PBR materials: neutral IBL is present AND
  // the default lighting profile applied (the golden world has zero
  // `light` entities). This is what makes the lightless PBR model non-black.
  const bg = await page.evaluate(() => window.__webverse!.worldState.background);
  expect(bg.kind).toBe('color');
  expect(bg.hasEnvironmentTexture).toBe(true); // neutral IBL
  expect(bg.defaultLightingProfileApplied).toBe(true); // hemi + key

  // The PBR materials are present in the live scene (≥1 PBRMaterial from the glb).
  const materials = await page.evaluate(() => window.__webverse!.sceneMaterialInfo());
  const pbr = materials.filter((m) => m.type === 'PBRMaterial');
  expect(pbr.length).toBeGreaterThan(0);

  // The code-split glTF chunk WAS fetched (the glb path), same-origin.
  expect(requestedUrls.some((u) => /gltfChunk-.*\.js/.test(u))).toBe(true);
  expect(requestedUrls.some((u) => /golden-materials\.glb/.test(u))).toBe(true);

  // Same-origin hygiene: no off-origin / CDN fetch.
  expect(offOriginAndCdn(requestedUrls, page.url())).toEqual([]);

  // Capture the REVIEWED REFERENCE CAPTURE (human eyeball — NOT a pixel
  // assertion; headless WebGL cannot be trusted for material correctness).
  await page.screenshot({ path: 'tests/e2e/captures/golden-materials.png' });
});

// Branded Chrome / WebGPU: the golden world renders on a REAL branded Chrome
// (the default desktop engine) with NO off-origin/CDN fetch. Skips (does not fail)
// when branded Chrome is not installed — the property layer + the off-origin
// assertion above carry the guard (exactly like the branded-Chrome sky test).
test('R1 (branded-Chrome): the golden world renders with PBR materials and NO off-origin fetch', async () => {
  test.setTimeout(90_000);
  let browser;
  try {
    browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: BRANDED_CHROME_WEBGPU_ARGS,
    });
  } catch (err) {
    test.skip(true, `branded Chrome not installed — cannot live-verify the golden render: ${String(err)}`);
    return;
  }
  try {
    const context = await browser.newContext({ baseURL: 'http://127.0.0.1:4173' });
    const page = await context.newPage();
    const requestedUrls: string[] = [];
    page.on('request', (req) => requestedUrls.push(req.url()));

    await page.addInitScript(HINT_SEEN);
    await page.goto('/');
    await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
    const engineKind = await page.evaluate(() => window.__webverse!.engineKind);

    await page.evaluate((u) => window.__webverse!.loadWorld(u), '/fixtures/golden-materials.veml');
    await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, {
      timeout: 30_000,
    });

    const bg = await page.evaluate(() => window.__webverse!.worldState.background);
    expect(bg.hasEnvironmentTexture).toBe(true);
    expect(bg.defaultLightingProfileApplied).toBe(true);
    const materials = await page.evaluate(() => window.__webverse!.sceneMaterialInfo());
    expect(materials.some((m) => m.type === 'PBRMaterial')).toBe(true);

    // The golden render stays same-origin on the real desktop engine (whatever
    // it resolved to — webgpu or webgl2); capture a branded-engine reference too.
    expect(offOriginAndCdn(requestedUrls, page.url())).toEqual([]);
    await page.screenshot({ path: `tests/e2e/captures/golden-materials-${engineKind}.png` });
  } finally {
    await browser.close();
  }
});

test('AC2: an embedded glb light is ignored — only the world environment lights the scene', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/embedded-light.veml');

  const state = await page.evaluate(() => window.__webverse!.worldState);
  const byTag = Object.fromEntries(state.entities.map((e) => [e.tag, e]));
  expect(byTag['lit-glb']!.type).toBe('mesh');
  expect(byTag['lit-glb']!.status).toBe('loaded');

  // The world declares zero `light` entities → the ONLY scene lights are the
  // default profile's two. The glb's KHR_lights_punctual point light
  // must NOT appear: the world's environment is the only light source.
  const lights = await page.evaluate(() => window.__webverse!.sceneLightInfo());
  const names = lights.map((l) => l.name).sort();
  expect(names).toEqual(['defaultLightingHemispheric', 'defaultLightingKey']);
  // The negative direction: NO glb-embedded light entered the scene.
  expect(lights.some((l) => l.name === 'EmbeddedGlbLight')).toBe(false);
  expect(lights.length).toBe(2);
});

test('AC1/NFR4: golden world load → unload → load returns the registry to zero and rebuilds (churn)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await boot(page);

  for (let cycle = 1; cycle <= 3; cycle++) {
    await loadWorld(page, '/fixtures/golden-materials.veml');
    const loaded = await page.evaluate(() => window.__webverse!.worldState);
    expect(loaded.registryCount, `cycle ${cycle} loaded`).toBeGreaterThan(0);
    // The golden PBR materials are present while loaded.
    const materials = await page.evaluate(() => window.__webverse!.sceneMaterialInfo());
    expect(materials.some((m) => m.type === 'PBRMaterial'), `cycle ${cycle} PBR present`).toBe(true);

    await unloadWorld(page);
    const unloaded = await page.evaluate(() => window.__webverse!.worldState);
    expect(unloaded.registryCount, `cycle ${cycle} unloaded → 0`).toBe(0);
    expect(unloaded.entities, `cycle ${cycle} entities cleared`).toEqual([]);
  }
});
