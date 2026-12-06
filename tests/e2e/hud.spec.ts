// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — debug HUD with device limits and memory budget, against
// the BUILT dist/ on the no-fallback static server. Poll-based
// waitForFunction only; DOM-attribute assertions on the HUD's own surface
// (no pixel assertions headlessly). Headless runs the WebGL2 fallback —
// the `limits=low` override makes the clamp path engine-independent, so
// the limit clamp is fully exercised here; the WebGPU supportedLimits read
// shares the same resolution code and is verified live on a WebGPU browser only.
//
// Code-split contract: the debugHud chunk is fetched ONLY by sessions
// that toggle the HUD on — asserted positively and negatively below (the
// same pattern as the groundingFixtures-* chunk).
import { expect, test, type Page } from '@playwright/test';

function collectRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on('request', (req) => urls.push(req.url()));
  return urls;
}

async function waitReady(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, {
    timeout: 30_000,
  });
}

function auditRequests(urls: string[], pageUrl: string): void {
  // Whole-session physics + same-origin audit (walk.spec.ts machinery).
  expect(urls.filter((u) => /havok|physics|ammo|cannon|rapier|jolt/i.test(u))).toEqual(
    [],
  );
  const origin = new URL(pageUrl).origin;
  expect(
    urls.filter((u) => /^https?:/i.test(u) && new URL(u).origin !== origin),
  ).toEqual([]);
}

const hudChunk = (urls: string[]): string[] => urls.filter((u) => /debugHud/i.test(u));

test('HUD absent by default: no overlay in the DOM and the debugHud chunk is never fetched', async ({
  page,
}) => {
  const urls = collectRequests(page);
  await page.goto('/');
  await waitReady(page);

  expect(await page.locator('[data-webverse-hud]').count()).toBe(0);
  expect(hudChunk(urls)).toEqual([]); // code-split negative
  auditRequests(urls, page.url());
});

test('AC1 (?debug=1): HUD appears, shows engine/FPS/heap/limits, and updates live', async ({
  page,
}) => {
  const urls = collectRequests(page);
  await page.goto('/?debug=1');
  await waitReady(page);

  const hud = page.locator('[data-webverse-hud]');
  await expect(hud).toHaveCount(1);
  const box = await hud.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThan(0);
  expect(box!.height).toBeGreaterThan(0);
  expect(hudChunk(urls).length).toBeGreaterThan(0); // code-split positive

  // Engine line matches the booted engine path (webgl2 headless).
  const engineKind = await page.evaluate(() => window.__webverse!.engineKind);
  await expect(page.locator('[data-webverse-hud-line="engine"]')).toHaveText(
    `engine ${engineKind}`,
  );

  // FPS renders a number; heap renders a number (Chromium exposes
  // performance.memory) or "n/a" elsewhere — both against the 512 MB budget.
  await expect(page.locator('[data-webverse-hud-line="fps"]')).toHaveText(
    /^fps \d+(\.\d+)?$/,
  );
  // Where the browser exposes performance.memory (this suite runs Chromium,
  // so it does), the heap MUST be numeric — "n/a" there means the reader
  // regressed (review finding: the permissive either-or regex let a broken
  // reader pass). "n/a" stays legal only when the API genuinely is absent.
  const hasMemoryApi = await page.evaluate(
    () =>
      typeof (performance as Performance & { memory?: { usedJSHeapSize?: unknown } })
        .memory?.usedJSHeapSize === 'number',
  );
  await expect(page.locator('[data-webverse-hud-line="heap"]')).toHaveText(
    hasMemoryApi ? /^heap \d+(\.\d+)? \/ 512 MB$/ : /^heap n\/a \/ 512 MB$/,
  );

  // Key adapter limits: all four lines render; on WebGL2 the texture size is
  // a real number and the buffer keys are honest "n/a" at the floor.
  await expect(
    page.locator('[data-webverse-hud-limit="maxTextureDimension2D"]'),
  ).toHaveText(/^maxTextureDimension2D actual \d+ eff \d+/);
  await expect(page.locator('[data-webverse-hud-limit="maxBufferSize"]')).toHaveText(
    /^maxBufferSize actual n\/a eff 256 MiB$/,
  );
  expect(await page.locator('[data-webverse-hud-limit]').count()).toBe(4);

  // The clamp flag reflects the REAL device here (no override): headless
  // SwiftShader genuinely reports maxTextureSize below the configured
  // ceiling, so the flag legitimately raises on some environments. Assert
  // CONSISTENCY, not a hardware-dependent value: the attribute, the banner,
  // and the per-line markers agree.
  const clampState = await page.evaluate(() => {
    const attr = document
      .querySelector('[data-webverse-hud]')!
      .getAttribute('data-webverse-hud-clamped');
    const banner =
      document.querySelector('[data-webverse-hud-line="banner"]')!.textContent;
    const lines = Array.from(
      document.querySelectorAll('[data-webverse-hud-limit]'),
    ).map((el) => el.textContent ?? '');
    return {
      attr,
      banner,
      markers: lines.filter((t) => t.includes('CLAMPED')).length,
      floorMarkers: lines.filter((t) => t.includes('CLAMPED→floor')).length,
    };
  });
  expect(['true', 'false']).toContain(clampState.attr);
  if (clampState.attr === 'true') {
    // Banner variant must match the marker evidence: floor banner iff some
    // key resolved AT the floor above the device report, device banner when
    // keys are merely held at the device's own limits (review finding).
    expect(clampState.banner).toBe(
      clampState.floorMarkers > 0
        ? 'LIMITS CLAMPED TO PORTABLE FLOOR'
        : 'LIMITS CLAMPED BELOW CONFIGURED',
    );
    expect(clampState.markers).toBeGreaterThan(0);
  } else {
    expect(clampState.banner).toBe('');
    expect(clampState.markers).toBe(0);
  }

  // LIVE updating (AC 1 "updating live"): the updates counter demonstrably
  // advances across frames — deterministic, unlike FPS text equality.
  const first = await page.evaluate(() =>
    Number(
      document
        .querySelector('[data-webverse-hud]')!
        .getAttribute('data-webverse-hud-updates'),
    ),
  );
  expect(first).toBeGreaterThanOrEqual(1);
  await page.waitForFunction(
    (prev) =>
      Number(
        document
          .querySelector('[data-webverse-hud]')
          ?.getAttribute('data-webverse-hud-updates') ?? '0',
      ) >=
      prev + 2,
    first,
    { timeout: 5_000 },
  );

  auditRequests(urls, page.url());
});

test('AC1 (hotkey): Backquote toggles the HUD on (chunk fetched only then) and off (node removed)', async ({
  page,
}) => {
  const urls = collectRequests(page);
  await page.goto('/');
  await waitReady(page);

  // Nothing HUD-shaped before the toggle — neither DOM nor network.
  expect(await page.locator('[data-webverse-hud]').count()).toBe(0);
  expect(hudChunk(urls)).toEqual([]);

  // The hotkey listens on the canvas (focused since load; the click also
  // engages pointer lock, under which Backquote still reaches the canvas).
  await page.click('#renderCanvas');
  await page.keyboard.press('Backquote');
  await expect(page.locator('[data-webverse-hud]')).toHaveCount(1, { timeout: 10_000 });
  expect(hudChunk(urls).length).toBeGreaterThan(0); // fetched on first toggle

  // Toggle off: disposed and REMOVED (not display:none).
  await page.keyboard.press('Backquote');
  await expect(page.locator('[data-webverse-hud]')).toHaveCount(0);

  auditRequests(urls, page.url());
});

test('AC2 (?limits=low): the constrained-device override clamps ceilings to the portable floor and the HUD flags it', async ({
  page,
}) => {
  const urls = collectRequests(page);
  await page.goto('/?debug=1&limits=low');
  await waitReady(page);

  const hud = page.locator('[data-webverse-hud]');
  await expect(hud).toHaveCount(1);

  // The flag (AC 2 "the HUD flags the clamp"): attribute + visible banner.
  await expect(hud).toHaveAttribute('data-webverse-hud-clamped', 'true');
  await expect(page.locator('[data-webverse-hud-line="banner"]')).toHaveText(
    'LIMITS CLAMPED TO PORTABLE FLOOR',
  );

  // Floor-exact clamp through a REAL engine init: the forced actual (2048)
  // is below the 8192 portable floor, so effective lands EXACTLY on it.
  await expect(
    page.locator('[data-webverse-hud-limit="maxTextureDimension2D"]'),
  ).toHaveText('maxTextureDimension2D actual 2048 eff 8192 CLAMPED→floor');
  await expect(page.locator('[data-webverse-hud-limit="maxBufferSize"]')).toHaveText(
    'maxBufferSize actual 32 MiB eff 256 MiB CLAMPED→floor',
  );

  auditRequests(urls, page.url());
});
