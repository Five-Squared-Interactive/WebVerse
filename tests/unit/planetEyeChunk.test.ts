// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The eye's passes after the scene is drawn (eyeChunk.ts): one pass that
 * brightens or darkens the view as the eye adapts and adds the sun's beams,
 * and, where the beams are wanted, two passes before it at a quarter of the
 * size that draw them. Nothing at all when the world wants neither.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { EyeFrame } from '../../src/scene/planet/planetView';
import { EYE } from '../../src/scene/planet/eye';

const auto = { mode: 'auto' as const, speed: 1, min: EYE.min, max: EYE.max };
const frame = (f: Partial<EyeFrame>): EyeFrame => ({ dtS: 1 / 60, exposure: auto, sunbeams: 0, sunHeight: 0.2, sun: new Vector3(0, 0.2, 1).normalize(), ...f });

const setUp = async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
  scene.activeCamera = camera;
  const { createEye } = await import('../../src/scene/planet/eyeChunk');
  const names = () => camera._postProcesses.filter((p) => p).map((p) => p!.name);
  return { engine, scene, camera, createEye, names };
};

describe('the eye’s passes', () => {
  it('adapt with one pass, and add the sun’s beams with two more before it, side by side', async () => {
    const { engine, scene, camera, createEye, names } = await setUp();
    const eye = createEye(scene, camera, { sunbeams: true });
    eye.update(frame({}));
    expect(names()).toEqual(['planetEye']);
    eye.update(frame({ sunbeams: 1 }));
    expect(names()).toEqual(['planetSunbeams', 'planetSunbeamsBlur', 'planetEye']);
    eye.update(frame({ sunbeams: 1, exposure: null }));
    expect(names()).toEqual(['planetSunbeams', 'planetSunbeamsBlur', 'planetEye']);
    eye.dispose();
    expect(names()).toEqual([]);
    engine.dispose();
  });

  it('draw no beams where the tier does not allow them, whatever the world asks', async () => {
    const { engine, scene, camera, createEye, names } = await setUp();
    const eye = createEye(scene, camera, { sunbeams: false });
    eye.update(frame({ sunbeams: 1 }));
    expect(names()).toEqual(['planetEye']);
    eye.dispose();
    engine.dispose();
  });

  it('draw nothing for an eye that does not adapt and sees no beams, and a pass for an exposure the world fixes', async () => {
    const { engine, scene, camera, createEye, names } = await setUp();
    const observers = scene.onAfterRenderObservable.observers.length;
    const eye = createEye(scene, camera, { sunbeams: true });
    eye.update(frame({ exposure: null }));
    expect(names()).toEqual([]);
    eye.update(frame({ exposure: { mode: 'fixed', value: 1 } }));
    expect(names()).toEqual([]);
    eye.update(frame({ exposure: { mode: 'fixed', value: 1.4 } }));
    expect(names()).toEqual(['planetEye']);
    eye.update(frame({}));
    expect(names()).toEqual(['planetEye']);
    eye.update(frame({ exposure: null }));
    expect(names()).toEqual([]);
    eye.update(frame({}));
    eye.dispose();
    expect(names()).toEqual([]);
    // What it watched the scene's frames with is given back (Babylon lets an observer go on its next turn).
    await new Promise((r) => setTimeout(r, 0));
    expect(scene.onAfterRenderObservable.observers.length).toBe(observers);
    engine.dispose();
  });
});
