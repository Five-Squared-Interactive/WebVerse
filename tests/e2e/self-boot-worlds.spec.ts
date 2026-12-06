// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — the ERGONOMICS VALIDATION. Three real worlds authored
// in the dialect as self-booting HTML, each opened DIRECTLY (page.goto the .html —
// no #world-url, no app shell) via the self-boot path, each rendering +
// walkable. World 1 hand-authored (breadth showcase: primitives + aliases + a glb
// mesh + light + UI text + a portal); World 2 authored BLIND by an LLM from the
// reference doc alone (Lantern Plaza); World 3 the third corner (a veml-sky
// procedural-sky outdoor + a portal pair). Poll window.__webverse only (no pixel
// asserts — headless WebGL flakes to black). Fixtures staged same-origin by globalSetup.ts;
// dist/webverse-boot.js built by the second Vite pass; assets/box.glb staged.
import { expect, test, type Page } from '@playwright/test';

async function waitReady(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, {
    timeout: 30_000,
  });
}

async function walkAndStayGrounded(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__webverse?.everGrounded === true, undefined, { timeout: 20_000 });
  const before = await page.evaluate(() => window.__webverse!.feetPosition);
  expect(Math.abs(before.y)).toBeLessThan(1.5);
  await page.click('#renderCanvas');
  await page.waitForFunction(() => window.__webverse?.pointerLocked === true, undefined, { timeout: 5_000 });
  await page.keyboard.down('w');
  await page.waitForTimeout(1_000);
  await page.keyboard.up('w');
  const after = await page.evaluate(() => window.__webverse!.feetPosition);
  expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeGreaterThan(0.3);
  expect(Math.abs(after.y)).toBeLessThan(1.5);
}

// World 1 — the hand-authored breadth showcase self-boots, renders (incl. the glb
// mesh), and is walkable.
test('World 1 (hand): the showcase self-boots, renders the glb mesh + primitives, walks', async ({
  page,
}) => {
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));

  await page.goto('/fixtures/world-showcase.html');
  await waitReady(page);

  const state = await page.evaluate(() => window.__webverse!.worldState);
  expect(state.url).toContain('world-showcase.html');
  expect(state.registryCount).toBe(7); // floor, ball, spike, crate, sun, sign, portal
  const byTag = Object.fromEntries(state.entities.map((e) => [e.tag, e]));
  expect(byTag['floor']!.type).toBe('cubemesh');
  expect(byTag['floor']!.status).toBe('loaded');
  expect(byTag['ball']!.type).toBe('spheremesh'); // friendly alias resolved
  expect(byTag['crate']!.type).toBe('mesh'); // veml-model alias
  expect(byTag['crate']!.status).toBe('loaded');
  expect(byTag['sign']!.type).toBe('text');
  expect(byTag['portal']!.type).toBe('cubemesh');
  expect(await page.evaluate(() => window.__webverse!.meshCount)).toBeGreaterThan(0);
  // The glb mesh pulled the code-split glTF chunk (a real mesh world).
  expect(requestedUrls.some((u) => /gltfChunk-.*\.js/.test(u))).toBe(true);

  await walkAndStayGrounded(page);
});

// World 2 — the BLIND world (authored from the reference doc alone) self-boots,
// renders, and is walkable. Proves the frozen vocabulary is complete enough to
// author a real world from the doc alone.
test('World 2 (LLM-from-doc-alone): the blind world self-boots, renders, walks', async ({ page }) => {
  await page.goto('/fixtures/world-blind.html');
  await waitReady(page);

  const state = await page.evaluate(() => window.__webverse!.worldState);
  expect(state.url).toContain('world-blind.html');
  // A rich world of many entities (containers + children + lights + text + portal).
  expect(state.registryCount).toBeGreaterThan(20);
  expect(await page.evaluate(() => window.__webverse!.meshCount)).toBeGreaterThan(0);
  // The floor built and the portal (repointed to a real neighbor) is present.
  const byTag = Object.fromEntries(state.entities.map((e) => [e.tag, e]));
  expect(byTag['floor']!.type).toBe('cubemesh');
  expect(byTag['portal-door']!.type).toBe('cubemesh');

  await walkAndStayGrounded(page);
});

// World 3 — the third corner: a veml-sky procedural-sky outdoor world (loads with
// the neutral-sky fallback — visual render 3.2-deferred) + a portal back to the
// showcase (the portal pair).
test('World 3 (outdoor): the veml-sky world self-boots, renders (neutral sky), walks, portal present', async ({
  page,
}) => {
  await page.goto('/fixtures/world-outdoor.html');
  await waitReady(page);

  const state = await page.evaluate(() => window.__webverse!.worldState);
  expect(state.url).toContain('world-outdoor.html');
  expect(state.registryCount).toBe(5); // ground, terra, pillar, ring, portal
  const byTag = Object.fromEntries(state.entities.map((e) => [e.tag, e]));
  expect(byTag['terra']!.type).toBe('cubemesh');
  expect(byTag['pillar']!.type).toBe('cylindermesh'); // friendly alias resolved
  expect(byTag['ring']!.type).toBe('torusmesh'); // friendly alias resolved
  expect(byTag['portal']!.type).toBe('cubemesh');
  expect(byTag['portal']!.status).toBe('loaded');
  expect(await page.evaluate(() => window.__webverse!.meshCount)).toBeGreaterThan(0);
  // The veml-sky world loaded without crashing (procedural-sky render deferred).
  expect(state.loaded).toBe(true);

  await walkAndStayGrounded(page);
});
