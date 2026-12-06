// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT
// e2e — capabilities and consent (VEML 4.0 §9) against the BUILT dist/ on
// the static server. A world asks for persistent storage and the visitor's
// position, plus one the client cannot provide and one nobody recognises.
// The visitor sees a card naming the world's origin with one row per
// capability the client can gate; nothing works until they allow it; what
// they decide is remembered for the next visit and can be forgotten.
//   /fixtures/consent-world.veml — declares the four; runs consent-game.js,
//                                  which probes storage and position every 0.5 s
import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
}

async function loadWorld(page: Page): Promise<void> {
  await page.evaluate((u) => window.__webverse!.loadWorld(u), '/fixtures/consent-world.veml');
  await page.waitForFunction(
    () => window.__webverse?.worldState?.loaded === true && window.__webverse.worldState.url?.includes('consent-world.veml'),
    undefined,
    { timeout: 30_000 },
  );
}

/** The latest probe line the world's script logged. */
async function latestProbe(page: Page): Promise<string> {
  return page.evaluate(() => {
    const log = window.__webverse!.worldState.scriptReport.testLog;
    for (let i = log.length - 1; i >= 0; i -= 1) if (log[i]!.startsWith('probe ')) return log[i]!;
    return '';
  });
}

async function waitForProbe(page: Page, expected: string): Promise<void> {
  await page.waitForFunction(
    (e) => {
      const log = window.__webverse!.worldState.scriptReport.testLog;
      return log.length > 0 && log[log.length - 1] === e;
    },
    expected,
    { timeout: 15_000 },
  );
}

test('a world is asked for, origin-attributed; nothing works until allowed; the answer is remembered and can be forgotten', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.__webverse!.forgetConsent());
  await loadWorld(page);

  // The card names the origin and offers exactly the two the client can gate.
  const card = page.locator('[data-webverse-consent]');
  await expect(card).toBeVisible();
  await expect(card.locator('[data-webverse-consent-origin]')).toContainText(new URL(page.url()).origin);
  await expect(card.locator('[data-webverse-consent-row]')).toHaveCount(2);
  await expect(card.locator('[data-webverse-consent-row="persistent-storage"]')).toBeVisible();
  await expect(card.locator('[data-webverse-consent-row="position-reporting"]')).toBeVisible();

  // The world is already running — and getting nothing.
  await waitForProbe(page, 'probe storage=null position=null');
  let consent = await page.evaluate(() => window.__webverse!.worldState.consent);
  expect(consent.origin).toBe(new URL(page.url()).origin);
  expect(Object.fromEntries(consent.entries.map((e) => [e.capability, e.decision]))).toEqual({
    'persistent-storage': 'pending',
    'position-reporting': 'pending',
    microphone: 'unsupported',
    bogus: 'unknown',
  });

  // Allow storage, block position: the next probe reflects each.
  await card.locator('[data-webverse-consent-row="persistent-storage"] [data-webverse-consent-allow]').click();
  await card.locator('[data-webverse-consent-row="position-reporting"] [data-webverse-consent-block]').click();
  await expect(card).toHaveCount(0);
  await waitForProbe(page, 'probe storage=ok position=null');
  consent = await page.evaluate(() => window.__webverse!.worldState.consent);
  expect(consent.entries.find((e) => e.capability === 'persistent-storage')?.decision).toBe('granted');
  expect(consent.entries.find((e) => e.capability === 'position-reporting')?.decision).toBe('denied');

  // Remembered: a fresh page asks nothing and storage works at once.
  await boot(page);
  await loadWorld(page);
  await expect(page.locator('[data-webverse-consent]')).toHaveCount(0);
  await waitForProbe(page, 'probe storage=ok position=null');
  expect(await latestProbe(page)).toBe('probe storage=ok position=null');

  // Forgotten: the next visit asks again.
  await page.evaluate(() => window.__webverse!.forgetConsent());
  await boot(page);
  await loadWorld(page);
  await expect(page.locator('[data-webverse-consent]')).toBeVisible();
  await waitForProbe(page, 'probe storage=null position=null');
});
