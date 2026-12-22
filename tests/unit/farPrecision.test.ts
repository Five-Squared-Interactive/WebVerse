// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A world drawn far from its origin (draft §4.2, Precision): a point within
 * 1 km of the eye is drawn within 1 mm of where the world's coordinates put
 * it, and one farther within a millionth of its distance, wherever the eye
 * is out to 10^12 m. The eye is the camera that is drawing: the main view, a
 * world camera in a rectangle, a world camera on a surface.
 *
 * The scenes here are made with the options the page's engine and a world's
 * scene are made with (engineChoice.ts). Each check that the world is drawn
 * rightly is paired with the same scene drawn about the world's origin, which
 * must be wrong by the amounts measured: a check that passes either way
 * proves nothing.
 */
import '../helpers/doublePrecision';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine, NullEngineOptions } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Matrix, Quaternion, TmpVectors, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { TargetCamera } from '@babylonjs/core/Cameras/targetCamera';
import { Ray } from '@babylonjs/core/Culling/ray';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { ENGINE_PRECISION_OPTIONS, WORLD_SCENE_OPTIONS } from '../../src/engine/engineChoice';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { createScriptEntityApi } from '../../src/scene/scriptEntityApi';
import { createFirstPersonController } from '../../src/controller/firstPersonController';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import { createWorldCameras, type WorldCamerasRealizer } from '../../src/scene/cameras/worldCameras';
import { add, corners, dist, drawnAt, drawsDuring, probeMaterial, probeReady, scale, spread, sub, trulyAt, turn, unit, type Draw, type Q4, type V3 } from '../helpers/drawn';

const LEO_M = 7_000_000;
const MOON_M = 384_400_000;
const AU_M = 149_597_870_700;
const MM = 1e-3;

/** A direction with all three parts large, so no axis is spared. */
const DIR = unit([0.62, 0.35, 0.7]);
/** Along the orbit: square to DIR. */
const ALONG = unit([DIR[2], 0, -DIR[0]]);
/** Off round numbers. */
const JUNK: V3 = [0.123456789, 0.987654321, 0.555555555];
const ATTITUDE_Q = Quaternion.RotationYawPitchRoll(0.7, 0.3, 0.2);
const ATTITUDE: Q4 = [ATTITUDE_Q.x, ATTITUDE_Q.y, ATTITUDE_Q.z, ATTITUDE_Q.w];
/** The view 15 m behind and 2 m above the craft, in the craft's own axes. */
const OFFSET: V3 = [0, 2, -15];

const input: LocomotionInputSource = { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
const v = (p: V3): Vector3 => new Vector3(p[0], p[1], p[2]);

const engines: NullEngine[] = [];
afterEach(() => {
  for (const e of engines.splice(0)) e.dispose();
});

/** A scene as a world's is made, or, with `about: 'origin'`, as it was before: drawn about the world's origin. */
function sceneDrawn(about: 'eye' | 'origin') {
  const engine = new NullEngine(Object.assign(new NullEngineOptions(), ENGINE_PRECISION_OPTIONS));
  engines.push(engine);
  const scene = new Scene(engine, about === 'eye' ? { ...WORLD_SCENE_OPTIONS } : {});
  const camera = new TargetCamera('main', new Vector3(0, 1.77, 0), scene);
  camera.minZ = 0.05;
  scene.activeCamera = camera;
  const probe = probeMaterial(scene);
  const wear = (mesh: AbstractMesh): void => {
    mesh.material = probe;
    // Drawn wherever it is: these tests place things behind the view too.
    mesh.alwaysSelectAsActiveMesh = true;
  };
  return { engine, scene, camera, probe, wear };
}

/** The worst distance between where a draw puts a box's corners and where they truly are. */
function worst(d: Draw, local: V3[], centre: V3, attitude: Q4, eye: V3): number {
  let most = 0;
  for (const c of local) most = Math.max(most, dist(drawnAt(d, c), trulyAt(d, add(centre, turn(attitude, c)), eye)));
  return most;
}

/**
 * A craft `distM` from the origin with the main view attached to it by
 * `Camera.AttachToEntity`, and a still station 40 m off, drawn over `steps`
 * frames as the craft moves `stepM` a frame.
 */
async function flight(about: 'eye' | 'origin', distM: number, stepM: number, steps: number) {
  const { scene, camera, probe, wear } = sceneDrawn(about);
  const registry = createEntityRegistry();
  const controller = createFirstPersonController(scene, camera, input, Vector3.Zero(), () => []);
  const api = createScriptEntityApi({ scene, registry, camera, controller, worldUrl: 'https://w.example/index.veml' });
  const p0 = add(scale(DIR, distM), JUNK);
  const identity = { x: 0, y: 0, z: 0, w: 1 };
  const craft = api.createEntity({ kind: 'cubemesh', position: { x: p0[0], y: p0[1], z: p0[2] }, rotation: { x: ATTITUDE[0], y: ATTITUDE[1], z: ATTITUDE[2], w: ATTITUDE[3] }, tag: 'craft' }, () => {});
  api.setScale(craft, { x: 4, y: 3, z: 10 });
  api.setVisibility(craft, true);
  const stationAt = add(add(p0, scale(ALONG, 40)), scale(DIR, 5));
  const station = api.createEntity({ kind: 'cubemesh', position: { x: stationAt[0], y: stationAt[1], z: stationAt[2] }, rotation: identity, tag: 'station' }, () => {});
  api.setScale(station, { x: 6, y: 6, z: 6 });
  api.setVisibility(station, true);
  const craftMesh = registry.get(craft)!.ownedMeshes()[0]!;
  const stationMesh = registry.get(station)!.ownedMeshes()[0]!;
  craftMesh.name = 'craft';
  stationMesh.name = 'station';
  wear(craftMesh);
  wear(stationMesh);
  // The offset is in the craft's own axes, which its scale stretches: 15 m behind is 1.5 of its 10 m length.
  expect(api.cameraAttachToEntity!(craft, { x: OFFSET[0] / 4, y: OFFSET[1] / 3, z: OFFSET[2] / 10 })).toBe(true);
  // A unit cube scaled: its corners in its own axes are half a unit out.
  const unitCorners = corners(1, 1, 1);
  const sized = (size: V3) => unitCorners.map((c): V3 => [c[0] * size[0], c[1] * size[1], c[2] * size[2]]);
  const craftTrue = sized([4, 3, 10]);
  const stationTrue = sized([6, 6, 6]);
  api.updateFollowers(false);
  await probeReady(scene, probe);
  const error = { craft: 0, station: 0 };
  const errors: { craft: V3[][]; station: V3[][] } = { craft: unitCorners.map(() => []), station: unitCorners.map(() => []) };
  for (let k = 0; k <= steps; k++) {
    const p = add(p0, scale(ALONG, k * stepM));
    api.setPosition(craft, { x: p[0], y: p[1], z: p[2] }, false);
    api.updateFollowers(false);
    const eye = add(p, turn(ATTITUDE, OFFSET));
    const draws = drawsDuring(scene, probe, () => scene.render());
    for (const d of draws) {
      const which = d.mesh === 'craft' ? 'craft' : 'station';
      const centre = which === 'craft' ? p : stationAt;
      const att: Q4 = which === 'craft' ? ATTITUDE : [0, 0, 0, 1];
      const truth = which === 'craft' ? craftTrue : stationTrue;
      unitCorners.forEach((c, i) => {
        const drawn = drawnAt(d, c);
        const truly = trulyAt(d, add(centre, turn(att, truth[i]!)), eye);
        error[which] = Math.max(error[which], dist(drawn, truly));
        errors[which][i]!.push(sub(drawn, truly));
      });
    }
    expect(draws.map((d) => d.mesh).sort()).toEqual(['craft', 'station']);
  }
  const jitter = (which: 'craft' | 'station'): number => Math.max(...errors[which].map((series) => spread(series)));
  return { error, jitter: { craft: jitter('craft'), station: jitter('station') } };
}

describe('the harness', () => {
  it('keeps matrices in doubles, the engine own temporaries among them, as a browser engine does', () => {
    sceneDrawn('eye');
    expect(Array.isArray(new Matrix().m)).toBe(true);
    expect(Array.isArray(TmpVectors.Matrix[0]!.m)).toBe(true);
    expect(ENGINE_PRECISION_OPTIONS.useHighPrecisionMatrix).toBe(true);
  });

  it('measures under a tenth of a millimetre at the origin, drawn either way: what it reports far off is not its own noise', async () => {
    for (const about of ['eye', 'origin'] as const) {
      const run = await flight(about, 0, 1, 24);
      expect(run.error.craft, about).toBeLessThan(1e-4);
      expect(run.error.station, about).toBeLessThan(1e-4);
    }
  });
});

describe('the main view attached to a craft', () => {
  it.each([
    ['7,000 km', LEO_M, 0.5],
    ['384,400 km', MOON_M, 10],
  ])('draws the craft and a station 40 m off within 1 mm at %s; drawn about the origin they are metres off', async (_name, distM, wrongByM) => {
    const run = await flight('eye', distM, 1, 24);
    expect(run.error.craft).toBeLessThan(MM);
    expect(run.error.station).toBeLessThan(MM);
    const before = await flight('origin', distM, 1, 24);
    expect(Math.max(before.error.craft, before.error.station)).toBeGreaterThan(wrongByM);
  });

  it.each([
    ['1 mm', 0.001],
    ['1 cm', 0.01],
    ['1 m', 1],
    ['128 m', 128],
  ])('holds every corner still to 1 mm over 240 frames of %s steps at the Moon', async (_name, stepM) => {
    const run = await flight('eye', MOON_M, stepM, 240);
    expect(run.jitter.craft).toBeLessThan(MM);
    expect(run.error.craft).toBeLessThan(MM);
    // The station is left up to 30 km behind at the largest step: past 1 km it is held to a millionth of its distance.
    const stationWithin = Math.max(MM, stepM * 240 * 1e-6);
    expect(run.jitter.station).toBeLessThan(stationWithin);
    expect(run.error.station).toBeLessThan(stationWithin);
  });

  it('drawn about the origin, the corners wander by metres over the same frames', async () => {
    const before = await flight('origin', MOON_M, 1, 240);
    expect(Math.max(before.jitter.craft, before.jitter.station)).toBeGreaterThan(10);
  });
});

describe('a view that does not follow', () => {
  /** A craft moving 1 cm a frame past a still camera 20 m beside it: how far it is drawn to move each frame. */
  async function passing(about: 'eye' | 'origin'): Promise<number[]> {
    const { scene, camera, probe, wear } = sceneDrawn(about);
    const p0 = add(scale(DIR, MOON_M), JUNK);
    const box = CreateBox('craft', { size: 1 }, scene);
    wear(box);
    const eye = add(p0, [20, 0, 0]);
    camera.position.copyFrom(v(eye));
    camera.setTarget(v(p0));
    box.position.copyFrom(v(p0));
    await probeReady(scene, probe);
    const seen: V3[] = [];
    for (let k = 0; k <= 240; k++) {
      box.position.copyFrom(v(add(p0, scale(ALONG, k * 0.01))));
      const [d] = drawsDuring(scene, probe, () => scene.render());
      seen.push(drawnAt(d!, [0, 0, 0]));
    }
    return seen.slice(1).map((p, i) => dist(p, seen[i]!));
  }

  it('sees the craft move 1 cm a frame at the Moon', async () => {
    for (const step of await passing('eye')) expect(Math.abs(step - 0.01)).toBeLessThan(MM);
  });

  it('drawn about the origin, the craft does not move at all', async () => {
    const steps = await passing('origin');
    expect(steps.reduce((a, b) => a + b, 0)).toBeLessThan(0.5);
    expect(Math.max(...steps.map((s) => Math.abs(s - 0.01)))).toBeGreaterThan(0.005);
  });
});

describe('the eye is whichever camera is drawing', () => {
  const MAIN: V3 = add(scale(DIR, LEO_M), JUNK);
  const INSET: V3 = add(scale(DIR, MOON_M), JUNK);
  const SCREEN: V3 = add(scale(unit([-0.3, 0.8, 0.5]), 50_000_000), JUNK);

  async function threeCameras() {
    const { scene, camera, probe, wear } = sceneDrawn('eye');
    camera.position.copyFrom(v(MAIN));
    camera.setTarget(v(add(MAIN, [0, 0, 100])));
    const screen = CreatePlane('screen', { size: 1 }, scene);
    screen.position.copyFrom(v(add(MAIN, [0, 0, 5])));
    screen.material = new StandardMaterial('screenOwn', scene);
    const near = (name: string, eye: V3): { name: string; at: V3; eye: V3 } => {
      const box = CreateBox(name, { size: 1 }, scene);
      const at = add(eye, [0.3, -0.2, 20]);
      box.position.copyFrom(v(at));
      wear(box);
      return { name, at, eye };
    };
    const boxes = [near('by-main', MAIN), near('by-inset', INSET), near('by-screen', SCREEN)];
    let realizer: WorldCamerasRealizer | undefined;
    // A second a frame: the picture on the surface is due again every frame.
    let clock = 0;
    const cams = createWorldCameras({
      ownsEntity: (id) => id === 'screen',
      hasSurface: (id) => id === 'screen',
      entityPose: () => null,
      presenting: () => false,
      root: true,
      load: async (states) => {
        const { createWorldCamerasRealizer } = await import('../../src/scene/cameras/worldCamerasChunk');
        realizer = createWorldCamerasRealizer({ scene, camera, StandardMaterial, states, entityPose: () => null, surfaceMeshes: (id) => (id === 'screen' ? [screen] : []), presenting: () => false, now: () => (clock += 1000) });
        return realizer;
      },
      warn: () => undefined,
    });
    const at = (p: V3) => ({ position: { x: p[0], y: p[1], z: p[2] } });
    const inset = cams.create(at(INSET))!;
    const onScreen = cams.create(at(SCREEN))!;
    await vi.waitFor(() => expect(realizer).toBeDefined());
    cams.call(inset, 'showInViewport', [0.7, 0.05, 0.25, 0.2]);
    cams.call(onScreen, 'showOnEntity', ['screen', {}]);
    await probeReady(scene, probe);
    scene.render();
    const eyeOf = (cameraName: string): { box: (typeof boxes)[number] } => ({
      box: cameraName === 'main' ? boxes[0]! : cameraName === `worldCamera:${inset}` ? boxes[1]! : boxes[2]!,
    });
    return { scene, probe, eyeOf, names: { inset: `worldCamera:${inset}`, onScreen: `worldCamera:${onScreen}` } };
  }

  /** For each camera, how far off it draws the box beside it. */
  function offBy(draws: Draw[], eyeOf: (camera: string) => { box: { name: string; at: V3; eye: V3 } }): Map<string, number> {
    const out = new Map<string, number>();
    for (const d of draws) {
      const { box } = eyeOf(d.camera);
      if (d.mesh !== box.name) continue;
      out.set(d.camera, worst(d, corners(1, 1, 1), box.at, [0, 0, 0, 1], box.eye));
    }
    return out;
  }

  it('draws about the main view, a camera in a rectangle and a camera on a surface, each from its own place', async () => {
    const { scene, probe, eyeOf, names } = await threeCameras();
    const draws = drawsDuring(scene, probe, () => scene.render());
    const off = offBy(draws, eyeOf);
    expect([...off.keys()].sort()).toEqual(['main', names.inset, names.onScreen].sort());
    for (const [camera, m] of off) expect(m, camera).toBeLessThan(MM);
  });

  it.each([
    ['the main view', [0, 0, 0] as V3],
    ["the visitor's feet", [0, -1.77, 0] as V3],
  ])('drawn about %s alone, the other cameras are metres off', async (_name, below) => {
    const { scene, probe, eyeOf, names } = await threeCameras();
    const pinned = scene as unknown as { _forcedViewPosition: Vector3 | null };
    pinned._forcedViewPosition = v(add(MAIN, below));
    const draws = drawsDuring(scene, probe, () => scene.render());
    pinned._forcedViewPosition = null;
    const off = offBy(draws, eyeOf);
    expect(off.get(names.inset)).toBeGreaterThan(1);
    expect(off.get(names.onScreen)).toBeGreaterThan(1);
  });
});

/** A small generator of the same numbers every run. */
function numbers(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('the tolerance as the draft states it', () => {
  it.each([
    ['the origin', 0],
    ['7,000 km', LEO_M],
    ['384,400 km', MOON_M],
    ['1 AU', AU_M],
    ['10^12 m', 1e12],
  ])('holds for points 1 m to 1,000 km from an eye at %s', async (_name, eyeM) => {
    const { scene, camera, probe, wear } = sceneDrawn('eye');
    const next = numbers(4242);
    const eye = add(scale(DIR, eyeM), eyeM === 0 ? [0, 0, 0] : JUNK);
    camera.position.copyFrom(v(eye));
    camera.rotationQuaternion = ATTITUDE_Q.clone();
    camera.maxZ = 1e7;
    const boxes: Mesh[] = [];
    for (let i = 0; i < 50; i++) {
      const b = CreateBox(`p${i}`, { size: 1 }, scene);
      wear(b);
      boxes.push(b);
    }
    await probeReady(scene, probe);
    let checked = 0;
    for (let round = 0; round < 8; round++) {
      const placed = new Map<string, { at: V3; far: number }>();
      for (const b of boxes) {
        // Evenly over the decades from 1 m to 1,000 km.
        const far = 10 ** (next() * 6);
        const way = unit([next() - 0.5, next() - 0.5, next() - 0.5]);
        const at = add(eye, scale(way, far));
        b.position.copyFrom(v(at));
        placed.set(b.name, { at, far });
      }
      for (const d of drawsDuring(scene, probe, () => scene.render())) {
        const p = placed.get(d.mesh)!;
        const allowed = p.far <= 1000 ? MM : p.far * 1e-6;
        expect(dist(drawnAt(d, [0, 0, 0]), trulyAt(d, p.at, eye)), `${d.mesh} at ${p.far} m`).toBeLessThan(allowed);
        checked++;
      }
    }
    expect(checked).toBe(400);
  });

  it('drawn about the origin, a point 10 m from an eye at 7,000 km is already off by more than the tolerance', async () => {
    const { scene, camera, probe, wear } = sceneDrawn('origin');
    const eye = add(scale(DIR, LEO_M), JUNK);
    camera.position.copyFrom(v(eye));
    camera.rotationQuaternion = ATTITUDE_Q.clone();
    const b = CreateBox('p', { size: 1 }, scene);
    wear(b);
    const at = add(eye, [3, 4, 8]);
    b.position.copyFrom(v(at));
    await probeReady(scene, probe);
    const [d] = drawsDuring(scene, probe, () => scene.render());
    expect(dist(drawnAt(d!, [0, 0, 0]), trulyAt(d!, at, eye))).toBeGreaterThan(0.1);
  });
});

describe('picking and culling far from the origin', () => {
  it('a ray from an eye at the Moon meets a 1 m target 50 m off within 1 mm of the right point', () => {
    const { scene, camera } = sceneDrawn('eye');
    const eye = add(scale(DIR, MOON_M), JUNK);
    camera.position.copyFrom(v(eye));
    const way = unit([0.2, -0.1, 0.97]);
    const target = CreateBox('target', { size: 1 }, scene);
    target.position.copyFrom(v(add(eye, scale(way, 50))));
    // Turned so the ray meets a face square on: the hit is half the box nearer.
    target.lookAt(v(eye));
    scene.render();
    const hit = scene.pickWithRay(new Ray(v(eye), v(way), 1000));
    expect(hit?.pickedMesh).toBe(target);
    const p = hit!.pickedPoint!;
    expect(dist([p.x, p.y, p.z], add(eye, scale(way, 49.5)))).toBeLessThan(MM);
  });

  it('culling at the Moon keeps the same meshes as the same view at the origin', () => {
    const kept = (eyeM: number): string[] => {
      const { scene, camera } = sceneDrawn('eye');
      const next = numbers(7);
      const eye = scale(DIR, eyeM);
      camera.position.copyFrom(v(eye));
      camera.rotationQuaternion = ATTITUDE_Q.clone();
      camera.maxZ = 400;
      for (let i = 0; i < 500; i++) {
        const b = CreateBox(`b${i}`, { size: 1 }, scene);
        b.position.copyFrom(v(add(eye, [(next() - 0.5) * 600, (next() - 0.5) * 600, (next() - 0.5) * 600])));
      }
      scene.render();
      return scene.getActiveMeshes().data.slice(0, scene.getActiveMeshes().length).map((m) => m.name).sort();
    };
    const atOrigin = kept(0);
    expect(atOrigin.length).toBeGreaterThan(20);
    expect(atOrigin.length).toBeLessThan(480);
    expect(kept(MOON_M)).toEqual(atOrigin);
  });
});

describe('what moving the eye costs', () => {
  /** 2,000 still meshes; how many had their world matrix worked out again when the eye moved 1,000 km. */
  function reworked(move: (scene: Scene, camera: TargetCamera, root: TransformNode) => void): number {
    const { scene, camera } = sceneDrawn('eye');
    const root = new TransformNode('root', scene);
    const next = numbers(3);
    const meshes: Mesh[] = [];
    for (let i = 0; i < 2000; i++) {
      const b = CreateBox(`b${i}`, { size: 1 }, scene);
      b.parent = root;
      b.position.set((next() - 0.5) * 2000, (next() - 0.5) * 2000, (next() - 0.5) * 2000);
      b.alwaysSelectAsActiveMesh = true;
      meshes.push(b);
    }
    scene.render();
    const flags = meshes.map((m) => m.getWorldMatrix().updateFlag);
    move(scene, camera, root);
    scene.render();
    return meshes.filter((m, i) => m.getWorldMatrix().updateFlag !== flags[i]).length;
  }

  it('works out no world matrix again when only the eye moves', () => {
    expect(reworked((_scene, camera) => camera.position.addInPlaceFromFloats(1_000_000, 0, 0))).toBe(0);
  });

  it('an origin kept by moving the nodes works out every one', () => {
    expect(reworked((_scene, _camera, root) => root.position.addInPlaceFromFloats(-1_000_000, 0, 0))).toBe(2000);
  });
});

describe('what leaves the scene is untouched', () => {
  /**
   * The numbers a sync session sends for the visitor (their feet and the way they face) and the point a placement is
   * written at (where the view points): read at the Moon after a frame is drawn.
   */
  function read(about: 'eye' | 'origin'): number[] {
    const { scene, camera } = sceneDrawn(about);
    const feet = add(scale(DIR, MOON_M), JUNK);
    const controller = createFirstPersonController(scene, camera, input, v(feet), () => []);
    controller.teleportFeet(v(feet));
    controller.setOrientation(0.4, -0.1, 0);
    const wall = CreateBox('wall', { size: 2 }, scene);
    scene.render();
    wall.position.copyFrom(camera.globalPosition.add(camera.getDirection(Vector3.Forward()).scale(4)));
    scene.render();
    const at = controller.feetPosition();
    const eye = camera.globalPosition;
    const hit = scene.pickWithRay(new Ray(eye.clone(), camera.getDirection(Vector3.Forward()), 6));
    expect(hit?.pickedMesh).toBe(wall);
    const p = hit!.pickedPoint!;
    return [at.x, at.y, at.z, controller.yaw, eye.x, eye.y, eye.z, p.x, p.y, p.z];
  }

  it("the visitor's pose and the point they point at are the same numbers, bit for bit, drawn about the eye or about the origin", () => {
    const now = read('eye');
    expect(now).toEqual(read('origin'));
    expect(Math.hypot(now[0]!, now[1]!, now[2]!)).toBeGreaterThan(MOON_M - 10);
  });
});
