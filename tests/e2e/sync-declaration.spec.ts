// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — a world that declares a session says so, in the BUILT app.
//
// The unit tests prove the §7 rule. This proves the rule is REACHABLE: the
// real shell, in a real browser, fetching a real document over HTTP, ends
// up with the diagnostic in `__webverse.lastParse`. A well-tested selection
// function proves nothing if the fetch path does not call it (wiring it only
// into `parseInlineWorldDocument` would pass every unit test); only a test
// that actually loads a world catches that.
//
// The shell speaks `worldsync`, so the usable declaration is CHOSEN and
// attempted; the address in this
// fixture is unreachable, so the attempt fails — and that is §10.9's
// "service absent: frozen at snapshot, a defined state, not an error". The
// world still loads and walks. The unusable declarations are still named.
import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
}

/**
 * `__webverse` is rebuilt every rendered frame, so `lastParse` appears one
 * frame after the load resolves — reading it immediately gets `undefined`,
 * which an `?? []` default then turns into a green vacuous assertion. Wait
 * for the snapshot to name the world we asked for.
 */
async function parseFor(page: Page, url: string) {
  await page.evaluate(async (u) => window.__webverse!.loadWorld(u), url);
  await page.waitForFunction(
    (u) => (window.__webverse?.lastParse?.url ?? '').endsWith(u),
    url.replace(/^\//, ''),
    { timeout: 15_000 },
  );
  return page.evaluate(() => {
    const parse = window.__webverse!.lastParse!;
    return {
      ok: parse.ok,
      title: parse.title,
      errors: parse.errors,
      sync: parse.warnings
        .filter((w) => (w.name ?? '').startsWith('veml:7-sync:'))
        .map((w) => ({ name: w.name, path: w.path })),
    };
  });
}

test('a declared session is reported, not silently discarded (#257)', async ({ page }) => {
  await boot(page);
  const parse = await parseFor(page, '/fixtures/sync-declaration-40.veml');

  // The world still loads and is still walkable. A declaration this shell
  // cannot use must never cost the world — §7: "Documents with no
  // declaration are fully static", and one it cannot use is no worse.
  expect(parse.ok, JSON.stringify(parse.errors)).toBe(true);
  expect(parse.title).toBe('Room With A Session');
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);

  const names = parse.sync.map((w) => w.name);
  expect(names, JSON.stringify(parse.sync)).toContain('veml:7-sync:session-conflict');
  expect(names).toContain('veml:7-sync:not-a-network-endpoint');
  // The third declaration IS usable now, so there is no "no usable
  // declaration" warning — the shell chose it and tried it.
  expect(names).not.toContain('veml:7-sync:no-usable-declaration');
  // The session starts once its code has loaded, and the page's state says so from the next frame drawn: read it
  // from then, never in the moment after the world loads.
  await expect.poll(() => page.evaluate(() => window.__webverse!.worldState.sync !== null), { timeout: 15_000 }).toBe(true);
  const sync = await page.evaluate(() => window.__webverse!.worldState.sync);
  expect(sync).not.toBeNull();
  expect(sync!.address).toBe('wss://sync.example/room');
  expect(sync!.session).toBe('lobby');
  // Unreachable: never attached, and the world is walkable regardless.
  expect(sync!.attached).toBe(false);
  expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);

  // Fallback changes transport, never the room: the first declaration's
  // session wins and the disagreement is named, both values quoted.
  const conflict = parse.sync.find((w) => w.name === 'veml:7-sync:session-conflict')!;
  expect(conflict.path).toContain('lobby');
  expect(conflict.path).toContain('somewhere-else');

  // §1.4: the local-resource address makes THAT declaration unusable.
  const local = parse.sync.find((w) => w.name === 'veml:7-sync:not-a-network-endpoint')!;
  expect(local.path).toContain('file:///C:/sync/local');

  // `type` is still proved end to end in the browser, by the other route:
  // had the 4.0 mapper dropped it, the third declaration would have been
  // reported `incomplete` and nothing would have been chosen.
  expect(names).not.toContain('veml:7-sync:incomplete');
});

test('a world that declares nothing says nothing (#257)', async ({ page }) => {
  await boot(page);
  const parse = await parseFor(page, '/fixtures/veml40-example.veml');
  expect(parse.ok).toBe(true);
  expect(parse.sync, 'a static world must not be warned about synchronization').toEqual([]);
});
