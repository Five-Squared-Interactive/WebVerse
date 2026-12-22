// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — A PERSON WEARS THEIR OWN AVATAR, AND THE OTHERS SEE IT.
//
// Browser A opens a self-boot page whose host says what the visitor wears
// (`visitor-avatar` on <veml-world>); browser B opens the same room. The
// avatar's address is https, as the roster requires, and B's browser is
// answered for it by Playwright (the file is the shell's own default avatar,
// served under another name), so no network is used.
//
// Which avatars B takes depends on where B's world is. A world on this
// machine or the visitor's network takes another visitor's avatar only from
// its own origin, since anything else would let a peer aim the frame's grant;
// this harness serves worlds over plain http, and rooms keep only https
// avatars, so there B draws everyone in the fallback. A world on a public
// address takes any avatar that is not on the visitor's machine or network.
//
//   1. B in a public world draws A from A's own avatar, loaded; a page whose
//      avatar cannot be fetched is still drawn, in the fallback, loaded;
//   2. B in a world on this machine never asks for A's avatar (public) nor
//      D's (on this machine, at another origin), and draws both in the
//      fallback, loaded, and still in it once a size check would be done.
import { expect, test, type Page, type Route } from '@playwright/test';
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
/** An avatar on this machine, the address space of a world on 127.0.0.1, at another origin than the world. */
const NEAR = 'https://avatars.localhost/mine.glb';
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

/** B in the room world at a public address: a self-boot page that names it, its address answered from the fixture. */
async function publicViewer(page: Page): Promise<void> {
  await page.goto('/fixtures/self-boot-public-room.html');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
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

  test('in a public world, the others draw a person in the avatar the page says they wear, and fall back when it will not load', async ({ browser, baseURL }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const ctxC = await browser.newContext();
    // B's browser is the one that fetches A's avatar: answer it, and refuse the missing one.
    await ctxB.route('https://avatars.e2e.test/**', (route) =>
      route.request().url() === MINE
        ? route.fulfill({ status: 200, contentType: 'model/gltf-binary', body: GLB, headers: { 'access-control-allow-origin': '*' } })
        : route.fulfill({ status: 404, body: 'gone' }),
    );
    // B's world: the room, at a public address.
    await ctxB.route('https://worlds.e2e.test/**', async (route) => {
      const res = await fetch(`${baseURL}${new URL(route.request().url()).pathname}`);
      await route.fulfill({ status: res.status, contentType: 'application/xml', body: await res.text(), headers: { 'access-control-allow-origin': '*' } });
    });
    const [a, b, c] = [await ctxA.newPage(), await ctxB.newPage(), await ctxC.newPage()];
    try {
      const memberA = await wearer(a, '/fixtures/self-boot-own-avatar.html');
      await publicViewer(b);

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

  test('in a world on this machine, another visitor\'s avatar from anywhere else is never asked for: they are drawn in the fallback', async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const ctxD = await browser.newContext();
    // Both avatars would load if asked for: the public one, and one on this machine at another origin than the
    // world, which the same address space alone would let through.
    const asked: string[] = [];
    const answer = (route: Route) => {
      asked.push(route.request().url());
      return route.fulfill({ status: 200, contentType: 'model/gltf-binary', body: GLB, headers: { 'access-control-allow-origin': '*' } });
    };
    await ctxB.route('https://avatars.e2e.test/**', answer);
    await ctxB.route('https://avatars.localhost/**', answer);
    const [a, b, d] = [await ctxA.newPage(), await ctxB.newPage(), await ctxD.newPage()];
    try {
      const memberA = await wearer(a, '/fixtures/self-boot-own-avatar.html');
      const memberD = await wearer(d, '/fixtures/self-boot-own-avatar-near.html');
      await viewer(b);
      const fallback = { status: 'loaded', assetUrl: expect.stringContaining('/avatars/default.glb') };
      for (const member of [memberA, memberD]) {
        await expect.poll(async () => await avatarOf(b, `worldsync:member:${member}`), WARM_POLL).toMatchObject(fallback);
      }
      // The fallback is also what shows while a size check is under way: give one time to finish, and look again.
      await b.waitForTimeout(3_000);
      for (const member of [memberA, memberD]) expect(await avatarOf(b, `worldsync:member:${member}`)).toMatchObject(fallback);
      expect(asked).toEqual([]);
      expect([MINE, NEAR].some((u) => asked.includes(u))).toBe(false);
    } finally {
      await Promise.all([ctxA.close(), ctxB.close(), ctxD.close()]);
    }
  });
});
