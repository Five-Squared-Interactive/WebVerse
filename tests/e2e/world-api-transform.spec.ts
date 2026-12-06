// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — the GROWTH-TIER transform completion (GetTransform with the LH
// Y-up basis vectors + Size + Euler + Delete-cascade) against the BUILT dist/ on
// the no-fallback static server. Poll window.__webverse (scriptReport.testLog +
// worldState.registryCount) — NO pixel assertions (headless WebGL flakes). Fixture staged
// same-origin by globalSetup:
//   /fixtures/api-transform-world.veml — an authored mesh the script rotates/reads/
//     resizes (api-transform.js) + the forged-id tolerance guard (api-transform-forged.js).
import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
}

async function loadWorld(page: Page, url: string, match: string, timeout = 30_000): Promise<void> {
  await page.evaluate((u) => window.__webverse!.loadWorld(u), url);
  await page.waitForFunction(
    (m) => window.__webverse?.worldState?.loaded === true && !!window.__webverse.worldState.url?.includes(m),
    match,
    { timeout },
  );
}

function testLog(page: Page): Promise<string[]> {
  return page.evaluate(() => window.__webverse!.worldState.scriptReport.testLog);
}

async function waitForLog(page: Page, sentinel: string, timeout = 30_000): Promise<void> {
  await page.waitForFunction(
    (s) => (window.__webverse?.worldState?.scriptReport?.testLog ?? []).includes(s),
    sentinel,
    { timeout },
  );
}

test('AC1/AC2/AC3: GetTransform basis, Size vs Scale, Euler round-trip, and Delete-cascade', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/api-transform-world.veml', 'api-transform-world');
  await waitForLog(page, 'done=1');

  const log = await testLog(page);
  // GetTransform().forward/.right/.up in the LH Y-up convention after a +90 yaw.
  expect(log).toContain('euler-set=true');
  expect(log).toContain('fwd-x=true'); // forward -> +X
  expect(log).toContain('fwd-z=true');
  expect(log).toContain('right-z=true'); // right -> -Z
  expect(log).toContain('up-y=true');
  expect(log).toContain('pos-z=true'); // authored position preserved in the snapshot
  // Euler round-trips (degrees); Size is absolute real-world dims, distinct from Scale.
  expect(log).toContain('euler-y=true');
  expect(log).toContain('size-after-scale5=true');
  expect(log).toContain('size-set=true');
  expect(log).toContain('size-abs=true');
  // Delete cascades: the parent AND all descendants are gone from the registry.
  expect(log).toContain('built=true');
  expect(log).toContain('parent-gone=true');
  expect(log).toContain('child-gone=true');
  expect(log).toContain('grand-gone=true');

  // Tolerance — a forged / __proto__ id degrades to null/false, no crash, no pollution.
  await waitForLog(page, 'forged-done=1');
  const log2 = await testLog(page);
  expect(log2).toContain('forged-transform=true');
  expect(log2).toContain('forged-size=true');
  expect(log2).toContain('forged-setsize=true');
  expect(log2).toContain('forged-geteuler=true');
  expect(log2).toContain('forged-seteuler=true');
  expect(log2).toContain('proto-transform=true');
  expect(log2).toContain('nopollute=true');

  // The delete-cascade left NO orphan registry entries — the count returns to the
  // authored baseline (the script built 3 then deleted all 3; only the authored
  // `box` remains).
  const registryCount = await page.evaluate(() => window.__webverse!.worldState.registryCount);
  expect(registryCount).toBe(1);

  // No script errors — the world stays live.
  const errs = await page.evaluate(() => window.__webverse!.worldState.scriptReport.errors.length);
  expect(errs).toBe(0);
});
