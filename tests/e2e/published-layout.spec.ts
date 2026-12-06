// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — the published layout: the world page lives at /w/<id> and the viewer
// at /webverse/. If the default avatar is resolved against the page
// (/w/avatars/default.glb, a 404), two people meet through the rendezvous and
// NEITHER IS DRAWN.
//
// This reproduces that split. The page is /fixtures/published/w/room.html and
// loads the viewer from the site root (/webverse-boot.js), exactly as a
// published world loads it from another folder. Two pages meet; each must
// draw the other with the avatar from the VIEWER's folder, and nothing 404s.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function rendezvousUp(): boolean {
  try {
    const info = JSON.parse(readFileSync(join(process.cwd(), 'dist', 'fixtures', 'rendezvous-host.json'), 'utf-8')) as {
      url: string | null;
    };
    return info.url !== null;
  } catch {
    return false;
  }
}

const WARM_POLL = { intervals: [100], timeout: 30_000 };

async function openPublished(page: Page, notFound: string[]): Promise<void> {
  page.on('response', (r) => {
    if (r.status() === 404) notFound.push(r.url());
  });
  await page.goto('/fixtures/published/w/room.html');
  await page.waitForFunction(() => window.__webverse?.worldState?.sync?.attached === true, undefined, { timeout: 40_000 });
}

const mirror = (page: Page) =>
  page.evaluate(() =>
    (window.__webverse?.worldState?.entities ?? [])
      .filter((e) => e.id.startsWith('worldsync:member:'))
      .map((e) => ({ status: e.status, assetUrl: e.assetUrl })),
  );

test.describe('#404 — a published world page draws the people in it', () => {
  test.skip(!rendezvousUp(), 'rendezvous not started in globalSetup');

  test('the avatar comes from the viewer folder, not the page folder', async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const notFound: string[] = [];
    try {
      const a = await ctxA.newPage();
      const b = await ctxB.newPage();
      await openPublished(a, notFound);
      await openPublished(b, notFound);
      for (const page of [a, b]) {
        await expect
          .poll(async () => (await mirror(page))[0], WARM_POLL)
          .toMatchObject({ status: 'loaded', assetUrl: expect.stringMatching(/\/avatars\/default\.glb$/) });
        const [m] = await mirror(page);
        expect(new URL(m!.assetUrl!).pathname, 'resolved against the viewer, not the page').toBe('/avatars/default.glb');
      }
      expect(notFound.filter((u) => u.includes('avatars'))).toEqual([]);
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });
});
