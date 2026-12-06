// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The contact shadows' and the motion blur's passes (contactShadowsChunk.ts,
 * motionBlurChunk.ts): each goes on the planet's camera after the temporal
 * anti-aliasing's passes, where the picture is whole and still unexposed,
 * contact shadows first; with no anti-aliasing they go first, and the scene
 * is drawn into them. The contact shadows' pass is on the camera only while
 * the sun casts cascaded shadows and shines, and each goes with its handle.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';

const setUp = async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
  scene.activeCamera = camera;
  const sun = new DirectionalLight('sun', new Vector3(-1, -1, 0), scene);
  sun.intensity = 3;
  const map = { name: 'sunMap', getSize: () => ({ width: 64, height: 64 }) };
  // The parts of a cascaded shadow generator the contact shadows read.
  const csm = {
    getClassName: () => 'CascadedShadowGenerator',
    getShadowMap: () => map,
    getLight: () => sun,
    numCascades: 4,
    getCascadeTransformMatrix: () => Matrix.Identity(),
    _viewSpaceFrustumsZ: [8, 20, 45, 100],
  } as unknown as ShadowGenerator;
  const { createContactShadows } = await import('../../src/scene/planet/contactShadowsChunk');
  const { createMotionBlur } = await import('../../src/scene/planet/motionBlurChunk');
  const names = () => camera._postProcesses.filter((p) => p).map((p) => p!.name);
  return { engine, scene, camera, sun, csm, createContactShadows, createMotionBlur, names };
};

describe('the contact shadows’ pass', () => {
  it('is on the camera only while the sun casts cascaded shadows and shines', async () => {
    const { engine, scene, camera, sun, csm, createContactShadows, names } = await setUp();
    const contact = createContactShadows(scene, camera, {});
    contact.update({ shadows: null });
    expect(names()).toEqual([]);
    contact.update({ shadows: csm });
    expect(names()).toEqual(['planetContactShadows']);
    scene.render();
    // The sun set: no direct light to take away.
    sun.intensity = 0;
    contact.update({ shadows: csm });
    expect(names()).toEqual([]);
    sun.intensity = 3;
    contact.update({ shadows: csm });
    expect(names()).toEqual(['planetContactShadows']);
    // A plain shadow generator has no cascades to read: none.
    contact.update({ shadows: { ...csm, getClassName: () => 'ShadowGenerator' } as unknown as ShadowGenerator });
    expect(names()).toEqual([]);
    contact.update({ shadows: csm });
    contact.dispose();
    expect(names()).toEqual([]);
    engine.dispose();
  });
});

describe('the order of the passes on the camera', () => {
  it('is the anti-aliasing’s, then the contact shadows, then the motion blur, then the rest, however they came', async () => {
    const { engine, scene, camera, csm, createContactShadows, createMotionBlur, names } = await setUp();
    const { createEye } = await import('../../src/scene/planet/eyeChunk');
    const eye = createEye(scene, camera, { sunbeams: false });
    eye.update({ dtS: 1 / 60, exposure: { mode: 'fixed', value: 1.5 }, sunbeams: 0, sunHeight: 0.5, sun: new Vector3(0, 1, 0) });
    const blur = createMotionBlur(scene, camera, {});
    blur.update({ dtS: 1 / 60 });
    const contact = createContactShadows(scene, camera, {});
    contact.update({ shadows: csm });
    scene.render();
    // With no anti-aliasing they come first, and the scene is drawn into them.
    expect(names()).toEqual(['planetContactShadows', 'planetMotionBlur', 'planetEye']);
    const { createTemporal } = await import('../../src/scene/planet/temporalChunk');
    const taa = createTemporal(scene, camera, { upscale: 0.67 });
    scene.render();
    expect(names()).toEqual(['planetTemporal', 'planetTemporalCopy', 'planetContactShadows', 'planetMotionBlur', 'planetEye']);
    taa.dispose();
    blur.dispose();
    expect(names()).toEqual(['planetContactShadows', 'planetEye']);
    contact.dispose();
    expect(names()).toEqual(['planetEye']);
    eye.dispose();
    engine.dispose();
  });

  it('keep the picture’s full range: the passes’ own textures are half floats, as the anti-aliasing’s are', async () => {
    const { engine, scene, camera, csm, createContactShadows, createMotionBlur } = await setUp();
    const contact = createContactShadows(scene, camera, {});
    contact.update({ shadows: csm });
    const blur = createMotionBlur(scene, camera, {});
    blur.update({ dtS: 1 / 60 });
    const HALF_FLOAT = 2;
    for (const p of camera._postProcesses) expect((p as unknown as { _textureType: number })._textureType).toBe(HALF_FLOAT);
    blur.dispose();
    contact.dispose();
    engine.dispose();
  });
});
