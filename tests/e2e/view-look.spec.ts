// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — the look of the view for a world with no planet (client-hints,
// hints:view), and a high-dynamic-range panorama as its sky, against the
// BUILT dist/. No pixel assertions (headless WebGL flakes to black): what is
// asserted is what the page fetched and what it said.
//
//   /fixtures/view-look.veml   a Radiance sky, bloom, a fixed exposure, a flare
//   /fixtures/view-plain.veml  the same world asking for no look
//
//  (a) the plain world draws its high-dynamic-range sky and fetches nothing
//      of the look: not its module, not the bloom's, not the exposure's.
//  (b) the world that asks fetches the look's module, the bloom and flare
//      chunk and the exposure chunk, and draws without an error.
//  (c) on a device that affords neither bloom nor exposure, the same world
//      fetches the flare's chunk only: the look is less, the world is whole.
import { expect, test, type Page } from '@playwright/test';
import { lookComplaints } from './consoleComplaints';

const CHUNK = {
  look: /viewLook-.*\.js/,
  effects: /sunEffectsChunk-.*\.js/,
  eye: /eyeChunk-.*\.js/,
  grade: /gradeFocusChunk-.*\.js/,
};

async function open(page: Page, world: string, quality: 'low' | 'high'): Promise<{ requested: string[]; said: string[] }> {
  const requested: string[] = [];
  const said: string[] = [];
  page.on('request', (req) => requested.push(req.url()));
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') said.push(m.text());
  });
  page.on('pageerror', (e) => said.push(e.message));
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  // A headless browser starts on the lowest tier; the tier is the visitor's to set.
  await page.evaluate((q) => window.__webverse!.applySettings({ graphics: { quality: q } }), quality);
  await page.evaluate((u) => window.__webverse!.loadWorld(u), world);
  await page.waitForFunction((u) => window.__webverse?.worldState?.loaded === true && window.__webverse.worldState.url?.includes(u.replace(/^\//, '')), world, { timeout: 30_000 });
  return { requested, said };
}

const fetched = (requested: string[], chunk: RegExp): boolean => requested.some((u) => chunk.test(u));
/** What the page said that is about the sky or the look. */
const complaints = lookComplaints;

test('a world that asks for no look draws its high-dynamic-range sky and fetches nothing of the look', async ({ page }) => {
  const { requested, said } = await open(page, '/fixtures/view-plain.veml', 'high');
  const bg = await page.evaluate(() => window.__webverse!.worldState.background);
  expect(bg.kind).toBe('panorama');
  expect(bg.panorama).toBe(true);
  // The sky is not read as a picture, so the world is lit by the neutral environment.
  expect(bg.hasEnvironmentTexture).toBe(true);
  expect(requested.some((u) => u.endsWith('/fixtures/view-look-sky.hdr'))).toBe(true);
  await page.waitForTimeout(1500);
  for (const [name, chunk] of Object.entries(CHUNK)) expect(fetched(requested, chunk), name).toBe(false);
  expect(complaints(said)).toEqual([]);
});

test('a world that asks for bloom, an exposure and a flare is drawn with them, by the chunks a planet uses', async ({ page }) => {
  const { requested, said } = await open(page, '/fixtures/view-look.veml', 'high');
  await expect.poll(() => fetched(requested, CHUNK.look), { timeout: 15_000 }).toBe(true);
  await expect.poll(() => fetched(requested, CHUNK.effects), { timeout: 15_000 }).toBe(true);
  await expect.poll(() => fetched(requested, CHUNK.eye), { timeout: 15_000 }).toBe(true);
  // No grade was asked for.
  expect(fetched(requested, CHUNK.grade)).toBe(false);
  // Some frames with the passes on the camera.
  await page.waitForTimeout(2000);
  expect(complaints(said)).toEqual([]);
});

test('on a device that affords neither bloom nor exposure the world is whole and only the flare is fetched', async ({ page }) => {
  const { requested, said } = await open(page, '/fixtures/view-look.veml', 'low');
  await expect.poll(() => fetched(requested, CHUNK.effects), { timeout: 15_000 }).toBe(true);
  await page.waitForTimeout(1500);
  expect(fetched(requested, CHUNK.eye)).toBe(false);
  expect(complaints(said)).toEqual([]);
});
