// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e: Auto quality on a page that cannot keep up. Every other spec runs with Auto held at the tier the device starts
// on (a page under automation holds it), so none of them depends on the speed of the machine running it. This one
// asks Auto to follow, makes every frame slow, and checks it steps down on its own and the page draws at the lower
// tier. /fixtures/car-street.veml: a small world, so the frames are slow because of the page, not the world.
import { expect, test } from '@playwright/test';
import { annotateAutoQuality, watchAutoQuality } from './support/autoQuality';

/** Each frame held for this long, before the page draws: well under the 30 frames a second Auto steps down at. */
const SLOW_FRAME_MS = 60;

test('on a page that cannot keep up, Auto steps down on its own and the page draws at the lower tier', async ({ page }, testInfo) => {
  watchAutoQuality(page, 'page');
  await page.addInitScript((slowMs) => {
    (window as { __webverseAutoQualityFollows?: boolean }).__webverseAutoQualityFollows = true;
    const slow = (): void => {
      const until = performance.now() + slowMs;
      while (performance.now() < until) {
        /* the frame takes this long */
      }
      requestAnimationFrame(slow);
    };
    requestAnimationFrame(slow);
  }, SLOW_FRAME_MS);
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  const before = await page.evaluate(() => window.__webverse!.autoQuality!());
  expect(before.held).toBe(false);
  test.skip(before.tier === 'low', 'this device starts at low: there is no lower tier to step to');
  await page.evaluate((u) => window.__webverse!.loadWorld(u), '/fixtures/car-street.veml');
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, { timeout: 30_000 });

  // A moment's grace after arriving, then a window of slow frames: a step down, taken, within twenty seconds.
  await expect
    .poll(async () => (await page.evaluate(() => window.__webverse!.autoQuality!())).steps.filter((s) => s.verdict === 'down' && s.applied).length, {
      timeout: 20_000,
    })
    .toBeGreaterThan(0);
  const after = await page.evaluate(() => window.__webverse!.autoQuality!());
  const order = ['low', 'medium', 'high', 'ultra'];
  expect(order.indexOf(after.tier)).toBeLessThan(order.indexOf(before.tier));
  expect(after.steps[0]!.medianMs).toBeGreaterThan(1000 / 30);
  await annotateAutoQuality(page, 'page', testInfo);
});
