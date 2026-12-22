// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The shadow rig follows the visitor's eye, not a world's own camera: with
 * cameras in the scene's list the first is the visitor's view, whichever drew
 * last; with none, the active camera. A change of shadow detail cuts the
 * cascades again, since the camera's planes may have changed with it.
 */
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { createShadowRig, visitorEye } from '../../src/scene/shadows';

describe("the shadow rig's eye", () => {
  it('is the first of the scene cameras, else the active camera', () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const main = new FreeCamera('main', Vector3.Zero(), scene);
    const extra = new FreeCamera('extra', new Vector3(100, 0, 0), scene);
    scene.activeCamera = main;
    expect(visitorEye(scene)).toBe(main);
    scene.activeCameras = [main, extra];
    scene.activeCamera = extra;
    expect(visitorEye(scene)).toBe(main);
    engine.dispose();
  });

  it('redraws for the visitor moving, not for a world camera that drew last', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const main = new FreeCamera('main', Vector3.Zero(), scene);
    const extra = new FreeCamera('extra', new Vector3(500, 0, 0), scene);
    scene.activeCamera = main;
    const rig = createShadowRig(scene, { mapSize: 512, loader: () => import('../../src/scene/shadowChunk') });
    const sun = new DirectionalLight('sun', new Vector3(0, -1, 0), scene);
    await rig.attach(sun, 'sun');
    rig.track([CreateBox('crate', { size: 1 }, scene)]);
    scene.render();
    const map = rig.report().generators[0] ? (sun.getShadowGenerator() as unknown as { getShadowMap(): { resetRefreshCounter(): void } }).getShadowMap() : undefined;
    expect(map).toBeDefined();
    const reset = vi.spyOn(map!, 'resetRefreshCounter');
    // A world camera far away is the scene's active one between frames; the visitor has not moved.
    scene.activeCameras = [main, extra];
    scene.activeCamera = extra;
    scene.render();
    scene.render();
    expect(reset).not.toHaveBeenCalled();
    // The visitor moves: the maps are drawn again.
    main.position.x = 5;
    scene.render();
    expect(reset).toHaveBeenCalled();
    rig.dispose();
    engine.dispose();
  });

  it('cuts the cascades again, at the new reach, when the detail changes', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    scene.activeCamera = new FreeCamera('main', Vector3.Zero(), scene);
    // A cascaded generator as the shadow chunk makes one where the engine has cascades (the null engine has none).
    const made: Array<{ shadowMaxZ: number; splitFrustum: ReturnType<typeof vi.fn> }> = [];
    class FakeCascaded {
      static IsSupported = true;
      numCascades = 0;
      lambda = 0;
      stabilizeCascades = false;
      shadowMaxZ = 0;
      usePercentageCloserFiltering = false;
      filteringQuality = 0;
      bias = 0;
      normalBias = 0;
      splitFrustum = vi.fn();
      constructor(_size: number, private readonly light: unknown) {
        made.push(this);
      }
      getShadowMap() {
        return null;
      }
      getLight() {
        return this.light;
      }
      dispose() {}
    }
    const chunk = { CascadedShadowGenerator: FakeCascaded, ShadowGenerator: { QUALITY_MEDIUM: 1 }, loadWebGPUShadowShaders: async () => {} };
    const rig = createShadowRig(scene, { mapSize: 512, loader: async () => chunk as never });
    await rig.attach(new DirectionalLight('sun', new Vector3(0, -1, 0), scene), 'sun');
    expect(rig.report().generators[0]!.kind).toBe('cascaded');
    rig.setDetail({ distance: 0.02, cascades: 3, minCasterRadius: 0 });
    expect(made[0]!.shadowMaxZ).toBe(0.02);
    expect(made[0]!.splitFrustum).toHaveBeenCalled();
    expect(rig.report().reach).toBe(0.02);
    rig.dispose();
    engine.dispose();
  });
});
