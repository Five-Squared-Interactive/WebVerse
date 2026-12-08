// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// IWER-DRIVEN VR E2E. Drives REAL synthetic immersive-vr sessions
// (IWER, Meta, MIT) against Babylon 9.15's WebXRExperienceHelper headless, to
// AUTOMATE the VR paths that would otherwise be manual-only. Every assertion reads an
// EXISTING window.__webverse observable (feetPosition — VR teleport/motion all
// route through the desktop firstPersonController; worldState.url — portal-select
// via NavigationController; scriptReport.testLog — XR input via the input dispatch)
// or #webverse-xr-enter[data-webverse-xr-state] — NO product-behavior change.
//
// HONEST FRAMING: IWER is a spec-conformant SYNTHETIC runtime, NOT a real Quest.
// It validates the v4 CODE against the WebXR Device API + Babylon's helper; it
// does NOT validate real-HMD stereo rendering, actual-device pose jitter, comfort
// /nausea, or controller ergonomics — those stay genuinely manual.
//
// SPIKE-ESTABLISHED IWER BOUNDARY (see webxr-iwer-spike): IWER
// installs a device-less native navigator.xr on headless Chromium, so we call
// installRuntime({forceInstall:true}); and IWER's managed output-canvas overlays
// the page while presenting, so the Enter/Exit button is pressed via a direct DOM
// .click() (no such overlay on a real headset). AND IWER headless does NOT reflect Babylon's offset-reference-space rig
// REPOSITIONING (getOffsetReferenceSpace): the WebXRCamera stays at the
// reference-space origin, so the enter feet RE-BASE at a non-origin position and
// the snap/smooth-turn RIG-YAW application are not observable via a synthetic
// session (verified: Babylon's own setTransformationFromNonVRCamera also does not
// persist under IWER — an IWER modeling boundary, NOT a v4 defect). Those specific
// position-continuity behaviors therefore stay MANUAL (real-HMD); the turn CONFIG
// /MATH is unit-covered (tests/unit/vrLocomotion.test.ts). Everything that
// operates at the rig origin or through the desktop controller IS automated below.
import { expect, test, type Page } from '@playwright/test';
import {
  installIwer,
  setControllerPose,
  setHeadsetPose,
  setThumbstick,
  setButton,
  endSession,
  lookRotationQuat,
  type Vec3,
} from './support/iwer';

const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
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

function xrState(page: Page): Promise<string | null> {
  return page.evaluate(
    () =>
      document.getElementById('webverse-xr-enter')?.getAttribute('data-webverse-xr-state') ?? null,
  );
}

// Direct DOM .click() — IWER's managed output-canvas overlays the page while
// presenting and intercepts Playwright pointer hit-tests (a harness artifact; no
// such DOM overlay on a real headset). The button onClick still fires.
function clickXrButton(page: Page): Promise<void> {
  return page.evaluate(() =>
    (document.getElementById('webverse-xr-enter') as HTMLButtonElement | null)?.click(),
  );
}

async function waitState(page: Page, state: string, timeout = 20_000): Promise<void> {
  await page.waitForFunction(
    (s) =>
      document.getElementById('webverse-xr-enter')?.getAttribute('data-webverse-xr-state') === s,
    state,
    { timeout },
  );
}

async function enterVr(page: Page): Promise<void> {
  await waitState(page, 'ready', 15_000);
  await clickXrButton(page);
  await waitState(page, 'presenting');
}

async function exitVr(page: Page): Promise<void> {
  await clickXrButton(page);
  await waitState(page, 'ready');
}

async function advanceFrames(page: Page, n = 8): Promise<void> {
  const f0 = await page.evaluate(() => window.__webverse!.frame);
  await page.waitForFunction(
    ([f, count]) => window.__webverse!.frame > f + count,
    [f0, n] as [number, number],
    { timeout: 10_000 },
  );
}

function feet(page: Page): Promise<Vec3> {
  return page.evaluate(() => window.__webverse!.feetPosition);
}

// Teleport the desktop feet and wait until the controller has SETTLED onto the
// floor (feet.y near the target ground), not just the everGrounded latch.
async function teleportAndSettle(page: Page, x: number, groundY: number, z: number): Promise<void> {
  // The page's feet are a snapshot taken as each frame is drawn: until a frame after the teleport, it still says
  // where they stood before, on the ground. Read them only from frames drawn after it.
  const before = await page.evaluate(([x, z]) => {
    const frame = window.__webverse!.frame;
    window.__webverse!.teleportFeet(x, 40, z);
    return frame;
  }, [x, z] as [number, number]);
  await page.waitForFunction(
    ([gy, f]) => window.__webverse!.frame > f! + 1 && Math.abs(window.__webverse!.feetPosition.y - gy!) < 1.0,
    [groundY, before] as [number, number],
    { timeout: 15_000 },
  );
}

/** A place in the scene, as the headset's own coordinates name it: the same, with z the other way. */
const inHeadset = (scene: { x: number; y: number; z: number }): { x: number; y: number; z: number } => ({ x: scene.x, y: scene.y, z: -scene.z });

test.describe('Story 5.4 — IWER synthetic immersive-vr sessions (Epic 5 automation)', () => {
  test.beforeEach(async ({ page }) => {
    await installIwer(page);
  });

  // ---------------- 5.1 — WebXR entry (was §H.2/H.3/H.4 manual) ----------------

  test('5.1: Enter VR starts a session in the same scene on the WebGL2 gate; exit returns to flat-screen', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await boot(page);
    await loadWorld(page, '/fixtures/primitives-only.veml');
    // WebXR presents on WebGL2 (a WebGPU page loads itself again in WebGL2 on the first press: the test below).
    expect(await page.evaluate(() => window.__webverse!.engineKind)).toBe('webgl2');

    await enterVr(page);
    expect(await xrState(page)).toBe('presenting');
    await advanceFrames(page); // render loop advances while presenting

    await exitVr(page);
    expect(await xrState(page)).toBe('ready');
    expect(await page.evaluate(() => window.__webverse!.worldState.loaded)).toBe(true);
    await advanceFrames(page);
    expect(errors).toEqual([]);
  });

  test('a page loaded again for VR starts in WebGL2, takes the word off its address, and asks for one more press, which enters', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto('/?vr=again');
    await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
    await loadWorld(page, '/fixtures/primitives-only.veml');
    expect(await page.evaluate(() => window.__webverse!.engineKind)).toBe('webgl2');
    expect(new URL(page.url()).searchParams.has('vr')).toBe(false);
    await expect(page.locator('#webverse-xr-note')).toHaveText('Ready. Press Enter VR again.');
    await expect(page.locator('[data-webverse-xr-button]')).toHaveAttribute('data-webverse-xr-armed', '');
    await enterVr(page);
    expect(await xrState(page)).toBe('presenting');
    await expect(page.locator('#webverse-xr-note')).toHaveCount(0);
    await exitVr(page);
  });

  test('5.1: exiting VR hands control back to the desktop controller (flat-screen walk resumes)', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await boot(page);
    await loadWorld(page, '/fixtures/primitives-only.veml');
    await enterVr(page);
    await advanceFrames(page);
    await exitVr(page);
    await advanceFrames(page);

    // The desktop controller is live again: a teleport + re-ground works and the
    // frame loop keeps advancing (the suspended-then-resumed tick, §H.2/H.3).
    await teleportAndSettle(page, -5, 0, 5);
    const f = await feet(page);
    expect(Math.abs(f.x - -5)).toBeLessThan(2);
    expect(Math.abs(f.z - 5)).toBeLessThan(2);
  });

  test('5.1: a system/headset-initiated exit (IWER session.end) restores the desktop controller', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await boot(page);
    await loadWorld(page, '/fixtures/primitives-only.veml');
    await enterVr(page);
    expect(await xrState(page)).toBe('presenting');

    // End the session from the "system" side (NOT our Exit-VR button) — IWER's
    // session.end() → Babylon onStateChangedObservable → NOT_IN_XR → main.ts
    // onStateChange disposes + the button returns to ready (the 5.1-review fix,
    // now ACTUALLY drivable rather than manual-only).
    expect(await endSession(page)).toBe(true);
    await waitState(page, 'ready');
    expect(await xrState(page)).toBe('ready');

    // Flat-screen resumes: loop advances + walking works again.
    await advanceFrames(page);
    await teleportAndSettle(page, -4, 0, 4);
    const f = await feet(page);
    expect(Math.abs(f.x - -4)).toBeLessThan(2);
  });

  // ---------------- 5.2 — controlflags locomotion (was §H.6/H.7 manual) ----------------
  // NOTE: snap/smooth TURN rig-yaw application is IWER-limited (offset reference
  // space not reflected — see the file header); its config/math is unit-covered
  // and live rig-yaw stays real-HMD manual. Joystick MOTION + input ROUTING (which
  // flow through the desktop controller / the 6.4 dispatcher) ARE automated here.

  test('5.2: joystick-motion translates the rig through the SAME grounding/collision path (feet move + stay grounded)', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await boot(page);
    await loadWorld(page, '/fixtures/xr-locomotion-world.veml');
    // Every frame from here (the fall onto the floor, entering VR, the push), for a failure to show.
    await page.evaluate(() => {
      const w = window as unknown as { __vrRecord: string[] };
      w.__vrRecord = [];
      let last = -1;
      // A timer, not rAF: while presenting, the headset session drives the frames. One line per frame drawn.
      const id = setInterval(() => {
        const v = window.__webverse;
        if (!v || v.frame === last) return;
        last = v.frame;
        const f = v.feetPosition;
        w.__vrRecord.push(`f${v.frame} y=${f.y.toFixed(2)} grounded=${v.grounded} walk=${v.walkableNames?.().length ?? '?'}`);
        if (w.__vrRecord.length >= 1500) clearInterval(id);
      }, 16);
    });
    await teleportAndSettle(page, 0, 0, 0);
    await setHeadsetPose(page, { x: 0, y: 1.6, z: 0 }, IDENTITY);
    await enterVr(page);
    await advanceFrames(page);
    const start = await feet(page);
    // What the page stood on when the push began.
    const before = await page.evaluate(() => ({
      grounded: window.__webverse!.grounded,
      everGrounded: window.__webverse!.everGrounded,
      walkables: window.__webverse!.walkableNames?.() ?? null,
    }));

    // Push the LEFT (motion) stick fully forward — the rig translates through
    // firstPersonController.moveFeetWithCollisions (the SAME single desktop
    // grounding/collision path), so the desktop feet move + stay grounded.
    await setThumbstick(page, 'left', 0, -1);
    await advanceFrames(page, 20);
    await setThumbstick(page, 'left', 0, 0);
    await advanceFrames(page, 4);
    const moved = await feet(page);

    const dist = Math.hypot(moved.x - start.x, moved.z - start.z);
    const record = await page.evaluate(() => (window as unknown as { __vrRecord: string[] }).__vrRecord);
    const atPush =
      `at the push: start y=${start.y.toFixed(2)} grounded=${before.grounded} everGrounded=${before.everGrounded} ` +
      `walkables=${JSON.stringify(before.walkables)}`;
    const timeline = `${atPush}\nframe by frame:\n${record.join('\n')}`;
    // Said every run, failing or not, so a passing run shows what the page stood on too.
    console.log(`[vr-floor] ${atPush}; end y=${moved.y.toFixed(2)}; ${record.length} frames recorded`);
    expect(dist, `feet moved ${dist.toFixed(2)}m under joystick-motion\n${timeline}`).toBeGreaterThan(0.5);
    // Stayed grounded on the floor (top at y≈0) — routed through grounding, not flying.
    expect(Math.abs(moved.y - start.y), `feet y drift ${(moved.y - start.y).toFixed(2)}\n${timeline}`).toBeLessThan(1.5);
  });

  test('5.2: XR trigger + grip route to the left/right inputevent names for a world script', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await boot(page);
    await loadWorld(page, '/fixtures/xr-inputevent-world.veml');
    await page.waitForFunction(
      () => window.__webverse!.worldState.scriptReport.testLog.includes('xr-input-ready=1'),
      undefined,
      { timeout: 15_000 },
    );
    await enterVr(page);
    await advanceFrames(page);

    // Trigger (buttons[0]) → 'left'; grip/squeeze (buttons[1]) → 'right'. Edge-
    // detected: press then release to produce one dispatch each (through the SAME
    // 6.4 host-pump→tick-drain path — no second dispatch path).
    await setButton(page, 'right', 'trigger', 1);
    await advanceFrames(page, 4);
    await setButton(page, 'right', 'trigger', 0);
    await setButton(page, 'right', 'squeeze', 1);
    await advanceFrames(page, 4);
    await setButton(page, 'right', 'squeeze', 0);
    await advanceFrames(page, 6);

    const log = await page.evaluate(() => window.__webverse!.worldState.scriptReport.testLog);
    expect(log, `testLog: ${log.join(' | ')}`).toContain('xrleft');
    expect(log).toContain('xrright');
  });

  // ---------------- 5.3 — VR pointers / portals / teleport (was §H.8/H.9/H.10 manual) ----------------
  // CLOSES the pose→ray handedness/alignment gap 5.3 deliberately punted: a
  // synthetic controller POSED at a known portal world-position produces a real
  // pickPortal hit → navigation (the direction/handedness of the pose→ray
  // transform is now automated; the non-origin coordinate OFFSET is IWER-limited).

  test('5.3: a controller posed AT a portal produces a pickPortal hit → trigger-select navigates (handedness/alignment gap)', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await boot(page);
    await loadWorld(page, '/fixtures/xr-pointer-world.veml');
    await enterVr(page);
    await advanceFrames(page);

    // The portal (tag portal-b) sits at world (0,1.5,-6). Pose the RIGHT (ui) hand
    // near the head and AIM it at the portal via IWER's lookRotation. If the
    // product's pose→ray world alignment/handedness is correct, pickPortal hits
    // the portal and the trigger navigates to portal-b (the SAME shared history
    // the desktop portal uses).
    // The emulator is posed in the headset's coordinates, where forward is minus z; the scene's forward is plus
    // z. A place in the scene is the same place in the headset's coordinates with its z the other way (inHeadset).
    // Aiming at the portal's place as the headset names it is what a visitor's hand does; before the pose was
    // taken across with that mirror, this test aimed at the scene's numbers unchanged and passed for that reason.
    const controllerPos = { x: 0.2, y: 1.4, z: 0 };
    const portalPos = inHeadset({ x: 0, y: 1.5, z: -6 });
    const aim = await lookRotationQuat(page, controllerPos, portalPos);
    await setControllerPose(page, 'right', controllerPos, aim);
    await advanceFrames(page, 6); // focus the portal

    await setButton(page, 'right', 'trigger', 1);
    await advanceFrames(page, 4);
    await setButton(page, 'right', 'trigger', 0);

    await page.waitForFunction(
      () => window.__webverse!.worldState.url?.includes('portal-b.veml') === true,
      undefined,
      { timeout: 15_000 },
    );
    expect(await page.evaluate(() => window.__webverse!.worldState.url)).toContain('portal-b.veml');
  });

  test('5.3: teleport pointer — point at ground → trigger → rig teleports; point at SKY → no teleport (per-hand: left teleport)', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await boot(page);
    await loadWorld(page, '/fixtures/xr-pointer-world.veml');
    await enterVr(page);
    await advanceFrames(page);
    const start = await feet(page);

    // LEFT hand = teleport (per-hand config: left teleport, right ui). Aim DOWN-
    // and-forward at a floor point ~(0,0,-4).
    const controllerPos = { x: -0.2, y: 1.4, z: 0 };
    const groundTarget = inHeadset({ x: 0, y: 0, z: -4 });
    const aimGround = await lookRotationQuat(page, controllerPos, groundTarget);
    await setControllerPose(page, 'left', controllerPos, aimGround);
    await advanceFrames(page, 6);
    await setButton(page, 'left', 'trigger', 1);
    await advanceFrames(page, 4);
    await setButton(page, 'left', 'trigger', 0);
    await advanceFrames(page, 6);
    const afterGround = await feet(page);
    const moved = Math.hypot(afterGround.x - start.x, afterGround.z - start.z);
    expect(moved, `teleport moved feet ${moved.toFixed(2)}m toward the ground point`).toBeGreaterThan(1);

    // Now aim at the SKY (up) — no walkable mesh there (ground meshes ONLY; a
    // color background has no mesh) → NO teleport target, feet unchanged.
    const restPos = await feet(page);
    const skyTarget = inHeadset({ x: 0, y: 40, z: -4 });
    const aimSky = await lookRotationQuat(page, controllerPos, skyTarget);
    await setControllerPose(page, 'left', controllerPos, aimSky);
    await advanceFrames(page, 6);
    await setButton(page, 'left', 'trigger', 1);
    await advanceFrames(page, 4);
    await setButton(page, 'left', 'trigger', 0);
    await advanceFrames(page, 6);
    const afterSky = await feet(page);
    const skyMove = Math.hypot(afterSky.x - restPos.x, afterSky.z - restPos.z);
    expect(skyMove, `sky-aim must NOT teleport (moved ${skyMove.toFixed(2)}m)`).toBeLessThan(0.5);
  });
});
