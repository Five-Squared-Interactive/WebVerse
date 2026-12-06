// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — physics, against the BUILT dist/ in a real browser. Fixture staged
// same-origin by globalSetup: /fixtures/physics-world.veml, whose script makes
// a crate Physical.
//
// Asserts:
//  (a) the world is entered within two seconds — the engine is not on the
//      fast path; it loads after entry, when the script asks for a body;
//  (b) the physics chunk and its wasm ARE fetched, same-origin, the engine
//      reports ready with one dynamic body, and the crate comes to rest on
//      the floor (not through it, not hanging in the air);
//  (c) a world that never asks for a body never fetches either (the budget
//      guarantee, both directions; the walking specs audit the same).
import { expect, test, type Page } from '@playwright/test';
import { entryMs } from './entryBudget';

/**
 * How many times slower the page's processor is made, from PHYSICS_CPU_SLOWDOWN: unset or 1 is as it is. With it
 * at 4 or more a quiet computer enters the world as late as a busy one, so the two-second line can be seen to fail.
 */
const CPU_SLOWDOWN = Number(process.env['PHYSICS_CPU_SLOWDOWN'] ?? '1');
/**
 * PHYSICS_FETCH_LATE_MS makes every request the page sends answer that much later: a static server shared with
 * another worker's test, or a disk that is busy. Entering a world is a chain of fetches (the document, its script,
 * the script engine and its wasm), so this is what stretches it; slowing the page's processor barely does.
 */
const FETCH_LATE_MS = Number(process.env['PHYSICS_FETCH_LATE_MS'] ?? '0');

async function boot(page: Page): Promise<void> {
  if (CPU_SLOWDOWN > 1) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN });
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  // From here on, once the app itself is up: the load being measured is what waits.
  if (FETCH_LATE_MS > 0) {
    await page.route('**/*', async (route) => {
      await new Promise((r) => setTimeout(r, FETCH_LATE_MS));
      await route.continue();
    });
  }
}

async function loadWorld(page: Page, url: string, match: string): Promise<void> {
  await page.evaluate((u) => window.__webverse!.loadWorld(u), url);
  await page.waitForFunction(
    (m) => window.__webverse?.worldState?.loaded === true && !!window.__webverse.worldState.url?.includes(m),
    match,
    { timeout: 30_000 },
  );
}

async function waitForLog(page: Page, sentinel: string, timeout = 30_000): Promise<void> {
  await page.waitForFunction(
    (s) => (window.__webverse?.worldState?.scriptReport?.testLog ?? []).some((l) => l.startsWith(s)),
    sentinel,
    { timeout },
  );
}

const PHYSICS_RE = /havok|physics/i;

// Run alone (@alone): this test holds the world to entering within two seconds, a promise that can only be judged on
// a worker with the machine to itself. Beside another worker's test the same world has entered in 0.8 to 3.2 s.
test('a Physical crate falls onto the floor through the code-split engine, and the world still enters in under two seconds', { tag: '@alone' }, async ({ page }) => {
  test.setTimeout(90_000);
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));

  await boot(page);
  const startedAt = await page.evaluate(() => performance.now());
  await loadWorld(page, '/fixtures/physics-world.veml', 'physics-world');
  const enteredAt = await page.evaluate(
    () => window.__webverse!.lifecycleLog.find((e) => e.kind === 'world-entered' && (e.url ?? '').includes('physics-world'))?.at,
  );
  expect(enteredAt).toBeDefined();
  expect(await entryMs(page, 'physics-world', startedAt)).toBeLessThan(2_000);

  await waitForLog(page, 'physics-ready=1');
  await page.waitForFunction(() => window.__webverse!.worldState.physics.engine === 'ready', undefined, { timeout: 20_000 });
  expect(await page.evaluate(() => window.__webverse!.worldState.physics.dynamic)).toBeGreaterThanOrEqual(1);
  expect(requestedUrls.some((u) => /physicsChunk-.*\.js/.test(u))).toBe(true);
  expect(requestedUrls.some((u) => /HavokPhysics.*\.wasm/.test(u))).toBe(true);
  // Every request stayed on this origin: the wasm ships with the client.
  const origin = new URL(page.url()).origin;
  expect(requestedUrls.filter((u) => /^https?:/.test(u) && new URL(u).origin !== origin)).toEqual([]);

  await waitForLog(page, 'rest-y=');
  const line = (await page.evaluate(() => window.__webverse!.worldState.scriptReport.testLog)).find((l) => l.startsWith('rest-y='))!;
  const restY = Number(line.slice('rest-y='.length));
  expect(restY).toBeGreaterThan(0.3); // not through the floor (its top is at y=0; the crate is 1 m tall)
  expect(restY).toBeLessThan(0.8); // not hanging where it was made
});

test('a world that asks for no body never fetches the engine', async ({ page }) => {
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));
  await boot(page);
  await loadWorld(page, '/fixtures/background-color.veml', 'background-color');
  expect(await page.evaluate(() => window.__webverse!.worldState.physics.engine)).toBe('none');
  expect(requestedUrls.filter((u) => PHYSICS_RE.test(u))).toEqual([]);
});
