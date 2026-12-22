// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e: a world in its frame, and the page around it, in the BUILT client.
//
// Three names on one static server, started by this spec with `--cors` so it
// also stands in for a host of worlds:
//
//   localhost:PORT            the outer page (app.html)
//   frame.localhost:PORT      the world frame; one address for every world
//   127.0.0.1:PORT            a source of worlds on another site
//
// What is checked is the frame's own rule (it opens the source of the world
// it was started for and nothing else), the outer page's rules (whom it hears,
// when a world may move the visitor, what happens to a frame that floods),
// and that nothing the frame does reaches the page around it.
//
// Chromium resolves any `*.localhost` name to this machine by itself. The
// resolver rule in the launch arguments says the same thing explicitly, so
// the suite does not depend on that on the runner.
import { spawn, type ChildProcess } from 'node:child_process';
import { expect, test, type Frame, type Page } from '@playwright/test';
import { FRAME_ALLOW, WORLD_FRAME_SANDBOX, barAddress, frameAllowFor } from '../../src/outer/outerCore';
import { OUTER_STATE_ATTR } from '../../src/outer/outerPage';
import { FRAME_MESSAGE_TAG, FRAME_MESSAGE_VERSION } from '../../src/frame/frameMessages';
import { frameSource } from '../../src/frame/frameSource';
import { formatWorldUrlHash } from '../../src/navigation/worldUrlHash';

const PORT = 4174;
const OUTER = `http://localhost:${PORT}`;
const SOURCE_A = `http://127.0.0.1:${PORT}`;
const SOURCE_B = `http://localhost:${PORT}`;
const WORLD_A = `${SOURCE_A}/fixtures/primitives-only.veml`;
const WORLD_A2 = `${SOURCE_A}/fixtures/portal-b.veml`;
const WORLD_B = `${SOURCE_B}/fixtures/primitives-only.veml`;
/** The one address every world is framed at. */
const FRAME_ORIGIN = `http://frame.localhost:${PORT}`;
/** Whether `frame` is a world frame started for a world from `source`: every frame is at one address, so the world it names tells them apart. */
const isFrameFor = (frame: Frame, source: string): boolean => frame.url().startsWith(`${FRAME_ORIGIN}/`) && frameSource(frame.url()) === source;
const outerAt = (world: string): string => `${OUTER}/app.html${formatWorldUrlHash(world)}`;
/** Longer than a browser goes on saying the visitor has just acted (five seconds in Chromium). */
const ACTIVATION_OUTLASTED_MS = 8_000;

test.use({
  launchOptions: {
    args: ['--host-resolver-rules=MAP *.localhost 127.0.0.1', '--js-flags=--expose-gc', '--enable-precise-memory-info'],
  },
});

let server: ChildProcess | undefined;

test.beforeAll(async () => {
  server = spawn(process.execPath, ['tooling/static-server.mjs', '--port', String(PORT), '--cors'], { stdio: 'ignore' });
  await expect
    .poll(
      async () => {
        try {
          return (await fetch(`${SOURCE_A}/app.html`)).status;
        } catch {
          return 0;
        }
      },
      { timeout: 20_000 },
    )
    .toBe(200);
});

test.afterAll(() => {
  server?.kill();
});

/** The one world frame on the outer page, once the client in it has started. */
async function worldFrame(page: Page, source: string): Promise<Frame> {
  await expect(page.locator('#outer-frame')).toHaveCount(1);
  await expect.poll(() => page.frames().some((f) => isFrameFor(f, source)), { timeout: 30_000 }).toBe(true);
  const frame = page.frames().find((f) => isFrameFor(f, source));
  if (!frame) throw new Error(`no frame at ${FRAME_ORIGIN} for ${source}`);
  await frame.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  return frame;
}

const entered = (page: Page): Promise<void> => expect(page.locator('body')).toHaveAttribute(OUTER_STATE_ATTR, 'entered', { timeout: 30_000 });

/** The whole address of the place on show. At rest the bar's field shows it cut short; given the keyboard it holds all of it. */
const address = (page: Page, url: string, timeout = 5_000): Promise<void> =>
  expect
    .poll(
      async () => {
        const box = page.locator('#outer-address');
        await box.focus();
        const held = await box.inputValue();
        await box.blur();
        return held;
      },
      { timeout },
    )
    .toBe(url);

/** Post `fields` from inside the frame as one of its messages. */
const postFromFrame = (frame: Frame, fields: Record<string, unknown>, times = 1): Promise<void> =>
  frame.evaluate(
    ({ message, count }) => {
      for (let i = 0; i < count; i += 1) window.parent.postMessage(message, '*');
    },
    { message: { [FRAME_MESSAGE_TAG]: FRAME_MESSAGE_VERSION, ...fields }, count: times },
  );

test.describe('a world in its frame', () => {
  test('a link to the outer page opens the world in a frame at the one frame address', async ({ page }) => {
    await page.goto(outerAt(WORLD_A));
    const frame = await worldFrame(page, SOURCE_A);
    await entered(page);

    const element = page.locator('#outer-frame');
    // StraightFour with no rights: no origin of its own, WebVerse its host.
    await expect(element).toHaveAttribute('sandbox', WORLD_FRAME_SANDBOX);
    expect(await frame.evaluate(() => self.origin)).toBe('null');
    // The world is served from this machine (127.0.0.1), so its frame may reach this machine, and nothing else.
    expect(frameAllowFor(WORLD_A)).toBe(`${FRAME_ALLOW}; loopback-network`);
    await expect(element).toHaveAttribute('allow', frameAllowFor(WORLD_A));
    expect(new URL(frame.url()).origin).toBe(FRAME_ORIGIN);
    expect(await frame.evaluate(() => window.__webverse?.worldState?.loaded)).toBe(true);
    await expect(page.locator('#outer-address')).toHaveValue(barAddress(WORLD_A));
    await address(page, WORLD_A);
    // The frame's host keeps its documents in an agent cluster of their own.
    expect(await frame.evaluate(() => (window as unknown as { originAgentCluster?: boolean }).originAgentCluster)).toBe(true);
  });

  test('a world on a public address is framed with no leave to reach the visitor\'s machine or network', async ({ page }) => {
    // A public address, answered by Playwright from the same fixture, so no network is used.
    const PUBLIC_WORLD = 'https://worlds.e2e.test/fixtures/primitives-only.veml';
    await page.route('https://worlds.e2e.test/**', async (route) => {
      const res = await fetch(`${SOURCE_A}${new URL(route.request().url()).pathname}`);
      await route.fulfill({
        status: res.status,
        body: Buffer.from(await res.arrayBuffer()),
        headers: { 'content-type': res.headers.get('content-type') ?? 'application/octet-stream', 'access-control-allow-origin': '*' },
      });
    });
    await page.goto(outerAt(PUBLIC_WORLD));
    const element = page.locator('#outer-frame');
    await expect(element).toHaveCount(1);
    expect(frameAllowFor(PUBLIC_WORLD)).toBe(FRAME_ALLOW);
    await expect(element).toHaveAttribute('allow', FRAME_ALLOW);
  });

  test('nothing in the frame reaches the page around it', async ({ page, context }) => {
    await page.goto(outerAt(WORLD_A));
    const frame = await worldFrame(page, SOURCE_A);
    await entered(page);
    await page.evaluate(() => window.localStorage.setItem('outer_secret', 'kept'));
    const before = page.url();
    const pagesBefore = context.pages().length;

    const tried = await frame.evaluate(() => {
      const attempt = (work: () => unknown): string => {
        try {
          return `got ${String(work())}`;
        } catch (err) {
          return `refused ${(err as Error).name}`;
        }
      };
      return {
        document: attempt(() => window.parent.document.title),
        storage: attempt(() => window.parent.localStorage.getItem('outer_secret')),
        own: attempt(() => window.localStorage.getItem('outer_secret')),
        navigate: attempt(() => {
          window.top!.location.href = 'https://example.invalid/';
          return 'set';
        }),
        popup: attempt(() => window.open('about:blank')),
      };
    });

    expect(tried.document).toMatch(/^refused/);
    expect(tried.storage).toMatch(/^refused/);
    // With no origin of its own it has no store of its own either: what it keeps, WebVerse keeps for it.
    expect(tried.own).toMatch(/^refused/);
    expect(tried.popup).toBe('got null');
    await page.waitForTimeout(500);
    expect(page.url()).toBe(before);
    expect(context.pages()).toHaveLength(pagesBefore);
  });

  test("a frame started for one source, told to open another source's world, refuses it and does not enter it", async ({ page }) => {
    // The frame for source A, with no page around it to ask, handed source B's world.
    await page.goto(`${FRAME_ORIGIN}/frame.html${formatWorldUrlHash(WORLD_A)}`);
    await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, { timeout: 30_000 });
    const enteredBefore = await page.evaluate(() => window.__webverse?.lifecycleLog?.filter((e) => e.kind === 'world-entered').length ?? 0);

    await page.evaluate((url) => void window.__webverse?.loadWorld(url).catch(() => undefined), WORLD_B);
    await page.waitForFunction(() => window.__webverse?.lifecycleLog?.some((e) => e.kind === 'load-failed'), undefined, { timeout: 30_000 });

    const state = await page.evaluate(() => ({
      failure: window.__webverse?.worldState?.lastFailure?.kind,
      entered: window.__webverse?.lifecycleLog?.filter((e) => e.kind === 'world-entered').length ?? 0,
    }));
    expect(state).toEqual({ failure: 'refused', entered: enteredBefore });
  });

  test('a frame opens the source it was started for, with no page around it', async ({ page }) => {
    await page.goto(`${FRAME_ORIGIN}/frame.html${formatWorldUrlHash(WORLD_A)}`);
    await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, { timeout: 30_000 });
  });

  test('a frame page whose address names no world opens nothing', async ({ page }) => {
    await page.goto(`${FRAME_ORIGIN}/frame.html`);
    await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
    await page.evaluate((url) => void window.__webverse?.loadWorld(url).catch(() => undefined), WORLD_A);
    await page.waitForFunction(() => window.__webverse?.lifecycleLog?.some((e) => e.kind === 'load-failed'), undefined, { timeout: 30_000 });
    expect(await page.evaluate(() => window.__webverse?.worldState?.lastFailure?.kind)).toBe('refused');
  });

  test('a frame page opens no world on its own address, which serves the client and no world', async ({ page }) => {
    await page.goto(`${SOURCE_A}/frame.html${formatWorldUrlHash(WORLD_A)}`);
    await page.waitForFunction(() => window.__webverse?.lifecycleLog?.some((e) => e.kind === 'load-failed'), undefined, { timeout: 30_000 });
    expect(await page.evaluate(() => window.__webverse?.worldState?.lastFailure?.kind)).toBe('refused');
  });

  test('an address on the source that answers from another source is refused once that is known', async ({ page, context }) => {
    const go = `${SOURCE_A}/fixtures/go-elsewhere`;
    await context.route(go, (route) =>
      route.fulfill({ status: 302, headers: { location: WORLD_B, 'access-control-allow-origin': '*' }, body: '' }),
    );
    await page.goto(outerAt(go));
    const frame = await worldFrame(page, SOURCE_A);
    await frame.waitForFunction(() => window.__webverse?.lifecycleLog?.some((e) => e.kind === 'load-failed'), undefined, { timeout: 30_000 });

    expect(await frame.evaluate(() => window.__webverse?.worldState?.lastFailure?.kind)).toBe('refused');
    expect(await frame.evaluate(() => window.__webverse?.worldState?.loaded)).toBe(false);
    await expect(page.locator('body')).toHaveAttribute(OUTER_STATE_ATTR, 'failed');
  });
});

test.describe('going from one world to another', () => {
  test('a world on the same source opens inside the same frame, and the outer page follows the address', async ({ page }) => {
    await page.goto(outerAt(WORLD_A));
    const frame = await worldFrame(page, SOURCE_A);
    await entered(page);
    await page.locator('#outer-frame').evaluate((node) => node.setAttribute('data-test-kept', '1'));

    await frame.evaluate((url) => void window.__webverse?.loadWorld(url), WORLD_A2);

    await address(page, WORLD_A2, 30_000);
    expect(page.url()).toBe(outerAt(WORLD_A2));
    // The very same frame element: nothing was replaced.
    await expect(page.locator('#outer-frame')).toHaveAttribute('data-test-kept', '1');
  });

  test('a door to another source, used by the visitor, replaces the frame with one for that source', async ({ page }) => {
    await page.goto(outerAt(WORLD_A));
    const frame = await worldFrame(page, SOURCE_A);
    await entered(page);

    // A press inside the frame is the visitor's gesture; the request follows it at once.
    await page.locator('#outer-frame').click({ position: { x: 200, y: 200 } });
    await frame.evaluate((url) => void window.__webverse?.loadWorld(url), WORLD_B);

    const next = await worldFrame(page, SOURCE_B);
    await entered(page);
    expect(new URL(next.url()).origin).toBe(FRAME_ORIGIN);
    expect(page.url()).toBe(outerAt(WORLD_B));
    await expect(page.locator('#outer-address')).toHaveValue(barAddress(WORLD_B));
    await expect(page.locator('#outer-ask')).toBeHidden();
    // The frame never loaded the other source's world itself: the frame document started for A is gone.
    expect(page.frames().some((f) => isFrameFor(f, SOURCE_A))).toBe(false);
  });

  test('a request no visitor made does not move them: the page names the place and waits for a click', async ({ page }) => {
    await page.goto(outerAt(WORLD_A));
    const frame = await worldFrame(page, SOURCE_A);
    await entered(page);

    await postFromFrame(frame, { type: 'open', url: WORLD_B, gesture: false });

    await expect(page.locator('#outer-ask')).toBeVisible();
    // The site in bold, once, and the rest of the address after it.
    await expect(page.locator('#outer-ask-where strong')).toHaveText(new URL(WORLD_B).host);
    await expect(page.locator('#outer-ask-path')).toHaveText(new URL(WORLD_B).pathname);
    expect(page.url()).toBe(outerAt(WORLD_A));
    expect(page.frames().some((f) => isFrameFor(f, SOURCE_A))).toBe(true);

    await page.locator('#outer-ask-go').click();
    await worldFrame(page, SOURCE_B);
    expect(page.url()).toBe(outerAt(WORLD_B));
  });

  test('a frame that says the visitor asked, when nobody touched the page, is not believed', async ({ page }) => {
    await page.goto(outerAt(WORLD_A));
    const frame = await worldFrame(page, SOURCE_A);
    await entered(page);

    // Every call the browser driver makes into a page counts, to the browser, as the visitor acting there,
    // and for some seconds after. So the frame is told to post later, and nothing is asked of the page until
    // it has: by then the browser no longer says anyone has just acted, which is the case under test.
    test.setTimeout(90_000);
    await frame.evaluate(
      ({ message, after }) => void setTimeout(() => window.parent.postMessage(message, '*'), after),
      { message: { [FRAME_MESSAGE_TAG]: FRAME_MESSAGE_VERSION, type: 'open', url: WORLD_B, gesture: true }, after: ACTIVATION_OUTLASTED_MS },
    );
    await new Promise((resolve) => setTimeout(resolve, ACTIVATION_OUTLASTED_MS + 1_500));

    await expect(page.locator('#outer-ask')).toBeVisible();
    expect(page.url()).toBe(outerAt(WORLD_A));
  });

  test('addresses the outer page does not open are ignored, and so is anything that is not a message', async ({ page }) => {
    await page.goto(outerAt(WORLD_A));
    const frame = await worldFrame(page, SOURCE_A);
    await entered(page);
    await page.locator('#outer-frame').click({ position: { x: 200, y: 200 } });

    for (const url of ['javascript:alert(1)', 'http://example.com/w.veml', `${FRAME_ORIGIN}/fixtures/primitives-only.veml`]) {
      await postFromFrame(frame, { type: 'open', url, gesture: true });
    }
    await frame.evaluate(() => {
      for (const junk of [null, 'open', 42, [], { type: 'open' }, { worldFrame: 1, type: 'run', code: 'alert(1)' }]) window.parent.postMessage(junk, '*');
    });
    // The outer page posting at itself is another window than the frame's.
    await page.evaluate(
      ({ message }) => window.postMessage(message, '*'),
      { message: { [FRAME_MESSAGE_TAG]: FRAME_MESSAGE_VERSION, type: 'open', url: WORLD_B, gesture: true } },
    );
    await postFromFrame(frame, { type: 'status', state: 'entered', url: 'https://bank.example/login' });
    await postFromFrame(frame, { type: 'title', title: '<img src=x onerror="document.body.dataset.owned=1">' });

    await page.waitForTimeout(500);
    expect(page.url()).toBe(outerAt(WORLD_A));
    // The press above took the pointer, and the bar steps aside while it is held. It is let go, as Escape
    // would, so the bar and its box are there to be read.
    await frame.evaluate(() => document.exitPointerLock());
    await expect(page.locator('#outer-bar')).toBeVisible();
    await address(page, WORLD_A);
    await expect(page.locator('#outer-address')).toHaveValue(barAddress(WORLD_A));
    await expect(page.locator('#outer-ask')).toBeHidden();
    // A place's name is in the tab's title, as text, and nowhere in the bar.
    await expect(page).toHaveTitle('<img src=x onerror="document.body.dataset.owned=1"> · WebVerse');
    await expect(page.locator('#outer-bar')).not.toContainText('onerror');
    expect(await page.evaluate(() => document.body.dataset.owned)).toBeUndefined();
  });
});

test.describe('a frame that floods the outer page', () => {
  test('is closed, and the page stays usable', async ({ page }) => {
    await page.goto(outerAt(WORLD_A));
    const frame = await worldFrame(page, SOURCE_A);
    await entered(page);

    await postFromFrame(frame, { type: 'title', title: 'again' }, 5000).catch(() => {
      // The frame may be gone before the call returns.
    });

    await expect(page.locator('body')).toHaveAttribute(OUTER_STATE_ATTR, 'closed');
    await expect(page.locator('#outer-frame')).toHaveCount(0);
    await expect(page.locator('#outer-notice')).toBeVisible();
    // One frame of the outer page, inside a deadline: it is not stuck handling messages.
    const answered = await page.evaluate(
      () => new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), 2000);
        requestAnimationFrame(() => {
          clearTimeout(timer);
          resolve(true);
        });
      }),
    );
    expect(answered).toBe(true);
    // The address is still in the bar; opening it again works.
    await page.locator('#outer-address').press('Enter');
    await worldFrame(page, SOURCE_A);
  });
});
