// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — the BUILT app releases the pointer lock on the way out.
//
// Closing a WebVerse tab while pointer-locked must not lose the cursor
// in every other Chrome tab. A headless browser cannot show that symptom (it
// is "look at another tab in the same profile"), and it will not GRANT a real
// pointer lock without a trusted gesture either. What it can prove, against
// the built dist, is the wiring the fix consists of: with a lock that reads as
// ours, `pagehide` — the event a tab close fires — calls
// `document.exitPointerLock`. The unit tests hold the per-branch logic; this
// holds that main.ts actually connects the window to it.
import { expect, test } from '@playwright/test';

test('pagehide on the built app calls document.exitPointerLock when the lock reads as ours (#164)', async ({
  page,
}) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });

  const calls = await page.evaluate(() => {
    const canvas = document.getElementById('renderCanvas');
    let n = 0;
    // Simulate a held lock on our canvas, and count releases.
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => canvas });
    document.exitPointerLock = () => {
      n += 1;
    };
    window.dispatchEvent(new Event('pagehide'));
    return n;
  });

  expect(calls, 'nothing released the lock on pagehide — the tab-close path is not wired').toBe(1);
});

test('the SELF-BOOT runtime wires pagehide too — the second production consumer (#164 review)', async ({ page }) => {
  // `createDesktopInput` has two production call sites: main.ts (the app
  // shell) and boot/selfBootCore.ts (a world HTML that includes one boot
  // line and opens directly). Both must be wired: a self-booting page
  // ("paste a URL, walk around, close it") leaks the lock if only the shell
  // is, and a test that drives only the shell cannot see it.
  await page.goto('/fixtures/self-boot-inline.html');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });

  const calls = await page.evaluate(() => {
    const canvas = document.getElementById('renderCanvas');
    let n = 0;
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => canvas });
    document.exitPointerLock = () => {
      n += 1;
    };
    window.dispatchEvent(new Event('pagehide'));
    return n;
  });

  expect(calls, 'the self-boot runtime does not release the lock on pagehide').toBe(1);
});

test('pagehide does NOT release a lock that is not ours', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });

  const calls = await page.evaluate(() => {
    const other = document.createElement('div');
    let n = 0;
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => other });
    document.exitPointerLock = () => {
      n += 1;
    };
    window.dispatchEvent(new Event('pagehide'));
    return n;
  });

  expect(calls).toBe(0);
});
