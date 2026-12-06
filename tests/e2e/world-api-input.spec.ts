// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — input events and load hooks, against the BUILT dist/ on the
// no-fallback static server. Poll window.__webverse (scriptReport.testLog +
// worldState + cameraPosition/frame) — NO pixel assertions (headless WebGL flakes). Input
// is driven via page.keyboard / page.mouse on the focused canvas. Fixtures
// staged same-origin by globalSetup:
//   /fixtures/input-events-world.veml — key/endkey/left dispatch + on-load-event
//   /fixtures/input-move-world.veml   — coexistence: WASD walks with a handler
//   /fixtures/input-throw-world.veml  — throw dropped-not-fatal + __proto__ + forged + storm
//   /fixtures/input-nav-world.veml    — World.LoadWorld inside a handler (reentrancy)
//
// This is where a world becomes something the visitor can INTERACT with, not
// just walk through.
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

async function focusAndLock(page: Page): Promise<void> {
  await page.click('#renderCanvas');
  await page.waitForFunction(() => window.__webverse?.pointerLocked === true, undefined, {
    timeout: 5_000,
  });
}

test('AC1: a keydown/keyup fires the named handlers with the key substituted for ?', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/input-events-world.veml', 'input-events-world');
  await waitForLog(page, 'script-ready=1');
  await focusAndLock(page);

  // A non-WASD key so locomotion does not walk into the target cube.
  await page.keyboard.down('j');
  await waitForLog(page, 'down=j');
  await page.keyboard.up('j');
  await waitForLog(page, 'up=j');

  const log = await testLog(page);
  // key = KeyboardEvent.key ("j"), exact web-standard match.
  expect(log).toContain('down=j');
  expect(log).toContain('up=j');
  // No script errors — dispatch is clean.
  expect(await page.evaluate(() => window.__webverse!.worldState.scriptReport.errors.length)).toBe(0);
});

test('AC2: on-load-event fires ONCE after the scene is live; a 6.3 API call inside it works', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/input-events-world.veml', 'input-events-world');
  // Fires on the tick after load — no input needed.
  await waitForLog(page, 'loaded=target-cube');
  const log = await testLog(page);
  expect(log).toContain('loaded=target-cube');
  // Entity.Get(id) resolved inside the handler → the scene exists when it ran.
  expect(log).toContain('onload-visible=true');
  // Fired exactly ONCE.
  expect(log.filter((l) => l === 'loaded=target-cube')).toHaveLength(1);
});

test('AC1(pointer): a click fires the handler with {x,y,button} and the hit entity id', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/input-events-world.veml', 'input-events-world');
  await waitForLog(page, 'script-ready=1');
  // A center click (default target) casts through the crosshair — the big cube
  // directly ahead is the nearest hit → the payload carries its registry id.
  await page.click('#renderCanvas');
  await page.waitForFunction(
    () => (window.__webverse?.worldState?.scriptReport?.testLog ?? []).some((l) => l.startsWith('click=')),
    undefined,
    { timeout: 10_000 },
  );
  const clickLine = (await testLog(page)).find((l) => l.startsWith('click='))!;
  expect(clickLine).toMatch(/btn=0/); // left button
  expect(clickLine).toMatch(/ent=target-cube/); // the hit entity crossed as its id
});

test('AC1(coexistence): WASD still walks while a key handler is registered', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/input-move-world.veml', 'input-move-world');
  await waitForLog(page, 'move-ready=1');
  await focusAndLock(page);

  await page.keyboard.down('w');
  const moved = await page.evaluate(async () => {
    const p0 = { ...window.__webverse!.cameraPosition };
    await new Promise((r) => setTimeout(r, 500));
    const p1 = window.__webverse!.cameraPosition;
    return Math.hypot(p1.x - p0.x, p1.z - p0.z);
  });
  await page.keyboard.up('w');

  // Locomotion happened (the handler did not steal WASD)...
  expect(moved).toBeGreaterThan(0.5);
  // ...AND the script handler observed the SAME 'w' keydown (additive).
  expect(await testLog(page)).toContain('movekey=w');
});

test('isolation: a throwing handler is dropped-not-fatal; a sibling still fires; __proto__ is inert', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/input-throw-world.veml', 'input-throw-world');
  await waitForLog(page, 'guard-ready=1');
  await focusAndLock(page);

  await page.keyboard.press('m');
  await waitForLog(page, 'logged=m');

  // The sibling logging handler fired despite the earlier Thrower throwing and
  // the forged NoSuchFn ReferenceError — both dropped-not-fatal.
  expect(await testLog(page)).toContain('logged=m');
  // The world is still running (frame advances after the throws).
  const f0 = await page.evaluate(() => window.__webverse!.frame);
  await page.waitForFunction((f) => window.__webverse!.frame > f + 3, f0, { timeout: 5_000 });
  // The input="__proto__" event has no dispatch site → Polluter never ran.
  const polluted = await page.evaluate(() => ({} as Record<string, unknown>).polluted);
  expect(polluted).toBeUndefined();
  // The world stayed loaded (not torn down by a handler error).
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);
});

test('reentrancy: World.LoadWorld inside a key handler navigates cleanly (no use-after-free)', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/input-nav-world.veml', 'input-nav-world');
  await waitForLog(page, 'nav-ready=1');
  await focusAndLock(page);

  await page.keyboard.press('n');
  // The handler called World.LoadWorld('/fixtures/portal-b.veml') — wait for the
  // target to become active via the SAME NavigationController path as a portal.
  await page.waitForFunction(
    () => window.__webverse?.worldState?.loaded === true && !!window.__webverse.worldState.url?.includes('portal-b'),
    undefined,
    { timeout: 30_000 },
  );
  expect(await page.evaluate(() => window.__webverse!.worldState.url)).toContain('portal-b');
  // The app kept rendering across the swap.
  const f0 = await page.evaluate(() => window.__webverse!.frame);
  await page.waitForFunction((f) => window.__webverse!.frame > f + 3, f0, { timeout: 5_000 });
});

test('input storm: the bounded queue caps host growth and never hangs', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/input-events-world.veml', 'input-events-world');
  await waitForLog(page, 'script-ready=1');

  // Synthesize a burst of key events directly on the canvas (observe-only tap).
  // Far more than QUEUE_CAP (512) — the oldest are dropped; the app must not hang.
  await page.evaluate(() => {
    const canvas = document.getElementById('renderCanvas')!;
    for (let i = 0; i < 900; i++) {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', bubbles: true }));
    }
  });

  // The frame counter keeps climbing (no hang) and the world stays loaded.
  const f0 = await page.evaluate(() => window.__webverse!.frame);
  await page.waitForFunction((f) => window.__webverse!.frame > f + 10, f0, { timeout: 10_000 });
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);

  // The dispatched count is bounded by the queue cap (512) — NOT the 900 enqueued.
  await page.waitForFunction(
    () => {
      const log = window.__webverse?.worldState?.scriptReport?.testLog ?? [];
      return log.filter((l) => l === 'down=z').length > 100;
    },
    undefined,
    { timeout: 10_000 },
  );
  const zCount = (await testLog(page)).filter((l) => l === 'down=z').length;
  expect(zCount).toBeGreaterThan(100); // it worked
  expect(zCount).toBeLessThanOrEqual(512); // but the cap held (oldest dropped)
});
