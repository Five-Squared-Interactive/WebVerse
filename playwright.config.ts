// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

import { defineConfig } from '@playwright/test';

/**
 * e2e tier: real browser against the BUILT `dist/` served by a dumb
 * static file server (no SPA fallback) — the deploy story is what's under
 * test, not the dev server. Run `npm run build` first (CI does).
 */
export default defineConfig({
  testDir: 'tests/e2e',
  // Stage tests/fixtures/*.veml into dist/fixtures/ for the live
  // world-load smoke (same-origin fetch over the static server).
  globalSetup: './tests/e2e/globalSetup.ts',
  timeout: 60_000,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // One line a test, with how long it took, in the order they finished: on CI the default prints a dot each, and a
  // test that was slow beside another could not be traced to what ran with it.
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    // Expose window.gc() so the memory-churn spec (tests/e2e/
    // memory-churn.spec.ts) can force a deterministic collection between churn
    // cycles and assert a real heap plateau. The spec fails loudly if
    // window.gc is absent — a missing flag must never degrade to a silent
    // no-op GC that green-stamps a leak.
    //
    // --enable-precise-memory-info is REQUIRED for the plateau to have teeth:
    // without it Chromium quantizes/throttles performance.memory.usedJSHeapSize
    // to a coarse, cached constant that does NOT move even for a deliberate
    // ~100 MB retained leak — the heap assertion would then be a fake guard
    // that can never redden. This flag makes the heap read live + precise; the
    // spec's proof-of-teeth test proves the plateau predicate DOES fail on a
    // gross leak, so the guard is known to be able to fail.
    launchOptions: {
      args: [
        '--js-flags=--expose-gc',
        '--enable-precise-memory-info',
        // The two-client test (networking-two-client.spec.ts)
        // opens TWO browser contexts, so at most one page is ever foreground; the
        // other is a backgrounded/occluded renderer. WebVerse drives ALL script
        // timers (Time.SetTimeout/SetInterval), the per-entity Enable*Broadcast
        // tick, and the peer-pos poll from engine.runRenderLoop (requestAnimation
        // Frame) — which Chromium THROTTLES to ~1 fps (and de-prioritizes the main
        // thread) for a background page. That freezes the non-foreground client's
        // move/broadcast/poll and makes the cross-client assertions (A moves ->
        // B tracks x=42; the message round-trip; the mirror appearing promptly)
        // FLAKY. In production two real users each have a FOREGROUND browser on
        // separate machines — neither is throttled — so this throttling is purely
        // a two-contexts-in-ONE-Playwright-browser artifact. These flags keep the
        // backgrounded context ticking, making CI faithful to the real two-client
        // deployment; they change NO assertion and no product behavior.
        '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
      ],
    },
  },
  webServer: {
    command: 'node tooling/static-server.mjs --port 4173',
    url: 'http://127.0.0.1:4173/index.html',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
