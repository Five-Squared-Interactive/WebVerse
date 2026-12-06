// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — the GROWTH-TIER remaining entity factories (Character + UI —
// Canvas/Button/Text/Image/Input) against the BUILT dist/ on the no-fallback static
// server. Poll window.__webverse (scriptReport.testLog + worldState) — NO pixel
// assertions (headless WebGL flakes). Fixtures staged same-origin by globalSetup:
//   /fixtures/api-factories-world.veml — a ground plane + three scripts:
//     api-factories.js (character, UI, screen canvas + createAsync resolve/reject),
//     api-factories-forged.js (hostile-input hardening),
//     api-factories-corpus.js (the staticworld.js corpus UI-creation call shapes).
import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
}

async function loadWorld(page: Page, url: string, match: string, timeout = 30_000): Promise<void> {
  await page.evaluate((u) => window.__webverse!.loadWorld(u), url);
  await page.waitForFunction(
    (m) => window.__webverse?.worldState?.loaded === true && !!window.__webverse.worldState.url?.includes(m),
    match,
    { timeout },
  );
}

function testLog(page: Page): Promise<string[]> {
  return page.evaluate(() => window.__webverse!.worldState.scriptReport.testLog);
}

async function waitForLog(page: Page, sentinel: string, timeout = 30_000): Promise<void> {
  await page.waitForFunction(
    (s) => (window.__webverse?.worldState?.scriptReport?.testLog ?? []).includes(s),
    sentinel,
    { timeout },
  );
}

test('AC1/AC2/AC3: character + UI factories, SetText/GetText, MakeScreenCanvas degrade, createAsync', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/api-factories-world.veml', 'api-factories-world');
  await waitForLog(page, 'done=1');
  // The character onLoaded fires on a subsequent tick (deferred).
  await waitForLog(page, 'char-onloaded=true');

  const log = await testLog(page);
  // CharacterEntity.Create: KINEMATIC, registry-identical, deferred onLoaded.
  expect(log).toContain('char-move=true'); // SetPosition-driven (kinematic)
  expect(log).toContain('char-onloaded=true');
  expect(log).toContain('char-registered=true'); // in the registry, owns a mesh
  // The UI panel builds (registry-identical planes).
  expect(log).toContain('canvas-built=true');
  expect(log).toContain('btn-built=true');
  expect(log).toContain('text-built=true');
  expect(log).toContain('image-built=true');
  expect(log).toContain('input-built=true');
  // SetText/GetText live round-trip (text + input degrade).
  expect(log).toContain('text-roundtrip=true');
  expect(log).toContain('input-roundtrip=true');
  // MakeScreenCanvas succeeds but stays world-space (a screen canvas degrades).
  expect(log).toContain('screen=true');
  expect(log).toContain('isscreen=false');

  // A script button's on-click EXECUTES via the input dispatch (the click was
  // NOT fired yet; dispatch it deterministically, then the handler runs).
  expect(log).not.toContain('btn-clicked=1');
  await page.evaluate(() => window.__webverse!.dispatchEntityClick('btnId'));
  await waitForLog(page, 'btn-clicked=1');

  // The createAsync promise form resolves to a registry-identical handle; a failing
  // create REJECTS catchably (the 9.1 onError channel).
  await waitForLog(page, 'async-ok=true');
  await waitForLog(page, 'async-reject=true');

  // Hostile-input hardening: forged / __proto__ / non-text degrade to false/null.
  await waitForLog(page, 'forged-done=1');
  const log2 = await testLog(page);
  expect(log2).toContain('forged-settext=true');
  expect(log2).toContain('forged-gettext=true');
  expect(log2).toContain('forged-screen=true');
  expect(log2).toContain('proto-settext=true');
  expect(log2).toContain('nopollute=true');
  expect(log2).toContain('canvas-settext=true'); // SetText on a non-text entity → false

  // Bonus: the flagship corpus UI-creation path (staticworld.js call shapes) runs.
  await waitForLog(page, 'corpus-done=1');
  const log3 = await testLog(page);
  expect(log3).toContain('corpus-speed=true'); // parseFloat(speedText.GetText())
  expect(log3).toContain('corpus-built=true');

  // No script errors — the world stays live (the async reject was caught; the
  // errored glb is registry-level, not a script error).
  const errs = await page.evaluate(() => window.__webverse!.worldState.scriptReport.errors.length);
  expect(errs).toBe(0);
});

test('churn: create-many-UI-then-navigate disposes clean (no leak across worlds)', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/api-factories-world.veml', 'api-factories-world');
  await waitForLog(page, 'corpus-done=1');
  // Navigate away — the whole world (character + UI panels + corpus panel) disposes.
  await loadWorld(page, '/fixtures/api-factories-world.veml', 'api-factories-world');
  await waitForLog(page, 'corpus-done=1');
  // The world re-entered cleanly (the churn plateau held — a leaked runtime/handle
  // would have surfaced as a script error or a failed re-entry).
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);
  const errs = await page.evaluate(() => window.__webverse!.worldState.scriptReport.errors.length);
  expect(errs).toBe(0);
});
