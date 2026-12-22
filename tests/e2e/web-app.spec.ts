// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e: the page around a world frame as a visitor uses it, in the BUILT
// client: the lobby they land in, the bar, the worlds on offer, signing in,
// and opening a file.
//
// One static server, started by this spec with `--cors`, stands in for
// every host:
//
//   localhost:PORT            the outer page (app.html), and a host of worlds
//   frame.localhost:PORT      the frame address: every world's frame, and the
//                             frame that shows a world made from a file
//
// Getting a link is the real hand-over (a form, in the tab, to another site)
// against a service this spec plays through a route, which sends the
// visitor straight back as one who chose not to post.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type Frame, type Page } from '@playwright/test';
import { OUTER_STATE_ATTR } from '../../src/outer/outerPage';
import { withHandoffService } from '../../tooling/outer-page.mjs';
import { IMPORT_PAGE } from '../../src/outer/outerImport';
import { STRINGS } from '../../src/outer/outerStrings';
import { formatWorldUrlHash } from '../../src/navigation/worldUrlHash';
import { startStandInService, type StandInService } from './support/standInService';

const PORT = 4175;
const OUTER = `http://localhost:${PORT}`;
const APP = `${OUTER}/app.html`;
const OVERLOOK = `${OUTER}/worlds/overlook/index.veml`;
const EXAMPLE = `${OUTER}/worlds/veml40-example/index.veml`;
/** The one frame address: a world's frame page and the page for a world made from a file are both on it. */
const IMPORT_ORIGIN = `http://frame.localhost:${PORT}`;
const WORLD_FRAME = `${IMPORT_ORIGIN}/frame.html`;
const IMPORT_FRAME = `${IMPORT_ORIGIN}/${IMPORT_PAGE}`;
/** Where a deployment that offers Blender has its windows open: an address of their own, never the frame address. */
const BLENDER_ORIGIN = `http://blender.localhost:${PORT}`;
const blenderBuilt = existsSync(resolve(process.cwd(), 'dist', 'blender-runtime', 'manifest.json'));
const TRUCK = resolve(process.cwd(), '..', '..', 'packages', 'ingest', 'tests', 'fixtures', 'truck.skp');

test.use({
  launchOptions: { args: ['--host-resolver-rules=MAP *.localhost 127.0.0.1'] },
});

let server: ChildProcess | undefined;
/**
 * A folder laid over the build by the static server. The outer page as a deployment that names a service would
 * build it is written here, as a page of its own beside the built one, once the service that stands in has its
 * port. It is not the built page rewritten on its way into the browser: a document that arrives that way is
 * treated as one from the public network, and the browser then refuses to let it frame anything on this machine.
 */
let pages = '';

test.beforeAll(async () => {
  pages = mkdtempSync(join(tmpdir(), 'web-app-pages-'));
  server = spawn(process.execPath, ['tooling/static-server.mjs', '--port', String(PORT), '--cors', '--overlay', pages], { stdio: 'ignore' });
  await expect
    .poll(
      async () => {
        try {
          return (await fetch(APP)).status;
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
  if (pages !== '') rmSync(pages, { recursive: true, force: true });
});

const state = (page: Page, value: string): Promise<void> => expect(page.locator('body')).toHaveAttribute(OUTER_STATE_ATTR, value, { timeout: 30_000 });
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

async function frameAt(page: Page, origin: string): Promise<Frame> {
  await expect.poll(() => page.frames().some((f) => f.url().startsWith(origin)), { timeout: 30_000 }).toBe(true);
  return page.frames().find((f) => f.url().startsWith(origin))!;
}

test.describe('where a visitor lands', () => {
  test('the home address opens the lobby in a frame, and names no world in its own address', async ({ page }) => {
    await page.goto(APP);
    const frame = await frameAt(page, WORLD_FRAME);
    await state(page, 'entered');
    // In the lobby the field shows what the browser's own bar shows, this page's address, kept in the clear
    // with its http; the lobby's own document is not where a link to here goes.
    await expect(page.locator('#outer-address')).toHaveValue(APP);
    await address(page, APP);
    // The lobby's name is in the tab's title, not the bar.
    await expect(page).toHaveTitle(STRINGS.tabTitle('Home base'));
    await expect(page.locator('#outer-bar')).not.toContainText('Home base');
    expect(new URL(page.url()).hash).toBe('');
    expect(await frame.evaluate(() => window.__webverse?.worldState?.loaded)).toBe(true);
    // The world fills the window: the bar floats over it and takes no room from it.
    const box = await page.locator('#outer-frame').boundingBox();
    expect(box).toEqual({ x: 0, y: 0, ...page.viewportSize()! });
    await expect(page.locator('#outer-welcome')).toBeVisible();
    await page.locator('#outer-start').click();
    await expect(page.locator('#outer-welcome')).toBeHidden();
  });

  test('the page loads its own two fonts and nothing from anyone else, with no policy refusal', async ({ page }) => {
    const refused: string[] = [];
    const elsewhere: string[] = [];
    page.on('console', (message) => {
      if (/Content Security Policy/i.test(message.text())) refused.push(message.text());
    });
    page.on('request', (request) => {
      const host = new URL(request.url()).hostname;
      if (host !== 'localhost' && !host.endsWith('.localhost')) elsewhere.push(request.url());
    });
    await page.goto(APP);
    await state(page, 'entered');
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => [document.fonts.check('600 16px Inter'), document.fonts.check('16px "Source Sans 3"')])).toEqual([true, true]);
    expect(refused).toEqual([]);
    expect(elsewhere).toEqual([]);
  });

  test('the bar steps aside while the visitor walks and comes back when they stop', async ({ page }) => {
    await page.goto(APP);
    await state(page, 'entered');
    await page.locator('#outer-start').click();
    // Not walking yet: the bar is still there, and the page says to click the world.
    await expect(page.locator('#outer-bar')).toBeVisible();
    await expect(page.locator('#outer-cue')).toHaveText(STRINGS.clickToLook);
    // The cue is in the middle of the world and does not take the click.
    await page.mouse.click(page.viewportSize()!.width / 2, page.viewportSize()!.height / 2);
    await expect(page.locator('#outer-bar')).toBeHidden({ timeout: 10_000 });
    await expect(page.locator('#outer-cue')).toBeHidden();
    await expect(page.locator('#outer-tuck')).toBeVisible();
    // A visitor lets the pointer go with Escape, which the browser itself
    // answers before any page sees the key. A key sent by the browser driver
    // does not reach that part of the browser, so the pointer is let go the
    // way the browser would: in the frame that holds it.
    const frame = await frameAt(page, WORLD_FRAME);
    await frame.evaluate(() => document.exitPointerLock());
    await expect(page.locator('#outer-bar')).toBeVisible({ timeout: 10_000 });
  });

  test('a ?world= link lands in that world and never asks for the lobby', async ({ page }) => {
    const asked: string[] = [];
    page.on('request', (request) => asked.push(request.url()));
    await page.goto(`${APP}?world=${encodeURIComponent(EXAMPLE)}`);
    await state(page, 'entered');
    await address(page, EXAMPLE);
    expect(page.url()).toBe(`${APP}${formatWorldUrlHash(EXAMPLE)}`);
    expect(asked.filter((url) => url.includes('/worlds/lobby/'))).toEqual([]);
  });

  test('a world on the lobby\'s own source opens inside its frame, and Back returns to the lobby', async ({ page }) => {
    await page.goto(APP);
    const frame = await frameAt(page, WORLD_FRAME);
    await state(page, 'entered');
    await frame.evaluate((url) => void window.__webverse?.loadWorld(url), EXAMPLE);
    await address(page, EXAMPLE, 30_000);
    await page.locator('#outer-back').click();
    // In the lobby the field holds this page's own address, as the browser's bar does.
    await address(page, APP, 30_000);
    // That was the page's one step: with none left, Back would leave the page, and is off; the step is ahead.
    await expect(page.locator('#outer-back')).toBeDisabled();
    await expect(page.locator('#outer-forward')).toBeEnabled();
  });
});

test.describe('the bar and the worlds on offer', () => {
  test('Worlds lists the worlds the page offers over the world; choosing one opens it; Lobby returns', async ({ page }) => {
    await page.goto(APP);
    await state(page, 'entered');
    await page.locator('#outer-worlds').click();
    await expect(page.locator('#outer-lobby')).toBeVisible();
    await expect(page.locator('#outer-frame')).toHaveCount(1);
    await expect(page.locator('#outer-lobby-list button')).toHaveCount(3);
    await page.locator('#outer-lobby-list button', { hasText: 'Overlook' }).click();
    await expect(page.locator('#outer-lobby')).toBeHidden();
    await address(page, OVERLOOK);
    await state(page, 'entered');
    await page.locator('#outer-home').click();
    await address(page, APP);
    expect(new URL(page.url()).hash).toBe('');
  });

  test('a name typed in the bar shows the worlds it matches', async ({ page }) => {
    await page.goto(APP);
    await state(page, 'entered');
    await page.locator('#outer-address').fill('falls');
    await page.locator('#outer-go').click();
    await expect(page.locator('#outer-lobby-list button')).toHaveCount(1);
    await expect(page.locator('#outer-lobby-list button')).toContainText('The falls');
  });

  test('every control is reached with the keyboard, in order, with a visible focus', async ({ page }) => {
    await page.goto(APP);
    await state(page, 'entered');
    await page.locator('#outer-start').click();
    // Back and Forward are off on a first arrival: there is nothing of the page's behind or ahead. Reload is
    // before Lobby; the keyboard starts at Lobby.
    await expect(page.locator('#outer-back')).toBeDisabled();
    await expect(page.locator('#outer-forward')).toBeDisabled();
    await expect(page.locator('#outer-reload')).toBeEnabled();
    // Lobby is arrived at by the keyboard, forward and back again. A control given the focus by a script just
    // after a click is not one the browser draws a focus outline on, and no visitor reaches it that way.
    await page.locator('#outer-home').focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    const reached: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      reached.push(await page.evaluate(() => document.activeElement?.id ?? ''));
      // The address has no edge of its own: its part of the bar carries the outline.
      const outlined = await page.evaluate(() => {
        const at = document.activeElement!;
        return getComputedStyle(at.id === 'outer-address' ? document.getElementById('outer-place')! : at).outlineStyle;
      });
      expect(outlined, reached.at(-1)).not.toBe('none');
      await page.keyboard.press('Tab');
    }
    // Chromium has full screen, so its button is there, just before Menu.
    expect(reached).toEqual(['outer-home', 'outer-address', 'outer-go', 'outer-file', 'outer-worlds', 'outer-fullscreen', 'outer-menu']);
  });

  test('on a phone the bar is at the top and nothing of it is cut off', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(APP);
    await state(page, 'entered');
    const bar = (await page.locator('#outer-bar').boundingBox())!;
    expect(bar.y).toBeLessThan(40);
    expect(bar.x).toBeGreaterThanOrEqual(0);
    expect(bar.x + bar.width).toBeLessThanOrEqual(390);
    // One pill, one row, as on a wide window: Back, Lobby, the address and Menu; at this width From your phone
    // and Worlds are rows of the Menu.
    for (const id of ['outer-back', 'outer-home', 'outer-menu', 'outer-address']) {
      const box = (await page.locator(`#${id}`).boundingBox())!;
      expect(box.x, id).toBeGreaterThanOrEqual(bar.x);
      expect(box.x + box.width, id).toBeLessThanOrEqual(bar.x + bar.width + 1);
    }
    expect(bar.height).toBeLessThan(64);
    const place = (await page.locator('#outer-place').boundingBox())!;
    const home = (await page.locator('#outer-home').boundingBox())!;
    expect(Math.abs(place.y + place.height / 2 - (home.y + home.height / 2))).toBeLessThan(4);
    expect(place.width).toBeGreaterThan(150);
    await expect(page.locator('#outer-file')).toBeHidden();
    await page.locator('#outer-menu').click();
    await expect(page.locator('#outer-menu-file')).toBeVisible();
    await expect(page.locator('#outer-menu-worlds')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });

  test('a world its host refuses is said so, with a link to its own page that opens in a new tab', async ({ page, context }) => {
    const refusedWorld = `${OUTER}/worlds/private/index.veml`;
    await context.route(refusedWorld, (route) =>
      route.fulfill({ status: 403, headers: { 'access-control-allow-origin': '*' }, body: "this world's owner has not allowed you to view it" }),
    );
    await page.goto(`${APP}${formatWorldUrlHash(refusedWorld)}`);
    await state(page, 'failed');
    await expect(page.locator('#outer-notice')).toContainText(STRINGS.refused(`localhost:${PORT}`));
    const link = page.locator('#outer-notice-link');
    await expect(link).toHaveAttribute('href', refusedWorld);
    await expect(link).toHaveAttribute('target', '_blank');
  });

  test('a world whose host does not let other sites read it did not open, said plainly, with its address still in the bar', async ({ page, baseURL }) => {
    // A real host that sends no header for other origins: the suite's own static server, started without it.
    // An answer made up by the browser driver will not do here, since the driver adds that header itself.
    const closedWorld = `${baseURL}/fixtures/primitives-only.veml`;
    await page.goto(`${APP}${formatWorldUrlHash(closedWorld)}`);
    await state(page, 'failed');
    // Why is not the visitor's to fix, and a host that is down looks the same from here: the page says neither.
    await expect(page.locator('#outer-notice')).toContainText(STRINGS.didNotOpen);
    await expect(page.locator('#outer-notice')).not.toContainText('Access-Control');
    await address(page, closedWorld);
  });
});

test.describe('getting a link', () => {
  test('the page as built names no service: no sign-in anywhere, and no Get a link', async ({ page }) => {
    await page.goto(APP);
    await state(page, 'entered');
    await page.locator('#outer-menu').click();
    await expect(page.locator('#outer-menu-panel')).not.toContainText(/sign in/i);
    await page.setInputFiles('#outer-file-input', TRUCK);
    await expect(page.locator('#outer-card')).toBeVisible({ timeout: 120_000 });
    await expect(page.locator('#outer-publish')).toBeHidden();
    await expect(page.locator('#outer-save')).toBeVisible();
    // Nothing of the page's is kept for the tab, and what is kept between visits is on the list: the page's own,
    // and what it keeps for the StraightFours it hosts, under its own prefix.
    expect(await page.evaluate(() => Object.keys(window.sessionStorage))).toEqual([]);
    expect(await page.evaluate(() => Object.keys(window.localStorage).every((key) => key.startsWith('webverse.outer.') || key.startsWith('webverse-host:')))).toBe(true);
  });

  /**
   * The outer page as a deployment that names `service` would build it, written beside the built one after the
   * stand-in has its port, and its address.
   */
  const pageNaming = (service: StandInService, name: string): string => {
    writeFileSync(join(pages, name), withHandoffService(readFileSync(resolve(process.cwd(), 'dist', 'app.html'), 'utf8'), service.handoffUrl));
    return `${OUTER}/${name}`;
  };

  test('with a service named and the visitor signed in there: the tab asks first with no file, then the form goes with the ticket first, and coming back without posting restores the world', async ({ page, context }) => {
    // The service takes the form and answers with its own page, where the visitor chooses not to post.
    const service = await startStandInService({ listed: [OUTER] });
    try {
      await context.addCookies([service.sessionCookie]);
      await page.goto(pageNaming(service, 'app-signed-in.html'));
      await state(page, 'entered');
      await page.setInputFiles('#outer-file-input', TRUCK);
      await expect(page.locator('#outer-card')).toBeVisible({ timeout: 120_000 });
      await expect(page.locator('#outer-card')).toContainText(STRINGS.getLinkDoes(new URL(service.handoffUrl).host));
      await page.locator('#outer-publish').click();

      // Asked once, with no file, and answered ready; then one form, the ticket and the version first.
      await expect.poll(() => service.handed.length, { timeout: 60_000 }).toBe(1);
      expect(service.asked.map((a) => a.outcome)).toEqual(['ready']);
      expect(service.asked[0]!.returnTo).toBe(`${OUTER}/app-signed-in.html`);
      expect(service.refused).toEqual([]);
      const form = service.handed[0]!;
      expect(form.origin).toBe(OUTER);
      expect(form.fields.slice(0, 7)).toEqual(['ticket', 'version', 'return_to', 'state', 'name', 'visibility', 'manifest']);
      expect(form.returnTo).toBe(service.asked[0]!.returnTo);
      expect(form.state).toBe(service.asked[0]!.state);
      expect(form.name).toBe('truck');
      expect(form.manifest).toContain('index.veml');
      expect(form.files.length).toBeGreaterThan(0);

      // On the service's own page the visitor presses Go back. (A service that answered the form with a
      // redirect to the page would be stopped by the page's own policy, which lets its form go only to the
      // service: the contract has the service answer with its own page.)
      await page.locator('#go-back').click();

      // The tab is back; the world is in the frame for files again, with its card. If it is not, the failure
      // says what the page said, what the tab still notes, and what is kept for coming back, so it names itself.
      await state(page, 'import').catch(async (err: Error) => {
        const said = await page.locator('#outer-notice').textContent().catch(() => null);
        const noted = await page.evaluate(() => Object.keys(window.sessionStorage)).catch(() => null);
        const kept = await page
          .evaluate(async () => ((await caches.has('webverse-kept')) ? (await (await caches.open('webverse-kept')).keys()).map((r) => new URL(r.url).pathname) : []))
          .catch(() => null);
        throw new Error(`${err.message}\nthe page said: ${JSON.stringify(said)}\nthe tab notes: ${JSON.stringify(noted)}\nkept: ${JSON.stringify(kept)}`);
      });
      await expect(page.locator('#outer-card')).toBeVisible({ timeout: 120_000 });
      // It comes back under the name it was handed over by: the file's own, without its ending.
      await expect(page.locator('#outer-card')).toContainText(STRINGS.youAreIn('truck'));
      // Nothing of the round trip is left in the address or in the tab's notes: no ticket, no state.
      expect(new URL(page.url()).hash).toBe('');
      expect(await page.evaluate(() => Object.keys(window.sessionStorage))).toEqual([]);
    } finally {
      await service.close();
    }
  });

  test('a visitor who is not signed in there is asked to, and sends no file by choosing not to', async ({ page }) => {
    const service = await startStandInService({ listed: [OUTER] });
    try {
      await page.goto(pageNaming(service, 'app-signed-out.html'));
      await state(page, 'entered');
      await page.setInputFiles('#outer-file-input', TRUCK);
      await expect(page.locator('#outer-card')).toBeVisible({ timeout: 120_000 });
      await page.locator('#outer-publish').click();
      // The service's own page, with no file sent to it.
      await page.locator('#not-now').click({ timeout: 60_000 });
      await state(page, 'import');
      await expect(page.locator('#outer-card')).toBeVisible({ timeout: 120_000 });
      expect(service.asked.map((a) => a.outcome)).toEqual(['sign-in-offered']);
      expect(service.handed).toEqual([]);
      expect(new URL(page.url()).hash).toBe('');
    } finally {
      await service.close();
    }
  });
});

test.describe('opening a file', () => {
  test('a model becomes a world, shown in a frame of its own, with the save on the outer page', async ({ page }) => {
    await page.goto(APP);
    await state(page, 'entered');
    await page.setInputFiles('#outer-file-input', TRUCK);
    const frame = await frameAt(page, IMPORT_FRAME);
    // The frame for files is wrapped by the bar like any other, and its address says so.
    // With a secret of its own: it is StraightFour with no rights, WebVerse its host.
    expect(frame.url().startsWith(`${IMPORT_ORIGIN}/${IMPORT_PAGE}?bar=1#secret=`)).toBe(true);
    await state(page, 'import');
    // The frame converts it, shows it, and hands the world back; the card on the outer page is the proof it arrived.
    await expect(page.locator('#outer-card')).toBeVisible({ timeout: 120_000 });
    await expect(page.locator('#outer-card')).toContainText(STRINGS.youAreIn('truck.skp'));
    await expect(page.locator('#outer-address')).toHaveValue(STRINGS.fileOnComputer('truck.skp'));
    await expect(page.locator('#outer-notice')).toBeHidden();
    await frame.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, { timeout: 60_000 });
    // The world's files are in the import frame's own store, not the outer page's.
    expect(await page.evaluate(async () => (await caches.keys()).length)).toBe(0);
    // No publish host is configured here, so the card offers the save and no link.
    await expect(page.locator('#outer-save')).toBeVisible();
    await expect(page.locator('#outer-publish')).toBeHidden();
  });

  for (const model of ['sketchup.dae']) {
    test(`a ${model} converts too: the converter's compiled part is served beside the page`, async ({ page }) => {
      const missing: string[] = [];
      page.on('response', (response) => {
        if (response.status() === 404) missing.push(response.url());
      });
      await page.goto(APP);
      await state(page, 'entered');
      await page.setInputFiles('#outer-file-input', resolve(process.cwd(), '..', '..', 'packages', 'ingest', 'tests', 'fixtures', model));
      await expect(page.locator('#outer-card')).toBeVisible({ timeout: 120_000 });
      expect(missing.filter((url) => url.endsWith('.wasm'))).toEqual([]);
    });
  }

  test('a file that is no model is refused in a plain sentence', async ({ page }) => {
    await page.goto(APP);
    await state(page, 'entered');
    await page.setInputFiles('#outer-file-input', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await expect(page.locator('#outer-notice')).toHaveText(STRINGS.notAModel);
  });

  // Run alone (@alone): Blender converting on every core slows anything beside it about tenfold, so CI runs this
  // after the rest, by itself, and no timing test ever shares the machine with it.
  test('a Blender file is converted in a window at the address the page names for Blender, and a second press brings it back as a world', { tag: '@alone' }, async ({ page }) => {
    test.skip(!blenderBuilt, 'this build has no Blender beside it (npm run app installs it for this machine only)');
    test.setTimeout(600_000);
    // Blender is offered only where the page names an address for it; the page as built names none.
    const app = readFileSync(resolve(process.cwd(), 'dist', 'app.html'), 'utf8');
    writeFileSync(join(pages, 'app-blender.html'), app.replace('</head>', `<meta name="webverse-blender" content="${BLENDER_ORIGIN}/"></head>`));
    /** One of Blender's two windows: at Blender's own address, never the frame address or the outer page's. */
    const isBlendWindow = (url: string, mode: string): boolean => {
      const at = new URL(url);
      return at.origin === BLENDER_ORIGIN && at.pathname === `/${IMPORT_PAGE}` && at.searchParams.get('blend') === mode;
    };
    const windows: Page[] = [];
    page.on('popup', (popup) => windows.push(popup));
    // The converter's own account of how long each part took, from whichever window says it.
    const blendTimes: string[] = [];
    page.context().on('console', (msg) => {
      if (msg.text().startsWith('[webverse] blend:')) blendTimes.push(msg.text().slice('[webverse] blend: '.length));
      // The take window's steps, and anything it reports going wrong, said if it does not close.
      else if (msg.text().startsWith('[blend-take]') || (msg.page() === windows[1] && msg.type() === 'error')) takeSteps.push(msg.text().slice(0, 200));
    });
    const takeSteps: string[] = [];
    /** Every address a window of this browser was sent to. */
    const opened: string[] = [];
    page.context().on('request', (request) => {
      if (request.isNavigationRequest()) opened.push(request.url());
    });

    await page.goto(`${OUTER}/app-blender.html`);
    await state(page, 'entered');
    await page.locator('#outer-file').click();
    await page.setInputFiles('#outer-file-input', resolve(process.cwd(), 'tests', 'fixtures', 'blend', 'probe-scene.blend'));

    // The first window. A browser opens one only on a press it has just seen; where choosing the file did not
    // count as one, the page says what to press, and that press opens it.
    const act = page.locator('#outer-notice-act');
    await expect(act).toBeVisible();
    if ((await act.textContent())?.includes(STRINGS.blendOpen)) await act.click();
    await expect.poll(() => windows.length, { timeout: 30_000 }).toBe(1);
    const converter = windows[0]!;
    await converter.waitForURL((url) => isBlendWindow(url.href, 'convert'));
    await expect(page.locator('#outer-notice')).toContainText(STRINGS.blendConverting('probe-scene.blend'));
    await expect(act).toContainText(STRINGS.blendTake);

    // It converts with no link back to this page, so it cannot say here that it has finished and does not
    // close: it ends on its own card, and stays for the visitor to close.
    // How long the conversion took is printed either way, and what the converter shows if it never got there:
    // a machine that is merely slow and a conversion that stopped are different findings.
    const convertingFrom = Date.now();
    try {
      await expect(converter.getByText('probe-scene.blend is ready.')).toBeVisible({ timeout: 540_000 });
      console.log(`[blend] the converter was ready after ${Date.now() - convertingFrom} ms; ${blendTimes.join('; ')}`);
    } catch (err) {
      const shown = await converter
        .locator('body')
        .innerText({ timeout: 5_000 })
        .catch((e: unknown) => `(could not be read: ${String(e).slice(0, 120)})`);
      console.log(`[blend] the converter was not ready after ${Date.now() - convertingFrom} ms; ${blendTimes.join('; ')}; it shows: ${shown.replace(/\s+/g, ' ').slice(0, 600)}`);
      throw err;
    }
    expect(converter.isClosed()).toBe(false);
    expect(new URL(converter.url()).origin).toBe(BLENDER_ORIGIN);
    await expect(page.locator('body')).not.toHaveAttribute(OUTER_STATE_ATTR, 'import');

    // Open it: a second window on the same host finds the world, hands it to this page, and closes itself.
    await act.click();
    await expect.poll(() => windows.length, { timeout: 30_000 }).toBe(2);
    try {
      await expect.poll(() => windows[1]!.isClosed(), { timeout: 60_000 }).toBe(true);
    } catch (err) {
      const shown = await windows[1]!
        .locator('body')
        .innerText({ timeout: 5_000 })
        .catch((e: unknown) => `(could not be read: ${String(e).slice(0, 120)})`);
      console.log(`[blend] the take window did not close; it said: ${takeSteps.join(' | ') || '(nothing)'}; it shows: ${shown.replace(/s+/g, ' ').slice(0, 300)}`);
      throw err;
    }
    // It may be gone before its address can be read, so the address is taken from what the browser asked for.
    expect(opened.some((url) => isBlendWindow(url, 'take'))).toBe(true);
    await state(page, 'import');
    await expect(page.locator('#outer-card')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('#outer-card')).toContainText(STRINGS.youAreIn('probe-scene.blend'));
  });

  test('a build with no Blender beside it says so, and opens nothing', async ({ page, context }) => {
    await context.route(`${OUTER}/blender-runtime/manifest.json`, (route) => route.fulfill({ status: 404, body: 'no' }));
    await page.goto(APP);
    await state(page, 'entered');
    await page.setInputFiles('#outer-file-input', { name: 'room.blend', mimeType: 'application/octet-stream', buffer: Buffer.from('BLENDER') });
    await expect(page.locator('#outer-notice')).toHaveText(STRINGS.blendNotHere);
  });
});

test.describe('on a phone', () => {
  // At full size on purpose, as a phone shows the page. A browser's device emulation shown at less than full size
  // delivers a touch on a cross-origin frame to the page around it whenever something of that page that takes
  // pointer events is above the frame; that is the emulator's limit, not the page's.
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('the sticks are the world frame\'s, nothing of either page is over them, and a thumb on them walks', async ({ page }) => {
    await page.goto(`${APP}${formatWorldUrlHash(OVERLOOK)}`);
    await state(page, 'entered');
    const frame = await frameAt(page, WORLD_FRAME);
    await expect(frame.locator('[data-webverse-stick="move"]')).toHaveCount(1, { timeout: 30_000 });
    await expect(frame.locator('html')).toHaveAttribute('data-webverse-touch', '');
    // Any card the page put up first is put away, as a visitor would.
    if (await page.locator('#outer-start').isVisible()) await page.locator('#outer-start').tap();
    // Nothing of the page's is left over the world: no shade behind a panel, and the frame takes touches.
    await expect(page.locator('#outer-shade')).toBeHidden();
    expect(await page.locator('#outer').getAttribute('data-catching')).toBeNull();
    expect(await page.locator('#outer-frame').evaluate((f) => getComputedStyle(f).pointerEvents)).toBe('auto');

    const centres: Record<string, { x: number; y: number }> = {};
    for (const kind of ['move', 'look']) {
      const box = (await frame.locator(`[data-webverse-stick="${kind}"]`).boundingBox())!;
      centres[kind] = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }
    const buttons = await frame.locator('[data-webverse-touch-button]').evaluateAll((all) =>
      all.filter((b) => (b as HTMLElement).offsetParent !== null).map((b) => b.getAttribute('data-webverse-touch-button')),
    );
    for (const name of buttons) {
      const box = (await frame.locator(`[data-webverse-touch-button="${name}"]`).boundingBox())!;
      centres[name ?? '?'] = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }
    // On the outer page, the topmost thing at each control is the world's frame: no bar, card or layer over it.
    for (const [name, at] of Object.entries(centres)) {
      const top = await page.evaluate(({ x, y }) => document.elementsFromPoint(x, y)[0]?.id ?? '', at);
      expect(top, name).toBe('outer-frame');
      // And in the frame, the control itself: nothing of the client's own over it either.
      const inside = await frame.evaluate(
        ({ x, y }) => {
          const hit = document.elementFromPoint(x, y);
          return hit?.closest('[data-webverse-stick],[data-webverse-touch-button]') !== null;
        },
        at,
      );
      expect(inside, name).toBe(true);
    }

    // A real held thumb on the move stick, through the outer page: the world walks.
    const before = await frame.evaluate(() => ({ ...window.__webverse!.cameraPosition }));
    const cdp = await page.context().newCDPSession(page);
    const move = centres.move!;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: move.x, y: move.y, id: 0 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: move.x, y: move.y - 60, id: 0 }] });
    await expect
      .poll(async () => {
        const now = await frame.evaluate(() => ({ ...window.__webverse!.cameraPosition }));
        return Math.hypot(now.x - before.x, now.z - before.z);
      }, { timeout: 10_000 })
      .toBeGreaterThan(0.2);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    // Nothing scrolled under the thumb.
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });
});

test.describe('the menu on a laptop', () => {
  /** The built page as a deployment that offers signing in and counts opens builds it. */
  const pageSigningIn = (): string => {
    const built = readFileSync(resolve(process.cwd(), 'dist', 'app.html'), 'utf8');
    const anchor = /<meta name="webverse-frames-domain"[^>]*>/;
    const named = built.replace(
      anchor,
      (m) => `${m}<meta name="webverse-sign-in" content="http://localhost:9/auth/who" /><meta name="webverse-count" content="http://localhost:9/count" />`,
    );
    writeFileSync(join(pages, 'app-sign-in.html'), named);
    return `${OUTER}/app-sign-in.html`;
  };

  /** Every row of the open menu can be brought into the window: the first without scrolling, the rest by scrolling the menu. */
  async function everyRowReachable(page: Page): Promise<void> {
    await page.locator('#outer-menu').click();
    const panel = page.locator('#outer-menu-panel');
    await expect(panel).toBeVisible();
    await expect(page.locator('#outer-sign-in')).toBeInViewport({ ratio: 1 });
    // What the menu hides at this width it hides on purpose: the phone's bar buttons, the rows for a window too
    // narrow for the bar's own, and the services box on a page that names no service to hand worlds to.
    const hidden = await panel.evaluate((p) =>
      [...p.children]
        .filter((c) => c.getClientRects().length === 0)
        .map((c) => ({ id: c.id, phone: c.classList.contains('outer-phone-only'), narrow: c.classList.contains('outer-narrow-only') })),
    );
    for (const h of hidden) expect(h.phone || h.narrow || h.id === 'outer-services', `hidden on purpose: ${h.id}`).toBe(true);
    const rows = panel.locator(':scope > *:visible');
    const n = await rows.count();
    expect(n).toBeGreaterThan(5);
    for (let i = 0; i < n; i++) {
      const row = rows.nth(i);
      const id = (await row.getAttribute('id')) ?? `child ${i}`;
      await row.scrollIntoViewIfNeeded({ timeout: 5_000 });
      await expect(row, id).toBeInViewport({ ratio: 1 });
      // Nothing of the bar covers it.
      const box = (await row.boundingBox())!;
      const bar = (await page.locator('#outer-bar').boundingBox())!;
      expect(box.y + box.height, `${id} clear of the bar`).toBeLessThanOrEqual(bar.y + 1);
    }
  }

  test('at 1128 by 617, Sign in is in view when the menu opens, and every row can be reached', async ({ page }) => {
    await page.setViewportSize({ width: 1128, height: 617 });
    await page.goto(pageSigningIn());
    await state(page, 'entered');
    await everyRowReachable(page);
  });

  test('zoomed out, the same', async ({ page }) => {
    await page.setViewportSize({ width: 1128, height: 617 });
    await page.goto(pageSigningIn());
    await state(page, 'entered');
    await page.evaluate(() => {
      document.documentElement.style.zoom = '0.67';
    });
    await everyRowReachable(page);
  });
});
