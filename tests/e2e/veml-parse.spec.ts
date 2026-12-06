// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e tier — live world-load smoke (every authoring surface
// gets one; parse-green in jsdom is not the same browser). Drives
// window.__webverse.loadWorld(url) — the seam, independent of the address
// bar — and asserts the PARSE REPORT via the lastParse snapshot. Real
// browser DOMParser + real fetch over the plain static server, same-origin
// fixtures staged by globalSetup.ts. No pixel assertions.
import { expect, test, type Page } from '@playwright/test';

async function bootAndLoad(page: Page, fixtureUrl: string) {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true);
  await page.evaluate((url) => window.__webverse!.loadWorld(url), fixtureUrl);
  // lastParse is published by the render loop's per-frame snapshot.
  await page.waitForFunction(() => window.__webverse?.lastParse !== undefined);
  return page.evaluate(() => window.__webverse!.lastParse!);
}

test('AC1/AC5 live: the VEML 3.1 sample world parses by URL with zero warnings', async ({
  page,
}) => {
  const parse = await bootAndLoad(page, '/fixtures/veml31-example.veml');
  expect(parse.ok).toBe(true);
  expect(parse.declaredVersion).toBe('3.1');
  expect(parse.title).toBe('VEML 3.1 Example');
  expect(parse.entityCount).toBe(3);
  expect(parse.errors).toEqual([]);
  expect(parse.warnings).toEqual([]); // link + spawn are warning-free
});

test('A.3 live: a namespace-less script-only world (Gullfoss) parses as declaredVersion none', async ({
  page,
}) => {
  const parse = await bootAndLoad(page, '/fixtures/gullfoss.veml');
  expect(parse.ok).toBe(true);
  expect(parse.declaredVersion).toBe('none');
  expect(parse.title).toBe('Gullfoss');
  expect(parse.entityCount).toBe(0);
  expect(parse.warnings).toEqual([]);
});

test('A.3 live: a namespace-less world with xsi:type entities parses in a real browser DOMParser', async ({
  page,
}) => {
  // The undeclared-xsi-prefix normalization is the landmine this asserts
  // against REAL browser XML parsing (jsdom fidelity is not the oracle).
  const parse = await bootAndLoad(page, '/fixtures/namespaceless-entities.veml');
  expect(parse.ok).toBe(true);
  expect(parse.declaredVersion).toBe('none');
  expect(parse.entityCount).toBe(2);
  expect(parse.warnings).toEqual([]);
});

test('AC2 live: an unsupported namespace fails with an error naming found + supported namespaces', async ({
  page,
}) => {
  const parse = await bootAndLoad(page, '/fixtures/wrong-namespace.veml');
  expect(parse.ok).toBe(false);
  expect(parse.declaredVersion).toBeNull();
  expect(parse.errors).toHaveLength(1);
  const message = parse.errors[0]!;
  expect(message).toContain('http://www.fivesqd.com/schemas/veml/9.9');
  expect(message).toContain('http://www.fivesqd.com/schemas/veml/3.0');
  expect(message).toContain('http://www.fivesqd.com/schemas/veml/3.1');
});

test('fetch-failure live: a missing world URL surfaces an actionable fetch error, not a crash', async ({
  page,
}) => {
  const parse = await bootAndLoad(page, '/fixtures/does-not-exist.veml');
  expect(parse.ok).toBe(false);
  expect(parse.errors[0]).toContain('404');
  expect(parse.errors[0]).toContain('/fixtures/does-not-exist.veml');
  // The app is still alive and rendering after the failed load.
  const ready = await page.evaluate(() => window.__webverse?.ready);
  expect(ready).toBe(true);
});
