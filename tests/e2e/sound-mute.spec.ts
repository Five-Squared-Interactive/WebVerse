// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — a world's sound and the visitor's say over it, against the built dist/
// in a real browser. /fixtures/light-audio.veml carries a looping sound that
// plays on arrival. Nothing is listened to: the page reports each sound's
// state and the volume it is heard at. Headless Chromium has no audio device,
// so no sound ever reports playing there; what is asserted is the gate a sound
// waits on and the volume the visitor's mute sets.
//   1. Nothing plays before the first click, and the click opens the gate.
//   2. The mute key silences every sound, and pressing it again brings it back.
import { expect, test, type Page } from '@playwright/test';

const levels = (page: Page) => page.evaluate(() => window.__webverse!.soundLevels!());

test('a world’s sound waits for the first click, and the visitor’s mute silences it', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  await page.evaluate((u) => window.__webverse!.loadWorld(u), '/fixtures/light-audio.veml');
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, { timeout: 30_000 });
  await expect.poll(async () => (await levels(page)).length, { timeout: 15_000 }).toBeGreaterThan(0);

  // 1. Not before a gesture.
  expect((await levels(page)).every((s) => !s.playing)).toBe(true);
  expect(await page.evaluate(() => window.__webverse!.worldState.audioGestured)).toBe(false);
  await page.click('#renderCanvas');
  await page.waitForFunction(() => window.__webverse?.worldState?.audioGestured === true, undefined, { timeout: 10_000 });
  await expect.poll(async () => (await levels(page)).every((s) => s.volume > 0), { timeout: 5_000 }).toBe(true);

  // 2. Muted, every sound is heard at nothing; unmuted, as before.
  await page.keyboard.press('KeyN');
  await expect.poll(async () => (await levels(page)).every((s) => s.volume === 0), { timeout: 5_000 }).toBe(true);
  await page.keyboard.press('KeyN');
  await expect.poll(async () => (await levels(page)).every((s) => s.volume > 0), { timeout: 5_000 }).toBe(true);
});
