#!/usr/bin/env node
// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The REAL pointer-lock check, in a HEADED Chromium.
//
// A headless browser will not grant a pointer lock without a trusted gesture,
// so the e2e (tests/e2e/pointer-lock-release.spec.ts) can only prove the
// wiring with a faked `pointerLockElement`. This probe is the other half: a
// real click on the built app's canvas takes a real lock, `pagehide` (the
// event a tab close fires) is dispatched, and the browser's own
// `document.pointerLockElement` is read back. It needs a display, so it is a
// tool and not a CI test; run it before touching the lock/unlock path.
//
//   pnpm --filter @fivesqd/webverse build
//   node tooling/static-server.mjs --port 4173 &
//   node tooling/probe-pointer-lock.mjs            # exit 0 = released
//
// Exit codes: 0 released; 2 the browser never granted a lock (inconclusive —
// no display, or the click did not land on the canvas); 1 the lock was held
// after pagehide (the bug this probe guards against).
import { chromium } from '@playwright/test';

const url = process.env.WEBVERSE_URL ?? 'http://127.0.0.1:4173/';
const browser = await chromium.launch({ headless: false });
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 500 } });
  await page.goto(url);
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });

  const state = () =>
    page.evaluate(() => {
      const el = document.pointerLockElement;
      return {
        lockedOnCanvas: el === document.getElementById('renderCanvas'),
        lockElement: el ? el.id || el.tagName : null,
      };
    });

  const before = await state();
  console.log('before click:  ', JSON.stringify(before));
  await page.mouse.click(400, 250); // a trusted gesture on the canvas
  await page.waitForTimeout(800);
  const afterClick = await state();
  console.log('after click:   ', JSON.stringify(afterClick));
  if (!afterClick.lockedOnCanvas) {
    console.log('INCONCLUSIVE: the browser did not grant a real pointer lock (no display, or the click missed the canvas).');
    process.exitCode = 2;
  } else {
    // The tab-close path, without closing the tab so the state is still readable.
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await page.waitForTimeout(300);
    const afterHide = await state();
    const released = afterHide.lockElement === null;
    console.log('after pagehide:', JSON.stringify(afterHide), released ? '<- RELEASED' : '<- STILL HELD (the lock leaks past pagehide)');
    process.exitCode = released ? 0 : 1;
  }
} finally {
  await browser.close();
}
