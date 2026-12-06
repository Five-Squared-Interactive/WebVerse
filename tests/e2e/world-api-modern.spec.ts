// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — the v4-native modern scripting tier, against the BUILT dist/
// on the no-fallback static server. Poll window.__webverse (no pixel assertions —
// headless WebGL flakes). Fixtures staged same-origin by globalSetup:
//   /fixtures/modern-basics-world.veml    — console levels + native Date + legacy/modern timer coexist + await-across-ticks
//   /fixtures/modern-createasync-world.veml — await MeshEntity.CreateCubeAsync → live registry-identical handle
//   /fixtures/modern-reject-world.veml    — a caught Promise.reject surfaces via console.error across the pump
//   /fixtures/modern-requeue-world.veml   — an infinite self-requeue is BOUNDED (no tick hang; frame climbs)
//   /fixtures/modern-deadline-world.veml  — the deadline binds ACROSS an await; the world survives
//   /fixtures/modern-unhandled-world.veml — a bare unhandled rejection doesn't crash the host
//
// Proves, in a REAL browser: (a) console.* → the runtime log at the mapped levels
// (the `log` param governs, same as Logging); (b) Date.now/new Date return a sane
// wall-clock value; (c) an await over a setTimeout RESOLVES across ticks (the
// centerpiece — the job queue is pumped); (d) await CreateCubeAsync resolves to a
// live handle registry-identical to the sync path; (e) a rejected promise is
// catchable + surfaces via console.error; (f) legacy + modern timers coexist; (g)
// a bare unhandled rejection doesn't crash the host; (h) a self-requeuing chain is
// bounded (no hang, frame climbs); (i) the deadline binds across an await.
import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
}

async function loadWorld(page: Page, url: string, timeout = 30_000): Promise<void> {
  await page.evaluate((u) => window.__webverse!.loadWorld(u), url);
  await page.waitForFunction(
    (u) =>
      window.__webverse?.worldState?.loaded === true &&
      window.__webverse.worldState.url?.includes(u.replace(/^\//, '')),
    url,
    { timeout },
  );
}

function testLog(page: Page): Promise<string[]> {
  return page.evaluate(() => window.__webverse!.worldState.scriptReport.testLog);
}

async function waitForLog(page: Page, needle: string, timeout = 20_000): Promise<void> {
  await page.waitForFunction(
    (n) => window.__webverse!.worldState.scriptReport.testLog.some((l) => l.includes(n)),
    needle,
    { timeout },
  );
}

test('AC1(a): console.* routes to the runtime log at the mapped levels (warn/error to console)', async ({
  page,
}) => {
  const warns: string[] = [];
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'warning') warns.push(msg.text());
    else if (msg.type() === 'error') errors.push(msg.text());
  });
  await boot(page);
  await loadWorld(page, '/fixtures/modern-basics-world.veml');

  // The testLog records EVERY console message (the logSink → testLog), regardless
  // of the runtime level — proving console.* lands on the one runtime-log surface.
  const log = await testLog(page);
  for (const line of ['c-log', 'c-info', 'c-debug', 'c-warn', 'c-error']) {
    expect(log).toContain(line);
  }
  // warn/error forward VERBATIM to the browser console (default runtime level =
  // warn), with the [webverse] script: prefix — the runtime logger's console-spy contract.
  expect(warns.some((m) => m.includes('c-warn'))).toBe(true);
  expect(errors.some((m) => m.includes('c-error'))).toBe(true);
});

test('AC1(b): native Date.now()/new Date() return a sane wall-clock value', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/modern-basics-world.veml');
  const log = await testLog(page);
  expect(log).toContain('date-now-ok=true');
  const yearLine = log.find((l) => l.startsWith('date-year='));
  expect(yearLine).toBeTruthy();
  expect(Number(yearLine!.slice('date-year='.length))).toBeGreaterThanOrEqual(2026);
});

test('AC3(c): an await over a setTimeout RESOLVES across ticks (the job queue is pumped)', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/modern-basics-world.veml');
  // The render loop ticks the sandbox each frame; the timer fires, the pump runs
  // the awaiting continuation → 'awaited' appears (proving await resolves).
  await waitForLog(page, 'awaited');
  expect(await testLog(page)).toContain('awaited');
});

test('AC1(f): legacy Time.SetInterval + modern setInterval coexist unchanged', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/modern-basics-world.veml');
  await waitForLog(page, 'legacy-fired');
  await waitForLog(page, 'modern-fired');
  const log = await testLog(page);
  expect(log).toContain('legacy-fired');
  expect(log).toContain('modern-fired');
});

test('AC3(d): await MeshEntity.CreateCubeAsync resolves to a live, registry-identical handle', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/modern-createasync-world.veml');
  await waitForLog(page, 'cube-id=');
  const log = await testLog(page);
  const idLine = log.find((l) => l.startsWith('cube-id='))!;
  const id = idLine.slice('cube-id='.length);
  expect(log).toContain('cube-visible=true'); // SetVisibility ran on the resolved handle
  // Registry-identical: the async-created cube appears in worldState.entities as a
  // cubemesh with the resolved id — the same registry as a VEML-parsed entity.
  const entity = await page.evaluate(
    (eid) => window.__webverse!.worldState.entities.find((e) => e.id === eid) ?? null,
    id,
  );
  expect(entity).not.toBeNull();
  expect(entity!.type).toBe('cubemesh');
  expect(entity!.status).toBe('loaded');
});

test('AC3(e): a rejected promise is catchable + surfaces via console.error', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  await boot(page);
  await loadWorld(page, '/fixtures/modern-reject-world.veml');
  await waitForLog(page, 'caught=boom');
  expect(await testLog(page)).toContain('caught=boom');
  expect(errors.some((m) => m.includes('caught=boom'))).toBe(true);
  // The world is intact.
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);
});

test('(h): an infinite self-requeue is bounded — no tick hang, the render loop keeps advancing', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/modern-requeue-world.veml');
  await waitForLog(page, 'requeue-armed');
  // The pathological chain re-queues forever; the pump bounds it per tick, so the
  // render loop is NOT frozen — the frame counter must keep climbing.
  const f0 = await page.evaluate(() => window.__webverse!.frame);
  await page.waitForFunction((prev) => window.__webverse!.frame > prev + 3, f0, { timeout: 10_000 });
  const f1 = await page.evaluate(() => window.__webverse!.frame);
  expect(f1).toBeGreaterThan(f0);
  // The world is still responsive (another world loads).
  await loadWorld(page, '/fixtures/modern-basics-world.veml');
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);
});

test('(i): the cooperative deadline binds across an await boundary; the world survives', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/modern-deadline-world.veml');
  // The post-await while(true) is interrupted (dropped-not-fatal); 'before-loop'
  // ran, and the separate well-behaved timer still fires — the world survives.
  await waitForLog(page, 'before-loop');
  await waitForLog(page, 'world-alive');
  const f0 = await page.evaluate(() => window.__webverse!.frame);
  await page.waitForFunction((prev) => window.__webverse!.frame > prev + 3, f0, { timeout: 10_000 });
  expect(await page.evaluate(() => window.__webverse!.frame)).toBeGreaterThan(f0);
});

test('(g): a bare unhandled rejection does not crash the host', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/modern-unhandled-world.veml');
  // The bare unhandled rejection is dropped by QuickJS (tracker unwired — documented);
  // the host survives and the world runs its next scheduled work.
  await waitForLog(page, 'survived-unhandled');
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);
});
