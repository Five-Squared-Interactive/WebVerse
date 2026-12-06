// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// TEST-ONLY IWER injection helper. Installs a spec-conformant
// SYNTHETIC immersive-vr runtime (IWER, Meta, MIT — npm `iwer`) into the page's
// navigator.xr BEFORE the app boots, and exposes device/controller pose + button
// /axis control to the specs. This module is DEV/TEST-ONLY: it is NEVER imported
// by src/ and `iwer` is never bundled into the app. It runs in Node (the
// Playwright spec process) and injects the prebuilt UMD bundle into the browser
// page via addInitScript — entirely outside the Vite build graph.
//
// The UMD bundle (`iwer/build/iwer.min.js`) exposes a `window.IWER` global with
// { XRDevice, metaQuest3, lookRotation, ... }. We construct the device in a
// second addInitScript (page context) and stash it at `window.__iwer` so specs
// can drive it via page.evaluate.
//
import { createRequire } from 'node:module';
import type { Page } from '@playwright/test';

const require = createRequire(import.meta.url);
// Resolve the prebuilt UMD bundle from node_modules (no "exports" map on iwer, so
// a deep path resolves directly to the file). addInitScript({ path }) injects the
// file content as a document-start script on every navigation.
const IWER_UMD_PATH = require.resolve('iwer/build/iwer.min.js');

/** A plain 3-vector / quaternion crossing into page.evaluate as JSON. */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}
export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export type Hand = 'left' | 'right';

/**
 * Install the synthetic runtime. Queues two document-start init scripts (bundle +
 * device construction) that run on EVERY navigation, so `navigator.xr` is IWER's
 * before `main.ts` boots. Call ONCE before `page.goto('/')`.
 */
export async function installIwer(page: Page): Promise<void> {
  // 1) Inject the UMD bundle → window.IWER.
  await page.addInitScript({ path: IWER_UMD_PATH });
  // 2) Construct + install the device (metaQuest3: immersive-vr + local-floor +
  //    left/right Touch controllers; XRStandard gamepad — trigger=btn0, squeeze=
  //    btn1, thumbstick=axes[2,3] — aligning with xrChunk's raw-gamepad read).
  await page.addInitScript(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const IWER = (window as any).IWER;
    if (!IWER || !IWER.XRDevice) return;
    const device = new IWER.XRDevice(IWER.metaQuest3, { ipd: 0.063, stereoEnabled: false });
    // Headless Chromium exposes a native (device-less) navigator.xr whose
    // isSessionSupported('immersive-vr') is false — IWER skips install unless we
    // force it. forceInstall replaces the native runtime with the synthetic one.
    device.installRuntime({ forceInstall: true });
    try {
      device.controlMode = 'programmatic';
    } catch {
      /* older builds may not expose controlMode */
    }
    // Connect both controllers so they appear in session.inputSources.
    for (const hand of ['left', 'right']) {
      try {
        const c = device.controllers?.[hand];
        if (c) c.connected = true;
      } catch {
        /* ignore */
      }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).__iwer = device;
  });
}

/** Set the headset (viewer) pose in the reference space. */
export async function setHeadsetPose(page: Page, position?: Vec3, quaternion?: Quat): Promise<void> {
  await page.evaluate(
    ({ position, quaternion }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const d = (window as any).__iwer;
      if (!d) return;
      if (position) d.position.set(position.x, position.y, position.z);
      if (quaternion) d.quaternion.set(quaternion.x, quaternion.y, quaternion.z, quaternion.w);
      d.notifyStateChange?.();
    },
    { position, quaternion },
  );
}

/** Set a controller's pose (position + orientation) in the reference space. */
export async function setControllerPose(
  page: Page,
  hand: Hand,
  position: Vec3,
  quaternion: Quat,
): Promise<void> {
  await page.evaluate(
    ({ hand, position, quaternion }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const d = (window as any).__iwer;
      const c = d?.controllers?.[hand];
      if (!c) return;
      c.connected = true;
      c.position.set(position.x, position.y, position.z);
      c.quaternion.set(quaternion.x, quaternion.y, quaternion.z, quaternion.w);
      d.notifyStateChange?.();
    },
    { hand, position, quaternion },
  );
}

/** Set a controller thumbstick (axes[2],[3] in the XRStandard gamepad). */
export async function setThumbstick(page: Page, hand: Hand, x: number, y: number): Promise<void> {
  await page.evaluate(
    ({ hand, x, y }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const c = (window as any).__iwer?.controllers?.[hand];
      c?.updateAxes?.('thumbstick', x, y);
    },
    { hand, x, y },
  );
}

/** Press/release a controller button (`trigger` = btn0 / select, `squeeze` = btn1 / grip). */
export async function setButton(page: Page, hand: Hand, id: string, value: number): Promise<void> {
  await page.evaluate(
    ({ hand, id, value }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const c = (window as any).__iwer?.controllers?.[hand];
      if (!c) return;
      // setButtonValueImmediate is readable same-tick (deterministic edges).
      if (c.setButtonValueImmediate) c.setButtonValueImmediate(id, value);
      else c.updateButtonValue(id, value);
    },
    { hand, id, value },
  );
}

/** Pull then release the trigger to produce ONE rising edge (edge-detected selects). */
export async function pullTrigger(page: Page, hand: Hand): Promise<void> {
  await setButton(page, hand, 'trigger', 1);
}
export async function releaseTrigger(page: Page, hand: Hand): Promise<void> {
  await setButton(page, hand, 'trigger', 0);
}

/** End the active synthetic session from the "system" side (headset-initiated exit). */
export async function endSession(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = (window as any).__iwer;
    const s = d?.activeSession;
    if (s && typeof s.end === 'function') {
      void s.end();
      return true;
    }
    return false;
  });
}

/** Compute a look-rotation quaternion (from → to) via IWER's control-math, in-page. */
export async function lookRotationQuat(page: Page, from: Vec3, to: Vec3): Promise<Quat> {
  return page.evaluate(
    ({ from, to }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const IWER = (window as any).IWER;
      const dir = IWER.directionTo(from, to);
      return IWER.lookRotation(dir) as { x: number; y: number; z: number; w: number };
    },
    { from, to },
  );
}

/** True if IWER reports an active synthetic session (device-side view). */
export async function hasActiveSession(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return !!(window as any).__iwer?.activeSession;
  });
}
