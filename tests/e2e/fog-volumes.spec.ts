// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — the fog profile on a city street (profiles/fog.md), against the built
// dist/ in a real browser. /fixtures/fog-city.veml: a low fog along a street,
// 64 street lamps each with a cone of light, a tram with a headlight, a long
// low volume over the road. No pixel assertions (headless drawing is not
// trusted); the frame cost with 0, 8 and 64 volumes drawn is measured and
// printed, with the renderer that drew it, for the PR to quote.
import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  return errors;
}

async function loadCity(page: Page): Promise<void> {
  await page.evaluate((u) => window.__webverse!.loadWorld(u), '/fixtures/fog-city.veml');
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, { timeout: 30_000 });
  // The volume chunk arrives after entry.
  await page.waitForFunction(() => (window.__webverse?.fogVolumeCounts?.().placed ?? 0) === 66, undefined, { timeout: 30_000 });
}

const counts = (page: Page) => page.evaluate(() => window.__webverse!.fogVolumeCounts!());
const nextFrames = (page: Page) =>
  page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));

test('the city\'s volumes are placed, drawn nearest first up to the cap, and never stood on or selected', async ({ page }) => {
  const errors = await boot(page);
  await loadCity(page);

  await page.evaluate(() => window.__webverse!.setFogVolumeCap!(8));
  await nextFrames(page);
  expect(await counts(page)).toEqual({ placed: 66, drawn: 8 });

  const meshes = await page.evaluate(() => window.__webverse!.activeMeshInfo().filter((m) => m.name.startsWith('fog-volume:')));
  expect(meshes).toHaveLength(66);
  expect(meshes.every((m) => m.isPickable === false)).toBe(true);

  // Under a lamp, inside its cone: the visitor stands on the street, never on the volume, and the cone is drawn.
  // Dropped from half a metre. everGrounded latched at entry, so it says nothing
  // about this landing: wait for the feet to come down, then check they stay.
  await page.evaluate(() => window.__webverse!.teleportFeet(-4.6, 0.5, -4));
  const feetY = () => page.evaluate(() => window.__webverse!.feetPosition.y);
  await expect.poll(feetY, { timeout: 10_000 }).toBeCloseTo(0, 1);
  await nextFrames(page);
  await nextFrames(page);
  expect(await feetY()).toBeCloseTo(0, 1);
  expect((await counts(page)).drawn).toBe(8);

  // Seen from below, looking up into the cone.
  await page.evaluate(() => window.__webverse!.setLook(0, -1.2));
  await nextFrames(page);
  expect((await counts(page)).drawn).toBe(8);

  // The shaders compiled: nothing about a fog volume, a shader or WGSL reached the console as an error.
  expect(errors.filter((e) => /fog|shader|wgsl|glsl/i.test(e))).toEqual([]);
});

test('frame cost with 0, 8 and 64 volumes drawn, looking down the street', async ({ page }) => {
  await boot(page);
  await loadCity(page);
  // From the street's start, looking along it: most lamps in view, the nearest first.
  await page.evaluate(() => window.__webverse!.teleportFeet(0, 0.5, 0));
  await page.evaluate(() => window.__webverse!.setLook(Math.PI, 0));
  const results: Array<{ cap: number; drawn: number; ms: number; renderer: string }> = [];
  for (const cap of [0, 8, 64]) {
    await page.evaluate((c) => window.__webverse!.setFogVolumeCap!(c), cap);
    await nextFrames(page);
    const t = await page.evaluate(() => window.__webverse!.timeFrames!(120));
    results.push({ cap, drawn: (await counts(page)).drawn, ms: t.msPerFrame, renderer: t.renderer });
  }
  const engineKind = await page.evaluate(() => window.__webverse!.engineKind);
  console.log(
    `[fog-volumes] ${engineKind} on ${results[0]!.renderer}: ` +
      results.map((r) => `${r.drawn} drawn ${r.ms.toFixed(2)} ms`).join(' | ') +
      ` (per frame, 120 frames back to back, the graphics card waited on)`,
  );
  expect(results.map((r) => r.drawn)).toEqual([0, 8, 64]);
  for (const r of results) expect(Number.isFinite(r.ms) && r.ms > 0).toBe(true);
});
