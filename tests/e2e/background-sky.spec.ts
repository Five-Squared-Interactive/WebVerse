// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — the lite-procedural-sky background, against the BUILT dist/ on
// the no-fallback static server. Poll window.__webverse (no pixel assertions —
// headless WebGL flakes to black). Fixtures staged same-origin by
// globalSetup:
//   /fixtures/background-sky.veml          — a sky world with a bound sun light
//   /fixtures/background-sky-defaults.veml — a defaults-only sky (no sun tag)
//   /fixtures/background-color.veml        — a color world (the negative direction)
//
// Asserts, in a REAL browser:
//  (a) sky world → kind='lite-procedural-sky', the dome mesh is present +
//      isPickable=false + non-walkable (player grounds on the floor), the
//      ShaderMaterial compiled (sky.ready — the inline-GLSL compile guard), and
//      the code-split skyChunk IS fetched.
//  (b) a NON-sky (color) world → the skyChunk is NEVER fetched (the budget
//      guarantee; both directions).
//  (c) sun binding → sky.sunBound=true and the sun direction is driven by the
//      bound light (deferred until after entities build); the defaults world →
//      sunBound=false + a default sun direction, sky still renders (no crash).
//  (d) load(sky)→unload→load(sky) churn → registryCount returns to 0 each cycle.
//  (e) LIVE WebGPU (R1): a real branded-Chrome WebGPU context renders the sky
//      WGSL-native with NO off-origin / cdn.babylonjs.com transpiler fetch.
import { chromium, expect, test, type Page } from '@playwright/test';
import { BRANDED_CHROME_WEBGPU_ARGS } from './support/brandedChromeArgs';

/** Off-origin + CDN-transpiler requests (R1): a GLSL sky on WebGPU would fetch
 * twgsl/glslang WASM from cdn.babylonjs.com to transpile GLSL→WGSL. The sky is
 * WGSL-native, so this must stay empty on BOTH engines. */
function offOriginAndCdn(requestedUrls: string[], pageUrl: string): string[] {
  const origin = new URL(pageUrl).origin;
  return requestedUrls.filter(
    (u) =>
      (/^https?:/i.test(u) && new URL(u).origin !== origin) ||
      /cdn\.babylonjs\.com|twgsl|glslang/i.test(u),
  );
}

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

test('AC1/AC2: a procedural-sky world builds a non-pickable dome + binds the sun and DOES fetch the sky chunk', async ({
  page,
}) => {
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));

  await boot(page);
  await loadWorld(page, '/fixtures/background-sky.veml');

  const bg = await page.evaluate(() => window.__webverse!.worldState.background);
  expect(bg.kind).toBe('lite-procedural-sky');
  expect(bg.hasEnvironmentTexture).toBe(true); // neutral IBL for PBR
  expect(bg.sky?.sunEntityTag).toBe('sun');

  // The code-split skyChunk WAS fetched, same-origin.
  expect(requestedUrls.some((u) => /skyChunk-.*\.js/.test(u))).toBe(true);

  // The sun bound to the tagged light (deferred until after entities).
  expect(bg.sky?.sunBound).toBe(true);
  // The sun direction is driven by the light (not the pre-bind default 0.3/0.6/0.3)
  // and is a unit vector.
  const d = bg.sky!.sunDirection;
  const len = Math.sqrt(d.x * d.x + d.y * d.y + d.z * d.z);
  expect(len).toBeCloseTo(1, 3);
  expect(d.y).not.toBeCloseTo(0.6, 2); // moved off the default

  // The inline-GLSL ShaderMaterial compiled (the custom-shader guard — a GLSL
  // typo would keep this false; headless cannot pixel-check the sky).
  await page.waitForFunction(() => window.__webverse!.worldState.background.sky?.ready === true, undefined, {
    timeout: 15_000,
  });

  // The dome mesh is present and isPickable=false.
  const meshes = await page.evaluate(() => window.__webverse!.activeMeshInfo());
  const domeMeshes = meshes.filter((m) => m.name.toLowerCase().includes('proceduralskydome'));
  expect(domeMeshes.length).toBeGreaterThan(0);
  expect(domeMeshes.every((m) => m.isPickable === false)).toBe(true);

  // Non-walkable: the player grounds on the floor (~eye height), NOT on
  // the 2000-unit dome (the dome is not a registry entity → never walkable).
  await page.waitForFunction(() => window.__webverse!.everGrounded === true, undefined, {
    timeout: 10_000,
  });
  const feetY = await page.evaluate(() => window.__webverse!.feetPosition.y);
  expect(Math.abs(feetY)).toBeLessThan(5);

  // Same-origin hygiene + R1 guard: NO off-origin request and NO
  // cdn.babylonjs.com / twgsl / glslang transpiler fetch. On this headless run
  // the engine is WebGL2 (no adapter), so GLSL is native and this is trivially
  // clean; the LIVE WebGPU test below is the one that would CATCH a GLSL→WGSL
  // transpiler CDN fetch on the default desktop engine.
  expect(offOriginAndCdn(requestedUrls, page.url())).toEqual([]);
});

// R1 (HIGH): the sky must render on the DEFAULT desktop engine (WebGPU) with NO
// off-origin/CDN transpiler fetch. Headless bundled Chromium has no WebGPU
// adapter (it floors to WebGL2), so this launches a REAL branded Chrome WebGPU
// context, as the WebGPU boot test does, and asserts engine ===
// webgpu, the sky renders (sky.ready === true → the WGSL ShaderMaterial
// compiled NATIVELY), and no cdn.babylonjs.com/twgsl/glslang request occurred.
// Skips (does not fail) when no WebGPU adapter is available in the environment —
// the WGSL invariant is then guarded by the unit selection test + the
// off-origin assertion above, with live render deferred to a WebGPU machine.
test('R1 (WebGPU): the sky renders WGSL-native with NO off-origin/CDN transpiler fetch', async () => {
  test.setTimeout(90_000);
  let browser;
  try {
    browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      // --enable-unsafe-swiftshader lets a GPU-less CI box expose a software
      // WebGPU adapter; harmless where a real GPU adapter exists.
      args: BRANDED_CHROME_WEBGPU_ARGS,
    });
  } catch (err) {
    test.skip(true, `branded Chrome not installed — cannot live-verify WebGPU: ${String(err)}`);
    return;
  }
  try {
    const context = await browser.newContext({ baseURL: 'http://127.0.0.1:4173' });
    const page = await context.newPage();
    const requestedUrls: string[] = [];
    page.on('request', (req) => requestedUrls.push(req.url()));

    await page.goto('/');
    await page.waitForFunction(() => window.__webverse?.ready === true, undefined, {
      timeout: 30_000,
    });
    const engineKind = await page.evaluate(() => window.__webverse!.engineKind);
    // No WebGPU adapter here → the app correctly floors to WebGL2; the WebGPU
    // render can't be exercised in this environment. Skip, don't fail.
    test.skip(
      engineKind !== 'webgpu',
      `no WebGPU adapter (engine=${engineKind}); WGSL selected on WebGPU is guarded by the unit test + off-origin assertion`,
    );

    await page.evaluate((u) => window.__webverse!.loadWorld(u), '/fixtures/background-sky.veml');
    await page.waitForFunction(
      () => window.__webverse?.worldState?.loaded === true,
      undefined,
      { timeout: 30_000 },
    );

    const bg = await page.evaluate(() => window.__webverse!.worldState.background);
    expect(bg.kind).toBe('lite-procedural-sky');
    expect(bg.sky?.sunBound).toBe(true);

    // The WGSL ShaderMaterial compiled NATIVELY on WebGPU — no transpiler needed.
    // (A GLSL sky here would need twgsl/glslang from cdn.babylonjs.com; if that
    // fetch were blocked the sky would never compile and this would time out.)
    await page.waitForFunction(
      () => window.__webverse!.worldState.background.sky?.ready === true,
      undefined,
      { timeout: 20_000 },
    );

    // THE R1 assertion: WGSL-native → zero off-origin / CDN transpiler fetch on
    // the real WebGPU engine.
    expect(offOriginAndCdn(requestedUrls, page.url())).toEqual([]);
  } finally {
    await browser.close();
  }
});

test('AC1/AC3: a defaults-only sky (no sun-entity-tag) still renders with a default sun direction, never failing', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/background-sky-defaults.veml');

  const bg = await page.evaluate(() => window.__webverse!.worldState.background);
  expect(bg.kind).toBe('lite-procedural-sky');
  expect(bg.sky?.sunEntityTag).toBeUndefined();
  expect(bg.sky?.sunBound).toBe(false); // missing-sun fallback
  // A sensible default sun direction is present (unit vector), sky still renders.
  const d = bg.sky!.sunDirection;
  expect(Math.sqrt(d.x * d.x + d.y * d.y + d.z * d.z)).toBeGreaterThan(0.5);

  // The world loaded successfully (never failed the load).
  const loaded = await page.evaluate(() => window.__webverse!.worldState.loaded);
  expect(loaded).toBe(true);

  const meshes = await page.evaluate(() => window.__webverse!.activeMeshInfo());
  expect(meshes.some((m) => m.name.toLowerCase().includes('proceduralskydome'))).toBe(true);
});

test('NFR2: a color-background world NEVER fetches the sky chunk (both directions)', async ({
  page,
}) => {
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));

  await boot(page);
  await loadWorld(page, '/fixtures/background-color.veml');

  const bg = await page.evaluate(() => window.__webverse!.worldState.background);
  expect(bg.kind).toBe('color');
  // The negative direction: a color-only world never pays for the sky chunk.
  expect(requestedUrls.some((u) => /skyChunk-.*\.js/.test(u))).toBe(false);
});

test('AC1/NFR4: sky load → unload → load returns the registry to zero and rebuilds (churn)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await boot(page);

  for (let cycle = 1; cycle <= 3; cycle++) {
    await loadWorld(page, '/fixtures/background-sky.veml');
    const loaded = await page.evaluate(() => window.__webverse!.worldState);
    expect(loaded.registryCount, `cycle ${cycle} loaded`).toBeGreaterThan(0);
    expect(loaded.background.kind).toBe('lite-procedural-sky');

    await unloadWorld(page);
    const unloaded = await page.evaluate(() => window.__webverse!.worldState);
    expect(unloaded.registryCount, `cycle ${cycle} unloaded → 0`).toBe(0);
    // After unload the no-world scene is active again — the sky env is gone.
    expect(unloaded.background.kind).not.toBe('lite-procedural-sky');
  }
});
