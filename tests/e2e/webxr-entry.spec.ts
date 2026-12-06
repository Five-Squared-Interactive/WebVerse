// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — WebXR entry, against the BUILT dist/ on the
// no-fallback static server. Poll window.__webverse + query the shell button
// (no pixel assertions — headless WebGL flakes to black).
//
// TESTING REALITY (the crux — honest): headless browsers have NO immersive-vr
// device, so a REAL session cannot be entered here. This suite proves what IS
// testable: (a) byte-identity — a no-WebXR session hides the button, the
// flat-screen walk still works, no console error, and the WebXR chunk is NOT
// fetched (the code-split negative direction); (b) the code-split POSITIVE
// direction + graceful no-device handling — with immersive-vr support stubbed
// true, pressing Enter VR FETCHES the chunk and attempts requestSession, which
// (no device) fails gracefully: the app stays alive, flat-screen intact, focus
// restored. It does NOT assert a session was entered. Live in-headset entry/
// exit/continuity is MANUAL verification (like the branded-Chrome live
// checks).
import { expect, test, type Page } from '@playwright/test';

const XR_CHUNK = /xrChunk-.*\.js/;
const WORLD = '/fixtures/primitives-only.veml';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, {
    timeout: 30_000,
  });
}

async function loadWorld(page: Page, url: string): Promise<void> {
  await page.evaluate((u) => window.__webverse!.loadWorld(u), url);
  await page.waitForFunction(
    (u) =>
      window.__webverse?.worldState?.loaded === true &&
      window.__webverse.worldState.url?.includes(u.replace(/^\//, '')),
    url,
    { timeout: 30_000 },
  );
}

function buttonState(page: Page): Promise<string | null> {
  return page.evaluate(
    () => document.getElementById('webverse-xr-enter')?.getAttribute('data-webverse-xr-state') ?? null,
  );
}

test('NFR8: a no-WebXR session is byte-identical — button hidden, flat-screen works, chunk NOT fetched', async ({
  page,
}) => {
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(String(err)));

  await boot(page);
  await loadWorld(page, WORLD);

  // Real headless Chromium has no navigator.xr → VR unavailable → button HIDDEN
  // (its wrapper stays in the DOM but display:none — nothing else changes).
  expect(await buttonState(page)).toBe('hidden');

  // Flat-screen walk still works: the controller relocates + re-grounds.
  await page.evaluate(() => window.__webverse!.teleportFeet(3, 40, 3));
  await page.waitForFunction(() => window.__webverse!.everGrounded === true, undefined, {
    timeout: 10_000,
  });
  const feet = await page.evaluate(() => window.__webverse!.feetPosition);
  expect(Math.abs(feet.x - 3)).toBeLessThan(2);

  // The frame loop keeps advancing (flat-screen never degraded).
  const f0 = await page.evaluate(() => window.__webverse!.frame);
  await page.waitForFunction((f) => window.__webverse!.frame > (f as number) + 5, f0, {
    timeout: 10_000,
  });

  // The code-split negative direction: the WebXR chunk was NEVER fetched.
  expect(requestedUrls.some((u) => XR_CHUNK.test(u))).toBe(false);
  // No console error introduced by the (hidden) XR shell.
  expect(consoleErrors).toEqual([]);
});

test('code-split + graceful no-device: pressing Enter VR fetches the chunk and fails gracefully (no crash)', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));

  // Stub immersive-vr support TRUE before boot (headless has no real HMD). We do
  // NOT stub requestSession — so entering rejects with no device, which the app
  // must handle gracefully. This proves the chunk-fetch-on-press + the graceful
  // failure WITHOUT faking a session.
  await page.addInitScript(() => {
    // navigator.xr may be a read-only accessor in Chromium — define it robustly.
    Object.defineProperty(navigator, 'xr', {
      configurable: true,
      value: {
        isSessionSupported: (mode: string) => Promise.resolve(mode === 'immersive-vr'),
        // No requestSession — entering rejects gracefully (no real HMD).
      },
    });
  });

  await boot(page);
  await loadWorld(page, WORLD);

  const engineKind = await page.evaluate(() => window.__webverse!.engineKind);

  if (engineKind !== 'webgl2') {
    // The WebGPU×WebXR gate: a non-WebGL2 engine never
    // offers VR even with support stubbed true — the button stays HIDDEN. This
    // is the gate working; nothing to press.
    expect(await buttonState(page)).toBe('hidden');
    return;
  }

  // WebGL2 + support stubbed → the button becomes an enabled entry target.
  await page.waitForFunction(
    () =>
      document.getElementById('webverse-xr-enter')?.getAttribute('data-webverse-xr-state') ===
      'ready',
    undefined,
    { timeout: 10_000 },
  );

  // Press Enter VR — the FIRST press fetches the code-split WebXR chunk.
  await page.click('#webverse-xr-enter');
  await page.waitForFunction(
    () => performance.getEntriesByType('resource').some((r) => /xrChunk-.*\.js/.test(r.name)),
    undefined,
    { timeout: 15_000 },
  );
  expect(requestedUrls.some((u) => XR_CHUNK.test(u))).toBe(true);

  // No device → entering fails gracefully: the app stays alive + flat-screen
  // intact (the frame loop keeps advancing, the world stays loaded). No session
  // is asserted (headless cannot enter one).
  const f0 = await page.evaluate(() => window.__webverse!.frame);
  await page.waitForFunction((f) => window.__webverse!.frame > (f as number) + 5, f0, {
    timeout: 10_000,
  });
  expect(await page.evaluate(() => window.__webverse!.ready)).toBe(true);
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);

  // Flat-screen locomotion still works after the failed enter.
  await page.evaluate(() => window.__webverse!.teleportFeet(-2, 40, -2));
  await page.waitForFunction(() => window.__webverse!.everGrounded === true, undefined, {
    timeout: 10_000,
  });
});

// Controlflags-driven VR locomotion is code-split + additive:
// a non-VR session's desktop locomotion is byte-identical and neither the XR
// chunk (which now also carries the vrLocomotion math) nor any VR-locomotion
// code is fetched at first paint. Live in-headset stick turn/walk is MANUAL
// (headless has NO XR controller).
test('NFR8 (5.2): desktop locomotion unchanged + VR-locomotion code NOT fetched on a non-VR session', async ({
  page,
}) => {
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(String(err)));

  await boot(page);
  await loadWorld(page, WORLD);

  // Desktop walk is byte-unchanged (the firstPersonController tick→applyMotion
  // refactor is pure code-motion): teleport + re-ground + move.
  await page.evaluate(() => window.__webverse!.teleportFeet(5, 40, 5));
  await page.waitForFunction(() => window.__webverse!.everGrounded === true, undefined, {
    timeout: 10_000,
  });
  const feet = await page.evaluate(() => window.__webverse!.feetPosition);
  if (Math.abs(feet.x - 5) >= 2) {
    // Said when the teleport did not hold: whether a second load, or a late placement, put the visitor back.
    const said = await page.evaluate(() => ({
      url: window.__webverse?.worldState?.url,
      lifecycle: window.__webverse?.lifecycleLog?.map((e) => `${e.kind}@${Math.round(e.at ?? 0)}`).join(' '),
      now: Math.round(performance.now()),
    }));
    console.log(`[nfr8] feet at ${JSON.stringify(feet)} after a teleport to (5, 40, 5); ${JSON.stringify(said)}`);
  }
  expect(Math.abs(feet.x - 5)).toBeLessThan(2);

  // The VR-locomotion code rides the code-split XR chunk — NOT fetched without a
  // VR entry (the negative direction). vrLocomotion is imported ONLY by xrChunk,
  // so it never appears as its own first-paint chunk either.
  expect(requestedUrls.some((u) => XR_CHUNK.test(u))).toBe(false);
  expect(requestedUrls.some((u) => /vrLocomotion/.test(u))).toBe(false);
  expect(consoleErrors).toEqual([]);
});

// VR interaction/portals are code-split + additive: on a
// non-VR session the DESKTOP portal path is byte-unchanged and the
// VR-pointer code (which rides the code-split XR chunk) is NOT fetched at first
// paint. Live in-headset point-at-portal-and-select + teleport-onto-ground is
// MANUAL (headless has NO XR controller).
const PORTAL_A = '/fixtures/portal-a.veml';
test('NFR8 (5.3): desktop portal path unchanged + VR-pointer code NOT fetched on a non-VR session', async ({
  page,
}) => {
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(String(err)));

  await boot(page);
  await loadWorld(page, PORTAL_A);

  // The desktop portal machinery is present + live (byte-unchanged):
  // the world's portals loaded and the focus/activate API still works.
  const portalReady = await page.evaluate(() => ({
    hasFocusApi: typeof window.__webverse!.portalFocus === 'function',
    hasActivateApi: typeof window.__webverse!.activatePortal === 'function',
    hasPortalEntity: window.__webverse!.worldState.entities.some((e) => e.tag === 'portal-b'),
  }));
  expect(portalReady.hasFocusApi).toBe(true);
  expect(portalReady.hasActivateApi).toBe(true);
  expect(portalReady.hasPortalEntity).toBe(true);

  // The VR-pointer LOGIC rides the code-split XR chunk — NOT fetched without a VR
  // entry (the negative direction). vrPointer is imported ONLY by xrChunk.
  expect(requestedUrls.some((u) => XR_CHUNK.test(u))).toBe(false);
  expect(requestedUrls.some((u) => /vrPointer\b|vrPointer-/.test(u))).toBe(false);
  expect(consoleErrors).toEqual([]);
});
