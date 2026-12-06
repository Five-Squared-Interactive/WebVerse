// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — a .blend chosen in the menu's Import section is converted by Blender
// itself, compiled to WebAssembly, inside the page: the page reloads itself
// isolated through the import service worker, Blender boots in a worker,
// runs the export, and the world opens with its modifier realised. The
// scene is the probe scene: an entry camera, a door, an Array modifier, a
// procedural material and a light.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SCENE = resolve(process.cwd(), 'tests', 'fixtures', 'blend', 'probe-scene.blend');
/** The build ships the runtime only when asked (`WEBVERSE_BLENDER_RUNTIME=1`); without it there is nothing to run. */
const RUNTIME_INSTALLED = existsSync(resolve(process.cwd(), 'dist', 'blender-runtime', 'manifest.json'));

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  await page.waitForSelector('[data-webverse-import-input]', { state: 'attached', timeout: 30_000 });
}

test('a .blend converts with Blender in the tab and opens as a world', async ({ page }) => {
  test.skip(!RUNTIME_INSTALLED, 'dist/blender-runtime is absent: build with WEBVERSE_BLENDER_RUNTIME=1 to run this');
  test.setTimeout(10 * 60_000);
  await boot(page);
  await page.setInputFiles('[data-webverse-import-input]', SCENE);
  // The page reloads itself at the isolating address, is isolated there while
  // Blender runs, and reloads itself back to the ordinary page with the world.
  await page.waitForURL(/[?&]isolate=1/, { timeout: 60_000 });
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 60_000 });
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  await page.waitForURL((u) => !u.searchParams.has('isolate'), { timeout: 8 * 60_000 });
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 60_000 });
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(false);
  const card = page.locator('[data-webverse-import]');
  await expect(card).toHaveAttribute('data-state', 'opened', { timeout: 60_000 });
  await page.waitForFunction(
    () => {
      const st = window.__webverse?.worldState;
      return st?.loaded === true && st.entities.some((e) => /mesh/i.test(e.type) && e.status === 'loaded');
    },
    undefined,
    { timeout: 60_000 },
  );
  const summary = await card.locator('[data-webverse-import-summary]').innerText();
  expect(summary).toMatch(/Start:/);
  await expect(card.getByRole('button', { name: /Save as VEML|Download as zip/ })).toBeVisible();
});
