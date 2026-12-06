// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — a bare glb URL loads as an implicit world in a REAL
// browser. `loadWorld('/fixtures/assets/box.glb')` synthesizes the world,
// the standard 4.0 pipeline builds it (registry entry, auto-frame spawn),
// and the player stands stably near the model (hold-until-first-grounded
// keeps a floorless model explorable — no endless fall). The .veml routing
// stays pinned by every other spec; here we just re-assert one loads.
import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';

/**
 * How many DISTINCT colours the rendered frame carries, quantised to 4 bits
 * per channel so gradient banding, dithering and tone-mapping jitter do not
 * masquerade as content. An empty scene and a camera standing INSIDE an
 * opaque model both render one flat clear colour; anything actually in view
 * renders several.
 *
 * Reading pixels here follows `reflection-probe.spec.ts`, which asserts on a
 * screenshot in this same default headless browser and is green in CI.
 * Headless pixel asserts are avoided elsewhere because a screenshot taken
 * BEFORE the frame has settled can be black, so this one waits like the probe spec does, shoots the CANVAS
 * rather than the page (no DOM overlay can supply the colours), and asserts a
 * property — "more than one colour" — far coarser than any exact match.
 */
function distinctColours(png: PNG): number {
  const seen = new Set<number>();
  for (let i = 0; i < png.data.length; i += 4) {
    const r = png.data[i]! >> 4;
    const g = png.data[i + 1]! >> 4;
    const b = png.data[i + 2]! >> 4;
    seen.add((r << 8) | (g << 4) | b);
  }
  return seen.size;
}

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, {
    timeout: 30_000,
  });
}

test('a bare glb URL loads, builds, and the player holds stably at the model', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.__webverse!.loadWorld('/fixtures/assets/box.glb'));
  await page.waitForFunction(
    () => {
      const st = window.__webverse?.worldState;
      return (
        st?.loaded === true &&
        st.entities.some((e) => e.tag === 'box' && /mesh/i.test(e.type) && e.status === 'loaded')
      );
    },
    undefined,
    { timeout: 30_000 },
  );

  // The synthesized nature is observable, never hidden.
  const parse = await page.evaluate(() => window.__webverse!.lastParse);
  expect(parse?.ok).toBe(true);
  expect((parse?.warnings ?? []).map((w) => w.name)).toContain('veml:implicit-world:model-url');

  // The player is framed at the model and STABLE: two samples a second apart
  // agree (hold-until-first-grounded — no endless fall under a floorless model).
  const p1 = await page.evaluate(() => window.__webverse!.cameraPosition);
  await page.waitForTimeout(1_000);
  const p2 = await page.evaluate(() => window.__webverse!.cameraPosition);
  for (const p of [p1, p2]) {
    expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)).toBe(true);
  }
  expect(Math.abs(p2.y - p1.y)).toBeLessThan(0.5);
  // Framed near the unit box at origin (auto-frame backs off a few meters).
  expect(Math.hypot(p2.x, p2.z)).toBeLessThan(20);

  // ...and FAR ENOUGH OUT to see it. The bound above is an upper one,
  // and a camera standing INSIDE the model sits at distance ~0, which
  // satisfies it while the screen is black.
  const halfExtent = 0.5; // the fixture is a unit box at the origin
  expect(
    Math.hypot(p2.x, p2.z),
    'the camera is inside the model — nothing would be visible',
  ).toBeGreaterThan(halfExtent);

  // ...and, the assertion that actually settles it: THE FRAME
  // IS NOT BLANK.
  //
  // Every assertion above reads scene state, and scene state cannot tell a
  // world you can see from one you are standing inside. A model can load,
  // enter the scene with its meshes, materials and lights, report
  // `ready: true` — and render nothing. A pose bound narrows that gap
  // (distance rules out being inside the box) but does not close it: a camera
  // facing away, or oriented into empty space, passes every one of them.
  //
  // Only the frame disagrees, so the frame is what this asserts.
  await page.waitForTimeout(1_500); // settle, as reflection-probe.spec.ts does
  const frame = PNG.sync.read(await page.locator('#renderCanvas').screenshot());
  expect(
    distinctColours(frame),
    'the frame is a flat colour — nothing is visible',
  ).toBeGreaterThan(1);
});

test('step ON the model, then OFF it: the player holds, never falls (#163)', async ({ page }) => {
  // The spec above samples the SPAWN pose and never crosses the latch. This
  // one does what a visitor does: stand on the model (which must not
  // disarm hold-until-first-grounded for good), step off it, and watch. The
  // failure it guards is an unbounded fall, with a page reload the only way
  // out.
  await boot(page);
  await page.evaluate(() => window.__webverse!.loadWorld('/fixtures/assets/box.glb'));
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, {
    timeout: 30_000,
  });
  await page.waitForTimeout(1_000);

  const read = () =>
    page.evaluate(() => ({
      y: window.__webverse!.feetPosition.y,
      grounded: window.__webverse!.everGrounded,
      holding: window.__webverse!.holding,
    }));

  // B: stand ON the unit box (top y=0.5) — drop from just above it.
  await page.evaluate(() => window.__webverse!.teleportFeet(0, 1.2, 0));
  await page.waitForTimeout(1_500);
  const on = await read();
  expect(on.grounded, 'never contacted the model — the scenario did not start').toBe(true);
  expect(on.y).toBeCloseTo(0.5, 1);

  // C: step OFF into empty space at the same height.
  await page.evaluate(() => window.__webverse!.teleportFeet(30, 1.2, 0));
  await page.waitForTimeout(1_000);
  const off1 = await read();
  await page.waitForTimeout(1_500);
  const off2 = await read();
  expect(off1.holding, 'gravity applied with nothing below — the latch is still one-way').toBe(true);
  expect(off2.y, 'still falling 2.5 s after stepping off').toBeCloseTo(off1.y, 2);
  expect(off2.y).toBeGreaterThan(0); // never went below the model's base

  // D: back OVER the model — gravity resumes and the player lands on it.
  await page.evaluate(() => window.__webverse!.teleportFeet(0, 3, 0));
  await page.waitForTimeout(2_000);
  const back = await read();
  expect(back.holding).toBe(false);
  expect(back.y).toBeCloseTo(0.5, 1);
});

test('a .veml world still loads through the unchanged routing (pin)', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.__webverse!.loadWorld('/fixtures/embedded-light.veml'));
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, {
    timeout: 30_000,
  });
  const parse = await page.evaluate(() => window.__webverse!.lastParse);
  expect(parse?.ok).toBe(true);
  expect((parse?.warnings ?? []).map((w) => w.name)).not.toContain('veml:implicit-world:model-url');
});
