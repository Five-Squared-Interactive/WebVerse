// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — desktop first-person walking against the BUILT dist/ on
// the no-fallback static server. Poll-based waitForFunction on the
// window.__webverse hook only — no pixel assertions headlessly
// (headless WebGL flakes to black). Runs on the WebGL2 fallback path in headless;
// locomotion is engine-path-independent.
//
// Scene geometry this spec depends on (src/scene/testScene.ts):
//   spawn feet (0, ~1.5, -6) on a 4×4 platform whose top is y=1.5 (eye ~3.25)
//   ledge edge at z=-4 → ground y=0 below (eye rest ~1.75)
//   1 m box at (0, 0.5, 0) → near face z=-0.5, capsule stops ~z=-0.8
import { expect, test, type Page } from '@playwright/test';

async function bootAndLock(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, {
    timeout: 30_000,
  });
  await page.click('#renderCanvas');
  await page.waitForFunction(() => window.__webverse?.pointerLocked === true, undefined, {
    timeout: 5_000,
  });
}

test('AC1: pointer lock, canvas focus, WASD at 3 m/s, mouse-look, eye height', async ({
  page,
}) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, {
    timeout: 30_000,
  });

  // Canvas keyboard focus via tabindex + focus-on-load (before any click).
  const focusState = await page.evaluate(() => ({
    activeId: document.activeElement?.id ?? null,
    tabindex: document.getElementById('renderCanvas')?.getAttribute('tabindex') ?? null,
  }));
  expect(focusState.activeId).toBe('renderCanvas');
  expect(focusState.tabindex).toBe('0');

  // Click the canvas → pointer lock engages.
  await page.click('#renderCanvas');
  await page.waitForFunction(() => window.__webverse?.pointerLocked === true, undefined, {
    timeout: 5_000,
  });
  const lockedOnCanvas = await page.evaluate(
    () => document.pointerLockElement === document.getElementById('renderCanvas'),
  );
  expect(lockedOnCanvas).toBe(true);

  // Eye height at spawn: standing on the platform (top y=1.5) → eye ≈ 3.25.
  const spawn = await page.evaluate(() => window.__webverse!.cameraPosition);
  expect(spawn.y).toBeGreaterThan(3.1);
  expect(spawn.y).toBeLessThan(3.4);

  // Hold W and measure the horizontal speed INSIDE the page (frame-accurate
  // clock, no protocol latency in the elapsed time). 700 ms, not longer: the
  // platform top ends at z=-4 (capsule contact until z≈-3.7); from spawn
  // z=-6 at 3 m/s the capsule leaves the ledge at ~766 ms, and the speed
  // sample must be pure ground walking, not part free fall (1.2 review).
  await page.keyboard.down('w');
  const measured = await page.evaluate(async () => {
    const p0 = { ...window.__webverse!.cameraPosition };
    const t0 = performance.now();
    await new Promise((r) => setTimeout(r, 700));
    const p1 = window.__webverse!.cameraPosition;
    const t1 = performance.now();
    return {
      speed: Math.hypot(p1.x - p0.x, p1.z - p0.z) / ((t1 - t0) / 1000),
      dz: p1.z - p0.z,
      dx: p1.x - p0.x,
    };
  });
  await page.keyboard.up('w');

  // Default walk speed 3 m/s (generous tolerance for frame timing).
  expect(measured.speed).toBeGreaterThan(2.5);
  expect(measured.speed).toBeLessThan(3.5);
  // Facing +Z at spawn: forward is +Z, no sideways drift.
  expect(measured.dz).toBeGreaterThan(0);
  expect(Math.abs(measured.dx)).toBeLessThan(0.1);

  // Mouse-look: synthetic pointer-lock deltas (Playwright's mouse.move does
  // not deliver movementX/Y reliably; dispatch MouseEvents with the deltas —
  // the first event after lock acquisition is dropped by design, so send
  // several).
  const before = await page.evaluate(() => ({
    yaw: window.__webverse!.yaw,
    pitch: window.__webverse!.pitch,
  }));
  await page.evaluate(() => {
    for (let i = 0; i < 4; i++) {
      document.dispatchEvent(
        new MouseEvent('mousemove', {
          movementX: 60,
          movementY: 25,
        } as MouseEventInit),
      );
    }
  });
  await page.waitForFunction(
    (prev) =>
      window.__webverse !== undefined &&
      Math.abs(window.__webverse.yaw - prev.yaw) > 0.05 &&
      Math.abs(window.__webverse.pitch - prev.pitch) > 0.02,
    before,
    { timeout: 5_000 },
  );
  const after = await page.evaluate(() => ({
    yaw: window.__webverse!.yaw,
    pitch: window.__webverse!.pitch,
  }));
  // movementX right → yaw increases (turn right); movementY down → pitch
  // increases (look down) — Babylon LH camera.rotation convention.
  expect(after.yaw).toBeGreaterThan(before.yaw);
  expect(after.pitch).toBeGreaterThan(before.pitch);
});

test('AC2+AC3: ledge gravity rest, collision blocking, and no physics chunk fetched', async ({
  page,
}) => {
  // Request audit for the WHOLE session — the AC's "no physics engine
  // loaded (verified: no Havok chunk fetched)" claim.
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));

  await bootAndLock(page);

  // Walk forward: off the ledge (z=-4), gravity brings us to rest on the
  // ground below — eye settles at 1.75 (AC 3).
  await page.keyboard.down('w');
  await page.waitForFunction(
    () => {
      const p = window.__webverse?.cameraPosition;
      return p !== undefined && Math.abs(p.y - 1.75) < 0.05;
    },
    undefined,
    { timeout: 15_000 },
  );

  // Keep walking into the 1 m box at the origin (near face z=-0.5): the
  // capsule (radius 0.3) must stop against it and never pass through (AC 2).
  await page.waitForFunction(
    () => {
      const p = window.__webverse?.cameraPosition;
      return p !== undefined && p.z > -1.2;
    },
    undefined,
    { timeout: 15_000 },
  );
  // Two more seconds of held W: without collision this overshoots past the
  // box (z > +1); with collision we stay on the near side.
  await page.waitForTimeout(2_000);
  const blocked = await page.evaluate(() => window.__webverse!.cameraPosition);
  await page.keyboard.up('w');

  expect(blocked.z).toBeLessThan(-0.5); // never through (box near face)
  expect(blocked.z).toBeGreaterThan(-1.2); // pressed against it, not stuck early
  expect(Math.abs(blocked.y - 1.75)).toBeLessThan(0.05); // still at rest on the ground

  // No physics engine was ever fetched — not Havok, not any physics chunk
  // (regex mirrors PHYSICS_RE in tests/requirements/fr7-desktop-locomotion.ts;
  // 1.2 review widened both with rapier|jolt).
  const physicsRequests = requestedUrls.filter((u) =>
    /havok|physics|ammo|cannon|rapier|jolt/i.test(u),
  );
  expect(physicsRequests).toEqual([]);

  // No unexpected chunk beyond the deployed file set: every request the
  // whole session made stayed on the static server's origin — a physics wasm
  // or engine pulled from a CDN would show up here even if its URL dodged
  // the name regex.
  const origin = new URL(page.url()).origin;
  const offOrigin = requestedUrls.filter(
    (u) => /^https?:/i.test(u) && new URL(u).origin !== origin,
  );
  expect(offOrigin).toEqual([]);
});
