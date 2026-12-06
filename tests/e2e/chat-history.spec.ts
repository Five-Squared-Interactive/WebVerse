// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — chat history. A line that has faded from the panel comes back
// when the chat line opens: the panel is then the room's recent history.
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function rendezvousUp(): boolean {
  try {
    const info = JSON.parse(readFileSync(join(process.cwd(), 'dist', 'fixtures', 'rendezvous-host.json'), 'utf-8')) as {
      url: string | null;
    };
    return info.url !== null;
  } catch {
    return false;
  }
}

const lines = (page: import('@playwright/test').Page) =>
  page.evaluate(() => [...document.querySelectorAll('[data-webverse-messages-line]')].map((n) => n.textContent ?? ''));

test.describe('#424 — chat history', () => {
  test.skip(!rendezvousUp(), 'rendezvous not started in globalSetup');
  test.setTimeout(90_000);

  test('a faded line reappears when the chat line opens (#424 test 4)', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('webverse.visitorName', 'Hana'));
    await page.goto('/fixtures/published/w/history.html?log=info');
    await page.waitForFunction(() => window.__webverse?.worldState?.sync?.attached === true, undefined, { timeout: 40_000 });
    // Lines fade after a second here, so the test does not wait 15.
    await page.evaluate(() => window.__webverse!.applySettings({ messages: { fadeMs: 1000 } }));
    const canvas = page.locator('canvas').first();
    await canvas.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.type('remember me');
    await page.keyboard.press('Enter');
    await expect.poll(async () => await lines(page), { timeout: 20_000 }).toContain('Hana: remember me');
    await expect.poll(async () => await lines(page), { timeout: 20_000 }).not.toContain('Hana: remember me');
    await canvas.focus();
    await page.keyboard.press('Enter');
    await expect.poll(async () => await lines(page), { timeout: 5_000 }).toContain('Hana: remember me');
  });
});
