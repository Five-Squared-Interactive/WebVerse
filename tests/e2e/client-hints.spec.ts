// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — a world's client hints reach a published world, and a phone
// can fly (specs/veml/profiles/client-hints.md).
//
//   1. hints: the world hides labels, turns chat off, asks for
//      only the jump button and no menu. A phone and a desktop meet there: no
//      name over the other's head, no chat button or chat line, no Fly or
//      Chat button, no menu button.
//   2. flight on a phone: a world allowing fly; the phone taps
//      Fly, holds Up and rises, holds Down and sinks. And a second tap on Chat
//      closes the line, in the people world.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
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

const POLL = { intervals: [200], timeout: 40_000 };
const PHONE = { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } };

async function visit(ctx: BrowserContext, page: string): Promise<Page> {
  const p = await ctx.newPage();
  await p.goto(`/fixtures/published/w/${page}.html?log=info`);
  await p.waitForFunction(() => window.__webverse?.worldState?.sync?.attached === true, undefined, { timeout: 40_000 });
  return p;
}

const labelMeshes = (page: Page): Promise<string[]> =>
  page.evaluate(() => window.__webverse!.activeMeshInfo().map((m) => m.name).filter((n) => n.startsWith('label:')));
const mirrors = (page: Page): Promise<number> =>
  page.evaluate(() => (window.__webverse?.worldState?.entities ?? []).filter((e) => e.id.startsWith('worldsync:member:') && e.status === 'loaded').length);
const feetY = (page: Page): Promise<number> => page.evaluate(() => window.__webverse!.feetPosition.y);

test.describe('#425 — client hints and flight on a phone', () => {
  test.skip(!rendezvousUp(), 'rendezvous not started in globalSetup');
  test.setTimeout(120_000);

  test("the world's hints: no labels, no chat, jump only, no menu", async ({ browser }) => {
    const desk = await browser.newContext();
    const phone = await browser.newContext(PHONE);
    try {
      const a = await visit(desk, 'hints');
      const p = await visit(phone, 'hints');
      await expect.poll(async () => await mirrors(a), POLL).toBe(1);
      // The other person is drawn, and nobody is labelled.
      expect(await labelMeshes(a)).toEqual([]);
      // No chat line on the desktop: the chat key opens nothing.
      await a.locator('canvas').first().focus();
      await a.keyboard.press('Enter');
      await expect(a.locator('[data-webverse-messages-input]')).toBeHidden();
      // The phone: jump, and nothing the world turned off.
      await expect(p.locator('[data-webverse-touch-button="jump"]')).toBeVisible();
      await expect(p.locator('[data-webverse-touch-button="chat"]')).toHaveCount(0);
      await expect(p.locator('[data-webverse-touch-button="fly"]')).toBeHidden();
      await expect(a.locator('[data-webverse-menu-button]')).toHaveCount(0);
      await expect(p.locator('[data-webverse-menu-button]')).toHaveCount(0);
    } finally {
      await desk.close();
      await phone.close();
    }
  });

  test('a phone flies: Fly, then Up rises and Down sinks; Chat taps open and close', async ({ browser }) => {
    const phone = await browser.newContext(PHONE);
    try {
      const p = await visit(phone, 'fly');
      const fly = p.locator('[data-webverse-touch-button="fly"]');
      await expect(fly).toBeVisible();
      await fly.tap();
      const up = p.locator('[data-webverse-touch-button="jump"]');
      await expect(up).toHaveAttribute('aria-label', 'Up');
      const down = p.locator('[data-webverse-touch-button="down"]');
      await expect(down).toBeVisible();
      const start = await feetY(p);
      const box = (await up.boundingBox())!;
      await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await p.mouse.down();
      await expect.poll(async () => (await feetY(p)) - start, POLL).toBeGreaterThan(1);
      await p.mouse.up();
      const high = await feetY(p);
      const dbox = (await down.boundingBox())!;
      await p.mouse.move(dbox.x + dbox.width / 2, dbox.y + dbox.height / 2);
      await p.mouse.down();
      await expect.poll(async () => high - (await feetY(p)), POLL).toBeGreaterThan(0.5);
      await p.mouse.up();

      const chat = p.locator('[data-webverse-touch-button="chat"]');
      await chat.tap();
      await expect(p.locator('[data-webverse-messages-input]')).toBeVisible();
      await chat.tap();
      await expect(p.locator('[data-webverse-messages-input]')).toBeHidden();
    } finally {
      await phone.close();
    }
  });
});
