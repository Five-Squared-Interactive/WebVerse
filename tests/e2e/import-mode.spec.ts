// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — a SketchUp file chosen in the menu's Import section is converted in
// the tab and opens as a world; the stage then says what it understood and
// offers the folder. A .blend is refused with its reason.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const TRUCK = resolve(process.cwd(), '..', '..', 'packages', 'ingest', 'tests', 'fixtures', 'truck.skp');
const COLLADA = resolve(process.cwd(), '..', '..', 'packages', 'ingest', 'tests', 'fixtures', 'sketchup.dae');

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  // The import doors mount after boot.
  await page.waitForSelector('[data-webverse-import-input]', { state: 'attached', timeout: 30_000 });
}

test('a Collada file converts in the built page: the converter finds its WebAssembly file', async ({ page }) => {
  await boot(page);
  await page.setInputFiles('[data-webverse-import-input]', COLLADA);
  const card = page.locator('[data-webverse-import]');
  await expect(card).toHaveAttribute('data-state', 'opened', { timeout: 120_000 });
  await page.waitForFunction(
    () => {
      const st = window.__webverse?.worldState;
      return st?.loaded === true && st.entities.some((e) => /mesh/i.test(e.type) && e.status === 'loaded');
    },
    undefined,
    { timeout: 60_000 },
  );
});

// The deployment names where rooms meet; a world made here is then a room of
// its own. The second page opens the same world's document, as someone
// handed its address would, and the two meet through the real rendezvous
// that globalSetup started.
test('a world made on the page is a shared room: a second page that opens it meets the first', async ({ browser }) => {
  let rendezvous: string | null = null;
  try {
    rendezvous = (JSON.parse(readFileSync(resolve(process.cwd(), 'dist', 'fixtures', 'rendezvous-host.json'), 'utf-8')) as { url: string | null }).url;
  } catch {
    rendezvous = null;
  }
  test.skip(!rendezvous, 'rendezvous not started in globalSetup');
  const context = await browser.newContext();
  try {
    await context.route('**/webverse.config.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ rooms: { address: rendezvous } }) }));
    const sync = (p: Page) => p.evaluate(() => window.__webverse?.worldState?.sync ?? null);
    const POLL = { intervals: [100], timeout: 30_000 };

    const maker = await context.newPage();
    await boot(maker);
    await maker.setInputFiles('[data-webverse-import-input]', COLLADA);
    await expect(maker.locator('[data-webverse-import]')).toHaveAttribute('data-state', 'opened', { timeout: 120_000 });
    await expect.poll(async () => (await sync(maker))?.attached, POLL).toBe(true);
    const room = (await sync(maker))!.session;
    expect(room).toMatch(/^room-[0-9a-f]{16}$/);

    const documentUrl = await maker.evaluate(() => window.__webverse!.worldState!.url!);
    const visitor = await context.newPage();
    await visitor.goto('/');
    await visitor.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
    await visitor.evaluate((u) => window.__webverse!.loadWorld(u), documentUrl);
    await expect.poll(async () => (await Promise.all([sync(maker), sync(visitor)]))[1]?.attached, POLL).toBe(true);

    const [m, v] = await Promise.all([sync(maker), sync(visitor)]);
    expect(v!.session).toBe(room);
    expect(v!.member).not.toBe(m!.member);
    await expect.poll(async () => (await Promise.all([sync(maker), sync(visitor)]))[1]?.mirrors, POLL).toContain(`worldsync:member:${m!.member}`);
    await expect.poll(async () => (await Promise.all([sync(maker), sync(visitor)]))[0]?.mirrors, POLL).toContain(`worldsync:member:${v!.member}`);
  } finally {
    await context.close();
  }
});

test('a .skp chosen from the menu converts in the tab, opens, and offers the folder', async ({ page }) => {
  await boot(page);
  await page.setInputFiles('[data-webverse-import-input]', TRUCK);
  const card = page.locator('[data-webverse-import]');
  await expect(card).toHaveAttribute('data-state', 'converting');
  await expect(card).toHaveAttribute('data-state', 'opened', { timeout: 120_000 });
  // The world is the converted truck: a mesh entity loaded, the start from a scene.
  await page.waitForFunction(
    () => {
      const st = window.__webverse?.worldState;
      return st?.loaded === true && st.entities.some((e) => /mesh/i.test(e.type) && e.status === 'loaded');
    },
    undefined,
    { timeout: 60_000 },
  );
  const summary = await card.locator('[data-webverse-import-summary]').innerText();
  expect(summary).toMatch(/Start: the scene/);
  expect(summary).toMatch(/textures/);
  await expect(card.getByRole('button', { name: /Save as VEML|Download as zip/ })).toBeVisible();
  // The address bar names no world: this one lives in the tab until saved.
  expect(await page.evaluate(() => window.location.hash)).toBe('');
});

test('a listing linked on the app address is fetched and opens like a dropped file, and the link is consumed', async ({ page }) => {
  // The listing and the file answer from the page's own origin, as a program
  // on the person's machine would serve them from 127.0.0.1.
  const truck = readFileSync(TRUCK);
  await page.route('**/linked/import.json', (route) =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify({ files: [{ name: 'truck.skp', url: new URL('/linked/truck.skp', route.request().url()).href }] }) }),
  );
  await page.route('**/linked/truck.skp', (route) => route.fulfill({ contentType: 'application/octet-stream', body: truck }));
  await page.goto('/');
  const listing = await page.evaluate(() => new URL('/linked/import.json', window.location.href).href);
  await page.goto(`/?import=${encodeURIComponent(listing)}`);
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  const card = page.locator('[data-webverse-import]');
  await expect(card).toHaveAttribute('data-state', 'opened', { timeout: 120_000 });
  await expect(card.locator('[data-webverse-import-summary]')).toContainText('Start: the scene');
  // Consumed: a reload would not import again, and no world is named.
  expect(await page.evaluate(() => window.location.search)).toBe('');
  expect(await page.evaluate(() => window.location.hash)).toBe('');
});

test('a file that is not a model is refused with the reason', async ({ page }) => {
  await boot(page);
  await page.setInputFiles('[data-webverse-import-input]', {
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: readFileSync(TRUCK).subarray(0, 64),
  });
  const card = page.locator('[data-webverse-import]');
  await expect(card).toHaveAttribute('data-state', 'failed');
  await expect(card).toContainText('No model');
  await expect(card).toContainText('.skp');
});
