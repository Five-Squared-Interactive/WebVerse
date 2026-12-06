// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — a panorama world must RENDER on WebGPU (regression).
//
// THE BUG THIS PINS: the panorama background can black-screen the whole
// canvas on WebGPU while WebGL2 is perfectly fine, so every property check
// passes. Two independent WebGPU-only failures stack:
//   1. PhotoDome's reflection-mapped BackgroundMaterial compiles WGSL that
//      Dawn rejects — "no matching constructor for 'mat3x3<f32>(mat4x4<f32>)'"
//      (legal in GLSL, illegal in WGSL) — invalidating the vertex
//      ShaderModule, then the render pipeline, then the command buffer:
//      NOTHING draws. Fixed by direct UV mapping on the dome sphere.
//   2. EquiRectangularCubeTexture builds a FLOAT cube; where float linear
//      filtering is unsupported Babylon strips its mips, and the PBR
//      reflection path then requests mip 1 on a 1-mip texture — a
//      GPUValidationError every frame. Fixed by a capability gate that falls
//      back to the neutral IBL.
//
// The assertion is deliberately about PIXELS, not properties: either failure
// reports a perfectly healthy world state while the canvas is black. Counting
// distinct colors is the cheapest honest "did anything draw" (headless WebGL
// pixel COMPARISON is flaky, but "is the frame one flat color"
// is not).
//
// Skips (never fails) when branded Chrome is absent or WebGPU cannot start —
// as the branded-Chrome sky test does. Playwright's bundled Chromium cannot initialise
// WebGPU on Windows (dxil.dll), which is exactly why this needs branded Chrome.
import { chromium, expect, test } from '@playwright/test';
import { BRANDED_CHROME_WEBGPU_ARGS } from './support/brandedChromeArgs';
import { PNG } from 'pngjs';

/** Distinct quantised colors below which the frame is "blank/black". */
const MIN_DISTINCT_COLORS = 8;

test('R2 (branded-Chrome / WebGPU): a panorama world renders — not a black canvas', async ({}, testInfo) => {
  test.setTimeout(120_000);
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
    const shaderErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on('console', (m) => {
      const t = m.text();
      if (/WGSL|ShaderModule|GPUValidationError|mip level/i.test(t)) shaderErrors.push(t.slice(0, 200));
      // Dawn's per-frame failures surface as "WebGPU uncaptured error" /
      // plain error-level lines the narrow regex above misses — capture
      // every error/warning so a black canvas is DIAGNOSABLE from the log
      // (bounded; first occurrences carry the signal).
      if ((m.type() === 'error' || m.type() === 'warning') && consoleErrors.length < 10) {
        consoleErrors.push(`[${m.type()}] ${t.slice(0, 300)}`);
      }
    });
    page.on('pageerror', (e) => {
      if (consoleErrors.length < 10) consoleErrors.push(`[pageerror] ${String(e).slice(0, 300)}`);
    });

    await page.goto('/');
    await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
    const engineKind = await page.evaluate(() => window.__webverse!.engineKind);
    if (engineKind !== 'webgpu') {
      test.skip(true, `WebGPU unavailable here (engine: ${engineKind}) — the WebGL2 path is covered elsewhere`);
      return;
    }

    await page.evaluate((u) => window.__webverse!.loadWorld(u), '/fixtures/background-panorama.veml');
    await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, {
      timeout: 60_000,
    });
    // POLL for the rendered dome instead of assuming WHEN it appears: the
    // fixed 4s settle encoded a hardware-rendering assumption —
    // worldState.loaded covers assets, not the first PRESENTED frame, and a
    // software Vulkan device (CI lavapipe) spends longer than that compiling
    // pipelines before frame one. The ASSERTION is unchanged (many distinct
    // colors); only the timing assumption is gone.
    const fs = await import('node:fs/promises');
    const shotPath = testInfo.outputPath('panorama-webgpu.png');
    const countColors = async (): Promise<number> => {
      await page.screenshot({ path: shotPath });
      const png = PNG.sync.read(await fs.readFile(shotPath));
      const colors = new Set<string>();
      for (let i = 0; i < png.data.length && colors.size < 512; i += 4) {
        colors.add(`${png.data[i]! >> 3},${png.data[i + 1]! >> 3},${png.data[i + 2]! >> 3}`);
      }
      return colors.size;
    };
    const deadline = Date.now() + 60_000;
    let colorCount = 0;
    while (Date.now() < deadline) {
      colorCount = await countColors();
      if (colorCount > MIN_DISTINCT_COLORS) break;
      await page.waitForTimeout(2_000);
    }
    // Device caps in the failure message — a genuinely black dome should be
    // diagnosable from the CI log, not reproduced blind.
    const caps = await page.evaluate(() =>
      JSON.stringify({
        floatLinear: window.__webverse?.engineKind === 'webgpu' ? 'see-engine' : 'n/a',
        engine: window.__webverse?.engineKind,
        loaded: window.__webverse?.worldState?.loaded,
        frame: window.__webverse?.frame,
      }),
    );
    expect(
      colorCount,
      `panorama world rendered a blank canvas on WebGPU after 60s ` +
        `(shader errors: ${shaderErrors.join(' | ') || 'none'}; ` +
        `console: ${consoleErrors.join(' | ') || 'none'}; state: ${caps})`,
    ).toBeGreaterThan(MIN_DISTINCT_COLORS);

    // And the specific failure signatures must be absent.
    expect(shaderErrors.filter((e) => /no matching constructor|mip level range/i.test(e))).toEqual([]);
  } finally {
    await browser.close();
  }
});

// The dome-mapping change is NOT engine-gated — it applies to WebGL2 too, the
// path that already worked. "Renders identically" would otherwise be a claim,
// not a test. This pins the same pixel-level floor on the
// DEFAULT engine so a regression there cannot pass unnoticed either. Runs on
// the standard e2e browser (bundled Chromium → WebGL2), no branded Chrome and
// no WebGPU required.
test('the same panorama world renders on the default engine (WebGL2 regression cover)', async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });

  await page.evaluate((u) => window.__webverse!.loadWorld(u), '/fixtures/background-panorama.veml');
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, {
    timeout: 30_000,
  });
  await page.waitForTimeout(3_000);

  const shotPath = testInfo.outputPath('panorama-default-engine.png');
  await page.screenshot({ path: shotPath });
  const png = PNG.sync.read(await (await import('node:fs/promises')).readFile(shotPath));
  const colors = new Set<string>();
  for (let i = 0; i < png.data.length && colors.size < 512; i += 4) {
    colors.add(`${png.data[i]! >> 3},${png.data[i + 1]! >> 3},${png.data[i + 2]! >> 3}`);
  }
  const engineKind = await page.evaluate(() => window.__webverse!.engineKind);
  expect(
    colors.size,
    `panorama world rendered a blank canvas on ${engineKind}`,
  ).toBeGreaterThan(MIN_DISTINCT_COLORS);

  // The dome must actually be in the scene (not merely a lit clear color).
  const meshes = await page.evaluate(() =>
    (window.__webverse!.activeMeshInfo?.() ?? []).map((m) => m.name),
  );
  expect(meshes.some((n) => /panoramaDome/i.test(n))).toBe(true);
});
