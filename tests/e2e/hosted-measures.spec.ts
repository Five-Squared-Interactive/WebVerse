// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What StraightFour with no rights, WebVerse its host, costs and has, in a
 * real browser on CI's machine: how long the first visit takes to enter a
 * world, how long a second, and whether the second downloaded the engine's
 * scripts again; whether a room can be reached from it (a peer connection
 * can be made); which renderer it runs; whether it is a secure context; and
 * that no service worker controls it.
 *
 * Each number is recorded, in the job's summary and on the test, and held
 * against its mark. A miss is reported, not failed, to be decided on by a
 * person. What fails the test is a number that could not be taken at all.
 *
 * The server answers as GitHub Pages does (kept ten minutes, with a tag),
 * and counts what it was asked: the engine's scripts are cross-origin to a
 * frame with no origin, so the browser's own timings give no sizes for
 * them. The renderer's mark is the renderer a page at the top of the window
 * gets on the same machine: a frame cannot have more than its machine gives.
 */
import type { Server } from 'node:http';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Frame, type Page } from '@playwright/test';
import { OUTER_STATE_ATTR } from '../../src/outer/outerPage';
import { createStaticServer } from '../../tooling/static-server.mjs';

const PORT = 4179;
const OUTER = `http://localhost:${PORT}`;
const APP = `${OUTER}/app.html`;
/** The one StraightFour address, as this server answers it. */
const FRAME_HOST = 'frame.localhost';
/** Two seconds to walkable: the hard constraint each visit is held to. */
const ENTER_MARK_MS = 2_000;

type Answer = { host: string; path: string; status: number };
const answers: Answer[] = [];
let server: Server | undefined;

test.beforeAll(async () => {
  // StraightFour's own files are fetched by a frame with origin "null": open to other origins at its address only.
  server = createStaticServer({
    rootDir: resolve(process.cwd(), 'dist'),
    corsFor: FRAME_HOST,
    cacheLikePages: true,
    seen: (answer: Answer) => void answers.push(answer),
  }) as Server;
  await new Promise<void>((done) => server!.listen(PORT, '127.0.0.1', done));
});

test.afterAll(async () => {
  await new Promise((done) => server?.close(done));
});

const entered = (page: Page): Promise<void> => expect(page.locator('body')).toHaveAttribute(OUTER_STATE_ATTR, 'entered', { timeout: 30_000 });

/** The frame WebVerse shows the world in (never the spare it keeps at the same address). */
async function shownWorld(page: Page): Promise<Frame> {
  const frame = await (await page.$('#outer-frame'))?.contentFrame();
  if (!frame) throw new Error('no world frame is shown');
  return frame;
}

/** The world frame's own word on itself, read inside it. */
async function inside(frame: Frame) {
  return frame.evaluate(async () => {
    const engine = (window as unknown as { __webverse?: { engineKind?: string } }).__webverse?.engineKind ?? null;
    let serviceWorker: string;
    try {
      serviceWorker = navigator.serviceWorker?.controller ? 'controlled' : 'none';
    } catch (err) {
      serviceWorker = `none (${(err as Error).name})`;
    }
    let room: string;
    try {
      const pc = new RTCPeerConnection();
      pc.createDataChannel('probe');
      await pc.setLocalDescription(await pc.createOffer());
      room = pc.localDescription?.type === 'offer' ? 'a peer connection can be made' : 'no offer';
      pc.close();
    } catch (err) {
      room = `refused (${(err as Error).name})`;
    }
    return { origin: self.origin, secure: isSecureContext, engine, serviceWorker, room };
  });
}

/** The engine's scripts at StraightFour's address among `seen`, by path, with the status each was answered with. */
const engineScripts = (seen: readonly Answer[]): Map<string, number> =>
  new Map(seen.filter((a) => a.host === FRAME_HOST && a.path.startsWith('/assets/') && a.path.endsWith('.js')).map((a) => [a.path, a.status]));

test('StraightFour with no rights, measured: entering, a warm second visit, rooms, renderer, secure context, no service worker', async ({ page }, testInfo) => {
  test.setTimeout(120_000);

  answers.length = 0;
  const first = Date.now();
  await page.goto(APP);
  await entered(page);
  const firstMs = Date.now() - first;
  const cold = await inside(await shownWorld(page));
  const loaded = engineScripts(answers);

  answers.length = 0;
  const second = Date.now();
  await page.reload();
  await entered(page);
  const secondMs = Date.now() - second;
  const warm = await inside(await shownWorld(page));
  const again = engineScripts(answers);
  // Of the scripts the first visit downloaded: downloaded again, only asked whether they changed, or not asked for.
  const downloaded = [...loaded.keys()].filter((p) => again.get(p) === 200).length;
  const revalidated = [...loaded.keys()].filter((p) => again.get(p) === 304).length;
  const kept = [...loaded.keys()].filter((p) => !again.has(p)).length;

  // The renderer a page at the top of the window gets on this machine: the client's own page, on its own.
  const top = await page.context().newPage();
  await top.goto(`${OUTER}/index.html`);
  await top.waitForFunction(() => (window as unknown as { __webverse?: { engineKind?: string } }).__webverse?.engineKind !== undefined, undefined, { timeout: 30_000 });
  const topEngine = await top.evaluate(() => (window as unknown as { __webverse?: { engineKind?: string } }).__webverse?.engineKind ?? null);
  await top.close();

  const rows: Array<[string, string, string, boolean]> = [
    ['first visit, to entered', `${firstMs} ms`, `under ${ENTER_MARK_MS} ms`, firstMs < ENTER_MARK_MS],
    ['second visit, to entered', `${secondMs} ms`, `under ${ENTER_MARK_MS} ms`, secondMs < ENTER_MARK_MS],
    [
      "engine's scripts on the second visit",
      `${downloaded} downloaded again, ${revalidated} only checked (304), ${kept} not asked for, of ${loaded.size}`,
      'none downloaded again',
      loaded.size > 0 && downloaded === 0,
    ],
    ['origin', warm.origin, '"null"', warm.origin === 'null'],
    ['renderer', String(warm.engine), `as a top-level page here (${String(topEngine)})`, warm.engine !== null && warm.engine === topEngine],
    ['secure context', String(warm.secure), 'true', warm.secure],
    ['service worker', warm.serviceWorker, 'none', warm.serviceWorker.startsWith('none')],
    ['rooms', warm.room, 'a peer connection can be made', warm.room === 'a peer connection can be made'],
  ];
  const table = [
    '### StraightFour with no rights, measured on CI',
    '',
    '| measure | measured | mark | |',
    '| --- | --- | --- | --- |',
    ...rows.map(([name, got, mark, met]) => `| ${name} | ${got} | ${mark} | ${met ? 'met' : '**missed: to be decided on**'} |`),
    '',
  ].join('\n');
  console.log(table);
  testInfo.annotations.push(...rows.map(([name, got, , met]) => ({ type: met ? 'measure' : 'measure missed', description: `${name}: ${got}` })));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);

  // Every number was taken: a measure that could not be read fails the test; a miss is reported above.
  expect(cold.engine, 'the renderer could not be read').not.toBeNull();
  expect(warm.engine, 'the renderer could not be read').not.toBeNull();
  expect(loaded.size, 'the server saw no engine script asked for at the StraightFour address').toBeGreaterThan(0);
  expect(topEngine, "a top-level page's renderer could not be read").not.toBeNull();
});
