// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — a lighting-profile world
// with a mirror-ish PBR material shows an ACTUAL room reflection, not merely
// a wired-but-invisible one, on WebGPU AND the default engine (verify
// pixel-level on both, never just "no exception thrown").
//
// THE COMPARISON: reflection-profile.veml vs its control,
// reflection-profile-disabled.veml — byte-identical except for the missing
// `<profile>lighting</profile>` declaration. Without the profile the glb's
// KHR_lights_punctual light is stripped (the core default), so
// `assetLightCount` stays 0 and applyEnvironment's `assetLightCount > 0` gate
// never fires the probe — this IS "the probe disabled", using the
// already-covered profile-gating mechanism rather than a new ad hoc
// toggle. Both fixtures ship the SAME glb (tooling/make-reflection-mirror-glb.mjs):
// an enclosing room whose every panel is emissive red (self-lit, independent
// of light-intensity tuning) around a near-mirror opaque PBR box. With the
// probe wired, the box reflects the room and reads red; without it, the box
// keeps the neutral gray IBL. A fixed, generous settle wait (not a race
// against the probe's own timing) makes this deterministic.
import { chromium, expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { BRANDED_CHROME_WEBGPU_ARGS } from './support/brandedChromeArgs';

/** The mirror box's screen-space footprint at the fixtures' fixed camera/
 * asset placement — inset from its edges to dodge antialiasing. Expressed as
 * fractions so it holds across different viewport sizes. */
const MIRROR_CROP = { x0: 0.43, x1: 0.57, y0: 0.46, y1: 0.68 };

/** Emissive room red, quantised loosely — tone-mapping/exposure shifts exact
 * values, so this keys on the channel RELATIONSHIP (R clearly dominant), not
 * an exact RGB match. The disabled control's mirror is the neutral IBL's flat
 * gray (R≈G≈B) — nowhere near this. */
function countReddishPixels(png: PNG, crop: typeof MIRROR_CROP): number {
  const x0 = Math.floor(png.width * crop.x0);
  const x1 = Math.floor(png.width * crop.x1);
  const y0 = Math.floor(png.height * crop.y0);
  const y1 = Math.floor(png.height * crop.y1);
  let count = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * png.width + x) * 4;
      const r = png.data[i]!;
      const g = png.data[i + 1]!;
      const b = png.data[i + 2]!;
      if (r > 90 && r > g * 1.3 + 10 && r > b * 1.3 + 10) count++;
    }
  }
  return count;
}

async function loadAndShoot(page: Page, worldUrl: string, screenshotPath: string): Promise<PNG> {
  await page.evaluate((u) => window.__webverse!.loadWorld(u), worldUrl);
  await page.waitForFunction(
    (u) =>
      window.__webverse?.worldState?.loaded === true &&
      window.__webverse.worldState.url?.includes(u.replace(/^\//, '')),
    worldUrl,
    { timeout: 60_000 },
  );
  // Generous fixed settle — past the probe's documented re-arm window
  // (scene-ready + a further ~3s for streamed textures) — not a race against
  // it: BOTH fixtures wait the same fixed time regardless of which one (if
  // either) actually has a probe to settle.
  await page.waitForTimeout(5_500);
  await page.screenshot({ path: screenshotPath });
  const fs = await import('node:fs/promises');
  return PNG.sync.read(await fs.readFile(screenshotPath));
}

function assertReflectionDifference(withCount: number, withoutCount: number, label: string): void {
  expect(
    withCount,
    `${label}: the profiled world's mirror was not reflecting red (count=${withCount}) — ` +
      `the probe attached but its capture never became visible`,
  ).toBeGreaterThan(50);
  expect(
    withoutCount,
    `${label}: the control (no profile → no asset light → the probe gate never fires) ` +
      `unexpectedly shows a red mirror (count=${withoutCount}) — false positive`,
  ).toBeLessThan(withCount / 2);
}

test('R3 (branded-Chrome / WebGPU): the room reflection is visible with the profile, absent without it', async ({}, testInfo) => {
  test.setTimeout(150_000);
  let browser;
  try {
    browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: BRANDED_CHROME_WEBGPU_ARGS,
    });
  } catch (err) {
    test.skip(true, `branded Chrome not installed — cannot verify the WebGPU path: ${String(err)}`);
    return;
  }
  try {
    const context = await browser.newContext({
      baseURL: 'http://127.0.0.1:4173',
      viewport: { width: 800, height: 450 },
    });
    const page = await context.newPage();
    await page.goto('/');
    await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
    const engineKind = await page.evaluate(() => window.__webverse!.engineKind);
    if (engineKind !== 'webgpu') {
      test.skip(true, `WebGPU unavailable here (engine: ${engineKind}) — the default-engine test covers WebGL2`);
      return;
    }

    const withProfile = await loadAndShoot(
      page,
      '/fixtures/reflection-profile.veml',
      testInfo.outputPath('reflection-webgpu-with-profile.png'),
    );
    const withoutProfile = await loadAndShoot(
      page,
      '/fixtures/reflection-profile-disabled.veml',
      testInfo.outputPath('reflection-webgpu-without-profile.png'),
    );

    assertReflectionDifference(
      countReddishPixels(withProfile, MIRROR_CROP),
      countReddishPixels(withoutProfile, MIRROR_CROP),
      'webgpu',
    );
  } finally {
    await browser.close();
  }
});

// Not engine-gated (verify both, never assume parity) — runs
// on the standard e2e browser (bundled Chromium → WebGL2).
test('the same comparison holds on the default engine (WebGL2 regression cover)', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  const engineKind = await page.evaluate(() => window.__webverse!.engineKind);

  const withProfile = await loadAndShoot(
    page,
    '/fixtures/reflection-profile.veml',
    testInfo.outputPath('reflection-default-with-profile.png'),
  );
  const withoutProfile = await loadAndShoot(
    page,
    '/fixtures/reflection-profile-disabled.veml',
    testInfo.outputPath('reflection-default-without-profile.png'),
  );

  assertReflectionDifference(
    countReddishPixels(withProfile, MIRROR_CROP),
    countReddishPixels(withoutProfile, MIRROR_CROP),
    engineKind,
  );
});
