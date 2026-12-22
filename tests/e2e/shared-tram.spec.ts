// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — sharing moving things (VEML 4.0 §7, <synchronizer>), between real
// pages through the rendezvous started in globalSetup. The tram in
// /fixtures/rendezvous-world-shared.veml is rocked along the street by a script
// on every page, timed from that page's start, so two pages that agree on
// where it is are sharing it, not running the same script.
//   1. B draws the tram on A's path, a fraction of a second behind, though its
//      own script, started 2.5 s later, would run 2.5 s behind.
//   2. B stands on the tram's deck while A's moves arrive: B is carried, stays
//      on it, and keeps its place on it.
//   3. C, joining later, sees it where the others do at once.
// Not real: all pages are one Chromium on one host.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { annotateAutoQuality, watchAutoQuality } from './support/autoQuality';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function rendezvousStarted(): boolean {
  try {
    return (JSON.parse(readFileSync(join(process.cwd(), 'dist', 'fixtures', 'rendezvous-host.json'), 'utf-8')) as { url: string | null }).url !== null;
  } catch {
    return false;
  }
}

const DECK_TOP_M = 0.5;

/** Every page opened, by its label, for the annotations at the end. */
const opened: Array<{ label: string; page: Page }> = [];

/**
 * How many times slower each page's processor is made, from SHARED_TRAM_CPU_SLOWDOWN: unset or 1 is as it is. CI's
 * box runs this beside other tests, so its pages handle their updates late and in clumps; a run on a quiet computer
 * with this at 4 or 6 meets the same, so a pass there means something for CI.
 */
const CPU_SLOWDOWN = Number(process.env['SHARED_TRAM_CPU_SLOWDOWN'] ?? '1');

/**
 * Three ways to make a quiet computer do to the follower what CI's busy box did, each off unless its variable is set:
 * SHARED_TRAM_WRITE_STALLS=1 holds everything the follower receives for about a second, twice, then lets it all in
 * at once (a relay that stalls), the first hold already under way when the measured window opens;
 * SHARED_TRAM_STARVE=1 stops the follower's page for 700 and 500 ms (a page starved of its processor);
 * SHARED_TRAM_LATE_MS=350 makes everything the follower receives arrive that much late, from the window on (a relay
 * under load). With these on, a follower that plays the tram at the wrong pace, stands while writes arrive late, or
 * sends it back the way it came, fails here as it failed there.
 */
const WRITE_STALLS = process.env['SHARED_TRAM_WRITE_STALLS'] === '1';
const STARVE = process.env['SHARED_TRAM_STARVE'] === '1';
const LATE_MS = Number(process.env['SHARED_TRAM_LATE_MS'] ?? '0');

/** In the page before anything runs: what its sockets and data channels receive can be held, then let in, in order. */
const holdWhatArrives = (): void => {
  const w = window as unknown as { __holding: boolean; __lateMs: number; __held: Array<() => void>; __letIn: () => void };
  w.__holding = false;
  w.__lateMs = 0;
  w.__held = [];
  w.__letIn = () => {
    w.__holding = false;
    for (const run of w.__held.splice(0)) run();
  };
  type Fn = (this: unknown, ev: unknown) => void;
  const wrap = (target: unknown, fn: Fn): Fn =>
    function (ev) {
      const run = (): void => {
        if (w.__holding) w.__held.push(() => fn.call(target, ev));
        else fn.call(target, ev);
      };
      // Late by the same amount each, so in the order they came.
      if (w.__lateMs > 0) setTimeout(run, w.__lateMs);
      else run();
    };
  for (const C of [WebSocket, RTCDataChannel] as Array<{ prototype: object }>) {
    const proto = C.prototype as { addEventListener: (type: string, fn: unknown, opts?: unknown) => void };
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
  }
};

/** What the busy box did, done to `follow` over the measured window. Resolves when the last of it is over. */
async function trouble(follow: Page): Promise<void> {
  const at = Date.now();
  const until = (ms: number): Promise<void> => follow.waitForTimeout(Math.max(0, at + ms - Date.now()));
  const stalls = async (): Promise<void> => {
    if (!WRITE_STALLS) return;
    // The first hold began 500 ms before the window opened (lagBehind): it ends 600 ms in.
    for (const [from, length] of [[-500, 1100], [1900, 700]] as const) {
      await until(from);
      if (from >= 0) await follow.evaluate(() => void ((window as unknown as { __holding: boolean }).__holding = true));
      await until(from + length);
      await follow.evaluate(() => (window as unknown as { __letIn: () => void }).__letIn());
    }
  };
  const starve = async (): Promise<void> => {
    if (!STARVE) return;
    for (const [from, length] of [[800, 700], [2200, 500]] as const) {
      await until(from);
      await follow.evaluate((ms) => {
        const end = performance.now() + ms;
        while (performance.now() < end);
      }, length);
    }
  };
  await Promise.all([stalls(), starve()]);
}

async function open(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  if (WRITE_STALLS || LATE_MS > 0) await page.addInitScript(holdWhatArrives);
  if (CPU_SLOWDOWN > 1) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN });
  const label = String.fromCharCode(65 + opened.length);
  opened.push({ label, page });
  watchAutoQuality(page, label);
  await page.goto('/?log=info');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  await page.evaluate((u) => window.__webverse!.loadWorld(u), '/fixtures/rendezvous-world-shared.veml');
  await page.waitForFunction(() => window.__webverse?.worldState?.sync?.attached === true, undefined, { timeout: 30_000 });
  // The page keeps its own record of where it draws the tram, every frame, against its own clock: the test reads
  // it afterwards, so the time a read takes to reach a busy page is never mistaken for where the tram was.
  await page.evaluate(() => {
    const w = window as unknown as { __tramRecord: Array<{ t: number; x: number; behind?: number }> };
    w.__tramRecord = [];
    const note = (): void => {
      const tram = window.__webverse?.activeMeshInfo().find((m) => m.name === 'cubemesh:tram');
      // How far behind the leader's writes this page draws the tram, when it draws it from them.
      const behind = window.__webverse?.worldState?.sync?.shared?.[0]?.behindMs;
      if (tram) w.__tramRecord.push({ t: Date.now(), x: tram.position.x, ...(behind !== undefined ? { behind } : {}) });
      if (w.__tramRecord.length > 4000) w.__tramRecord.splice(0, 1000);
      requestAnimationFrame(note);
    };
    requestAnimationFrame(note);
  });
  return page;
}

type Record = Array<{ t: number; x: number; behind?: number }>;
const recordOf = (page: Page, from: number, to: number): Promise<Record> =>
  page.evaluate(
    ([a, b]) => (window as unknown as { __tramRecord: Array<{ t: number; x: number; behind?: number }> }).__tramRecord.filter((r) => r.t >= a! && r.t <= b!),
    [from, to],
  );

/** The longest gaps between frames a page drew, in ms: a page that stalls draws the tram where it was. */
const longestGaps = (r: Record, n = 3): number[] =>
  r
    .slice(1)
    .map((x, i) => x.t - r[i]!.t)
    .sort((a, b) => b - a)
    .slice(0, n);

/** How long the tram stood still on a page while it moved on the other, in ms: the gaps between the writes it drew from. */
const stillSpans = (r: Record, n = 3): number[] => {
  const spans: number[] = [];
  let since = r[0]?.t;
  for (let i = 1; i < r.length; i++) {
    if (r[i]!.x !== r[i - 1]!.x) {
      spans.push(r[i - 1]!.t - since!);
      since = r[i]!.t;
    }
  }
  return spans.sort((a, b) => b - a).slice(0, n);
};

const tramX = (page: Page): Promise<number> =>
  page.evaluate(() => window.__webverse!.activeMeshInfo().find((m) => m.name === 'cubemesh:tram')!.position.x);

/**
 * How far behind `lead` the tram on `follow` runs, in seconds, and how far from `lead`'s path it strays once
 * lined up. Each page's own record of where it drew the tram is read, so a busy page answering late does not
 * count against it. The shift that best lines `follow`'s samples up with `lead`'s path is the lag. A page drawing a shared tram runs a fraction of a second behind (a quarter of a second or so of drawing behind,
 * the writes' own spacing, and the trip between pages on a busy machine); a page running its own script instead
 * runs the whole head start behind, 2.5 s or more, and does not line up within the range searched.
 */
async function lagBehind(lead: Page, follow: Page): Promise<{ lag: number; stray: number; detail: string }> {
  // The window opens once the follower has drawn the tram from the leader's writes for 300 ms: before that it shows
  // its own copy, which says nothing about how it follows. A page running its own script never does, and is measured
  // as it is, after five seconds at most.
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const first = await follow.evaluate(() => (window as unknown as { __tramRecord: Array<{ t: number; behind?: number }> }).__tramRecord.find((r) => r.behind !== undefined)?.t);
    if (first !== undefined && Date.now() - first >= 300) break;
    await lead.waitForTimeout(100);
  }
  // Three seconds of each page's own record from then; the lead's from two seconds earlier still, for the lag.
  if (LATE_MS > 0) await follow.evaluate((ms) => void ((window as unknown as { __lateMs: number }).__lateMs = ms), LATE_MS);
  if (WRITE_STALLS) {
    // The window opens mid-stall, as CI's did: nothing has reached the follower for half a second already.
    await follow.evaluate(() => void ((window as unknown as { __holding: boolean }).__holding = true));
    await lead.waitForTimeout(500);
  }
  const to = Date.now();
  const troubled = WRITE_STALLS || STARVE ? trouble(follow) : Promise.resolve();
  await lead.waitForTimeout(3000);
  await troubled;
  const end = to + 3000;
  const leadRecord = await recordOf(lead, to - 2000, end);
  const followRecord = await recordOf(follow, to, end);
  // The follower's record, thinned to one sample every 150 ms: as many as before, now each where it truly was.
  const samples: Array<{ t: number; follow: number; behind?: number }> = [];
  for (const r of followRecord) {
    if (!samples.length || r.t - samples[samples.length - 1]!.t * 1000 >= 150) samples.push({ t: r.t / 1000, follow: r.x, ...(r.behind !== undefined ? { behind: r.behind } : {}) });
  }
  const leadAt = (t: number): number | undefined => {
    for (let i = 1; i < leadRecord.length; i++) {
      const a = leadRecord[i - 1]!;
      const b = leadRecord[i]!;
      if (t * 1000 >= a.t && t * 1000 <= b.t) return a.x + ((b.x - a.x) * (t * 1000 - a.t)) / (b.t - a.t || 1);
    }
    return undefined;
  };
  const detail =
    `frames: lead ${leadRecord.length}, longest gaps ${longestGaps(leadRecord).join('/')} ms; ` +
    `follow ${followRecord.length}, longest gaps ${longestGaps(followRecord).join('/')} ms; ` +
    `follow's tram stood still longest ${stillSpans(followRecord).join('/')} ms`;
  // Each sample against the leader's place as far back as the follower says it draws behind (its delay), plus one
  // lag for the trip between pages: a delay that eases is the follower's choice, and what is measured is how far
  // from the leader's path it draws. A page with no delay to report (running its own script) is lined up by the lag alone.
  const delayS = (x: { behind?: number }): number => (x.behind ?? 0) / 1000;
  const meanDelayS = samples.reduce((a, x) => a + delayS(x), 0) / Math.max(1, samples.length);
  let best = { lag: Infinity, stray: Infinity, detail };
  let bestShift = 0;
  for (let shift = 0; shift <= 2; shift += 0.025) {
    const errs = samples.map((x) => leadAt(x.t - shift - delayS(x))).flatMap((l, i) => (l === undefined ? [] : [Math.abs(l - samples[i]!.follow)]));
    if (errs.length < 6) continue;
    const stray = errs.reduce((a, b) => a + b, 0) / errs.length;
    // The lag reported is the whole of it: the trip, and the follower's delay on average.
    if (stray < best.stray) {
      best = { lag: shift + meanDelayS, stray, detail };
      bestShift = shift;
    }
  }
  // Every sample at the lag that lines them up best: when (ms into the window), the follower's x, the leader's x
  // that far before, the difference, and how far behind the follower drew it then. Said with a failure, so a
  // wandering lag (the difference swinging with the tram's speed) shows apart from a bad measure.
  if (Number.isFinite(best.lag)) {
    const pairs = samples.map((x) => {
      const l = leadAt(x.t - bestShift - delayS(x));
      return `${Math.round(x.t * 1000 - to)}:${x.follow.toFixed(2)}/${l === undefined ? '-' : l.toFixed(2)}/${l === undefined ? '-' : (x.follow - l).toFixed(2)}/${x.behind ?? '-'}`;
    });
    best.detail += `; at lag ${best.lag.toFixed(3)} s, ms:follow/lead/diff/behind ${pairs.join(' ')}`;
  }
  return best;
}

test.describe('sharing moving things', () => {
  test.beforeEach(() => {
    opened.length = 0;
  });
  // Playwright reads which fixtures a hook asks for from its first argument; none are needed here.
  // eslint-disable-next-line no-empty-pattern
  test.afterEach(async ({}, testInfo) => {
    for (const { label, page } of opened) await annotateAutoQuality(page, label, testInfo);
  });
  test.skip(!rendezvousStarted(), 'rendezvous not started in globalSetup');

  // Run alone (@alone): this test holds a follower page to its leader's path, so it measures how fast a page keeps
  // up. Beside a second worker opening a fresh page every second or two, the newest page here lost the processor
  // (17 frames where the lead drew 109, gaps over a second) and the test measured the neighbour, not the sharing.
  test('two pages see one tram, a rider on it is carried, and a later arrival sees it where it is', { tag: '@alone' }, async ({ browser }) => {
    const a = await open(browser);
    // Started apart, so each page's own script would put the tram in a different place.
    await a.waitForTimeout(2500);
    const b = await open(browser);

    // 1. B draws A's tram: it follows A's path a fraction of a second behind, not its own script's 2.5 s behind.
    const ab = await lagBehind(a, b);
    expect(ab.lag, `B runs ${ab.lag.toFixed(2)} s behind A (${ab.detail})`).toBeLessThan(1.2);
    expect(ab.stray, `B strays ${ab.stray.toFixed(2)} m from A's path (${ab.detail})`).toBeLessThan(0.5);

    // 2. B stands on the deck.
    const at = await tramX(b);
    await b.evaluate(([x, top]) => window.__webverse!.teleportFeet(x!, top! + 1, 0), [at, DECK_TOP_M]);
    await expect.poll(() => b.evaluate(() => window.__webverse!.feetPosition.y), { timeout: 10_000 }).toBeCloseTo(DECK_TOP_M, 1);
    const offsets: number[] = [];
    const xs: number[] = [];
    for (let i = 0; i < 15; i++) {
      await b.waitForTimeout(200);
      const [feet, x] = await b.evaluate(() => [window.__webverse!.feetPosition, window.__webverse!.activeMeshInfo().find((m) => m.name === 'cubemesh:tram')!.position.x] as const);
      expect(feet.y).toBeCloseTo(DECK_TOP_M, 1);
      offsets.push(feet.x - x);
      xs.push(x);
    }
    // The tram went somewhere, and the rider kept their place on it.
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(1);
    expect(Math.max(...offsets) - Math.min(...offsets)).toBeLessThan(0.3);

    // 3. A later arrival sees it where the others do, at once: it follows A's path as B does.
    const c = await open(browser);
    await c.waitForTimeout(500);
    const ac = await lagBehind(a, c);
    expect(ac.lag, `C runs ${ac.lag.toFixed(2)} s behind A (${ac.detail})`).toBeLessThan(1.2);
    expect(ac.stray, `C strays ${ac.stray.toFixed(2)} m from A's path (${ac.detail})`).toBeLessThan(0.5);
  });
});
