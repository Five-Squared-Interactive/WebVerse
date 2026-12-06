// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — the VEML 4.0 action bus (§8) and html entity (§4.6), against the BUILT
// dist/ on the static server, in a real browser. Observed through
// window.__webverse (worldState.actionLog, scriptReport.testLog) and the DOM;
// no pixel assertions. Fixtures staged same-origin by globalSetup:
//   /fixtures/actions-world.veml — the world; actions-game.js its script;
//   /fixtures/html-panel.html    — the embedded page, posts {msg:'hi'} on load.
//
// Proves:
//  (a) an entity's `on-load` is an action: fired after the script registered,
//      with the entity id, reaching the script's handler
//  (b) a script firing a built-in is ignored; an unhandled name is a logged no-op
//  (c) a document-bound `use` (secondary press) reaches the script with the
//      input payload; the default `interact` stays the client's
//  (d) the html entity is a sandboxed iframe over the canvas whose posted
//      message fires its `on-message` action into the script
import { expect, test, type Page } from '@playwright/test';

type ActionLogEntry = { name: string; source: string; handled: boolean };

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, {
    timeout: 30_000,
  });
}

async function loadWorld(page: Page, url: string): Promise<void> {
  await page.evaluate((u) => window.__webverse!.loadWorld(u), url);
  await page.waitForFunction(
    (u) =>
      window.__webverse?.worldState?.loaded === true &&
      window.__webverse.worldState.url?.includes(u.replace(/^\//, '')),
    url,
    { timeout: 30_000 },
  );
}

const actionLog = (page: Page): Promise<ActionLogEntry[]> =>
  page.evaluate(
    () => (window.__webverse!.worldState as unknown as { actionLog: ActionLogEntry[] }).actionLog,
  );
const testLog = (page: Page): Promise<string[]> =>
  page.evaluate(() => window.__webverse!.worldState.scriptReport.testLog);

async function waitForAction(page: Page, name: string, source: string): Promise<ActionLogEntry> {
  await page.waitForFunction(
    ([n, s]) =>
      (window.__webverse!.worldState as unknown as { actionLog: ActionLogEntry[] }).actionLog.some(
        (e) => e.name === n && e.source === s,
      ),
    [name, source] as const,
    { timeout: 15_000 },
  );
  return (await actionLog(page)).find((e) => e.name === name && e.source === source)!;
}

test('AC (a,b): on-load is an action that reaches the script; a built-in from a script is ignored', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/actions-world.veml');

  const ready = await waitForAction(page, 'game.ready', 'on-load');
  expect(ready.handled).toBe(true);
  await page.waitForFunction(
    () => window.__webverse!.worldState.scriptReport.testLog.includes('ready:crate-1'),
    undefined,
    { timeout: 15_000 },
  );
  // The script registered BEFORE on-load fired (§8.3 ordering): 'registered'
  // precedes 'ready:' in the script's own log.
  const log = await testLog(page);
  expect(log.indexOf('registered')).toBeGreaterThanOrEqual(0);
  expect(log.indexOf('registered')).toBeLessThan(log.indexOf('ready:crate-1'));

  const entries = await actionLog(page);
  const builtIn = entries.find((e) => e.name === 'veml.interact' && e.source === 'script');
  expect(builtIn?.handled).toBe(false);
  const nobody = entries.find((e) => e.name === 'game.nobody');
  expect(nobody).toEqual({ name: 'game.nobody', source: 'script', handled: false });
  expect((await page.evaluate(() => window.__webverse!.worldState.scriptReport.errors)).length).toBe(0);
});

test('AC (c): a document-bound `use` reaches the script; the default `interact` stays the client\'s', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/actions-world.veml');
  await waitForAction(page, 'game.ready', 'on-load');

  const canvas = page.locator('canvas').first();
  const box = (await canvas.boundingBox())!;
  const cx = box.x + box.width * 0.5;
  const cy = box.y + box.height * 0.5;
  // Secondary press: the document bound `use` → game.use.
  await page.mouse.move(cx, cy);
  await page.mouse.down({ button: 'right' });
  await page.mouse.up({ button: 'right' });
  const use = await waitForAction(page, 'game.use', 'input-binding');
  expect(use.handled).toBe(true);
  await page.waitForFunction(
    () => window.__webverse!.worldState.scriptReport.testLog.includes('use:2'),
    undefined,
    { timeout: 15_000 },
  );
  // Primary press: the default binding is the client's built-in; logged,
  // never delivered to the script.
  await page.mouse.down({ button: 'left' });
  await page.mouse.up({ button: 'left' });
  const interact = await waitForAction(page, 'veml.interact', 'input-binding');
  expect(interact.handled).toBe(true);
  expect((await testLog(page)).some((l) => l.startsWith('interact'))).toBe(false);
});

test('AC (d): the html entity is a sandboxed iframe over the canvas, its page renders, and its message is an action', async ({
  page,
}, testInfo) => {
  await boot(page);
  await loadWorld(page, '/fixtures/actions-world.veml');

  const iframe = page.locator('iframe[data-webverse-html-surface="panel"]');
  await expect(iframe).toHaveCount(1);
  const sandbox = (await iframe.getAttribute('sandbox')) ?? '';
  expect(sandbox.split(/\s+/)).toContain('allow-scripts');
  expect(sandbox).not.toContain('allow-same-origin');
  expect(await iframe.getAttribute('src')).toMatch(/\/fixtures\/html-panel\.html$/);

  // The page loaded and posted; the world turned it into the on-message action.
  const hello = await waitForAction(page, 'panel.hello', 'on-message');
  expect(hello.handled).toBe(true);
  await page.waitForFunction(
    () => window.__webverse!.worldState.scriptReport.testLog.includes('panel:hi'),
    undefined,
    { timeout: 15_000 },
  );

  // The quad is in front of the entry point, so the iframe is projected onto
  // the canvas: shown, with a real rectangle.
  await page.waitForFunction(
    () => {
      const el = document.querySelector<HTMLIFrameElement>('iframe[data-webverse-html-surface="panel"]');
      return !!el && el.style.display !== 'none' && parseFloat(el.style.width) > 20;
    },
    undefined,
    { timeout: 15_000 },
  );

  // The page's text renders inside the frame (asserted through the frame's
  // DOM — stronger than a pixel check), and a screenshot of the world with the
  // panel over it is kept as the run's artifact.
  await expect(
    page.frameLocator('iframe[data-webverse-html-surface="panel"]').locator('[data-panel-text]'),
  ).toHaveText('An embedded page inside a world.');
  const shot = testInfo.outputPath('html-panel-in-world.png');
  await page.screenshot({ path: shot });
  await testInfo.attach('html-panel-in-world', { path: shot, contentType: 'image/png' });

  // Leaving the world removes the surface.
  await page.evaluate(() => window.__webverse!.unloadWorld());
  await expect(iframe).toHaveCount(0);
});
