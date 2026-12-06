// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — the vehicles profile's car, against the built dist/ in a real
// browser, driven the way a visitor drives it: the pointer locked, a press
// with the car under the crosshair, W held, a press again. /fixtures/car-street.veml:
// a street and one car. No pixel assertions.
import { expect, test, type Page } from '@playwright/test';
import { annotateAutoQuality, watchAutoQuality } from './support/autoQuality';

const EYE_M = 1.75;
const SEAT_EYE_M = 1.2;

const feet = (page: Page) => page.evaluate(() => window.__webverse!.feetPosition);
const carZ = (page: Page) =>
  page.evaluate(() => window.__webverse!.activeMeshInfo().find((m) => m.name === 'cubemesh:car-body')!.position.z);
/** The car and the rider, read at the same moment: the car still rolls between two separate reads. */
const carAndRiderZ = (page: Page) =>
  page.evaluate(() => ({
    car: window.__webverse!.activeMeshInfo().find((m) => m.name === 'cubemesh:car-body')!.position.z,
    rider: window.__webverse!.feetPosition.z,
  }));

test.beforeEach(({ page }) => watchAutoQuality(page, 'page'));
test.afterEach(async ({ page }, testInfo) => annotateAutoQuality(page, 'page', testInfo));

test('a visitor gets into the car, drives it down the street, and gets out beside it', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  await page.evaluate((u) => window.__webverse!.loadWorld(u), '/fixtures/car-street.veml');
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, { timeout: 30_000 });
  await page.waitForFunction(() => window.__webverse?.everGrounded === true, undefined, { timeout: 20_000 });

  // Facing the car, 4 m off, looking a little down at it.
  await page.evaluate(() => window.__webverse!.setLook(0, 0.3));
  await page.click('#renderCanvas');
  await page.waitForFunction(() => window.__webverse?.pointerLocked === true, undefined, { timeout: 5_000 });

  // In: a press with the car under the crosshair seats the visitor, and the Get out control shows.
  await page.mouse.down();
  await page.mouse.up();
  await expect.poll(async () => (await feet(page)).y + EYE_M, { timeout: 10_000 }).toBeCloseTo(SEAT_EYE_M, 1);
  await expect(page.locator('.webverse-get-out')).toBeVisible();

  // Drive: W held for two seconds takes it down the street, the visitor with it.
  const z0 = await carZ(page);
  await page.keyboard.down('w');
  await page.waitForTimeout(2000);
  await page.keyboard.up('w');
  const { car: z1, rider } = await carAndRiderZ(page);
  expect(z1 - z0).toBeGreaterThan(3);
  expect(rider).toBeCloseTo(z1, 0);

  // Out: another press puts the visitor on the street on the car's left, and the control goes.
  await page.mouse.down();
  await page.mouse.up();
  await expect.poll(async () => (await feet(page)).y, { timeout: 10_000 }).toBeCloseTo(0, 1);
  const out = await feet(page);
  expect(out.x).toBeLessThan(-1);
  await expect(page.locator('.webverse-get-out')).toBeHidden();
});
