// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — continuous input (the move/look inputevents + the Input
// polling API), against the BUILT dist/ on the no-fallback static server. Poll
// window.__webverse (scriptReport.testLog + cameraPosition/frame) — NO pixel
// assertions (headless WebGL flakes). Input driven via page.keyboard on the focused canvas.
// Fixtures staged same-origin by globalSetup:
//   /fixtures/continuous-input-world.veml        — move/look inputevents + polling; a cube AHEAD
//   /fixtures/continuous-input-empty-world.veml  — floor only → GetPointerRaycast null
//   /fixtures/continuous-input-corpus-world.veml — thirdpersoncharacter-style handler + IsVR/GetMoveValue branch
//
// This is where a script-driven character reads the visitor's movement each frame.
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

async function waitForLogPrefix(page: Page, prefix: string, timeout = 30_000): Promise<void> {
  await page.waitForFunction(
    (p) => (window.__webverse?.worldState?.scriptReport?.testLog ?? []).some((l) => l.startsWith(p)),
    prefix,
    { timeout },
  );
}

async function focusAndLock(page: Page): Promise<void> {
  await page.click('#renderCanvas');
  await page.waitForFunction(() => window.__webverse?.pointerLocked === true, undefined, { timeout: 5_000 });
}

test('AC1: holding W fires `move` each tick with the {x,y}; releasing fires `endmove`; WASD STILL WALKS (coexistence)', async ({ page }) => {
  await boot(page);
  // The floor-only world (no cube blocking the forward path) so the coexistence
  // walk is unobstructed; the SAME script fires the move/endmove inputevents.
  await loadWorld(page, '/fixtures/continuous-input-empty-world.veml', 'continuous-input-empty-world');
  await waitForLog(page, 'input-ready=1');
  await focusAndLock(page);

  await page.keyboard.down('w');
  // The `move` inputevent fires each tick with the raw {strafe, forward} = {0, 1}.
  await waitForLogPrefix(page, 'move=');
  // Coexistence: WASD ALSO walks the desktop player (the handler did not steal it).
  const moved = await page.evaluate(async () => {
    const p0 = { ...window.__webverse!.cameraPosition };
    await new Promise((r) => setTimeout(r, 500));
    const p1 = window.__webverse!.cameraPosition;
    return Math.hypot(p1.x - p0.x, p1.z - p0.z);
  });
  await page.keyboard.up('w');
  await waitForLog(page, 'endmove=1');

  expect(moved).toBeGreaterThan(0.5); // the player walked (locomotion untouched)
  const log = await testLog(page);
  expect(log.some((l) => l.startsWith('move=0,1'))).toBe(true); // forward move payload
  expect(log).toContain('endmove=1');
  // Clean — no script errors from the continuous dispatch.
  expect(await page.evaluate(() => window.__webverse!.worldState.scriptReport.errors.length)).toBe(0);
});

test('AC2: GetMoveValue/GetLookValue return the live vectors mid-hold; GetKeyValue(w) is true while held, false on release', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/continuous-input-world.veml', 'continuous-input-world');
  await waitForLog(page, 'input-ready=1');
  await focusAndLock(page);

  await page.keyboard.down('w');
  await waitForLogPrefix(page, 'getmove='); // GetMoveValue non-zero mid-hold
  await waitForLog(page, 'getlook=true'); // GetLookValue returns a {x,y}
  await waitForLog(page, 'key-w=true'); // GetKeyValue('w') held
  await page.keyboard.up('w');
  await waitForLog(page, 'key-w=false'); // released
});

test('AC2: GetPointerRaycast returns the hit entity id + point when the crosshair is on an entity', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/continuous-input-world.veml', 'continuous-input-world');
  await waitForLog(page, 'input-ready=1');
  // The crosshair (camera-forward) is on the target cube directly ahead.
  await waitForLog(page, 'raycast-ent=target-cube'); // handle-as-id: the entity crossed as its id
  await waitForLog(page, 'raycast-hit=true'); // a finite hit point (not a node)
});

test('AC2: GetPointerRaycast returns null when the crosshair is on empty space', async ({ page }) => {
  await boot(page);
  // Floor only — the horizontal crosshair hits nothing.
  await loadWorld(page, '/fixtures/continuous-input-empty-world.veml', 'continuous-input-empty-world');
  await waitForLog(page, 'input-ready=1');
  await waitForLog(page, 'raycast-null=1');
});

test('AC2: Input.IsVR is false in a desktop session (a PROPERTY read)', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/continuous-input-world.veml', 'continuous-input-world');
  await waitForLog(page, 'isvr=false');
});

test('isolation: a forged/__proto__ key degrades to false; the continuous events respect the cap + deadline (no hang)', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/continuous-input-world.veml', 'continuous-input-world');
  await waitForLog(page, 'input-ready=1');
  // GetKeyValue('__proto__') → false (the Set-backed lookup; no pollution).
  await waitForLog(page, 'forged-key=false');
  const polluted = await page.evaluate(() => ({} as Record<string, unknown>).polluted);
  expect(polluted).toBeUndefined();

  // A move STORM: hold W → `move` fires every frame. Bounded by the 6.4 queue
  // cap + drain + per-dispatch deadline — the frame counter keeps climbing.
  await focusAndLock(page);
  await page.keyboard.down('w');
  const f0 = await page.evaluate(() => window.__webverse!.frame);
  await page.waitForFunction((f) => window.__webverse!.frame > f + 10, f0, { timeout: 10_000 });
  await page.keyboard.up('w');
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);
});

test('bonus: the corpus character-INPUT-read path runs (MoveCharacter handler + Input.IsVR/GetMoveValue branch)', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/continuous-input-corpus-world.veml', 'continuous-input-corpus-world');
  await waitForLog(page, 'corpus-ready=1');
  // The CharacterUpdate loop branches on Input.IsVR (desktop) and reads GetMoveValue.
  await waitForLog(page, 'branch=desktop');
  await waitForLogPrefix(page, 'corpus-move=');
  await focusAndLock(page);
  // Holding W fires the corpus's MoveCharacter(x, y) via the `move` inputevent.
  await page.keyboard.down('w');
  await waitForLogPrefix(page, 'MoveCharacter=');
  await page.keyboard.up('w');
  await waitForLog(page, 'EndMoveCharacter=1');
});
