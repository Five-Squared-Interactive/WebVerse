// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// THE MAKE-OR-BREAK SPIKE. Does IWER's synthetic immersive-vr
// session play cleanly with Babylon 9.15's WebXRExperienceHelper on our WebGL2
// engine path, injected via Playwright addInitScript? This ONE spec proves a real
// synthetic session STARTS (isPresenting → button data-state 'presenting', the
// render loop keeps advancing) and EXITS cleanly — or surfaces the exact blocker.
//
// If this fails, the VR e2e suite is scoped down to what IWER can actually drive;
// a fabricated VR e2e pass is WORSE than an honest blocker.
import { expect, test, type Page } from '@playwright/test';
import { installIwer } from './support/iwer';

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

function xrState(page: Page): Promise<string | null> {
  return page.evaluate(
    () =>
      document.getElementById('webverse-xr-enter')?.getAttribute('data-webverse-xr-state') ?? null,
  );
}

// Click the Enter/Exit-VR button via a direct DOM .click() (bypasses Playwright's
// pointer hit-test): while a synthetic session presents, IWER appends its managed
// output-canvas container OVER the page, which intercepts pointer events (a
// test-harness artifact — no such DOM overlay exists in a real headset). The
// button's onClick still fires correctly.
function clickXrButton(page: Page): Promise<void> {
  return page.evaluate(() => {
    (document.getElementById('webverse-xr-enter') as HTMLButtonElement | null)?.click();
  });
}

test('SPIKE: IWER synthetic immersive-vr session starts + exits against Babylon 9.15 WebXRExperienceHelper', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${String(err)}`));

  // Install the synthetic runtime BEFORE boot.
  await installIwer(page);
  await boot(page);
  await loadWorld(page, WORLD);

  // IWER installed navigator.xr → isSessionSupported('immersive-vr') true. On the
  // WebGL2 engine the button becomes 'ready' (available + world loaded).
  const engineKind = await page.evaluate(() => window.__webverse!.engineKind);
  expect(engineKind, 'headless should boot WebGL2 for the XR gate').toBe('webgl2');

  await page.waitForFunction(
    () =>
      document.getElementById('webverse-xr-enter')?.getAttribute('data-webverse-xr-state') ===
      'ready',
    undefined,
    { timeout: 15_000 },
  );

  // Press Enter VR → load the code-split chunk → WebXRExperienceHelper.CreateAsync
  // → enterXRAsync('immersive-vr','local-floor') against IWER's synthetic session.
  await clickXrButton(page);

  // THE CRUX: assert a real session STARTED — the button flips to 'presenting'
  // only after onEntered fires (post enterXRAsync resolve + controller.enter()).
  await page.waitForFunction(
    () =>
      document.getElementById('webverse-xr-enter')?.getAttribute('data-webverse-xr-state') ===
      'presenting',
    undefined,
    { timeout: 20_000 },
  );
  expect(await xrState(page)).toBe('presenting');

  // The render loop keeps advancing while presenting (the VR tick runs in place of
  // the desktop tick, and frame still climbs).
  const f0 = await page.evaluate(() => window.__webverse!.frame);
  await page.waitForFunction((f) => window.__webverse!.frame > (f as number) + 5, f0, {
    timeout: 10_000,
  });

  // Exit cleanly — press again (label is now "Exit VR") → helper.exitXRAsync().
  await clickXrButton(page);
  await page.waitForFunction(
    () =>
      document.getElementById('webverse-xr-enter')?.getAttribute('data-webverse-xr-state') ===
      'ready',
    undefined,
    { timeout: 20_000 },
  );
  expect(await xrState(page)).toBe('ready');

  // Flat-screen intact after exit.
  expect(await page.evaluate(() => window.__webverse!.ready)).toBe(true);
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);
  const f1 = await page.evaluate(() => window.__webverse!.frame);
  await page.waitForFunction((f) => window.__webverse!.frame > (f as number) + 5, f1, {
    timeout: 10_000,
  });

  // No console error / pageerror introduced by the synthetic session.
  expect(consoleErrors, `console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
});
