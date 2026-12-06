// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — VR in a published world. Every published world boots through
// self-boot, so self-boot offers the same Enter VR the full app has (one
// shared module); without it a visitor opening a link in a headset gets the
// flat view.
//
//   1. no WebXR: no button offered, the XR chunk never fetched, the world works;
//   2. WebXR reported: the button is ready, a press fetches the chunk, and a
//      no-device failure leaves the flat view working;
//   3. a real synthetic session (IWER) in a published room with a desktop
//      visitor: the VR visitor presents, and the desktop visitor sees their
//      mirror move when the headset moves and turn when it turns.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installIwer, setHeadsetPose } from './support/iwer';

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

const PAGE = '/fixtures/published/w/vr.html?log=info';
const POLL = { intervals: [250], timeout: 40_000 };

const xrState = (page: Page): Promise<string | null> =>
  page.evaluate(() => document.getElementById('webverse-xr-enter')?.getAttribute('data-webverse-xr-state') ?? null);

async function open(ctx: BrowserContext, before?: (p: Page) => Promise<unknown>): Promise<{ page: Page; chunks: string[] }> {
  const page = await ctx.newPage();
  const chunks: string[] = [];
  page.on('request', (r) => {
    if (/xrChunk-.*\.js/.test(r.url())) chunks.push(r.url());
  });
  if (before) await before(page);
  await page.goto(PAGE);
  await page.waitForFunction(() => window.__webverse?.worldState?.sync?.attached === true, undefined, { timeout: 40_000 });
  return { page, chunks };
}

test.describe('#426 — VR in a published world', () => {
  test.skip(!rendezvousUp(), 'rendezvous not started in globalSetup');
  test.describe.configure({ mode: 'serial' });
  test.setTimeout(120_000);

  test('no WebXR: no Enter VR, no XR chunk, the world still works (test 3)', async ({ browser }) => {
    const ctx = await browser.newContext();
    try {
      const { page, chunks } = await open(ctx);
      await page.waitForTimeout(1500);
      expect(await xrState(page)).not.toBe('ready');
      const f0 = await page.evaluate(() => window.__webverse!.frame);
      await expect.poll(async () => await page.evaluate(() => window.__webverse!.frame), POLL).toBeGreaterThan(f0);
      expect(chunks).toEqual([]);
    } finally {
      await ctx.close();
    }
  });

  test('WebXR reported: Enter VR is ready, a press fetches the chunk, a no-device failure keeps the flat view (test 4)', async ({
    browser,
  }) => {
    const ctx = await browser.newContext();
    try {
      const { page, chunks } = await open(ctx, (p) =>
        p.addInitScript(() => {
          Object.defineProperty(navigator, 'xr', {
            configurable: true,
            value: { isSessionSupported: (m: string) => Promise.resolve(m === 'immersive-vr') },
          });
        }),
      );
      const kind = await page.evaluate(() => window.__webverse!.engineKind);
      if (kind !== 'webgl2') {
        expect(await xrState(page)).not.toBe('ready');
        return;
      }
      await expect.poll(async () => await xrState(page), POLL).toBe('ready');
      await page.evaluate(() => (document.getElementById('webverse-xr-enter') as HTMLButtonElement).click());
      await expect.poll(() => chunks.length, POLL).toBeGreaterThan(0);
      await expect.poll(async () => await xrState(page), POLL).toBe('ready');
      const f0 = await page.evaluate(() => window.__webverse!.frame);
      await expect.poll(async () => await page.evaluate(() => window.__webverse!.frame), POLL).toBeGreaterThan(f0);
    } finally {
      await ctx.close();
    }
  });

  test('a headset visitor presents, and the desktop visitor sees them move and turn (test 5)', async ({ browser }) => {
    const desk = await browser.newContext();
    const headset = await browser.newContext();
    try {
      const { page: a } = await open(desk);
      const { page: v } = await open(headset, (p) => installIwer(p));
      if ((await v.evaluate(() => window.__webverse!.engineKind)) !== 'webgl2') test.skip(true, 'WebXR presents on WebGL2 only');
      await expect.poll(async () => await xrState(v), POLL).toBe('ready');
      await v.evaluate(() => (document.getElementById('webverse-xr-enter') as HTMLButtonElement).click());
      await expect.poll(async () => await xrState(v), POLL).toBe('presenting');

      const peer = (): Promise<{ x: number; z: number; yaw: number } | null> =>
        a.evaluate(() => {
          const p = window.__webverse?.worldState?.sync?.peers?.[0];
          return p ? { x: p.position.x, z: p.position.z, yaw: (p as { yaw?: number }).yaw ?? 0 } : null;
        });
      await expect.poll(peer, POLL).not.toBeNull();
      const before = (await peer())!;

      // The headset walks 3 m to its right: the desktop sees the mirror follow.
      await setHeadsetPose(v, { x: 3, y: 1.6, z: 0 });
      await expect.poll(async () => Math.abs((await peer())!.x - before.x), POLL).toBeGreaterThan(2);

      // The head turns a quarter: the desktop sees the mirror turn.
      await setHeadsetPose(v, undefined, { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 });
      await expect.poll(async () => Math.abs((await peer())!.yaw - before.yaw), POLL).toBeGreaterThan(1);

      // The desktop visitor chats; the headset visitor has a messages
      // panel in view (the lines themselves are the unit suite's to check).
      await a.locator('canvas').first().focus();
      await a.keyboard.press('Enter');
      await a.keyboard.type('hello, headset');
      await a.keyboard.press('Enter');
      await expect
        .poll(async () => await v.evaluate(() => window.__webverse!.activeMeshInfo().some((m) => m.name === 'vr-messages')), POLL)
        .toBe(true);
      await setHeadsetPose(v, undefined, { x: 0, y: 0, z: 0, w: 1 });
      await v.waitForTimeout(500);
      await v.screenshot({ path: 'test-results/vr-messages.png' });
      await v.screenshot({ path: 'test-results/vr-messages-zoom.png', clip: { x: 400, y: 380, width: 280, height: 140 } });
    } finally {
      await desk.close();
      await headset.close();
    }
  });
});
