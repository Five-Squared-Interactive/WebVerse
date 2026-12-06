// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — the veml-* HTML authoring dialect, driven against
// the BUILT dist/ on the no-fallback static server. Poll window.__webverse only
// (no pixel asserts — headless WebGL flakes to black). Fixtures staged same-origin by
// globalSetup.ts:
//   /fixtures/dialect-world.html   — a walkable veml-* world (floor + marker).
//   /fixtures/not-a-world.html     — an HTML page with NO veml-* element.
//   /fixtures/equivalence.veml/.html — the XML/dialect twin pair (same world).
import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
}

async function loadWorld(page: Page, url: string): Promise<void> {
  await page.evaluate((u) => window.__webverse!.loadWorld(u), url);
  await page.waitForFunction(
    (u) => window.__webverse?.worldState?.loaded === true && window.__webverse.worldState.url?.includes(u.replace(/^\//, '')),
    url,
    { timeout: 30_000 },
  );
}

// (a) A veml-* HTML world loads + renders + walks — the SAME end-to-end as
// a .veml, proving detection + dialect parse + build + locomotion through the
// real pipeline.
test('AC1: a veml-* HTML world loads by URL, builds, and is walkable', async ({ page }) => {
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));

  await boot(page);
  await loadWorld(page, '/fixtures/dialect-world.html');

  const state = await page.evaluate(() => window.__webverse!.worldState);
  const byTag = Object.fromEntries(state.entities.map((e) => [e.tag, e]));
  expect(state.url).toContain('dialect-world.html');
  // floor + marker cubemesh built (registryCount 2), like primitives-only.veml.
  expect(state.registryCount).toBe(2);
  expect(byTag['floor']!.type).toBe('cubemesh');
  expect(byTag['floor']!.status).toBe('loaded');
  expect(byTag['marker']!.type).toBe('cubemesh');
  // The environment/spawn resolved (source 'spawn') at the origin.
  expect(state.spawn.source).toBe('spawn');

  // The player settles ON the cubemesh floor slab (top y≈0), then walks and
  // stays grounded — a pure-primitive dialect world fetches no glTF chunk.
  await page.waitForFunction(() => window.__webverse?.everGrounded === true, undefined, { timeout: 20_000 });
  const feet = await page.evaluate(() => window.__webverse!.feetPosition);
  expect(Math.abs(feet.y)).toBeLessThan(1.5);

  await page.click('#renderCanvas');
  await page.waitForFunction(() => window.__webverse?.pointerLocked === true, undefined, { timeout: 5_000 });
  await page.keyboard.down('w');
  await page.waitForTimeout(1_000);
  await page.keyboard.up('w');
  const after = await page.evaluate(() => window.__webverse!.feetPosition);
  expect(Math.abs(after.y)).toBeLessThan(1.5); // still on the floor

  expect(requestedUrls.some((u) => /gltfChunk-.*\.js/.test(u))).toBe(false);
});

// (b) A .html with NO veml-* element is a web page: the client says so on a
// card of its own; the app stays usable (a subsequent good world loads).
test('AC1: a non-world HTML page is named as a web page, app stays usable', async ({ page }) => {
  await boot(page);

  await page.evaluate(() => window.__webverse!.loadWorld('/fixtures/not-a-world.html'));
  // The client says what it found, a web page, by its host, and offers it in a new tab; it is not shown as a
  // world that failed.
  const card = page.locator('#webverse-web-page');
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card).toContainText('is a web page, not a place.');
  await expect(card.locator('a')).toHaveAttribute('target', '_blank');
  await expect(page.locator('#webverse-feedback')).toHaveAttribute('data-webverse-feedback-state', 'hidden');

  // The app is not wedged — a real veml-* HTML world loads afterwards, and the card does not stay over it.
  await loadWorld(page, '/fixtures/dialect-world.html');
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);
  await expect(card).toHaveCount(0);
});

// (c) An XML world and its HTML-dialect twin load to EQUIVALENT scenes
// (equal entity counts + spawn + a shared mesh) — the scene-level companion to
// the unit deep-equal proof.
test('AC3: an XML world and its HTML-dialect twin load to equivalent scenes', async ({ page }) => {
  await boot(page);

  await loadWorld(page, '/fixtures/equivalence.veml');
  const xml = await page.evaluate(() => {
    const s = window.__webverse!.worldState;
    return {
      registryCount: s.registryCount,
      spawn: { source: s.spawn.source, feet: s.spawn.feet },
      tags: s.entities.map((e) => `${e.tag}:${e.type}`).sort(),
    };
  });

  await loadWorld(page, '/fixtures/equivalence.html');
  const html = await page.evaluate(() => {
    const s = window.__webverse!.worldState;
    return {
      registryCount: s.registryCount,
      spawn: { source: s.spawn.source, feet: s.spawn.feet },
      tags: s.entities.map((e) => `${e.tag}:${e.type}`).sort(),
    };
  });

  // floor + container group + child sphere + portal cube = 4 each.
  expect(html.registryCount).toBe(4);
  expect(html.registryCount).toBe(xml.registryCount);
  expect(html.tags).toEqual(xml.tags);
  expect(html.spawn.source).toBe('spawn');
  expect(html.spawn.source).toBe(xml.spawn.source);
  expect(html.spawn.feet.x).toBeCloseTo(xml.spawn.feet.x, 3);
  expect(html.spawn.feet.y).toBeCloseTo(xml.spawn.feet.y, 3);
  expect(html.spawn.feet.z).toBeCloseTo(xml.spawn.feet.z, 3);
  // A shared entity (the portal cube carrying the VEML 3.1 link) is present in both.
  expect(html.tags).toContain('portal:cubemesh');
});
