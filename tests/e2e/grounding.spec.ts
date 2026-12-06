// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — grounding that never falls forever, against the BUILT
// dist/ on the no-fallback static server, in fixture mode (?test-grounding=1).
// Poll-based waitForFunction on the window.__webverse hook only — no pixel
// assertions headlessly (headless WebGL flakes to black). No pointer lock needed:
// grounding is input-independent.
//
// Fixture geometry (src/scene/groundingFixtures.ts — code-split, fetched
// only under ?test-grounding=1):
//   spawn feet (0, 6, 0) over NO walkable ground (hold-until-first-grounded)
//   backdrop plane at y=3 — visible, NON-walkable, NON-collidable (never ground)
//   delayed floor (top y=0) streams in after ~1.5 s and becomes walkable
//   tall column at x=10, z=0 spanning x∈[9,11], top y=50 (wrap landing target)
import { expect, test, type Page } from '@playwright/test';

const FIXTURE_URL = '/?test-grounding=1';

async function bootFixtures(page: Page): Promise<void> {
  await page.goto(FIXTURE_URL);
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, {
    timeout: 30_000,
  });
}

test('AC1+AC2: holds spawn height over a non-walkable backdrop, then lands on the streamed floor', async ({
  page,
}) => {
  // Request audit for the WHOLE session — the fixtures are procedural, so
  // nothing new may be fetched (and never a physics chunk; same machinery as
  // tests/e2e/walk.spec.ts).
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));

  await bootFixtures(page);

  // HOLD (AC 1): the floor has not "finished loading" yet. Sample the feet
  // height in-page for 600 ms (well inside the 1.5 s fixture delay): it must
  // stay EXACTLY at spawn height 6 — no drift — even though the backdrop
  // mesh sits below at y=3 (AC 2: never ground, so the hold does not end).
  const holdWindow = await page.evaluate(async () => {
    const samples: { y: number; holding: boolean; everGrounded: boolean }[] = [];
    const t0 = performance.now();
    while (performance.now() - t0 < 600) {
      const s = window.__webverse!;
      samples.push({
        y: s.feetPosition.y,
        holding: s.holding,
        everGrounded: s.everGrounded,
      });
      await new Promise((r) => setTimeout(r, 50));
    }
    return samples;
  });
  expect(holdWindow.length).toBeGreaterThan(5);
  for (const s of holdWindow) {
    expect(Math.abs(s.y - 6)).toBeLessThan(1e-6); // held, zero drift (unit tier pins EXACT)
    expect(s.holding).toBe(true);
    expect(s.everGrounded).toBe(false);
  }

  // LANDING: once the delayed floor streams in, the hold releases; the
  // player falls THROUGH the non-collidable, non-walkable backdrop at y=3
  // and comes to rest on the real floor at y=0 (eye 1.75).
  await page.waitForFunction(
    () => {
      const s = window.__webverse;
      return (
        s !== undefined && s.everGrounded === true && Math.abs(s.feetPosition.y) < 0.05
      );
    },
    undefined,
    { timeout: 15_000 },
  );
  const rest = await page.evaluate(() => ({
    feetY: window.__webverse!.feetPosition.y,
    cameraY: window.__webverse!.cameraPosition.y,
    holding: window.__webverse!.holding,
  }));
  // The only rest height ever observed is real walkable geometry: the feet
  // sit at the floor (0), far below the backdrop plane (3) — the player was
  // never "standing on the sky" (AC 2).
  expect(Math.abs(rest.feetY)).toBeLessThan(0.05);
  expect(rest.cameraY).toBeGreaterThan(1.7);
  expect(rest.cameraY).toBeLessThan(1.8);
  expect(rest.holding).toBe(false);

  // Re-assert after another second: at rest, not oscillating between the
  // backdrop and the floor.
  await page.waitForTimeout(1_000);
  const still = await page.evaluate(() => window.__webverse!.feetPosition.y);
  expect(Math.abs(still)).toBeLessThan(0.05);

  // Whole-session audit: no physics chunk (regex mirrors PHYSICS_RE in
  // tests/requirements/fr7-desktop-locomotion.test.ts) and no off-origin
  // request. The grounding CONTROLLER machinery is main-bundle code; the
  // fixture scene is NOT — it is code-split and this session must fetch its
  // chunk (positive assert: the split is real and the request stays
  // same-origin, covered by the origin audit below).
  expect(requestedUrls.filter((u) => /havok|physics|ammo|cannon|rapier|jolt/i.test(u))).toEqual(
    [],
  );
  expect(requestedUrls.some((u) => /groundingFixtures-/.test(u))).toBe(true);
  const origin = new URL(page.url()).origin;
  expect(
    requestedUrls.filter((u) => /^https?:/i.test(u) && new URL(u).origin !== origin),
  ).toEqual([]);
});

test('AC3: falling below −8192 and rising above +8192 both relocate through the opposite bound and land on the column', async ({
  page,
}) => {
  await bootFixtures(page);

  // Ground first (everGrounded latch) — the wrap semantics under test are
  // the POST-first-grounding rules; the fixture floor lands us at y≈0.
  await page.waitForFunction(
    () =>
      window.__webverse !== undefined &&
      window.__webverse.everGrounded === true &&
      Math.abs(window.__webverse.feetPosition.y) < 0.05,
    undefined,
    { timeout: 15_000 },
  );

  // BELOW-MIN: teleport under the floor of the world at the column's x
  // (x=9.5 ∈ [9,11]). Next tick: y < −8192 → re-enter at maxHeight−1 = 8191
  // → land on the column top (y=50): the wrap re-enters from the top and
  // lands on whatever geometry is in the column.
  await page.evaluate(() => window.__webverse!.teleportFeet(9.5, -8200, 0));
  await page.waitForFunction(
    () => {
      const s = window.__webverse;
      return (
        s !== undefined &&
        Math.abs(s.feetPosition.y - 50) < 0.05 &&
        Math.abs(s.feetPosition.x - 9.5) < 0.01
      );
    },
    undefined,
    { timeout: 5_000 },
  );

  // ABOVE-MAX: from the column top, teleport above the ceiling of the world
  // at a DIFFERENT x within the column (proves this is a fresh relocate, not
  // a stale read). Next tick: y > +8192 → re-enter at minHeight+1 = −8191 →
  // the relocate-tick landing places the feet on the column top again (same
  // C.2-deviation landing branch as below-min; the un-bury snap never runs
  // on a relocate tick).
  await page.evaluate(() => window.__webverse!.teleportFeet(10.5, 8200, 0));
  await page.waitForFunction(
    () => {
      const s = window.__webverse;
      return (
        s !== undefined &&
        Math.abs(s.feetPosition.y - 50) < 0.05 &&
        Math.abs(s.feetPosition.x - 10.5) < 0.01
      );
    },
    undefined,
    { timeout: 5_000 },
  );

  // Standing stably on the column afterwards (collidable walkable): another
  // 500 ms changes nothing.
  await page.waitForTimeout(500);
  const rest = await page.evaluate(() => ({
    y: window.__webverse!.feetPosition.y,
    everGrounded: window.__webverse!.everGrounded,
  }));
  expect(Math.abs(rest.y - 50)).toBeLessThan(0.05);
  expect(rest.everGrounded).toBe(true);
});
