// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — character physics & motion (the KINEMATIC degrade), against the
// BUILT dist/ on the no-fallback static server. Poll window.__webverse
// (worldState.loaded/frame + scriptReport.testLog) — NO pixel assertions
// (headless WebGL flakes). The per-frame updateCharacters tick (the render loop) integrates the fall +
// the Jump arc. Fixtures staged by globalSetup:
//   /fixtures/character-motion-world.veml  — Move (ground + wall) / Jump / SetPhysicalProperties, keyed by OnKey
//   /fixtures/character-corpus-world.veml  — the full thirdpersoncharacter loop shape
//   /fixtures/character-forged-world.veml  — forged/hostile character-motion inputs degrade sanely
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
    (s) => (window.__webverse?.worldState?.scriptReport?.testLog ?? []).some((l) => l.startsWith(s)),
    sentinel,
    { timeout },
  );
}

/** The numeric value of the first `key=<number>` log line. */
async function logValue(page: Page, key: string): Promise<number> {
  const lines = await testLog(page);
  const hit = lines.find((l) => l.startsWith(key + '='));
  expect(hit, `expected a "${key}=" log line`).toBeTruthy();
  return Number(hit!.slice(key.length + 1));
}

async function focusAndLock(page: Page): Promise<void> {
  await page.click('#renderCanvas');
  await page.waitForFunction(() => window.__webverse?.pointerLocked === true, undefined, { timeout: 5_000 });
}

test('AC1: Move + gravity ground the character on the floor (cannot fall through)', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/character-motion-world.veml', 'character-motion-world');
  await waitForLog(page, 'character-motion-ready=1');
  await waitForLog(page, 'grounded-y=');
  const y = await logValue(page, 'grounded-y');
  // Rested on the floor (top y=0; capsule half-height ~1) — NOT fallen through to
  // some large negative (a fall-through would read ~ −100s / the ±8192 wrap).
  expect(y).toBeGreaterThan(-0.5);
  expect(y).toBeLessThan(3);
});

test('AC1: Move into a wall STOPS (the SAME collision as the player)', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/character-motion-world.veml', 'character-motion-world');
  await waitForLog(page, 'grounded-y=');
  await focusAndLock(page);
  await page.keyboard.press('m'); // walk toward the wall at x=6
  await waitForLog(page, 'blocked-x=');
  const x = await logValue(page, 'blocked-x');
  // Moved in +x but STOPPED short of the wall centre (x=6) — the intended travel
  // was 30 m; collision capped it well before the wall.
  expect(x).toBeGreaterThan(0.5);
  expect(x).toBeLessThan(6);
});

test('AC1: Jump rises then lands back on the floor (a deterministic kinematic arc)', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/character-motion-world.veml', 'character-motion-world');
  await waitForLog(page, 'grounded-y=');
  await focusAndLock(page);
  await page.keyboard.press('j');
  await waitForLog(page, 'pre-jump-y=');
  await waitForLog(page, 'apex-y=');
  await waitForLog(page, 'land-y=');
  const pre = await logValue(page, 'pre-jump-y');
  const apex = await logValue(page, 'apex-y');
  const land = await logValue(page, 'land-y');
  // The jump was taken: the character stood on the floor when it was asked.
  expect(await logValue(page, 'jump-accepted')).toBe(1);
  expect(apex).toBeGreaterThan(pre + 0.1); // rose
  expect(Math.abs(land - pre)).toBeLessThan(0.8); // landed ≈ where it started
});

test('AC2: SetPhysicalProperties records + returns; gravitational=false → FREE (no fall)', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/character-motion-world.veml', 'character-motion-world');
  await waitForLog(page, 'grounded-y=');
  await focusAndLock(page);
  await page.keyboard.press('p');
  await waitForLog(page, 'props=');
  const lines = await testLog(page);
  const props = lines.find((l) => l.startsWith('props='))!;
  expect(props).toBe('props=2,false,0.2'); // mass, gravitational, drag — round-trip
  await waitForLog(page, 'free-held-y=');
  const start = await logValue(page, 'free-start-y');
  const held = await logValue(page, 'free-held-y');
  expect(Math.abs(held - start)).toBeLessThan(0.5); // FREE mode → did NOT fall
});

test('the full corpus loop runs end-to-end kinematically (Move + PlaceCameraOn + Jump + GetTransform)', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/character-corpus-world.veml', 'character-corpus-world');
  await waitForLog(page, 'corpus-ready=1');
  await waitForLog(page, 'corpus-update=1'); // the CharacterUpdate interval Moves via GetTransform
  await focusAndLock(page);
  await page.keyboard.press(' ');
  await waitForLog(page, 'corpus-jump=1');
  // The world stayed alive and the render loop kept advancing.
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);
  const f1 = await page.evaluate(() => window.__webverse!.frame);
  await page.waitForFunction((f) => (window.__webverse?.frame ?? 0) > (f as number) + 5, f1, { timeout: 10_000 });
});

test('forged / hostile / deleted character-motion inputs degrade sanely (no crash, no pollution)', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/character-forged-world.veml', 'character-forged-world');
  await waitForLog(page, 'forged-ready=1');
  await focusAndLock(page);
  await page.keyboard.press('1');
  await waitForLog(page, 'forged-degrade=');
  const lines1 = await testLog(page);
  expect(lines1.find((l) => l.startsWith('forged-degrade='))).toBe('forged-degrade=false,false,false,true');
  await page.keyboard.press('2');
  await waitForLog(page, 'forged-nopollute=');
  const lines2 = await testLog(page);
  expect(lines2.find((l) => l.startsWith('forged-nopollute='))).toBe('forged-nopollute=true');
  await page.keyboard.press('3');
  await waitForLog(page, 'forged-deleted-move=');
  const lines3 = await testLog(page);
  expect(lines3.find((l) => l.startsWith('forged-deleted-move='))).toBe('forged-deleted-move=false');
  // The world survived every hostile input; the render loop keeps advancing.
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);
  const f1 = await page.evaluate(() => window.__webverse!.frame);
  await page.waitForFunction((f) => (window.__webverse?.frame ?? 0) > (f as number) + 5, f1, { timeout: 10_000 });
  // No prototype pollution leaked into the page realm either.
  expect(await page.evaluate(() => ({} as Record<string, unknown>).polluted)).toBeUndefined();
});
