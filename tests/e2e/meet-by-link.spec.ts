// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — TWO PEOPLE OPEN THE SAME LINK AND MEET, WITH NO ROOM SERVER.
//
// The world names a RENDEZVOUS (started in globalSetup), not an authority.
// The first page to load holds the room in its own tab; the second connects to
// it over a REAL WebRTC data channel, with offer, answer and candidates relayed
// by the rendezvous. Then the rendezvous is out of the path.
//
//   1. A holds the room (its console says so); B joins it directly (its
//      console says so); both are attached to the same room.
//   2. Each draws the other as the default avatar.
//   3. A moves; B's record of A follows.
//   4. B's channel drops; B heals, through the rendezvous again, into A's room.
//   5. A LEAVES — the holder. B's room is gone, so B re-forms it: B now holds,
//      and a third page, C, joins B and they see each other (protocol §4.2.1
//      "Departure", until the election spike lands a handoff).
//
// Real: the engine, the instance host running inside a page, the rendezvous,
// Chromium's WebRTC over loopback, the shell. Not real: both "machines" are
// one Chromium on one host, so no NAT is crossed (crossing real networks is
// a manual check).
//
// Run ONCE per rendezvous: every copy of this test uses the same room name, so
// `--repeat-each` needs `--workers=1` (parallel copies join each other's room).
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function readRendezvous(): { url: string | null } {
  try {
    return JSON.parse(readFileSync(join(process.cwd(), 'dist', 'fixtures', 'rendezvous-host.json'), 'utf-8')) as {
      url: string | null;
    };
  } catch {
    return { url: null };
  }
}

const rv = readRendezvous();
type SyncState = NonNullable<Window['__webverse']>['worldState']['sync'];
const WARM_POLL = { intervals: [100], timeout: 25_000 };

/**
 * How many times slower each page's processor is made, from MEET_CPU_SLOWDOWN: unset or 1 is as it is. CI's box runs
 * this beside other tests, and its pages drew about seven frames a second when the hand-off took 3.7 s; a quiet
 * computer with this at 4 or 6 meets the same, so the hand-off's timing can be read here.
 */
const CPU_SLOWDOWN = Number(process.env['MEET_CPU_SLOWDOWN'] ?? '1');
/**
 * MEET_STARVE=1 leaves the members' pages 60 ms of their main thread in every 310, for six seconds around the
 * holder's close: timers and messages wait their turn, as on a box with nothing to spare. MEET_TIMELINE=1 prints
 * each page's worldsync lines, timed from the close, when the hand-off test passes too. MEET_DROP_HANDOFF=1 has
 * the members throw the holder's hand-off away as it arrives, so they have to notice it has gone.
 */
const STARVE = process.env['MEET_STARVE'] === '1';
const TIMELINE = process.env['MEET_TIMELINE'] === '1';
const DROP_HANDOFF = process.env['MEET_DROP_HANDOFF'] === '1';
/**
 * In the page before anything runs: a hand-off arriving on a data channel is thrown away, as when the holder's tab
 * dies with the frame still in it. Everything else arrives as it does.
 */
const loseHandoff = (): void => {
  type Fn = (this: unknown, ev: unknown) => void;
  const lost = (ev: unknown): boolean => {
    const data = (ev as { data?: unknown }).data;
    return typeof data === 'string' && data.includes('"authority/handoff"');
  };
  const wrap = (target: unknown, fn: Fn): Fn =>
    function (ev) {
      if (!lost(ev)) fn.call(target, ev);
    };
  const proto = RTCDataChannel.prototype as unknown as { addEventListener: (type: string, fn: unknown, opts?: unknown) => void };
  const add = proto.addEventListener;
  proto.addEventListener = function (type, fn, opts) {
    return add.call(this, type, type === 'message' && typeof fn === 'function' ? wrap(this, fn as Fn) : fn, opts);
  };
  const own = Object.getOwnPropertyDescriptor(proto, 'onmessage')!;
  Object.defineProperty(proto, 'onmessage', {
    configurable: true,
    get(this: { __onmessage?: unknown }) {
      return this.__onmessage ?? null;
    },
    set(this: { __onmessage?: unknown }, fn: unknown) {
      this.__onmessage = fn;
      own.set!.call(this, typeof fn === 'function' ? wrap(this, fn as Fn) : fn);
    },
  });
};
const starve = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const until = performance.now() + 6000;
    const spin = (): void => {
      const end = performance.now() + 250;
      while (performance.now() < end);
      if (performance.now() < until) setTimeout(spin, 60);
    };
    setTimeout(spin, 0);
  });

async function open(ctx: BrowserContext, lines: string[], stamped = false): Promise<Page> {
  const page = await ctx.newPage();
  if (CPU_SLOWDOWN > 1) await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN });
  if (DROP_HANDOFF) await page.addInitScript(loseHandoff);
  page.on('console', (m) => lines.push(stamped ? `${Date.now()} ${m.text()}` : m.text()));
  // `log=info`: the runtime log is quiet by default, and the lines that say
  // which side of the handshake this page took are info.
  await page.goto('/?log=info');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  await page.evaluate((u) => window.__webverse!.loadWorld(u), '/fixtures/rendezvous-world.veml');
  await page.waitForFunction(
    () => window.__webverse?.worldState?.loaded === true && (window.__webverse.worldState.url ?? '').includes('rendezvous-world'),
    undefined,
    { timeout: 30_000 },
  );
  return page;
}

const sync = (page: Page): Promise<SyncState> => page.evaluate(() => window.__webverse?.worldState?.sync ?? null);

/** Read every page each poll, so no renderer is throttled as a background tab. */
async function all(...pages: Page[]): Promise<SyncState[]> {
  return Promise.all(pages.map(sync));
}

const entities = (page: Page): Promise<Array<{ id: string; type: string }>> =>
  page.evaluate(() => (window.__webverse?.worldState?.entities ?? []).map((e) => ({ id: e.id, type: e.type })));

test.describe('#404 — meet by link through a rendezvous, no room server', () => {
  test.skip(!rv.url, 'rendezvous not started in globalSetup');
  test.describe.configure({ mode: 'serial' });

  test('hold, join directly, draw each other, heal, and re-form when the holder leaves', async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const ctxC = await browser.newContext();
    const linesA: string[] = [];
    const linesB: string[] = [];
    const linesC: string[] = [];
    try {
      const pageA = await open(ctxA, linesA);
      await expect.poll(async () => (await all(pageA))[0]?.attached, WARM_POLL).toBe(true);
      const pageB = await open(ctxB, linesB);

      // 1. A holds, B joins directly, both in one room.
      await expect.poll(async () => (await all(pageA, pageB))[1]?.attached, WARM_POLL).toBe(true);
      expect(linesA.some((l) => l.includes('this tab holds the room'))).toBe(true);
      expect(linesB.some((l) => l.includes('connected directly to the room'))).toBe(true);
      const [a0, b0] = await all(pageA, pageB);
      expect(a0!.session).toBe(b0!.session);
      expect(a0!.member).not.toBe(b0!.member);
      await expect.poll(async () => (await all(pageA, pageB))[1]?.roster, WARM_POLL).toEqual(expect.arrayContaining([0, a0!.member, b0!.member]));

      // 2. Each drawn on the other, as a real character entity.
      const mirrorOfA = `worldsync:member:${a0!.member}`;
      const mirrorOfB = `worldsync:member:${b0!.member}`;
      await expect.poll(async () => (await all(pageA, pageB))[1]?.mirrors, WARM_POLL).toContain(mirrorOfA);
      await expect.poll(async () => (await all(pageA, pageB))[0]?.mirrors, WARM_POLL).toContain(mirrorOfB);
      await expect.poll(async () => await entities(pageB), WARM_POLL).toContainEqual({ id: mirrorOfA, type: 'character' });
      // Each has the other's name over their head: a label that DREW, on a real
      // engine. The null engine the unit suite runs on cannot tell; a missing
      // engine extension once left every label undrawn with only a warning.
      const labels = (page: Page): Promise<number> => page.evaluate(() => window.__webverse!.labelCount);
      await expect.poll(async () => await labels(pageB), WARM_POLL).toBeGreaterThanOrEqual(1);
      await expect.poll(async () => await labels(pageA), WARM_POLL).toBeGreaterThanOrEqual(1);
      expect([...linesA, ...linesB].filter((l) => l.includes('could not be drawn'))).toEqual([]);

      // 3. A moves; B follows.
      await pageA.evaluate(() => window.__webverse!.teleportFeet(42, 1, -7));
      await expect
        .poll(async () => {
          const peer = (await all(pageA, pageB))[1]?.peers.find((p) => p.member === a0!.member);
          return peer ? Math.round(peer.position.x) : null;
        }, WARM_POLL)
        .toBe(42);

      // 4. B's channel drops; B heals into A's room through the rendezvous.
      expect(await pageB.evaluate(() => window.__webverse!.dropSync())).toBe(true);
      await expect.poll(async () => (await all(pageA, pageB))[1]?.reconnected, WARM_POLL).toBe(1);
      await pageB.evaluate(() => window.__webverse!.teleportFeet(-9, 1, 3));
      await expect
        .poll(async () => {
          const peer = (await all(pageA, pageB))[0]?.peers.find((p) => p.member === (b0!.member));
          return peer ? Math.round(peer.position.x) : null;
        }, WARM_POLL)
        .toBe(-9);

      // 5. The holder leaves. B re-forms the room in its own tab; C joins B.
      await pageA.evaluate(() => window.__webverse!.unloadWorld());
      await expect
        .poll(async () => linesB.some((l) => l.includes('this tab holds the room')), WARM_POLL)
        .toBe(true);
      await expect.poll(async () => (await all(pageB))[0]?.attached, WARM_POLL).toBe(true);
      const pageC = await open(ctxC, linesC);
      await expect.poll(async () => (await all(pageB, pageC))[1]?.attached, WARM_POLL).toBe(true);
      expect(linesC.some((l) => l.includes('connected directly to the room'))).toBe(true);
      const [b1, c1] = await all(pageB, pageC);
      await expect.poll(async () => (await all(pageB, pageC))[0]?.mirrors, WARM_POLL).toContain(`worldsync:member:${c1!.member}`);
      await expect.poll(async () => (await all(pageB, pageC))[1]?.mirrors, WARM_POLL).toContain(`worldsync:member:${b1!.member}`);
    } finally {
      await ctxA.close();
      await ctxB.close();
      await ctxC.close();
    }
  });

  // The holder's TAB closes, with two others in its room. It hands the
  // room on as it goes: the longest-present of them holds it within a couple of
  // seconds, the other joins it (a join's peer connection took 2.4 to 3.5 s on
  // CI's busy runner, as a first join does), and neither sees the other's
  // figure leave, however long the join.
  //
  // It runs alone (@alone: CI runs it after the rest, on one worker). The 2.5 s is read off the wall clock across
  // three full pages, and a member whose timers are held back notices the hand-off late, as the protocol allows. Beside
  // another worker's pages the holder's frames slow from about 23 ms to over 100 ms, and B can take 2.4 s to notice a
  // hand-off sent at 0.14 s; alone, B holds at about 1 s. The protocol's own timing is held on a stepped clock in the
  // unit tests.
  test('the holder closes its tab: the room is handed on, quickly, and nobody vanishes', { tag: '@alone' }, async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const ctxC = await browser.newContext();
    const linesA: string[] = [];
    const linesB: string[] = [];
    const linesC: string[] = [];
    const characters = (page: Page): Promise<Array<{ id: string; tag: string }>> =>
      page.evaluate(() => (window.__webverse?.worldState?.entities ?? []).filter((e) => e.type === 'character').map((e) => ({ id: e.id, tag: e.tag })));
    try {
      const pageA = await open(ctxA, linesA, true);
      await expect.poll(async () => (await all(pageA))[0]?.attached, WARM_POLL).toBe(true);
      const pageB = await open(ctxB, linesB, true);
      await expect.poll(async () => (await all(pageA, pageB))[1]?.attached, WARM_POLL).toBe(true);
      const pageC = await open(ctxC, linesC, true);
      await expect.poll(async () => (await all(pageA, pageB, pageC))[2]?.attached, WARM_POLL).toBe(true);
      const [, b0, c0] = await all(pageA, pageB, pageC);
      // Each of B and C draws the other; their names, as the other's screen shows them.
      await expect.poll(async () => (await characters(pageC)).some((e) => e.id === `worldsync:member:${b0!.member}`), WARM_POLL).toBe(true);
      await expect.poll(async () => (await characters(pageB)).some((e) => e.id === `worldsync:member:${c0!.member}`), WARM_POLL).toBe(true);
      const bName = (await characters(pageC)).find((e) => e.id === `worldsync:member:${b0!.member}`)!.tag;
      const cName = (await characters(pageB)).find((e) => e.id === `worldsync:member:${c0!.member}`)!.tag;

      // A's tab closes. Watch both screens every 100 ms until the room has re-formed.
      if (STARVE) await Promise.all([starve(pageB), starve(pageC)]);
      const started = Date.now();
      await pageA.close({ runBeforeUnload: true });
      const gaps: string[] = [];
      let reformedMs = -1;
      while (Date.now() - started < 20_000) {
        const [b, c] = await all(pageB, pageC);
        const onC = await characters(pageC);
        const onB = await characters(pageB);
        if (!onC.some((e) => e.tag === bName)) gaps.push(`C lost B at ${Date.now() - started} ms (C draws ${JSON.stringify(onC)})`);
        if (!onB.some((e) => e.tag === cName)) gaps.push(`B lost C at ${Date.now() - started} ms (B draws ${JSON.stringify(onB)})`);
        const bHolds = linesB.some((l) => l.includes('this tab holds the room'));
        // C is in the NEW room: it has connected to a room since the close, not merely still shows the old one.
        const cBack = linesC.some((l) => l.includes('connected directly to the room') && Number(l.split(' ')[0]) >= started);
        if (bHolds && cBack && b?.attached && c?.attached && (b.roster.length ?? 0) >= 3 && (c.roster.length ?? 0) >= 3 && reformedMs < 0) reformedMs = Date.now() - started;
        if (reformedMs >= 0 && Date.now() - started > reformedMs + 1_000) break;
        await pageB.waitForTimeout(100);
      }
      // Each tab's console, timed from the close, for whichever check fails.
      const since = (lines: string[]): string =>
        lines.map((l) => l.replace(/^(\d+) /, (_m, t: string) => `${Number(t) - started} ms `)).join('\n');
      const timeline = `B is "${bName}", C is "${cName}"\n--- A\n${since(linesA)}\n--- B\n${since(linesB)}\n--- C\n${since(linesC)}`;
      if (TIMELINE) {
        const sync = timeline.split('\n').filter((l) => /worldsync|^---|^B is/.test(l)).join('\n');
        console.log(`[meet] re-formed at ${reformedMs} ms\n${sync}`);
      }
      expect(reformedMs, `the room re-formed\n${timeline}`).toBeGreaterThanOrEqual(0);
      // The handover itself: B holds the room within a couple of seconds of A's close.
      const heldAt = Number(linesB.find((l) => l.includes('this tab holds the room'))?.split(' ')[0]) - started;
      expect(heldAt, `B holds the room within 2.5 s\n${timeline}`).toBeLessThan(2_500);
      // The whole re-form, C's join included, inside the time a figure is kept (CARRY_MS).
      expect(reformedMs, `the room re-formed within 10 s\n${timeline}`).toBeLessThan(10_000);
      expect(gaps, `nobody vanished\n${timeline}`).toEqual([]);
      expect(linesC.some((l) => l.includes('connected directly to the room'))).toBe(true);
    } finally {
      await ctxA.close();
      await ctxB.close();
      await ctxC.close();
    }
  });
});
