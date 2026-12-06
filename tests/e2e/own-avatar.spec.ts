// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — A PERSON WEARS THEIR OWN AVATAR, AND THE OTHERS SEE IT.
//
// Browser A opens a self-boot page whose host says what the visitor wears
// (`visitor-avatar` on <veml-world>); browser B opens the same room in the
// viewer. The avatar's address is https, as the roster requires, and B's
// browser is answered for it by Playwright (the file is the shell's own
// default avatar, served under another name), so no network is used.
//
//   1. B draws A from A's own avatar, loaded;
//   2. a page whose avatar cannot be fetched: B still draws that person,
//      in the fallback, loaded.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface HostInfo {
  url: string | null;
}
const host = ((): HostInfo => {
  try {
    return JSON.parse(readFileSync(join(process.cwd(), 'dist', 'fixtures', 'worldsync-host.json'), 'utf-8')) as HostInfo;
  } catch {
    return { url: null };
  }
})();

const MINE = 'https://avatars.e2e.test/mine.glb';
const GLB = readFileSync(join(process.cwd(), 'dist', 'avatars', 'default.glb'));
const WARM_POLL = { intervals: [100], timeout: 25_000 };

type SyncState = NonNullable<Window['__webverse']>['worldState']['sync'];
const sync = (page: Page): Promise<SyncState> => page.evaluate(() => window.__webverse?.worldState?.sync ?? null);
const avatarOf = (page: Page, id: string) =>
  page.evaluate(
    (mirror) => (window.__webverse?.worldState?.entities ?? []).find((e) => e.id === mirror) ?? null,
    id,
  ).then((e) => (e ? { status: e.status, assetUrl: e.assetUrl } : null));

async function viewer(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  await page.evaluate((u) => window.__webverse!.loadWorld(u), '/fixtures/worldsync-world.veml');
  await expect.poll(async () => (await sync(page))?.attached, WARM_POLL).toBe(true);
}

async function wearer(page: Page, fixture: string): Promise<number> {
  await page.goto(fixture);
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  await expect.poll(async () => (await sync(page))?.attached, WARM_POLL).toBe(true);
  return (await sync(page))!.member!;
}

test.describe('#635 — people in their own avatars', () => {
  test.skip(!host.url, 'worldsync instance host not started in globalSetup');
  test.describe.configure({ mode: 'serial' });

  test('the others draw a person in the avatar the page says they wear, and fall back when it will not load', async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const ctxC = await browser.newContext();
    // B's browser is the one that fetches A's avatar: answer it, and refuse the missing one.
    await ctxB.route('https://avatars.e2e.test/**', (route) =>
      route.request().url() === MINE
        ? route.fulfill({ status: 200, contentType: 'model/gltf-binary', body: GLB, headers: { 'access-control-allow-origin': '*' } })
        : route.fulfill({ status: 404, body: 'gone' }),
    );
    const [a, b, c] = [await ctxA.newPage(), await ctxB.newPage(), await ctxC.newPage()];
    try {
      const memberA = await wearer(a, '/fixtures/self-boot-own-avatar.html');
      await viewer(b);

      // 1. B draws A in A's own avatar, loaded.
      await expect.poll(async () => await avatarOf(b, `worldsync:member:${memberA}`), WARM_POLL).toEqual({ status: 'loaded', assetUrl: MINE });

      // 2. C's avatar cannot be fetched: B still draws C, in the fallback, loaded.
      const memberC = await wearer(c, '/fixtures/self-boot-own-avatar-missing.html');
      await expect
        .poll(async () => await avatarOf(b, `worldsync:member:${memberC}`), WARM_POLL)
        .toMatchObject({ status: 'loaded', assetUrl: expect.stringContaining('/avatars/default.glb') });
    } finally {
      await Promise.all([ctxA.close(), ctxB.close(), ctxC.close()]);
    }
  });
});
