// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What the planet view fetches for contact shadows and motion blur, and
 * when (contactAndBlur.ts). Contact shadows come with the tier and the sun's
 * shadows: a tier without them, or a view whose sun casts none, never
 * fetches their chunk. Motion blur comes only with the visitor's choice, is
 * never drawn while presenting in VR, and goes as soon as either says so.
 * Off, nothing is fetched or added, so the picture is today's.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import { createContactAndBlur, type ContactShadowsModule, type MotionBlurModule } from '../../src/scene/planet/contactAndBlur';

const fakes = () => {
  const log = { contactLoads: 0, contactMade: 0, contactUpdates: [] as (ShadowGenerator | null)[], contactGone: 0, blurLoads: 0, blurMade: 0, blurUpdates: 0, blurGone: 0 };
  const contact: ContactShadowsModule = {
    createContactShadows() {
      log.contactMade++;
      return { update: (f) => void log.contactUpdates.push(f.shadows), dispose: () => void log.contactGone++ };
    },
  };
  const blur: MotionBlurModule = {
    createMotionBlur() {
      log.blurMade++;
      return { update: () => void log.blurUpdates++, dispose: () => void log.blurGone++ };
    },
  };
  return {
    log,
    loadContactShadows: async () => (log.contactLoads++, contact),
    loadMotionBlur: async () => (log.blurLoads++, blur),
  };
};

const setUp = (o: { contactShadows: boolean; motionBlur?: () => boolean; presenting?: () => boolean }) => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
  const f = fakes();
  const pending: Promise<unknown>[] = [];
  const driver = createContactAndBlur({
    scene,
    camera,
    contactShadows: o.contactShadows,
    ...(o.motionBlur ? { motionBlur: o.motionBlur } : {}),
    ...(o.presenting ? { presenting: o.presenting } : {}),
    loadContactShadows: f.loadContactShadows,
    loadMotionBlur: f.loadMotionBlur,
    track: (p) => void pending.push(p),
    warn: () => {},
  });
  const frames = async (n: number, shadows: ShadowGenerator | null) => {
    for (let i = 0; i < n; i++) {
      driver.frame({ dtS: 1 / 60, shadows });
      await Promise.all(pending.splice(0));
    }
  };
  return { engine, scene, driver, log: f.log, frames };
};

const GENERATOR = { name: 'sun' } as unknown as ShadowGenerator;

describe('contact shadows on a planet', () => {
  it('are fetched once where the tier draws them and the sun casts, updated with the sun’s shadows each frame, and go with the view', async () => {
    const { engine, driver, log, frames } = setUp({ contactShadows: true });
    await frames(4, GENERATOR);
    expect(log.contactLoads).toBe(1);
    expect(log.contactMade).toBe(1);
    expect(log.contactUpdates.at(-1)).toBe(GENERATOR);
    driver.dispose();
    expect(log.contactGone).toBe(1);
    engine.dispose();
  });

  it('are never fetched where the tier leaves them out, nor while the sun casts no shadows', async () => {
    const off = setUp({ contactShadows: false });
    await off.frames(4, GENERATOR);
    expect(off.log.contactLoads).toBe(0);
    off.driver.dispose();
    off.engine.dispose();
    const noSun = setUp({ contactShadows: true });
    await noSun.frames(4, null);
    expect(noSun.log.contactLoads).toBe(0);
    noSun.driver.dispose();
    noSun.engine.dispose();
  });
});

describe('motion blur on a planet', () => {
  it('is never fetched by default, nor where the visitor left it off', async () => {
    for (const motionBlur of [undefined, () => false]) {
      const { engine, driver, log, frames } = setUp({ contactShadows: false, ...(motionBlur ? { motionBlur } : {}) });
      await frames(4, null);
      expect(log.blurLoads).toBe(0);
      driver.dispose();
      engine.dispose();
    }
  });

  it('is fetched where the visitor turned it on, and goes when they turn it off', async () => {
    let on = true;
    const { engine, driver, log, frames } = setUp({ contactShadows: false, motionBlur: () => on });
    await frames(3, null);
    expect(log.blurLoads).toBe(1);
    expect(log.blurMade).toBe(1);
    expect(log.blurUpdates).toBeGreaterThan(0);
    on = false;
    await frames(1, null);
    expect(log.blurGone).toBe(1);
    driver.dispose();
    expect(log.blurGone).toBe(1);
    engine.dispose();
  });

  it('is never drawn while another camera owns the view, as WebXR’s does in VR, when the host says nothing of presenting', async () => {
    const { engine, driver, log, frames, scene } = setUp({ contactShadows: false, motionBlur: () => true });
    await frames(3, null);
    expect(log.blurMade).toBe(1);
    const xr = new FreeCamera('xr', new Vector3(0, 2, 0), scene);
    scene.activeCamera = xr;
    await frames(2, null);
    expect(log.blurGone).toBe(1);
    expect(log.blurMade).toBe(1);
    driver.dispose();
    engine.dispose();
  });

  it('is never drawn in VR: not made while presenting, and given back on entering it', async () => {
    let vr = true;
    const { engine, driver, log, frames } = setUp({ contactShadows: false, motionBlur: () => true, presenting: () => vr });
    await frames(3, null);
    expect(log.blurMade).toBe(0);
    vr = false;
    await frames(2, null);
    expect(log.blurMade).toBe(1);
    vr = true;
    await frames(1, null);
    expect(log.blurGone).toBe(1);
    const updates = log.blurUpdates;
    await frames(3, null);
    expect(log.blurUpdates).toBe(updates);
    expect(log.blurMade).toBe(1);
    driver.dispose();
    engine.dispose();
  });
});
