// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — the self-booting HTML bootstrap, driven against the
// BUILT dist/ on the no-fallback static server. THE POINT: page.goto the world
// HTML DIRECTLY (no #world-url, NOT the app index) — the world self-boots with
// no app shell. Poll window.__webverse only (no pixel asserts; headless WebGL flakes).
// Fixtures staged same-origin by globalSetup.ts; dist/webverse-boot.js is built
// by `npm run build` (the second Vite pass):
//   /fixtures/self-boot-inline.html      — a zero-ceremony inline veml-* world.
//   /fixtures/self-boot-referenced.html  — a thin page → an external .veml.
import { expect, test, type Page } from '@playwright/test';

async function waitReady(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
}

// (a) An inline self-boot world renders + walks; the feedback splash shows
// (boot-injected here — the minimal page has no splash markup) then dismisses.
test('AC1: an inline veml-* world self-boots, renders, is walkable, splash appears then dismisses', async ({
  page,
}) => {
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));

  // waitUntil:'commit' returns as soon as the navigation commits — well before
  // the boot script downloads/executes — so we can catch the transient splash
  // that a fast pure-primitive world would otherwise dismiss before 'load'.
  await page.goto('/fixtures/self-boot-inline.html', { waitUntil: 'commit' });

  // The feedback splash APPEARS: the boot injects #webverse-feedback in a
  // non-hidden state before the engine + world are ready.
  await page.waitForFunction(
    () => {
      const el = document.getElementById('webverse-feedback');
      return el !== null && el.getAttribute('data-webverse-feedback-state') !== 'hidden';
    },
    undefined,
    { timeout: 25_000 },
  );

  await waitReady(page);
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, {
    timeout: 30_000,
  });

  const state = await page.evaluate(() => window.__webverse!.worldState);
  const byTag = Object.fromEntries(state.entities.map((e) => [e.tag, e]));
  expect(state.url).toContain('self-boot-inline.html');
  expect(state.registryCount).toBe(2); // floor + marker
  expect(byTag['floor']!.type).toBe('cubemesh');
  expect(byTag['floor']!.status).toBe('loaded');
  expect(byTag['marker']!.type).toBe('cubemesh');
  expect(state.spawn.source).toBe('spawn');
  expect(await page.evaluate(() => window.__webverse!.meshCount)).toBeGreaterThan(0);

  // The player settles on the floor slab, then walks and stays grounded.
  await page.waitForFunction(() => window.__webverse?.everGrounded === true, undefined, { timeout: 20_000 });
  const before = await page.evaluate(() => window.__webverse!.feetPosition);
  expect(Math.abs(before.y)).toBeLessThan(1.5);

  await page.click('#renderCanvas');
  await page.waitForFunction(() => window.__webverse?.pointerLocked === true, undefined, { timeout: 5_000 });
  await page.keyboard.down('w');
  await page.waitForTimeout(1_000);
  await page.keyboard.up('w');
  const after = await page.evaluate(() => window.__webverse!.feetPosition);
  // Moved along the walk axis and stayed on the floor (a pure-primitive world).
  expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeGreaterThan(0.3);
  expect(Math.abs(after.y)).toBeLessThan(1.5);
  expect(requestedUrls.some((u) => /gltfChunk-.*\.js/.test(u))).toBe(false);

  // The splash (seen non-hidden above) DISMISSED on world-enter.
  await expect(page.locator('#webverse-feedback')).toHaveAttribute(
    'data-webverse-feedback-state',
    'hidden',
    { timeout: 20_000 },
  );
});

// (b)/(d): the referenced form — a thin HTML page with <veml-world src="…">
// loads that external .veml (the shape the ingest CLI emits), proving the two
// halves (dialect self-boot + canonical VEML) meet through the self-boot path.
test('AC2: the referenced form loads an external .veml world', async ({ page }) => {
  await page.goto('/fixtures/self-boot-referenced.html');
  await waitReady(page);
  await page.waitForFunction(
    () => window.__webverse?.worldState?.loaded === true && !!window.__webverse.worldState.url?.includes('equivalence.veml'),
    undefined,
    { timeout: 30_000 },
  );

  const state = await page.evaluate(() => window.__webverse!.worldState);
  expect(state.url).toContain('equivalence.veml');
  // floor + container group + child sphere + portal cube = 4 (the known world).
  expect(state.registryCount).toBe(4);
  expect(await page.evaluate(() => window.__webverse!.meshCount)).toBeGreaterThan(0);
  const tags = state.entities.map((e) => `${e.tag}:${e.type}`).sort();
  expect(tags).toContain('portal:cubemesh');
});

// A host that knows who the visitor is may say so on the page; the client
// calls them by that name instead of the browser's invented one, and asks
// nobody. A page that says nothing leaves the browser's name in place.
test('a visitor-name on <veml-world> is the name the room sees; absent, the browser name stands', async ({ page }) => {
  await page.goto('/fixtures/self-boot-named.html');
  await waitReady(page);
  expect(await page.evaluate(() => window.__webverse!.visitorName)).toBe('Dylan from the host');

  await page.goto('/fixtures/self-boot-referenced.html');
  await waitReady(page);
  const plain = await page.evaluate(() => window.__webverse!.visitorName);
  expect(plain).toMatch(/^Anonymous [A-Z][a-z]+$/);
});

// (c) Hard constraint under self-boot: no custom elements are registered,
// the live veml-* elements remain INERT DOM (the author's markup — not a scene
// graph), and the page's own inline <script> did NOT double-execute (the
// serialize+inert-reparse ran no script a second time).
test('AC1: the self-boot hard constraint holds (no custom elements, inert markup, no double-exec)', async ({
  page,
}) => {
  await page.goto('/fixtures/self-boot-inline.html');
  await waitReady(page);
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === true, undefined, {
    timeout: 30_000,
  });

  const probe = await page.evaluate(() => ({
    vemlMesh: customElements.get('veml-mesh'),
    vemlWorld: customElements.get('veml-world'),
    vemlCube: customElements.get('veml-cubemesh'),
    // The author's markup is still present as INERT DOM (unknown elements).
    liveCubeCount: document.querySelectorAll('veml-cubemesh').length,
    // The inline probe script ran exactly once (no re-execution by the parse).
    scriptRuns: (window as unknown as { __selfBootScriptRuns?: number }).__selfBootScriptRuns,
    meshCount: window.__webverse!.meshCount,
  }));

  expect(probe.vemlMesh).toBeUndefined();
  expect(probe.vemlWorld).toBeUndefined();
  expect(probe.vemlCube).toBeUndefined();
  // The live veml-* elements are inert page markup — the built meshes live in
  // the Babylon scene (meshCount), NOT as a DOM-coupled scene graph.
  expect(probe.liveCubeCount).toBe(2);
  expect(probe.meshCount).toBeGreaterThan(0);
  expect(probe.scriptRuns).toBe(1);
});

// F toggles fly on a self-booted world, as it does in the app. Every
// world opened from Blender lands on a self-boot page (`/w/<id>`), so the
// self-boot key callback must feed the shell's keys too, not only the script
// dispatcher. Observed by behaviour (the hook exposes no fly flag): lifted
// well above the floor, a flying player holds height; toggled back, it falls.
test('#377: F toggles fly (gravity off, then back on) on a self-booted world', async ({ page }) => {
  await page.goto('/fixtures/self-boot-inline.html');
  await waitReady(page);
  await page.waitForFunction(() => window.__webverse?.everGrounded === true, undefined, { timeout: 20_000 });
  await page.click('#renderCanvas');

  await page.keyboard.press('KeyF');
  // The target height, not a read-back: feetPosition is a per-frame
  // snapshot, so reading it right after the teleport returns the old height.
  const lifted = await page.evaluate(() => {
    const f = window.__webverse!.feetPosition;
    window.__webverse!.teleportFeet(f.x, f.y + 20, f.z);
    return f.y + 20;
  });
  await page.waitForTimeout(1_000);
  const flying = await page.evaluate(() => window.__webverse!.feetPosition.y);
  expect(flying, 'with fly on, the player holds height').toBeGreaterThan(lifted - 0.5);

  await page.keyboard.press('KeyF');
  await page.waitForTimeout(1_500);
  const fallen = await page.evaluate(() => window.__webverse!.feetPosition.y);
  expect(fallen, 'with fly off again, gravity pulls the player down').toBeLessThan(flying - 2);
});
