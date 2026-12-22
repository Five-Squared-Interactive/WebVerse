// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A script is told, and tells, places in the world's coordinates.
 *
 * In a world with planets the scene is kept about the visitor: the root
 * world's entities hang under one node that is turned and shifted as the
 * visitor goes, so where an entity is in the scene changes under a script
 * that has moved nothing. Its place in the world does not. These hold the
 * script interface to the world's coordinates there, for entities, the main
 * view and the world's own cameras, and hold it unchanged in a world whose
 * scene is its own coordinates, however far the eye goes.
 */
import '../helpers/doublePrecision';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine, NullEngineOptions } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { TargetCamera } from '@babylonjs/core/Cameras/targetCamera';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { ENGINE_PRECISION_OPTIONS, WORLD_SCENE_OPTIONS } from '../../src/engine/engineChoice';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { createScriptEntityApi } from '../../src/scene/scriptEntityApi';
import { EYE_HEIGHT_M, type FirstPersonController } from '../../src/controller/firstPersonController';
import { entityPoseOf } from '../../src/scene/cameras/entitySurfaces';
import { createWorldCameras, type WorldCamerasRealizer } from '../../src/scene/cameras/worldCameras';

const EARTH_RADIUS_M = 6_371_000;
const MOON_M = 384_400_000;
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };

const engines: NullEngine[] = [];
afterEach(() => {
  for (const e of engines.splice(0)) e.dispose();
});

const xyz = (p: { x: number; y: number; z: number }): number[] => [p.x, p.y, p.z];
const close = (got: { x: number; y: number; z: number } | null | undefined, want: { x: number; y: number; z: number }, within = 1e-6): void => {
  expect(got).toBeTruthy();
  for (const k of ['x', 'y', 'z'] as const) expect(Math.abs(got![k] - want[k]), `${k}: ${got![k]}, want ${want[k]}`).toBeLessThan(within);
};

/** The script host over a scene, with or without the node a world with planets hangs its entities under. */
function world(o: { planets: boolean; floatingOrigin?: boolean }) {
  const engine = new NullEngine(Object.assign(new NullEngineOptions(), ENGINE_PRECISION_OPTIONS));
  engines.push(engine);
  const scene = new Scene(engine, o.floatingOrigin === false ? {} : { ...WORLD_SCENE_OPTIONS });
  const camera = new TargetCamera('main', new Vector3(0, EYE_HEIGHT_M, 0), scene);
  scene.activeCamera = camera;
  const registry = createEntityRegistry();
  const teleportFeet = vi.fn();
  const setOrientation = vi.fn();
  const controller = { teleportFeet, setOrientation, setExternalPositionControl: vi.fn(), applyExternalCamera: vi.fn(), feetPosition: () => new Vector3(0, 0, 0) } as unknown as FirstPersonController;
  let frame: TransformNode | null = null;
  if (o.planets) {
    frame = new TransformNode('planet-world', scene);
    frame.rotationQuaternion = Quaternion.RotationYawPitchRoll(1.1, -0.4, 0.25);
    frame.position.set(1000, -EARTH_RADIUS_M, 2500);
  }
  const api = createScriptEntityApi({ scene, registry, camera, controller, worldUrl: 'https://w.example/index.veml', worldFrame: () => frame });
  const cube = (tag: string, at: { x: number; y: number; z: number }, rotation = IDENTITY, parentId?: string): string =>
    api.createEntity({ kind: 'cubemesh', position: at, rotation, tag, ...(parentId ? { parentId } : {}) }, () => {});
  /** What the planet system does each frame: the root world's top-level entities are hung under its node. */
  const adopt = (): void => {
    for (const e of registry.all()) if (e.rootNode && !e.rootNode.parent && frame) e.rootNode.parent = frame;
  };
  const node = (id: string): TransformNode => registry.get(id)!.rootNode as TransformNode;
  /** Where a point of the world is in the scene, by the node's own matrix. */
  const inScene = (p: { x: number; y: number; z: number }): Vector3 => (frame ? Vector3.TransformCoordinates(new Vector3(p.x, p.y, p.z), frame.computeWorldMatrix(true)) : new Vector3(p.x, p.y, p.z));
  return { scene, camera, registry, api, cube, adopt, node, inScene, frame, teleportFeet, setOrientation };
}

describe('in a world with planets, an entity’s place is the world’s', () => {
  const AT = { x: 7_000_000.25, y: 120.5, z: -3_000_000.75 };

  it('GetPosition answers its place in the world before it is hung under the world’s node, after, and after the node moves', () => {
    const w = world({ planets: true });
    const id = w.cube('craft', AT);
    expect(w.api.getPosition(id, false)).toEqual(AT);
    w.adopt();
    expect(w.node(id).parent).toBe(w.frame);
    expect(w.api.getPosition(id, false)).toEqual(AT);
    // The visitor walks on: the scene is put about them again, and everything in it moves.
    w.frame!.position.addInPlaceFromFloats(-420, 3, 96);
    w.frame!.rotationQuaternion = Quaternion.RotationYawPitchRoll(1.3, -0.2, 0.1);
    expect(w.api.getPosition(id, false)).toEqual(AT);
    expect(w.api.getTransform(id)!.position).toEqual(AT);
    // In the scene it is somewhere else entirely, which is what a script was told before.
    expect(Vector3.Distance(w.node(id).getAbsolutePosition(), new Vector3(AT.x, AT.y, AT.z))).toBeGreaterThan(1000);
  });

  it('SetPosition with a place in the world puts it there', () => {
    const w = world({ planets: true });
    const id = w.cube('craft', { x: 0, y: 0, z: 0 });
    w.adopt();
    expect(w.api.setPosition(id, AT, false)).toBe(true);
    expect(xyz(w.node(id).position)).toEqual(xyz(AT));
    close(w.node(id).getAbsolutePosition(), w.inScene(AT), 1e-6);
    expect(w.api.getPosition(id, false)).toEqual(AT);
  });

  it('an entity inside another is placed in the world too, through its parent', () => {
    const w = world({ planets: true });
    const parent = w.cube('ship', AT, { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 });
    const child = w.cube('hatch', { x: 0, y: 0, z: 2 }, IDENTITY, parent);
    w.adopt();
    // A quarter turn about +y takes the parent's +z to the world's +x.
    close(w.api.getPosition(child, false), { x: AT.x + 2, y: AT.y, z: AT.z }, 1e-6);
    const to = { x: AT.x - 5, y: AT.y + 1, z: AT.z + 3 };
    expect(w.api.setPosition(child, to, false)).toBe(true);
    close(w.api.getPosition(child, false), to, 1e-6);
    close(w.node(child).getAbsolutePosition(), w.inScene(to), 1e-6);
  });

  it('rotations are the world’s as well: read, set, and the directions GetTransform gives', () => {
    const w = world({ planets: true });
    const quarter = { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };
    const id = w.cube('craft', AT, quarter);
    w.adopt();
    const got = w.api.getRotation(id, false)!;
    for (const k of ['x', 'y', 'z', 'w'] as const) expect(got[k]).toBeCloseTo(quarter[k], 9);
    close(w.api.getTransform(id)!.forward, { x: 1, y: 0, z: 0 }, 1e-9);
    close(w.api.getTransform(id)!.up, { x: 0, y: 1, z: 0 }, 1e-9);
    expect(w.api.setRotation(id, IDENTITY, false)).toBe(true);
    close(w.api.getTransform(id)!.forward, { x: 0, y: 0, z: 1 }, 1e-9);
    const local = w.node(id).rotationQuaternion!;
    expect([local.x, local.y, local.z, local.w].map((v) => Math.abs(v) < 1e-12 ? 0 : v)).toEqual([0, 0, 0, 1]);
    close(w.api.getEulerRotation(id, false), { x: 0, y: 0, z: 0 }, 1e-9);
  });

  it('the main view’s place is the world’s: read from the scene, and set through it', () => {
    const w = world({ planets: true });
    w.camera.position.set(3, 40, -7);
    close(w.api.cameraGetPosition(false), (() => {
      const inv = w.frame!.computeWorldMatrix(true).clone().invert();
      return Vector3.TransformCoordinates(new Vector3(3, 40, -7), inv);
    })(), 1e-6);
    expect(w.api.cameraSetPosition(AT, false)).toBe(true);
    const feet = w.teleportFeet.mock.calls[0]![0] as Vector3;
    // The eye stands at that place in the scene; the feet are a body's height under it, by the scene's up.
    close(feet, w.inScene(AT).subtractFromFloats(0, EYE_HEIGHT_M, 0), 1e-6);
  });
});

describe('in a world whose scene is its own coordinates', () => {
  /** What a script reads of an entity and the main view, with the eye 384,400 km out. */
  function read(floatingOrigin: boolean) {
    const w = world({ planets: false, floatingOrigin });
    const at = { x: 0.62 * MOON_M + 0.125, y: 0.35 * MOON_M, z: 0.7 * MOON_M - 0.5 };
    const id = w.cube('craft', at, { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 });
    w.api.setVisibility(id, true);
    w.camera.position.set(at.x + 3, at.y + 2, at.z - 15);
    w.scene.render();
    w.scene.render();
    return { position: w.api.getPosition(id, false), transform: w.api.getTransform(id), camera: w.api.cameraGetPosition(false), at, eye: { x: at.x + 3, y: at.y + 2, z: at.z - 15 } };
  }

  it('GetPosition, GetTransform and Camera.GetPosition answer the same numbers drawn about the eye as drawn about the origin', () => {
    const now = read(true);
    expect(now.position).toEqual(now.at);
    expect(now.camera).toEqual(now.eye);
    const before = read(false);
    expect(now.position).toEqual(before.position);
    expect(now.transform).toEqual(before.transform);
    expect(now.camera).toEqual(before.camera);
  });
});

describe('the world’s own cameras take the world’s coordinates', () => {
  it('an entity’s pose, for a camera carried by it, is its pose in the world', () => {
    const w = world({ planets: true });
    const quarter = { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };
    const id = w.cube('craft', { x: 50, y: 60, z: 70 }, quarter);
    w.adopt();
    const pose = entityPoseOf(w.registry, id, w.frame)!;
    close(pose.position, { x: 50, y: 60, z: 70 }, 1e-6);
    for (const k of ['x', 'y', 'z', 'w'] as const) expect(pose.rotation[k]).toBeCloseTo(quarter[k], 9);
  });

  it('Create, SetPosition and LookAt place the camera that draws at those places of the world, wherever the scene has put them', async () => {
    const w = world({ planets: true });
    const screen = CreatePlane('screen', { size: 1 }, w.scene);
    let realizer: WorldCamerasRealizer | undefined;
    const cams = createWorldCameras({
      ownsEntity: () => false,
      hasSurface: () => false,
      entityPose: (id) => entityPoseOf(w.registry, id, w.frame),
      presenting: () => false,
      root: true,
      load: async (states) => {
        const { createWorldCamerasRealizer } = await import('../../src/scene/cameras/worldCamerasChunk');
        realizer = createWorldCamerasRealizer({
          scene: w.scene,
          camera: w.camera,
          StandardMaterial,
          states,
          entityPose: (id) => entityPoseOf(w.registry, id, w.frame),
          surfaceMeshes: () => [screen],
          presenting: () => false,
          worldFrame: () => w.frame,
        });
        return realizer;
      },
      warn: () => undefined,
    });
    const made = { x: 7_000_000, y: 10, z: 20 };
    const id = cams.create({ position: made })!;
    await vi.waitFor(() => expect(realizer).toBeDefined());
    cams.call(id, 'showInViewport', [0.7, 0.05, 0.25, 0.2]);
    w.scene.render();
    const drawing = w.scene.getCameraByName(`worldCamera:${id}`)!;
    drawing.computeWorldMatrix();
    close(drawing.globalPosition, w.inScene(made), 1e-6);
    const moved = { x: 7_000_100, y: 15, z: -40 };
    const target = { x: 7_000_100, y: 15, z: 60 };
    cams.call(id, 'setPosition', [moved]);
    cams.call(id, 'lookAt', [target]);
    w.scene.render();
    drawing.computeWorldMatrix();
    close(drawing.globalPosition, w.inScene(moved), 1e-6);
    const facing = drawing.getDirection(Vector3.Forward());
    const want = w.inScene(target).subtract(w.inScene(moved)).normalize();
    close(facing, want, 1e-9);
    // The scene is put about the visitor again: the camera is still at the same place of the world.
    w.frame!.position.addInPlaceFromFloats(-420, 3, 96);
    w.scene.render();
    drawing.computeWorldMatrix();
    close(drawing.globalPosition, w.inScene(moved), 1e-6);
  });
});
