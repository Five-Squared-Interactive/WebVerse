// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e tier — declarative portals, live against the BUILT dist/ on
// the plain static server. Real portal-in-3D picking: the fixture places the
// portal DEAD AHEAD of the spawn (+Z; identity spawn), so both the crosshair
// centre ray (pointer-locked) AND a cursor at screen-centre (unlocked) hit it —
// the e2e proves end-to-end focus + activation in a real browser without
// depending on headless pointer-lock acquisition (the locked-vs-unlocked MODE
// selection is proven precisely in the unit tier). No pixel assertions
// (headless WebGL flakes to black): poll window.__webverse.
import { expect, test, type Page } from '@playwright/test';

const CONTAINER = '#webverse-feedback';
const STATE_ATTR = 'data-webverse-feedback-state';
const LABEL = '[data-webverse-portal-label]';

const A = '/fixtures/portal-a.veml';
const hashFor = (url: string): string => `#world-url=${encodeURIComponent(url)}`;

async function ready(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
}

async function waitLoaded(page: Page, urlSuffix: string): Promise<void> {
  await page.waitForFunction(
    (suffix) => {
      const st = window.__webverse?.worldState;
      return st?.loaded === true && typeof st.url === 'string' && st.url.endsWith(suffix);
    },
    urlSuffix,
    { timeout: 30_000 },
  );
}

// Move the OS cursor to the canvas centre (where the dead-ahead portal projects)
// and wait until the render loop's portal.update() focuses it.
async function aimCentreAndFocus(page: Page, expectTag: string): Promise<void> {
  const box = await page.locator('#renderCanvas').boundingBox();
  if (!box) throw new Error('no #renderCanvas');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForFunction(
    (tag) => window.__webverse?.portalFocus()?.tag === tag,
    expectTag,
    { timeout: 30_000 },
  );
}

const centre = async (page: Page): Promise<{ x: number; y: number }> => {
  const box = await page.locator('#renderCanvas').boundingBox();
  if (!box) throw new Error('no #renderCanvas');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

// ---------------------------------------------------------------------------
// (a) Focus + label: aiming the portal highlights it and shows its label.
// ---------------------------------------------------------------------------

test('(a) aiming the dead-ahead portal focuses it and shows the link label', async ({ page }) => {
  await page.goto('/' + hashFor(A));
  await ready(page);
  await waitLoaded(page, 'portal-a.veml');
  await aimCentreAndFocus(page, 'portal-b');

  const focus = await page.evaluate(() => window.__webverse!.portalFocus());
  expect(focus).not.toBeNull();
  expect(focus!.tag).toBe('portal-b');
  expect(focus!.label).toBe('To World B'); // the link.label
  expect(focus!.href).toMatch(/portal-b\.veml$/); // the resolved destination

  // The affordance DOM label is visible with the link text.
  const label = page.locator(LABEL);
  await expect(label).toBeVisible();
  await expect(label).toHaveText('To World B');
});

// ---------------------------------------------------------------------------
// (b) + (d) — activation → the navigation seam (hash updates, world loads), the
//     relative href resolved against A's doc URL, and native Back returns.
// ---------------------------------------------------------------------------

test('(b/d) activating the portal loads the destination via the seam; Back returns; relative href resolved', async ({
  page,
}) => {
  await page.goto('/' + hashFor(A));
  await ready(page);
  await waitLoaded(page, 'portal-a.veml');
  await aimCentreAndFocus(page, 'portal-b');

  // Activate through the seam (the focused portal → navigation.navigate).
  await page.evaluate(() => window.__webverse!.activatePortal());
  await waitLoaded(page, 'portal-b.veml');

  // The hash updated (browser history entry) to the resolved target.
  expect(page.url()).toContain('world-url=');
  expect(page.url()).toContain('portal-b.veml');
  // (d) the RELATIVE `portal-b.veml` resolved against A's doc URL → absolute.
  const bUrl = await page.evaluate(() => window.__webverse!.worldState.url);
  expect(bUrl).toMatch(/^https?:\/\/.*\/fixtures\/portal-b\.veml$/);
  // World B built (its back-portal entity is present).
  const hasBackPortal = await page.evaluate(() =>
    window.__webverse!.worldState.entities.some((e) => e.tag === 'portal-a'),
  );
  expect(hasBackPortal).toBe(true);

  // Native Back returns to world A.
  await page.goBack();
  await waitLoaded(page, 'portal-a.veml');
});

// ---------------------------------------------------------------------------
// (c) A portal to an unreachable URL: the error card shows and I REMAIN
//     in the current world (load-then-swap; the origin world is not torn down).
// ---------------------------------------------------------------------------

test('(c) activating a portal whose target is unreachable shows the error card and stays in the current world', async ({
  page,
}) => {
  await page.goto('/' + hashFor(A));
  await ready(page);
  await waitLoaded(page, 'portal-a.veml');
  await aimCentreAndFocus(page, 'portal-b');

  // The registry + entry pose of the ORIGIN world, captured before activation.
  const before = await page.evaluate(() => ({
    url: window.__webverse!.worldState.url,
    count: window.__webverse!.worldState.registryCount,
    cam: window.__webverse!.cameraPosition,
  }));

  // Make the portal's target unreachable (network abort = the missing-CORS /
  // offline path), then activate.
  await page.route('**/portal-b.veml', (route) => route.abort('failed'));
  await page.evaluate(() => window.__webverse!.activatePortal());

  // The error card appears...
  await expect(page.locator(CONTAINER)).toHaveAttribute(STATE_ATTR, 'error');

  // ...and I am STILL in world A: same world loaded, same registry, camera
  // unchanged (the origin world was never torn down).
  const after = await page.evaluate(() => ({
    loaded: window.__webverse!.worldState.loaded,
    url: window.__webverse!.worldState.url,
    count: window.__webverse!.worldState.registryCount,
    cam: window.__webverse!.cameraPosition,
  }));
  expect(after.loaded).toBe(true);
  expect(after.url).toBe(before.url);
  expect(after.url).toMatch(/portal-a\.veml$/);
  expect(after.count).toBe(before.count);
  // The camera is where it was (still at A's spawn — no teleport into a new
  // world). x/z are stable; y may drift by grounding jitter within the SAME
  // world, so allow a small tolerance rather than exact equality.
  expect(Math.abs(after.cam.x - before.cam.x)).toBeLessThan(0.5);
  expect(Math.abs(after.cam.z - before.cam.z)).toBeLessThan(0.5);
  expect(Math.abs(after.cam.y - before.cam.y)).toBeLessThan(0.5);
});

// ---------------------------------------------------------------------------
// (e) The UNLOCKED cursor-hover path: real mouse move focuses + a real
//     click activates (no pointer lock, no activatePortal shortcut).
// ---------------------------------------------------------------------------

test('(e) unlocked cursor-hover highlights the portal and a real click activates it', async ({
  page,
}) => {
  await page.goto('/' + hashFor(A));
  await ready(page);
  await waitLoaded(page, 'portal-a.veml');

  // Drive with a REAL mouse move (unlocked — no pointer lock acquired) → the
  // cursor-pick path focuses the portal + the DOM label appears.
  await aimCentreAndFocus(page, 'portal-b');
  await expect(page.locator(LABEL)).toBeVisible();

  // With the pointer free, a click goes through a door only once the door
  // has been under the pointer for a moment (300 ms): a click made sooner is
  // taken for one meant for the world. A visitor reads the card first; so
  // does this.
  await page.waitForTimeout(600);

  // A REAL click on the portal activates it (the DOM click handler → the seam).
  const c = await centre(page);
  await page.mouse.click(c.x, c.y);
  await waitLoaded(page, 'portal-b.veml');
});
