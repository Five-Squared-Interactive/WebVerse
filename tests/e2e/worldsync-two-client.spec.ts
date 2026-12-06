// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — TWO PEOPLE OPEN THE SAME LINK AND SEE EACH OTHER.
//
// Two synthetic BROWSER clients (two Playwright contexts) load ONE world that
// declares a worldsync session at an instance host started in globalSetup
// (`@fivesqd/worldsync/hosts/instance` on a real `ws` server, ephemeral port).
// Nothing here is scripted: the world is a plain VEML 4.0 document with a
// floor and one <synchronization-service> line — the shape a Blender export
// produces with `--sync`.
//
//   1. both attach: worldState.sync.attached, the same room, three members
//      (the authority is 0);
//   2. each is DRAWN on the other: B's mirrors include A's member (and vice
//      versa), and the mirror is a real registry entity of type character;
//   3. A teleports; B's peer record for A follows within the 10 Hz cadence;
//   3b. B's socket DROPS; without a reload B is back as the same
//      member, and A sees B's mirror again where B now stands;
//   3c. MESSAGES: A's panel said B joined; B types a line with the
//      chat key and A reads it with B's name; both see who is here;
//   4. A unloads its world; B is told A left and A's mirror is gone, B's
//      session continues.
//
// CI-vs-real: this runs the REAL engine, the REAL instance host and the REAL
// shell over real sockets. The only thing not real is that both browsers are
// one Chromium (see networking-two-client.spec.ts on why both pages are
// polled every tick).
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface HostInfo {
  url: string | null;
}

function readHost(): HostInfo {
  try {
    return JSON.parse(readFileSync(join(process.cwd(), 'dist', 'fixtures', 'worldsync-host.json'), 'utf-8')) as HostInfo;
  } catch {
    return { url: null };
  }
}

const host = readHost();

type SyncState = NonNullable<Window['__webverse']>['worldState']['sync'];

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
}

async function loadRoom(page: Page): Promise<void> {
  await page.evaluate((u) => window.__webverse!.loadWorld(u), '/fixtures/worldsync-world.veml');
  await page.waitForFunction(
    () => window.__webverse?.worldState?.loaded === true && (window.__webverse.worldState.url ?? '').includes('worldsync-world'),
    undefined,
    { timeout: 30_000 },
  );
}

async function sync(page: Page): Promise<SyncState> {
  return page.evaluate(() => window.__webverse?.worldState?.sync ?? null);
}

/** Read BOTH pages every poll, so neither renderer is throttled as a background tab. */
async function both(a: Page, b: Page): Promise<{ a: SyncState; b: SyncState }> {
  const [sa, sb] = await Promise.all([sync(a), sync(b)]);
  return { a: sa, b: sb };
}

async function entities(page: Page): Promise<Array<{ id: string; type: string }>> {
  return page.evaluate(() => (window.__webverse?.worldState?.entities ?? []).map((e) => ({ id: e.id, type: e.type })));
}

async function avatars(page: Page): Promise<Array<{ id: string; status: string; assetUrl?: string }>> {
  return page.evaluate(() =>
    (window.__webverse?.worldState?.entities ?? []).map((e) => ({ id: e.id, status: e.status, assetUrl: e.assetUrl })),
  );
}

const WARM_POLL = { intervals: [100], timeout: 25_000 };

test.describe('#257 story 5 — two people open the same link and see each other', () => {
  test.skip(!host.url, 'worldsync instance host not started in globalSetup');
  test.describe.configure({ mode: 'serial' });

  test('attach, draw each other, follow a move, and let go when one leaves', async ({ browser }) => {
    const ctxA: BrowserContext = await browser.newContext();
    const ctxB: BrowserContext = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    try {
      await boot(pageA);
      await boot(pageB);
      await loadRoom(pageA);
      await loadRoom(pageB);

      // 1. Both attached to the same room; the authority is member 0.
      await expect.poll(async () => (await both(pageA, pageB)).a?.attached, WARM_POLL).toBe(true);
      await expect.poll(async () => (await both(pageA, pageB)).b?.attached, WARM_POLL).toBe(true);
      const a0 = (await sync(pageA))!;
      const b0 = (await sync(pageB))!;
      expect(a0.session).toBe(b0.session);
      expect(a0.member).not.toBeNull();
      expect(b0.member).not.toBeNull();
      expect(a0.member).not.toBe(b0.member);
      await expect.poll(async () => (await both(pageA, pageB)).b?.roster, WARM_POLL).toEqual(expect.arrayContaining([0, a0.member, b0.member]));

      // 2. Each is drawn on the other, as a real registry entity.
      const mirrorOfA = `worldsync:member:${a0.member}`;
      const mirrorOfB = `worldsync:member:${b0.member}`;
      await expect.poll(async () => (await both(pageA, pageB)).b?.mirrors, WARM_POLL).toContain(mirrorOfA);
      await expect.poll(async () => (await both(pageA, pageB)).a?.mirrors, WARM_POLL).toContain(mirrorOfB);
      // The registry entry appears when the avatar's glb has LOADED, a beat
      // after the session lists the mirror — so this is a poll, not a read.
      await expect.poll(async () => await entities(pageB), WARM_POLL).toContainEqual({ id: mirrorOfA, type: 'character' });
      await expect.poll(async () => await entities(pageA), WARM_POLL).toContainEqual({ id: mirrorOfB, type: 'character' });
      // And nobody drew the server.
      expect((await sync(pageB))!.mirrors).not.toContain('worldsync:member:0');
      // The mirror is a PERSON: the default avatar, loaded, not a capsule.
      await expect
        .poll(async () => (await avatars(pageB)).find((e) => e.id === mirrorOfA), WARM_POLL)
        .toMatchObject({ status: 'loaded', assetUrl: expect.stringContaining('/avatars/default.glb') });

      // 3. A moves; B's record of A follows.
      await pageA.evaluate(() => window.__webverse!.teleportFeet(42, 1, -7));
      await expect
        .poll(async () => {
          const s = (await both(pageA, pageB)).b;
          const peer = s?.peers.find((p) => p.member === a0.member);
          return peer ? Math.round(peer.position.x) : null;
        }, WARM_POLL)
        .toBe(42);

      // 3b. B's transport drops. Real: the socket is closed from B's
      // page without a bye, the host sees the close, A sees B leave. Then B
      // heals on the resume token: attached again, the SAME member, and
      // after B moves, A draws B again at the new place.
      expect(await pageB.evaluate(() => window.__webverse!.dropSync())).toBe(true);
      await expect.poll(async () => (await both(pageA, pageB)).a?.mirrors, WARM_POLL).not.toContain(mirrorOfB);
      await expect.poll(async () => (await both(pageA, pageB)).b?.reconnected, WARM_POLL).toBe(1);
      expect((await sync(pageB))!).toMatchObject({ attached: true, member: b0.member, reconnect: null });
      await pageB.evaluate(() => window.__webverse!.teleportFeet(-9, 1, 3));
      await expect
        .poll(async () => {
          const s = (await both(pageA, pageB)).a;
          const peer = s?.peers.find((p) => p.member === b0.member);
          return peer ? Math.round(peer.position.x) : null;
        }, WARM_POLL)
        .toBe(-9);

      // 3c. Messages. The panel is the default page's chrome: A's list
      // carries B's join (B attached after A, or B's re-join in 3b — either
      // is a join of B's name); B opens a line with the bound key, types,
      // sends; A reads it with B's name. Real DOM, real keys, real host.
      // Each page's name is its visitor name: "Anonymous <Animal>",
      // made once and kept in that browser's storage.
      const nameOf = (page: Page): Promise<string | null> => page.evaluate(() => window.localStorage.getItem('webverse.visitorName'));
      const nameOfA = await nameOf(pageA);
      const nameOfB = await nameOf(pageB);
      expect(nameOfA).toMatch(/^Anonymous [A-Z][a-z]+$/);
      expect(nameOfB).toMatch(/^Anonymous [A-Z][a-z]+$/);
      const linesOf = (page: Page): Promise<string[]> =>
        page.evaluate(() => [...document.querySelectorAll('[data-webverse-messages-line]')].map((n) => n.textContent ?? ''));
      await expect.poll(async () => await linesOf(pageA), WARM_POLL).toContainEqual(`${nameOfB} joined`);
      await pageB.click('canvas');
      await pageB.keyboard.press('Enter');
      await pageB.keyboard.type('hello from B');
      await pageB.keyboard.press('Enter');
      await expect.poll(async () => await linesOf(pageA), WARM_POLL).toContainEqual(`${nameOfB}: hello from B`);
      // Both see who is here — by name, the viewer marked.
      const membersOf = (page: Page): Promise<string[]> =>
        page.evaluate(() => [...document.querySelectorAll('[data-webverse-messages-member]')].map((n) => n.textContent ?? ''));
      await expect.poll(async () => await membersOf(pageA), WARM_POLL).toEqual(expect.arrayContaining([nameOfA, nameOfB]));
      expect(await pageA.evaluate(() => document.querySelector('[data-webverse-messages-member="self"]')?.textContent)).toBe(nameOfA);

      // 4. A leaves; B is told, and A's mirror is gone. B is still in the room.
      await pageA.evaluate(() => window.__webverse!.unloadWorld());
      await expect.poll(async () => (await both(pageA, pageB)).b?.mirrors, WARM_POLL).not.toContain(mirrorOfA);
      await expect.poll(async () => (await entities(pageB)).some((e) => e.id === mirrorOfA), WARM_POLL).toBe(false);
      await expect.poll(async () => (await sync(pageB))?.roster, WARM_POLL).not.toContain(a0.member);
      expect((await sync(pageB))!.attached).toBe(true);
      // And B's panel says so.
      await expect.poll(async () => await linesOf(pageB), WARM_POLL).toContainEqual(`${nameOfA} left`);
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });
});
