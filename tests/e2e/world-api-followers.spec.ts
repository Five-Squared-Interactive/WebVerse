// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — camera & rig followers (the third-person camera chain),
// against the BUILT dist/ on the no-fallback static server. Poll window.__webverse
// (cameraPosition/frame + scriptReport.testLog) — NO pixel assertions (headless WebGL flakes).
// The character MOTION is world-api-character-physics.spec.ts — here a script cube/CharacterEntity is moved
// by SetPosition and the camera/rig FOLLOW it. Fixtures staged by globalSetup:
//   /fixtures/followers-world.veml         — camera-attach + follower directions, keyed by OnKey
//   /fixtures/followers-forged-world.veml  — forged/hostile follower inputs degrade sanely
//   /fixtures/followers-corpus-world.veml  — thirdpersoncharacter/vrcharacter call shapes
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
  await page.waitForFunction(() => window.__webverse?.pointerLocked === true, undefined, { timeout: 5_000 });
}

function camPos(page: Page): Promise<{ x: number; y: number; z: number }> {
  return page.evaluate(() => window.__webverse!.cameraPosition);
}

test('AC1: camera-follows-entity — PlaceCameraOn+offset tracks a script-moved character (through the controller)', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/followers-world.veml', 'followers-world');
  await waitForLog(page, 'followers-ready=1');
  // The camera rides the cube (0,0,3) at the local offset (0,1,-2) → (0,1,1).
  await page.waitForFunction(
    () => {
      const p = window.__webverse!.cameraPosition;
      return Math.abs(p.x - 0) < 0.5 && Math.abs(p.y - 1) < 0.5 && Math.abs(p.z - 1) < 0.5;
    },
    undefined,
    { timeout: 10_000 },
  );
  // Move the "character" — the attached camera must TRACK it: cube→(10,0,10),
  // camera→(10,1,8) (offset rotated by identity).
  await focusAndLock(page);
  await page.keyboard.press('5');
  await waitForLog(page, 'moved-cube=1');
  await page.waitForFunction(
    () => {
      const p = window.__webverse!.cameraPosition;
      return Math.abs(p.x - 10) < 0.6 && Math.abs(p.y - 1) < 0.6 && Math.abs(p.z - 8) < 0.6;
    },
    undefined,
    { timeout: 10_000 },
  );
});

test('AC1: detach (AttachToEntity(null)) restores free-look (WASD walks the camera again)', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/followers-world.veml', 'followers-world');
  await waitForLog(page, 'followers-ready=1');
  await focusAndLock(page);
  await page.keyboard.press('6'); // detach
  await waitForLog(page, 'detached=1');
  const before = await camPos(page);
  // Free-look restored: holding W walks the camera (the controller owns it again).
  await page.keyboard.down('w');
  await page.waitForTimeout(600);
  await page.keyboard.up('w');
  const after = await camPos(page);
  const moved = Math.hypot(after.x - before.x, after.z - before.z);
  expect(moved).toBeGreaterThan(0.5);
});

test('AC1/AC2: entity-follows-camera (AddCameraFollower) + entity-follows-rig (AddRigFollower) track the camera/rig', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/followers-world.veml', 'followers-world');
  await waitForLog(page, 'followers-ready=1');
  await focusAndLock(page);
  // Detach first so the camera/feet are controller-owned (predictable).
  await page.keyboard.press('6');
  await waitForLog(page, 'detached=1');
  // Add a camera-follower (the ENTITY follows the camera) + a rig-follower.
  await page.keyboard.press('7');
  await waitForLog(page, 'camfollower-ready=1');
  await page.keyboard.press('8');
  await waitForLog(page, 'rigfollower-ready=1');
  // Walk so the camera/rig move; the followers must track them.
  await page.keyboard.down('w');
  await page.waitForTimeout(600);
  await page.keyboard.up('w');
  await page.waitForTimeout(300);
  const cam = await camPos(page);
  const feet = await page.evaluate(() => window.__webverse!.feetPosition);
  const log = await testLog(page);
  // The camera-follower entity's last logged position matches the CAMERA x,z.
  const camFollow = [...log].reverse().find((l) => l.startsWith('camfollow='))!;
  const cf = camFollow.slice('camfollow='.length).split(',').map(Number);
  expect(Math.abs(cf[0]! - cam.x)).toBeLessThan(0.6);
  expect(Math.abs(cf[1]! - cam.z)).toBeLessThan(0.6);
  // The rig-follower entity rides the RIG FEET (window.__webverse.feetPosition).
  const rigFollow = [...log].reverse().find((l) => l.startsWith('rigfollow='))!;
  const rf = rigFollow.slice('rigfollow='.length).split(',').map(Number);
  expect(Math.abs(rf[0]! - feet.x)).toBeLessThan(0.6);
  expect(Math.abs(rf[1]! - feet.y)).toBeLessThan(0.6);
  expect(Math.abs(rf[2]! - feet.z)).toBeLessThan(0.6);
});

test('AC2/disposed-guard: a Deleted camera-attach target is dropped (no crash) + free-look restored', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/followers-world.veml', 'followers-world');
  await waitForLog(page, 'followers-ready=1');
  await focusAndLock(page);
  const frame0 = await page.evaluate(() => window.__webverse!.frame);
  await page.keyboard.press('9'); // attach to a temp cube, then Delete it
  await waitForLog(page, 'deleted-attach-target=1');
  await page.waitForTimeout(300);
  // The render loop kept advancing (no crash following a disposed node).
  const frame1 = await page.evaluate(() => window.__webverse!.frame);
  expect(frame1).toBeGreaterThan(frame0 + 5);
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);
  // Free-look restored (the deleted attach target dropped external control): W walks.
  const before = await camPos(page);
  await page.keyboard.down('w');
  await page.waitForTimeout(600);
  await page.keyboard.up('w');
  const after = await camPos(page);
  expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeGreaterThan(0.5);
});

test('forged/hostile follower inputs degrade sanely (no crash, no pollution, loop ticks)', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/followers-forged-world.veml', 'followers-forged-world');
  await waitForLog(page, 'forged-ok=1');
  const log = await testLog(page);
  // Every forged/null follower call returned false.
  const results = log.find((l) => l.startsWith('forged-results='))!;
  expect(results).toBe('forged-results=false,false,false,false,false,false');
  expect(log).toContain('no-pollution=true');
  // The world is alive + the loop keeps advancing after the deleted-target churn.
  const frame0 = await page.evaluate(() => window.__webverse!.frame);
  await page.waitForTimeout(300);
  const frame1 = await page.evaluate(() => window.__webverse!.frame);
  expect(frame1).toBeGreaterThan(frame0 + 5);
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);
});

test('corpus: the thirdpersoncharacter/vrcharacter camera path runs (PlaceCameraOn + offset + follower toggles)', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/followers-corpus-world.veml', 'followers-corpus-world');
  await waitForLog(page, 'corpus-ready=1');
  // The camera rides the CharacterEntity at (0,0,0) + offset (0,1,-2) → (0,1,-2).
  await page.waitForFunction(
    () => {
      const p = window.__webverse!.cameraPosition;
      return Math.abs(p.x - 0) < 0.6 && Math.abs(p.y - 1) < 0.6 && Math.abs(p.z + 2) < 0.6;
    },
    undefined,
    { timeout: 10_000 },
  );
  await focusAndLock(page);
  // Move the character (SetPosition — the "free" mode) → the camera tracks it.
  await page.keyboard.press('5');
  await waitForLog(page, 'corpus-moved=1');
  await page.waitForFunction(
    () => {
      const p = window.__webverse!.cameraPosition;
      return Math.abs(p.x - 6) < 0.6 && Math.abs(p.z - 6) < 0.6;
    },
    undefined,
    { timeout: 10_000 },
  );
  // The corpus VR/desktop follower toggle shapes run without error.
  await page.keyboard.press('6');
  await waitForLog(page, 'corpus-toggle=1');
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);
});
