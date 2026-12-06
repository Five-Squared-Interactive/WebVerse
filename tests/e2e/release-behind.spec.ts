// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — letting go of what the visitor has left behind (VEML 4.0 §4.8),
// against the built dist/ in a real browser. /fixtures/release-blocks.veml:
// nine solid city blocks, each a model behind declared bounds, ahead of the
// entry. The visitor stands on one, walks far away, and the clock is moved past
// the wait (advanceClock) rather than waited out. No pixel assertions.
import { expect, test, type Page } from '@playwright/test';

const BLOCKS = 9;
const BLOCK_TOP_M = 8;

async function boot(page: Page): Promise<void> {
  await page.goto('/?spawn=0,0,0');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  await page.evaluate((u) => window.__webverse!.loadWorld(u), '/fixtures/release-blocks.veml');
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, { timeout: 30_000 });
}

const statuses = (page: Page) =>
  page.evaluate(() => window.__webverse!.worldState.deferred.filter((d) => d.kind === 'asset').map((d) => d.status));
const allAre = (page: Page, status: string) =>
  page.waitForFunction(
    ([s, n]) => {
      const d = window.__webverse?.worldState?.deferred?.filter((e) => e.kind === 'asset') ?? [];
      return d.length === n && d.every((e) => e.status === s);
    },
    [status, BLOCKS] as const,
    { timeout: 30_000 },
  );
const counts = (page: Page) => page.evaluate(() => window.__webverse!.sceneResourceCounts!());
const feetY = (page: Page) => page.evaluate(() => window.__webverse!.feetPosition.y);
const frames = (page: Page) =>
  page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));

/** Drop the visitor onto the middle block's top and see them land on it. */
async function standOnBlock(page: Page): Promise<void> {
  await page.evaluate((top) => window.__webverse!.teleportFeet(0, top + 1, 35), BLOCK_TOP_M);
  await expect.poll(() => feetY(page), { timeout: 10_000 }).toBeCloseTo(BLOCK_TOP_M, 1);
  await frames(page);
  expect(await feetY(page)).toBeCloseTo(BLOCK_TOP_M, 1);
}

test('solid blocks left far behind are let go, and are whole and solid again on return', async ({ page }) => {
  await boot(page);
  await allAre(page, 'loaded');
  const whole = await counts(page);
  await standOnBlock(page);

  // Far away (over 400 m from the nearest block), facing away.
  await page.evaluate(() => window.__webverse!.teleportFeet(0, 0, -400));
  await page.evaluate(() => window.__webverse!.setLook(Math.PI, 0));
  await expect.poll(() => feetY(page), { timeout: 10_000 }).toBeCloseTo(0, 1);
  await frames(page);

  // Before the wait is out, nothing goes.
  await page.evaluate(() => window.__webverse!.advanceClock!(10));
  await frames(page);
  expect(await statuses(page)).toEqual(Array(BLOCKS).fill('loaded'));

  // After it, every block goes, and what the scene holds falls with them.
  await page.evaluate(() => window.__webverse!.advanceClock!(25));
  await allAre(page, 'released');
  const gone = await counts(page);
  expect(gone.meshes).toBeLessThanOrEqual(whole.meshes - BLOCKS);
  expect(gone.geometries).toBeLessThan(whole.geometries);
  // The entities stay: the world still lists every block.
  const tags = await page.evaluate(() => window.__webverse!.worldState.entities.map((e) => e.tag));
  expect(tags.filter((t) => t.startsWith('block-'))).toHaveLength(BLOCKS);

  // Back, facing them: every block loads again, the scene as it was.
  await page.evaluate(() => window.__webverse!.teleportFeet(0, 0, 0));
  await page.evaluate(() => window.__webverse!.setLook(0, 0));
  await allAre(page, 'loaded');
  const again = await counts(page);
  expect(again.meshes).toBe(whole.meshes);
  expect(again.geometries).toBe(whole.geometries);

  // And solid: the visitor stands on the block again.
  await standOnBlock(page);
});
