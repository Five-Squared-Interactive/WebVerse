// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — the SCENE-TOUCHING World-API surface ( Entity factories,
// BaseEntity ops, Entity.Get/GetByTag, World.GetQueryParam/LoadWorld, Camera),
// against the BUILT dist/ on the no-fallback static server. Poll
// window.__webverse (scriptReport.testLog + worldState) — NO pixel assertions
// (headless WebGL flakes). Fixtures staged same-origin by globalSetup:
//   /fixtures/api-entity-world.veml   — create/ops/parent/delete/query/camera
//   /fixtures/api-nav-world.veml      — World.LoadWorld → portal-b (NavigationController)
//   /fixtures/api-entity-forged-world.veml — forged id + __proto__ tag degrade sanely
//   /fixtures/api-entity-many-world.veml   — many-entity create within the sandbox limits
//
// This is where scripts start CHANGING the world the user is standing in.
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

test('AC1/AC2: a script creates entities, spawns hidden→visible, ops read/write, parent/delete work', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/api-entity-world.veml?level=3&spawn=9,9,9', 'api-entity-world');
  // The name-string onLoaded fires on a subsequent tick → wait for its sentinel.
  await waitForLog(page, 'done=1');

  const log = await testLog(page);
  // Lookup a VEML-authored tagged entity.
  expect(log).toContain('floortag=floor');
  // World own param visible, reserved loader params excluded.
  expect(log).toContain('lvl=3');
  expect(log).toContain('spawnparam=null');
  // Reparent reflected from the registry (entity-tree-on-demand).
  expect(log).toContain('children=1');
  expect(log).toContain('parent=p-id');
  // Delete removes from the registry.
  expect(log).toContain('afterdel=null');
  // Camera teleported the player.
  expect(log).toContain('cam=(5, 1.75, 5)');
  // Factory fired onLoaded with the reconstructed handle; spawn hidden.
  expect(log).toContain('created=cube-id');
  expect(log).toContain('hidden=false'); // GetVisibility() === false while hidden
  expect(log).toContain('shown=true'); // after SetVisibility(true)
  expect(log).toContain('pos=(2, 1, 2)');

  // The script-created cube is registry-identical (present in world state).
  const hasCube = await page.evaluate(() =>
    window.__webverse!.worldState.entities.some((e) => e.type === 'cubemesh' && e.tag === 'cube-id'),
  );
  expect(hasCube).toBe(true);
  // No script errors — the world stays live.
  const errs = await page.evaluate(() => window.__webverse!.worldState.scriptReport.errors.length);
  expect(errs).toBe(0);
});

test('AC3: World.LoadWorld navigates via the SAME NavigationController path as a portal', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/api-nav-world.veml', 'api-nav-world');
  // The script schedules World.LoadWorld('/fixtures/portal-b.veml') — wait for
  // the target world to become active (load-then-swap through the 4.2 seam).
  await page.waitForFunction(
    () => window.__webverse?.worldState?.loaded === true && !!window.__webverse.worldState.url?.includes('portal-b'),
    undefined,
    { timeout: 30_000 },
  );
  expect(await page.evaluate(() => window.__webverse!.worldState.url)).toContain('portal-b');
});

test('deny-by-default: a forged id + a __proto__ tag degrade sanely (no crash, no pollution)', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/api-entity-forged-world.veml', 'api-entity-forged-world');
  await waitForLog(page, 'forged-done=1');
  const log = await testLog(page);
  expect(log).toContain('forged=null');
  expect(log).toContain('protoTag=null');
  expect(log).toContain('stalemove=false');
  expect(log).toContain('byProto=__proto__');
  // The world loaded normally with no script errors.
  expect(await page.evaluate(() => window.__webverse!.worldState.scriptReport.errors.length)).toBe(0);
});

test('the 6.1 limits bind: a many-entity script enters within the deadline/memory', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/api-entity-many-world.veml', 'api-entity-many-world');
  await waitForLog(page, 'many-created=200');
  // Every cube registered (registry-identical); no runaway/deadline error.
  const count = await page.evaluate(() => window.__webverse!.worldState.registryCount);
  expect(count).toBeGreaterThanOrEqual(200);
  expect(await page.evaluate(() => window.__webverse!.worldState.scriptReport.errors.length)).toBe(0);
});
