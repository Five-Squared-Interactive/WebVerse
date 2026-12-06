// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — the controls hint on a self-booted world (what a world's own
// address serves), against the built dist. First load shows it; a key puts it
// away AND still moves the player; a reload keeps it away; H brings it back.
import { expect, test, type Page } from '@playwright/test';

async function ready(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  await page.waitForFunction(() => window.__webverse?.everGrounded === true, undefined, { timeout: 20_000 });
}

const hint = (page: Page) => page.locator('#webverse-controls-hint');

test('#380: the controls hint shows once, gets out of the way, and comes back on H', async ({ page }) => {
  await page.goto('/fixtures/self-boot-inline.html');
  await ready(page);
  await expect(hint(page)).toHaveAttribute('data-webverse-hint-state', 'shown');
  await expect(hint(page)).toContainText('W A S D');

  // The click that takes the mouse also puts the hint away.
  await page.click('#renderCanvas');
  await page.waitForFunction(() => window.__webverse?.pointerLocked === true, undefined, { timeout: 5_000 });
  await expect(hint(page)).toHaveAttribute('data-webverse-hint-state', 'hidden');

  // A key still reaches the world: W walks.
  const before = await page.evaluate(() => window.__webverse!.feetPosition);
  await page.keyboard.down('w');
  await page.waitForTimeout(800);
  await page.keyboard.up('w');
  const after = await page.evaluate(() => window.__webverse!.feetPosition);
  expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeGreaterThan(0.3);

  // Remembered: a reload does not show it again.
  await page.reload();
  await ready(page);
  await page.waitForTimeout(500);
  await expect(hint(page)).not.toHaveAttribute('data-webverse-hint-state', 'shown');

  // H brings it back.
  await page.keyboard.press('KeyH');
  await expect(hint(page)).toHaveAttribute('data-webverse-hint-state', 'shown');
});
