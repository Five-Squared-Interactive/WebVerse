// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — the people in a published world: names over avatars, chat, and
// failover when the room's holder leaves.
//
// The published layout: /fixtures/published/w/people.html loads the viewer
// from the site root, as a published world does, and names a rendezvous.
//
//   1. names: a visitor with no chosen name is "Anonymous <Animal>" to the
//      others (the mirror's label), not "member N"
//   2. chat: Enter opens the line on the canvas; a line typed on B reaches A
//      as "<B's name>: <text>", and A said "<B's name> joined"
//   3. failover: A's TAB closes (no unload, no bye); B holds the room within
//      30 s, and a new page C joins B and they draw each other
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
type SyncState = NonNullable<Window['__webverse']>['worldState']['sync'];

async function visit(ctx: BrowserContext, lines: string[], name?: string): Promise<Page> {
  const page = await ctx.newPage();
  if (name !== undefined) await page.addInitScript((n) => window.localStorage.setItem('webverse.visitorName', n), name);
  page.on('console', (m) => lines.push(m.text()));
  await page.goto('/fixtures/published/w/people.html?log=info');
  await page.waitForFunction(() => window.__webverse?.worldState?.sync?.attached === true, undefined, { timeout: 40_000 });
  return page;
}

const sync = (page: Page): Promise<SyncState> => page.evaluate(() => window.__webverse?.worldState?.sync ?? null);
const mirrorTags = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    (window.__webverse?.worldState?.entities ?? []).filter((e) => e.id.startsWith('worldsync:member:')).map((e) => e.tag ?? ''),
  );
const messageLines = (page: Page): Promise<string[]> =>
  page.evaluate(() => [...document.querySelectorAll('[data-webverse-messages-line]')].map((n) => n.textContent ?? ''));

test.describe('#418 — people in a published world', () => {
  test.skip(!rendezvousUp(), 'rendezvous not started in globalSetup');
  test.describe.configure({ mode: 'serial' });
  // Three people's page loads plus a failover of up to 30 s (asserted on its
  // own below) do not fit the default 60 s under the full suite's load, while
  // alone the test takes about 27 s. The budget is for the whole scene, not
  // the failover.
  test.setTimeout(120_000);

  test('names, chat, and failover when the host tab closes', async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const ctxC = await browser.newContext();
    const linesA: string[] = [];
    const linesB: string[] = [];
    const linesC: string[] = [];
    try {
      // A has no chosen name; B chose one.
      const a = await visit(ctxA, linesA);
      const b = await visit(ctxB, linesB, 'Bea');
      const aName = await a.evaluate(() => window.localStorage.getItem('webverse.visitorName'));
      expect(aName).toMatch(/^Anonymous [A-Z][a-z]+$/);

      // 1. B sees A by A's random name; A sees B as Bea.
      await expect.poll(async () => await mirrorTags(b), POLL).toContain(aName);
      await expect.poll(async () => await mirrorTags(a), POLL).toContain('Bea');

      // 2. Chat, typed on B's canvas, read on A.
      await expect.poll(async () => await messageLines(a), POLL).toContain('Bea joined');
      await b.locator('canvas').first().focus();
      await b.keyboard.press('Enter');
      await b.keyboard.type('hello from Bea');
      await b.keyboard.press('Enter');
      await expect.poll(async () => await messageLines(a), POLL).toContain('Bea: hello from Bea');

      // 3. A's tab closes. B takes the room; C joins B.
      await ctxA.close();
      await expect
        .poll(async () => linesB.some((l) => l.includes('this tab holds the room')), { intervals: [500], timeout: 30_000 })
        .toBe(true);
      await expect.poll(async () => (await sync(b))?.attached, POLL).toBe(true);
      const c = await visit(ctxC, linesC, 'Cal');
      expect(linesC.some((l) => l.includes('connected directly to the room'))).toBe(true);
      await expect.poll(async () => await mirrorTags(c), POLL).toContain('Bea');
      await expect.poll(async () => await mirrorTags(b), POLL).toContain('Cal');
    } finally {
      await ctxB.close();
      await ctxC.close();
    }
  });

  // A PHONE visitor (touch, no keyboard) chats by
  // the chat button; a desktop visitor moves chat with the menu, and the
  // choice holds over a reload.
  test('a phone chats by button; the menu moves chat and keeps it (#422 test 6)', async ({ browser }) => {
    const ctxA = await browser.newContext();
    const phone = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
    const linesA: string[] = [];
    const linesP: string[] = [];
    try {
      const a = await visit(ctxA, linesA, 'Ada');
      const p = await visit(phone, linesP, 'Pip');
      await expect.poll(async () => await mirrorTags(a), POLL).toContain('Pip');

      // The phone has the jump and chat buttons beside its sticks.
      await expect(p.locator('[data-webverse-touch-button="jump"]')).toBeVisible();
      const chat = p.locator('[data-webverse-touch-button="chat"]');
      await expect(chat).toBeVisible();
      await chat.tap();
      const line = p.locator('[data-webverse-messages-input]');
      await expect(line).toBeVisible();
      await line.fill('hello from a phone');
      await line.press('Enter');
      await expect.poll(async () => await messageLines(a), POLL).toContain('Pip: hello from a phone');

      // The desktop visitor opens the menu and moves chat to the top right.
      const corner = (page: Page) =>
        page.evaluate(() => document.querySelector('#webverse-messages')?.getAttribute('data-webverse-messages-corner') ?? null);
      expect(await corner(a)).toBe('bottom-left');
      await a.locator('[data-webverse-menu-button]').click();
      await expect(a.locator('[data-webverse-menu]')).toBeVisible();
      await a.locator('[data-webverse-menu-field="corner"]').selectOption('top-right');
      expect(await corner(a)).toBe('top-right');
      await a.keyboard.press('Escape');
      await expect(a.locator('[data-webverse-menu]')).toBeHidden();
      await a.reload();
      await a.waitForFunction(() => window.__webverse?.worldState?.sync?.attached === true, undefined, { timeout: 40_000 });
      expect(await corner(a)).toBe('top-right');
    } finally {
      await ctxA.close();
      await phone.close();
    }
  });
});
