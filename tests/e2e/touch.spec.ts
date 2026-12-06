// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — mobile touch locomotion against the BUILT dist/ on the
// no-fallback static server. Two browser contexts in one file:
//   1) touch-primary (hasTouch + isMobile phone viewport): sticks appear,
//      real multi-touch (CDP Input.dispatchTouchEvent — TRUSTED events, so
//      the no-scroll assertion is meaningful) drives move+look CONCURRENTLY.
//   2) desktop (no touch): sticks absent, touch chunk never fetched.
// Poll-based waitForFunction on window.__webverse only — no pixel assertions
// headlessly (headless WebGL flakes to black).
//
// Overlay geometry (src/input/touchInput.ts, 390×844 viewport):
//   move base center (84, 760)  = inset 24 + radius 60, from bottom-left
//   look base center (306, 760) = mirrored from bottom-right
import { expect, test, type Page } from '@playwright/test';

const MOVE = { x: 84, y: 760 };
const LOOK = { x: 306, y: 760 };

function auditRequests(page: Page): string[] {
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));
  return requestedUrls;
}

async function bootReady(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, {
    timeout: 30_000,
  });
}

function expectCleanAudit(requestedUrls: string[], origin: string): void {
  // Same machinery as walk.spec.ts / grounding.spec.ts: no physics chunk
  // (regex mirrors PHYSICS_RE in tests/requirements/), no off-origin request.
  expect(
    requestedUrls.filter((u) => /havok|physics|ammo|cannon|rapier|jolt/i.test(u)),
  ).toEqual([]);
  expect(
    requestedUrls.filter((u) => /^https?:/i.test(u) && new URL(u).origin !== origin),
  ).toEqual([]);
}

test.describe('touch-primary context', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('AC1: sticks appear on touch-primary, driven by the detection rule, touch chunk code-split', async ({
    page,
  }) => {
    const requestedUrls = auditRequests(page);
    await bootReady(page);

    // Emulation premise first (diagnosable failure if Playwright's mobile
    // emulation semantics ever shift): the detection rule's two inputs.
    const detection = await page.evaluate(() => ({
      coarse: matchMedia('(pointer: coarse)').matches,
      maxTouchPoints: navigator.maxTouchPoints,
    }));
    expect(detection.coarse).toBe(true);
    expect(detection.maxTouchPoints).toBeGreaterThan(0);

    // The session chose the touch source; touch has no pointer lock.
    const state = await page.evaluate(() => ({
      inputMode: window.__webverse!.inputMode,
      pointerLocked: window.__webverse!.pointerLocked,
    }));
    expect(state.inputMode).toBe('touch');
    expect(state.pointerLocked).toBe(false);

    // Both stick overlays exist and are visibly inside the viewport.
    for (const kind of ['move', 'look'] as const) {
      const base = page.locator(`[data-webverse-stick="${kind}"]`);
      await expect(base).toHaveCount(1);
      const box = await base.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.width).toBeGreaterThan(50);
      expect(box!.height).toBeGreaterThan(50);
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(390);
      expect(box!.y + box!.height).toBeLessThanOrEqual(844);
    }
    await expect(page.locator('[data-webverse-stick-knob]')).toHaveCount(2);

    // The code-split is real: this session fetched the touch chunk (the
    // desktop context below asserts the negative), and the whole session
    // stayed clean.
    expect(requestedUrls.some((u) => /touchInput-/.test(u))).toBe(true);
    expectCleanAudit(requestedUrls, new URL(page.url()).origin);
  });

  test('AC2: simultaneous touches on both sticks move AND look concurrently, with no page scroll or zoom', async ({
    page,
  }) => {
    const requestedUrls = auditRequests(page);
    await bootReady(page);
    await page.waitForFunction(() => window.__webverse!.inputMode === 'touch');

    // Real multi-touch via CDP: two touch points held simultaneously —
    // id 0 deflects the move stick fully UP (walk forward), id 1 deflects
    // the look stick right+down (turn right, look down). Trusted events:
    // they exercise the browser's actual gesture pipeline, which is what
    // makes the no-scroll assertion below meaningful.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x: MOVE.x, y: MOVE.y, id: 0 },
        { x: LOOK.x, y: LOOK.y, id: 1 },
      ],
    });
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        { x: MOVE.x, y: MOVE.y - 60, id: 0 }, // full up = forward
        { x: LOOK.x + 45, y: LOOK.y + 30, id: 1 }, // right + down
      ],
    });

    const before = await page.evaluate(() => ({
      x: window.__webverse!.cameraPosition.x,
      z: window.__webverse!.cameraPosition.z,
      yaw: window.__webverse!.yaw,
      pitch: window.__webverse!.pitch,
    }));

    // Keep the browser's real gesture pipeline live for the whole held
    // window: a paced stream of touchMoves (~700 ms; the fixed waits here
    // are event PACING, not state waiting) runs while the concurrent assert
    // polls. Deflections stay held (±1 px jitter keeps events flowing
    // without changing intent).
    const stream = (async () => {
      for (let i = 0; i < 6; i++) {
        await page.waitForTimeout(120);
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [
            { x: MOVE.x + (i % 2), y: MOVE.y - 60, id: 0 },
            { x: LOOK.x + 45 + (i % 2), y: LOOK.y + 30, id: 1 },
          ],
        });
      }
    })();

    // CONCURRENT (AC 2 verbatim): position AND rotation must both change
    // within the SAME held window — not sequentially.
    await Promise.all([
      page.waitForFunction(
        (b) => {
          const s = window.__webverse!;
          const moved = Math.hypot(s.cameraPosition.x - b.x, s.cameraPosition.z - b.z) > 0.3;
          const turned = s.yaw - b.yaw > 0.15;
          const pitched = s.pitch - b.pitch > 0.08;
          return moved && turned && pitched;
        },
        before,
        { timeout: 10_000 },
      ),
      stream,
    ]);

    // Release both touches: all motion stops (axes snap to zero).
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    // Poll until the camera is STILL (walking stops on release; any residual
    // fall from stepping off a platform edge must come to rest) — poll-based,
    // no fixed settle wait (review finding). "Still" = within 0.02 m for
    // 300 ms: Babylon's at-rest collision micro-cycle jitters y by
    // sub-millimeters per frame, so exact per-frame equality never holds.
    await page.waitForFunction(
      () => {
        const p = window.__webverse!.cameraPosition;
        const t = performance.now();
        const w = window as unknown as {
          __settle?: { x: number; y: number; z: number; t: number };
        };
        const s = w.__settle;
        if (!s || Math.hypot(p.x - s.x, p.y - s.y, p.z - s.z) > 0.02) {
          w.__settle = { x: p.x, y: p.y, z: p.z, t };
          return false;
        }
        return t - s.t >= 300;
      },
      undefined,
      { timeout: 10_000 },
    );
    const s1 = await page.evaluate(() => ({
      x: window.__webverse!.cameraPosition.x,
      y: window.__webverse!.cameraPosition.y,
      z: window.__webverse!.cameraPosition.z,
      yaw: window.__webverse!.yaw,
      pitch: window.__webverse!.pitch,
    }));
    await page.waitForTimeout(400); // measurement WINDOW between two samples (not a state wait)
    const s2 = await page.evaluate(() => ({
      x: window.__webverse!.cameraPosition.x,
      y: window.__webverse!.cameraPosition.y,
      z: window.__webverse!.cameraPosition.z,
      yaw: window.__webverse!.yaw,
      pitch: window.__webverse!.pitch,
    }));
    expect(Math.hypot(s2.x - s1.x, s2.y - s1.y, s2.z - s1.z)).toBeLessThan(0.05);
    expect(s2.yaw).toBe(s1.yaw);
    expect(s2.pitch).toBe(s1.pitch);

    // No page scroll and no pinch-zoom drift from the dual-touch gesture
    // (AC 2 verbatim: "without gesture conflicts or page scrolling").
    const scroll = await page.evaluate(() => ({
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      scrollTop: document.scrollingElement?.scrollTop ?? 0,
      vvOffsetTop: window.visualViewport?.offsetTop ?? 0,
      vvOffsetLeft: window.visualViewport?.offsetLeft ?? 0,
      vvScale: window.visualViewport?.scale ?? 1,
    }));
    expect(scroll.scrollX).toBe(0);
    expect(scroll.scrollY).toBe(0);
    expect(scroll.scrollTop).toBe(0);
    expect(scroll.vvOffsetTop).toBe(0);
    expect(scroll.vvOffsetLeft).toBe(0);
    expect(scroll.vvScale).toBe(1);

    // The page structurally cannot scroll (index.html overflow:hidden), so
    // the zero-scroll numbers above are necessary but weak on their own —
    // pin the prevention MECHANISM directly (review finding): computed
    // touch-action on both stick bases, and a cancelable synthetic touchmove
    // dispatched at a base is defaultPrevented by the non-passive listener.
    const prevention = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-webverse-stick]')).map((el) => ({
        touchAction: getComputedStyle(el as HTMLElement).touchAction,
        prevented: !el.dispatchEvent(
          new TouchEvent('touchmove', { bubbles: true, cancelable: true }),
        ),
      })),
    );
    expect(prevention).toHaveLength(2);
    for (const p of prevention) {
      expect(p.touchAction).toBe('none');
      expect(p.prevented).toBe(true);
    }

    expectCleanAudit(requestedUrls, new URL(page.url()).origin);
  });
});

test.describe('desktop context (no touch)', () => {
  test.use({ hasTouch: false, isMobile: false, viewport: { width: 1280, height: 720 } });

  test('AC1 negative: no sticks on desktop, touch chunk never fetched', async ({ page }) => {
    const requestedUrls = auditRequests(page);
    await bootReady(page);

    const inputMode = await page.evaluate(() => window.__webverse!.inputMode);
    expect(inputMode).toBe('desktop');
    await expect(page.locator('[data-webverse-stick]')).toHaveCount(0);
    await expect(page.locator('[data-webverse-stick-knob]')).toHaveCount(0);

    // The code-split negative: a desktop session never fetches the touch
    // chunk (sticks cost the desktop main path zero bytes).
    expect(requestedUrls.filter((u) => /touchInput/i.test(u))).toEqual([]);
    expectCleanAudit(requestedUrls, new URL(page.url()).origin);
  });
});
