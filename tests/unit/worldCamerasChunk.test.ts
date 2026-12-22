// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * Drawing a world's own cameras, on the engine:
 *
 *  - a camera in a rectangle joins the scene's cameras after the main view,
 *    with the rectangle measured from the top left; in a headset it leaves
 *    them, and comes back after;
 *  - the main view is the active camera again after every frame;
 *  - a camera on a surface draws into a picture the surface wears unlit, the
 *    surface leaves the bit world cameras see, and hiding gives the surface
 *    its own look back;
 *  - a hidden camera draws nothing; a still one (rate 0) draws once;
 *  - shell interface meshes are never in a world camera's sight.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { createWorldCameras, type WorldCameras } from '../../src/scene/cameras/worldCameras';
import type { WorldCamerasRealizer } from '../../src/scene/cameras/worldCameras';
import { SHELL_INTERFACE_MASK, WORLD_CAMERA_LAYER } from '../../src/scene/cameras/cameraLayers';

let engine: NullEngine;
let arrived = false;
afterEach(() => {
  engine?.dispose();
  arrived = false;
});

function setup(presenting = { now: false }, extra: { low?: boolean; depthRatioLimit?: number; warn?: (m: string) => void; now?: () => number } = {}) {
  engine = new NullEngine();
  const scene = new Scene(engine);
  const main = new FreeCamera('main', new Vector3(0, 1.7, 0), scene);
  scene.activeCamera = main;
  const screen = CreatePlane('screen', { size: 1 }, scene);
  const own = new StandardMaterial('screenOwn', scene);
  screen.material = own;
  const meshes: Record<string, AbstractMesh[]> = { screen: [screen] };
  let realizer: WorldCamerasRealizer | undefined;
  const cams: WorldCameras = createWorldCameras({
    ownsEntity: (id) => id in meshes,
    hasSurface: (id) => (meshes[id]?.length ?? 0) > 0,
    entityPose: () => ({ position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } }),
    presenting: () => presenting.now,
    root: true,
    load: async (states) => {
      // The chunk, as the client fetches it: by dynamic import only.
      const { createWorldCamerasRealizer } = await import('../../src/scene/cameras/worldCamerasChunk');
      realizer = createWorldCamerasRealizer({
        scene,
        camera: main,
        StandardMaterial,
        states,
        entityPose: () => ({ position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } }),
        surfaceMeshes: (id) => meshes[id] ?? [],
        presenting: () => presenting.now,
        lowQuality: () => extra.low === true,
        ...(extra.depthRatioLimit !== undefined ? { depthRatioLimit: () => extra.depthRatioLimit! } : {}),
        ...(extra.warn ? { warn: extra.warn } : {}),
        ...(extra.now ? { now: extra.now } : {}),
      });
      arrived = true;
      return realizer;
    },
    warn: () => undefined,
  });
  return { scene, main, screen, own, cams, presenting, realizer: () => realizer };
}

/** Until the chunk the first camera asked for has arrived. */
const flush = () => vi.waitFor(() => expect(arrived).toBe(true));

describe("drawing a world's own cameras", () => {
  it('puts a rectangle camera after the main view, measured from the top left, and keeps the main view active', async () => {
    const { scene, main, cams } = setup();
    const id = cams.create({})!;
    await flush();
    cams.call(id, 'showInViewport', [0.7, 0.05, 0.25, 0.2]);
    scene.render();
    expect(scene.activeCameras).toHaveLength(2);
    expect(scene.activeCameras![0]).toBe(main);
    const pip = scene.activeCameras![1]!;
    expect(pip.viewport.x).toBeCloseTo(0.7, 9);
    expect(pip.viewport.y).toBeCloseTo(1 - 0.05 - 0.2, 9);
    expect(pip.viewport.width).toBeCloseTo(0.25, 9);
    expect(pip.layerMask & WORLD_CAMERA_LAYER).toBe(WORLD_CAMERA_LAYER);
    // The engine leaves the last camera it drew active; the visitor's view is put back.
    expect(scene.activeCamera).toBe(main);
    cams.call(id, 'hide', []);
    scene.render();
    expect(scene.activeCameras).toHaveLength(0);
    expect(scene.activeCamera).toBe(main);
  });

  it('draws no rectangle in a headset, and draws it again on leaving', async () => {
    const { scene, cams, presenting } = setup();
    const id = cams.create({})!;
    await flush();
    cams.call(id, 'showInViewport', [0, 0, 0.5, 0.5]);
    scene.render();
    expect(scene.activeCameras).toHaveLength(2);
    presenting.now = true;
    scene.render();
    expect(scene.activeCameras).toHaveLength(0);
    presenting.now = false;
    scene.render();
    expect(scene.activeCameras).toHaveLength(2);
  });

  it('dresses a surface in its picture, out of sight of world cameras, and gives its look back on hide', async () => {
    const { scene, screen, own, cams } = setup();
    const id = cams.create({})!;
    await flush();
    cams.call(id, 'showOnEntity', ['screen', { width: 256, height: 128 }]);
    scene.render();
    expect(scene.customRenderTargets).toHaveLength(1);
    const target = scene.customRenderTargets[0]!;
    expect(target.getSize()).toEqual({ width: 256, height: 128 });
    expect(screen.material).not.toBe(own);
    expect((screen.material as StandardMaterial).emissiveTexture).toBe(target);
    expect((screen.material as StandardMaterial).disableLighting).toBe(true);
    expect(screen.layerMask & WORLD_CAMERA_LAYER).toBe(0);
    cams.call(id, 'hide', []);
    scene.render();
    expect(scene.customRenderTargets).toHaveLength(0);
    expect(screen.material).toBe(own);
    expect(screen.layerMask & WORLD_CAMERA_LAYER).toBe(WORLD_CAMERA_LAYER);
  });

  it('draws a still camera once, a hidden one never, and a removed one is gone', async () => {
    const { scene, screen, own, cams } = setup();
    const id = cams.create({})!;
    await flush();
    cams.call(id, 'setRate', [0]);
    cams.call(id, 'showOnEntity', ['screen', {}]);
    scene.render();
    const target = scene.customRenderTargets[0]!;
    let drawn = 0;
    target.onAfterRenderObservable.add(() => drawn++);
    // Drawn in its first frame; held after that.
    for (let i = 0; i < 5; i++) scene.render();
    expect(drawn).toBe(0);
    // Moved, it is drawn once more, then held again.
    cams.call(id, 'setPosition', [{ x: 1, y: 0, z: 0 }]);
    for (let i = 0; i < 5; i++) scene.render();
    expect(drawn).toBe(1);
    cams.call(id, 'hide', []);
    for (let i = 0; i < 3; i++) scene.render();
    expect(drawn).toBe(1);
    cams.call(id, 'remove', []);
    scene.render();
    expect(scene.customRenderTargets).toHaveLength(0);
    expect(screen.material).toBe(own);
    expect(scene.cameras.some((c) => c.name.startsWith('worldCamera:'))).toBe(false);
  });

  it('never has the shell interface in sight', async () => {
    const { scene, cams } = setup();
    const label = CreatePlane('label', { size: 1 }, scene);
    label.layerMask = SHELL_INTERFACE_MASK;
    const id = cams.create({})!;
    await flush();
    cams.call(id, 'showInViewport', [0, 0, 0.5, 0.5]);
    scene.render();
    const pip = scene.activeCameras![1]!;
    expect(label.layerMask & pip.layerMask).toBe(0);
    expect(label.layerMask & scene.activeCameras![0]!.layerMask).not.toBe(0);
  });

  it("draws a target with no camera of its own (a planet's clouds) from the visitor's view, not a world camera's", async () => {
    // A clock a second on each frame, so the world's picture is drawn in every one of them.
    let t = 0;
    const { scene, main, cams } = setup({ now: false }, { now: () => (t += 1000) });
    const id = cams.create({ position: { x: 500, y: 0, z: 0 } })!;
    await flush();
    cams.call(id, 'showOnEntity', ['screen', {}]);
    scene.render();
    // Added after the world's picture, as a planet's cloud target is when its chunk arrives later. The class is the
    // picture's own, so this test imports no material module.
    type Target = (typeof scene.customRenderTargets)[number];
    const TargetClass = scene.customRenderTargets[0]!.constructor as new (name: string, size: number, s: Scene) => Target;
    const clouds = new TargetClass('clouds', 16, scene);
    clouds.refreshRate = 1;
    scene.customRenderTargets.push(clouds);
    const seen: unknown[] = [];
    clouds.onBeforeRenderObservable.add(() => seen.push(scene.activeCamera));
    for (let i = 0; i < 3; i++) scene.render();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((c) => c === main)).toBe(true);
  });

  it('keeps one original per surface whichever of two cameras leaves first', async () => {
    for (const order of [
      ['a', 'b'],
      ['b', 'a'],
    ] as const) {
      const { scene, screen, own, cams } = setup();
      const ids = { a: cams.create({})!, b: cams.create({})! };
      await flush();
      cams.call(ids.a, 'showOnEntity', ['screen', {}]);
      scene.render();
      const pictureA = screen.material;
      cams.call(ids.b, 'showOnEntity', ['screen', {}]);
      scene.render();
      const pictureB = screen.material;
      expect(pictureB).not.toBe(pictureA);
      cams.call(ids[order[0]], 'hide', []);
      scene.render();
      // The camera still showing keeps its picture on the surface.
      expect(screen.material).toBe(order[0] === 'a' ? pictureB : pictureA);
      expect(screen.layerMask & WORLD_CAMERA_LAYER).toBe(0);
      cams.call(ids[order[1]], 'hide', []);
      scene.render();
      expect(screen.material).toBe(own);
      expect(screen.layerMask & WORLD_CAMERA_LAYER).toBe(WORLD_CAMERA_LAYER);
      engine.dispose();
      arrived = false;
    }
  });

  it('raises a world camera\'s near plane past what the depth buffer keeps in order, and says so once', async () => {
    const warnings: string[] = [];
    const { scene, cams } = setup({ now: false }, { depthRatioLimit: 1e6, warn: (m) => warnings.push(m) });
    const id = cams.create({ near: 0.00001, far: 10000 })!;
    await flush();
    cams.call(id, 'showInViewport', [0, 0, 0.5, 0.5]);
    scene.render();
    scene.render();
    const pip = scene.activeCameras![1]!;
    expect(pip.minZ).toBeCloseTo(0.01, 12);
    expect(pip.maxZ).toBe(10000);
    expect(warnings.filter((w) => w.includes('clip-adjusted'))).toHaveLength(1);
  });

  it('draws a picture smaller on the lowest quality setting', async () => {
    const { scene, cams } = setup({ now: false }, { low: true });
    const id = cams.create({})!;
    await flush();
    cams.call(id, 'showOnEntity', ['screen', { width: 2048, height: 2048 }]);
    scene.render();
    expect(scene.customRenderTargets[0]!.getSize()).toEqual({ width: 512, height: 512 });
  });
});
