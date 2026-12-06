// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Messages: the SHELL channel, driven through main.ts's real wiring.
 *
 * The unit suites prove the mappers (shellMessageForLifecycle,
 * capabilityMessages) in isolation; they do not drive a real lifecycle event
 * through main.ts's own
 * `if (shellMsg) messageStream.post('shell', …)` glue. This does: boot the real
 * page, load a real fixture, and read the panel's shell lines from the DOM.
 * Deleting either post in main.ts fails this spec.
 */
import { expect, test, type Page } from '@playwright/test';

const SHELL_LINE = '[data-webverse-messages-line="shell"]';

async function bootReady(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, {
    timeout: 30_000,
  });
}

test('the shell channel says "entered <title>" and one line per capability gap, through main.ts', async ({
  page,
}) => {
  await bootReady(page);
  await page.evaluate(() => {
    void window.__webverse!.loadWorld('/fixtures/capability-degradation.veml');
  });
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, {
    timeout: 30_000,
  });

  const shellLines = page.locator(SHELL_LINE);
  // The shell's own notice that the world was entered — via
  // main.ts's onLifecycle glue, not the mapper called directly.
  await expect(shellLines.filter({ hasText: 'entered' })).toHaveCount(1);
  // A capability gap is a shell line — the fixture has
  // terrain×2, and main.ts posts capabilityMessages(report) beside the toast.
  await expect(shellLines.filter({ hasText: 'terrain×2' })).toHaveCount(1);

  // And the people channel is NOT where these landed.
  const peopleLines = page.locator('[data-webverse-messages-line="people"]');
  await expect(peopleLines.filter({ hasText: 'entered' })).toHaveCount(0);
});
