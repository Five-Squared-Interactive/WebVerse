// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The world's fog with its height, patches and haze (profiles/fog.md): a
// plugin on every lit material, loaded only for a fog that needs it.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { needsHeightFog, startWorldFog } from '../../src/scene/fog/worldFog';

// A chunk is only ever loaded dynamically, here as in the shell.
const loadChunk = () => import('../../src/scene/fog/fogHeightChunk');
let chunk: Awaited<ReturnType<typeof loadChunk>>;
beforeAll(async () => {
  chunk = await loadChunk();
});

const colour = { r: 0.79, g: 0.81, b: 0.84, a: 1 };
const streetFog = { amount: 0.4, height: 3, floor: 0, color: colour, patchiness: 0.5, haze: 1 };

describe('the code', () => {
  it('fogs a standard material\'s color and a physically based one\'s finalColor, in either language', () => {
    for (const lang of chunk.HEIGHT_FOG_LANGUAGES) {
      expect(chunk.selectHeightFogCode(lang, false).apply).toMatch(/\bcolor\b/);
      expect(chunk.selectHeightFogCode(lang, true).apply).toMatch(/\bfinalColor\b/);
      // The same height rule as fogMaths: whole below the floor, thinning by e every height metres above.
      expect(chunk.selectHeightFogCode(lang, false).definitions).toContain('exp(-(y - f) / h)');
      expect(chunk.selectHeightFogCode(lang, false).definitions).toContain(`${chunk.FOG_PATCH_M.toFixed(1)}`);
    }
  });
});

describe('on a scene', () => {
  it('goes on every lit material, present and later, replaces the even fog, and gives it back', () => {
    const scene = new Scene(new NullEngine());
    const camera = new FreeCamera('eye', new Vector3(0, 1.7, 0), scene);
    scene.fogMode = Scene.FOGMODE_EXP;
    new StandardMaterial('street', scene);
    const fog = chunk.startHeightFog(scene, camera, streetFog);
    expect(scene.fogMode).toBe(Scene.FOGMODE_NONE);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(fog.count()).toBe(1);
    new StandardMaterial('lamp', scene);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(fog.count()).toBe(2);
    fog.dispose();
    expect(scene.fogMode).toBe(Scene.FOGMODE_EXP);
  });
});

describe('starting it', () => {
  it('only a fog with height or patches needs it; even fog and no fog do not', () => {
    expect(needsHeightFog(streetFog)).toBe(true);
    expect(needsHeightFog({ ...streetFog, height: null, patchiness: 0 })).toBe(false);
    expect(needsHeightFog({ ...streetFog, amount: 0 })).toBe(false);
    const scene = new Scene(new NullEngine());
    const camera = new FreeCamera('eye', new Vector3(0, 1.7, 0), scene);
    const loader = vi.fn();
    startWorldFog(scene, camera, { ...streetFog, height: null, patchiness: 0 }, loader).dispose();
    startWorldFog(scene, camera, undefined, loader).dispose();
    expect(loader).not.toHaveBeenCalled();
  });

  it('a chunk that fails to load leaves the even fog and one line in the console', async () => {
    const scene = new Scene(new NullEngine());
    const camera = new FreeCamera('eye', new Vector3(0, 1.7, 0), scene);
    scene.fogMode = Scene.FOGMODE_EXP;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const handle = startWorldFog(scene, camera, streetFog, () => Promise.reject(new Error('offline')));
      await new Promise((r) => setTimeout(r, 0));
      expect(scene.fogMode).toBe(Scene.FOGMODE_EXP);
      expect(warn).toHaveBeenCalledTimes(1);
      handle.dispose();
    } finally {
      warn.mockRestore();
    }
  });
});
