// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A world's scene is drawn about the eye, so a shader's world positions
 * reach it counted from the eye. Every place one of our own shaders is
 * handed under a name of its own must be counted from the eye too. With the
 * eye 384,400 km from the origin, each is checked as it leaves for the
 * graphics card: the eye is handed as nothing, a centre as its offset from
 * the eye, and a way out of the scene's axes takes a point counted from the
 * eye to where the true point goes.
 *
 * Handed the places as the scene holds them instead, every one of these is
 * hundreds of thousands of kilometres out.
 */
import '../helpers/doublePrecision';
import { afterEach, describe, expect, it } from 'vitest';
import { NullEngine, NullEngineOptions } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { TargetCamera } from '@babylonjs/core/Cameras/targetCamera';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { ENGINE_PRECISION_OPTIONS, WORLD_SCENE_OPTIONS } from '../../src/engine/engineChoice';
import { drawOrigin, fromDrawnToRef } from '../../src/scene/drawOrigin';
import { atmosphereOf } from '../../src/scene/planet/atmosphere';
import { continuous, reprojection, type CameraPose } from '../../src/scene/planet/temporal';
import { WATER_MOTION_DEFAULTS } from '../../src/scene/planet/waterMotion';
import type { SwayState } from '../../src/scene/planet/sway';
import { handedDuring, shadersReady, type Handed } from '../helpers/handed';

const MOON_M = 384_400_000;
const EYE = new Vector3(0.62 * MOON_M + 0.123456789, 0.35 * MOON_M + 0.987654321, 0.7 * MOON_M + 0.555555555);
const RADIUS = 25_000;
/** The planet's centre, with the eye 120 m over its ground. */
const CENTRE = EYE.subtract(new Vector3(0, RADIUS + 120, 0));
const SUN = new Vector3(0.3, 0.8, 0.5).normalize();

const engines: NullEngine[] = [];
afterEach(() => {
  for (const e of engines.splice(0)) e.dispose();
});

function world() {
  const engine = new NullEngine(Object.assign(new NullEngineOptions(), ENGINE_PRECISION_OPTIONS));
  engines.push(engine);
  const scene = new Scene(engine, { ...WORLD_SCENE_OPTIONS });
  const camera = new TargetCamera('main', EYE.clone(), scene);
  camera.rotationQuaternion = Quaternion.RotationYawPitchRoll(0.7, 0.3, 0.2);
  camera.maxZ = 1e6;
  scene.activeCamera = camera;
  /** A lit thing 10 m ahead of the eye, drawn with `material`. */
  const lit = (name: string, material: StandardMaterial): Mesh => {
    const box = CreateBox(name, { size: 1 }, scene);
    box.position.copyFrom(EYE.add(camera.getDirection(Vector3.Forward()).scale(10)));
    box.material = material;
    box.alwaysSelectAsActiveMesh = true;
    return box;
  };
  return { scene, camera, lit };
}

const near = (got: number[] | undefined, want: ArrayLike<number>, within: number, what: string): void => {
  expect(got, what).toBeDefined();
  for (let i = 0; i < want.length; i++) expect(Math.abs(got![i]! - want[i]!), `${what}[${i}] = ${got![i]}, want ${want[i]}`).toBeLessThanOrEqual(within);
};
const nothing = (got: number[] | undefined, what: string): void => near(got?.slice(0, 3), [0, 0, 0], 1e-6, what);
// The eye read back from the camera differs from where it was put in its last digit: a millionth of a metre is allowed.
/** A place the scene holds, as it should be handed over: its offset from the eye, in doubles. */
const fromEye = (p: Vector3): number[] => [p.x - EYE.x, p.y - EYE.y, p.z - EYE.z];
/** A row vector, w 1, through a single-precision matrix. */
const through = (m: number[], p: number[], at = 0): number[] => [0, 1, 2].map((j) => p[0]! * m[at + j]! + p[1]! * m[at + 4 + j]! + p[2]! * m[at + 8 + j]! + m[at + 12 + j]!);
const lastOf = (handed: Handed[], material: string): Record<string, number[]> => {
  const all = handed.filter((h) => h.material === material);
  expect(all.length, `${material} was drawn`).toBeGreaterThan(0);
  return all[all.length - 1]!.values;
};

describe('the point the scene is drawn about', () => {
  it('is the eye of the camera drawing, and a way out of the scene taken from it lands where the true point does', async () => {
    const { scene, lit } = world();
    lit('box', new StandardMaterial('m', scene));
    await shadersReady(scene);
    const o = drawOrigin(scene);
    near([o.x, o.y, o.z], [EYE.x, EYE.y, EYE.z], 1e-6, 'the point drawn about');
    // A box 7 m from the eye, turned: the way into its own axes, from the scene and from the eye.
    const node = new TransformNode('n', scene);
    node.rotationQuaternion = Quaternion.RotationYawPitchRoll(1, 0.5, 0.2);
    node.position.copyFrom(EYE.add(new Vector3(3, -2, 6)));
    const toLocal = node.computeWorldMatrix(true).clone().invert();
    const about = fromDrawnToRef(toLocal, o, new Matrix());
    const single = Array.from(Float32Array.from(about.m));
    near(through(single, [3, -2, 6]), [0, 0, 0], 1e-5, 'the box’s own middle');
    // Cut to single precision as the scene holds it, the same way in is tens of metres out.
    const before = Array.from(Float32Array.from(toLocal.m));
    const off = through(before, [Math.fround(EYE.x + 3), Math.fround(EYE.y - 2), Math.fround(EYE.z + 6)]);
    expect(Math.hypot(off[0]!, off[1]!, off[2]!)).toBeGreaterThan(1);
  });

  it('is the origin in a scene not drawn about the eye, where nothing is taken from anything', () => {
    const engine = new NullEngine(Object.assign(new NullEngineOptions(), ENGINE_PRECISION_OPTIONS));
    engines.push(engine);
    const scene = new Scene(engine);
    new TargetCamera('main', EYE.clone(), scene);
    const o = drawOrigin(scene);
    expect([o.x, o.y, o.z]).toEqual([0, 0, 0]);
    const m = Matrix.Translation(5, 6, 7);
    expect(Array.from(fromDrawnToRef(m, o, new Matrix()).m)).toEqual(Array.from(m.m));
  });
});

describe('fog volumes', () => {
  it('are handed the eye as nothing, and each its own way into its own axes from the eye', async () => {
    const { scene, camera } = world();
    const { createFogVolumeLayer } = await import('../../src/scene/fog/fogVolumeChunk');
    const layer = createFogVolumeLayer(scene, camera);
    const places = [new Vector3(2, 0, 9), new Vector3(-4, 1, 14)];
    const spec = { shape: 'box' as const, density: 0.2, color: { r: 0.8, g: 0.8, b: 0.8, a: 1 }, falloff: 0.8, glow: 0 };
    places.forEach((p, i) => {
      const node = new TransformNode(`holder${i}`, scene);
      node.position.copyFrom(EYE.add(p));
      node.scaling.setAll(3);
      layer.add(spec, node);
    });
    const volumes = scene.meshes.filter((m) => m.name.startsWith('fog-volume:'));
    for (const m of volumes) m.alwaysSelectAsActiveMesh = true;
    layer.update();
    await shadersReady(scene);
    layer.update();
    const handed = handedDuring(scene, volumes.map((m) => m.material!), () => scene.render());
    places.forEach((p, i) => {
      const values = lastOf(handed, `fog-volume:${i}`);
      nothing(values['eye'], `volume ${i} eye`);
      near(through(values['toLocal']!, [p.x, p.y, p.z]), [0, 0, 0], 1e-5, `volume ${i}: its middle, from the eye, in its own axes`);
    });
  });
});

describe('height fog', () => {
  it('is handed the eye as nothing, its floor from the eye’s height, and the eye’s place for its patches alone', async () => {
    const { scene, camera, lit } = world();
    const { startHeightFog } = await import('../../src/scene/fog/fogHeightChunk');
    const street = new StandardMaterial('street', scene);
    lit('street', street);
    const floor = EYE.y - 30;
    startHeightFog(scene, camera, { amount: 0.5, height: 8, floor, color: { r: 0.7, g: 0.7, b: 0.7 }, patchiness: 0.5, haze: 0.1 });
    await shadersReady(scene);
    const values = lastOf(handedDuring(scene, [street], () => scene.render()), 'street');
    nothing(values['heightFogEye'], 'eye');
    expect(values['heightFogAir']![2]).toBeCloseTo(-30, 5);
    near(values['heightFogShift'], [EYE.x, EYE.z], 1e-6, 'where the patches are counted from');
  });
});

describe('a water body', () => {
  it('is handed the way into each box that cuts it from the eye, and its waves’ place within one turn', async () => {
    const { scene, camera } = world();
    const { createWaterMaterial } = await import('../../src/scene/water/waterChunk');
    const hull = new TransformNode('hull', scene);
    hull.rotationQuaternion = Quaternion.RotationYawPitchRoll(0.4, 0, 0);
    hull.position.copyFrom(EYE.add(new Vector3(1, -3, 8)));
    const inverse = hull.computeWorldMatrix(true).clone().invert();
    const rgba = { r: 0.1, g: 0.3, b: 0.4, a: 0.8 };
    const water = createWaterMaterial({ color: rgba, deepColor: rgba, clarity: 4, waves: 0.5, blockers: [{ inverse, half: { x: 1, y: 1, z: 2 } }] }, scene);
    const surface = CreateBox('water', { size: 1 }, scene);
    surface.position.copyFrom(EYE.add(camera.getDirection(Vector3.Forward()).scale(10)));
    surface.material = water.material;
    surface.alwaysSelectAsActiveMesh = true;
    await shadersReady(scene);
    const values = lastOf(handedDuring(scene, [water.material], () => scene.render()), 'water:material');
    near(through(values['blockerInverse']!, [1, -3, 8]), [0, 0, 0], 1e-5, 'the hull’s middle, from the eye, in its own axes');
    const turn = (a: number): number => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    near(values['wavePhase'], [turn(EYE.x * 0.8), turn(EYE.z * 0.6), turn(EYE.x * 2 + EYE.z * 1.7)], 1e-6, 'how far along its waves the eye is');
    for (const p of values['wavePhase']!.slice(0, 3)) expect(p).toBeLessThan(2 * Math.PI);
  });
});

describe('a planet’s air', () => {
  it('the sky, summed for each pixel: the eye as nothing, the centre as its offset from the eye', async () => {
    const { scene } = world();
    const { createAtmosphere } = await import('../../src/scene/planet/atmosphereChunk');
    const sky = createAtmosphere(scene, atmosphereOf(RADIUS), { steps: 4, lightSteps: 2, lookup: false });
    sky.update(EYE, CENTRE, SUN);
    const mesh = scene.getMeshByName('atmosphere')!;
    mesh.alwaysSelectAsActiveMesh = true;
    await shadersReady(scene);
    const values = lastOf(handedDuring(scene, [mesh.material!], () => scene.render()), 'atmosphere');
    nothing(values['eye'], 'eye');
    near(values['centre'], fromEye(CENTRE), 1e-6, 'centre');
  });

  it('the air’s shell about a planet seen from outside: the same', async () => {
    const { scene } = world();
    const { createAirShell } = await import('../../src/scene/planet/atmosphereChunk');
    const shell = createAirShell(scene, atmosphereOf(RADIUS), { steps: 4, lightSteps: 2 });
    shell.update(EYE, CENTRE, 1, SUN);
    const mesh = scene.getMeshByName('airShell')!;
    mesh.alwaysSelectAsActiveMesh = true;
    await shadersReady(scene);
    const values = lastOf(handedDuring(scene, [mesh.material!], () => scene.render()), 'airShell');
    nothing(values['eye'], 'eye');
    near(values['centre'], fromEye(CENTRE), 1e-6, 'centre');
  });

  it('the veil on every lit material: the same', async () => {
    const { scene, lit } = world();
    const { createAirVeil } = await import('../../src/scene/planet/atmosphereChunk');
    const ground = new StandardMaterial('ground', scene);
    lit('ground', ground);
    const veil = createAirVeil(scene, atmosphereOf(RADIUS), {});
    const frame = {
      eye: EYE,
      centre: CENTRE,
      toPlanet: Matrix.Identity(),
      sun: SUN,
      hazeToward: [0.9, 0.8, 0.7] as [number, number, number],
      hazeAway: [0.6, 0.7, 0.8] as [number, number, number],
      hazeZenith: [0.3, 0.5, 0.9] as [number, number, number],
      hazeBeta: 1e-5,
      hazeHeight: 1200,
      fog: { amount: 0.5, density: 0.01, height: 30, floor: 0, color: [0.8, 0.8, 0.8] as [number, number, number], patchiness: 0.5, patchSize: 2000, radius: RADIUS },
      fogLight: [0.8, 0.8, 0.8] as [number, number, number],
    };
    veil.update(frame);
    await shadersReady(scene);
    veil.update(frame);
    const values = lastOf(handedDuring(scene, [ground], () => scene.render()), 'ground');
    nothing(values['airVeilEye'], 'eye');
    near(values['airVeilCentre'], fromEye(CENTRE), 1e-6, 'centre');
  });
});

describe('a planet’s clouds', () => {
  const layer = { cover: 0.5, altitude: 1500, radius: RADIUS + 1500, size: 4000, wind: 5, color: [1, 1, 1] as [number, number, number], opacity: 0.9, shadow: 0.5, thickness: 700, baseVariety: 0.3 };

  it('a layer: the eye as nothing, the centre as its offset from the eye', async () => {
    const { scene } = world();
    const { createClouds } = await import('../../src/scene/planet/cloudChunk');
    const clouds = createClouds(scene, layer, { octaves: 2 });
    clouds.update(EYE, CENTRE, Matrix.Identity(), SUN, 0, { beta: 1e-5, height: 1200, planetRadius: RADIUS });
    const meshes = scene.meshes.filter((m) => m.material?.getClassName() === 'ShaderMaterial');
    expect(meshes).toHaveLength(1);
    meshes[0]!.alwaysSelectAsActiveMesh = true;
    await shadersReady(scene);
    const values = lastOf(handedDuring(scene, [meshes[0]!.material!], () => scene.render()), meshes[0]!.material!.name);
    nothing(values['eye'], 'eye');
    near(values['centre'], fromEye(CENTRE), 1e-6, 'centre');
  });

  it('their shadows on every lit material: the centre as its offset from the eye', async () => {
    const { scene, lit } = world();
    const { createCloudShadows } = await import('../../src/scene/planet/cloudChunk');
    const ground = new StandardMaterial('ground', scene);
    lit('ground', ground);
    const shadows = createCloudShadows(scene, {});
    shadows.update(CENTRE, Matrix.Identity(), SUN, 0);
    await shadersReady(scene);
    const values = lastOf(handedDuring(scene, [ground], () => scene.render()), 'ground');
    near(values['cloudShadowCentre'], fromEye(CENTRE), 1e-6, 'centre');
  });
});

describe('a planet’s plants and water', () => {
  it('the sway: where the gusts are counted from, as its offset from the eye', async () => {
    const { scene, lit } = world();
    const { createSwayOn } = await import('../../src/scene/planet/swayChunk');
    const leaves = new StandardMaterial('leaves', scene);
    lit('leaves', leaves);
    const sway = createSwayOn(scene, {});
    const origin = EYE.add(new Vector3(40, -3, 12));
    const state: SwayState = { origin: [origin.x, origin.y, origin.z], wind: [1, 0, 0], side: [0, 0, 1], strength: 1, phase: [0.1, 0.2, 0.3, 0.4], gust: [0.5, 0.6] };
    sway.update(state);
    await shadersReady(scene);
    const values = lastOf(handedDuring(scene, [leaves], () => scene.render()), 'leaves');
    near(values['swayOrigin'], [40, -3, 12], 1e-6, 'origin');
  });

  it('the water’s reflections: the eye as nothing; the centre and the waves’ origin as their offsets from the eye', async () => {
    const { scene, lit } = world();
    const { createWaterReflectionsOn } = await import('../../src/scene/planet/waterReflectChunk');
    const water = new StandardMaterial('water', scene);
    lit('sea', water);
    const reflections = createWaterReflectionsOn(scene, {});
    const waves = EYE.add(new Vector3(-20, -2, 30));
    const three = (p: Vector3): [number, number, number] => [p.x, p.y, p.z];
    reflections.update({
      eye: three(EYE),
      centre: three(CENTRE),
      sun: three(SUN),
      sky: { zenith: [0.1, 0.3, 0.8], towardSun: [0.9, 0.7, 0.5], awaySun: [0.5, 0.6, 0.8], glint: [1, 1, 1] },
      strength: 1,
      ripple: 1,
      timeS: 0,
      motion: { ...WATER_MOTION_DEFAULTS, tidePeriod: 600 },
      waveOrigin: three(waves),
      waveEast: [-1, 0, 0],
      waveNorth: [0, 0, -1],
      tideNow: 0,
      depth: false,
      foam: 1,
      foamWidth: 0.6,
      caustics: 1,
      under: [0.1, 0.3, 0.35],
      overEye: 0,
      eyeUnder: 0,
      fogDensity: 0,
    } as Parameters<typeof reflections.update>[0]);
    await shadersReady(scene);
    const values = lastOf(handedDuring(scene, [water], () => scene.render()), 'water');
    nothing(values['waterEye'], 'eye');
    near(values['waterCentre'], fromEye(CENTRE), 1e-6, 'centre');
    near(values['waterWaveOrigin'], [-20, -2, 30], 1e-6, 'the waves’ origin');
  });
});

describe('temporal anti-aliasing and motion blur', () => {
  /** A camera's pose as the passes read it: where it is, and its view's turn and projection. */
  function poseOf(camera: TargetCamera): CameraPose {
    const view = camera.getViewMatrix(true).m;
    const p = camera.globalPosition;
    return {
      position: [p.x, p.y, p.z],
      rotation: [view[0]!, view[1]!, view[2]!, view[4]!, view[5]!, view[6]!, view[8]!, view[9]!, view[10]!],
      projection: [...camera.getProjectionMatrix(true).m],
    };
  }
  /** A point through a view and projection worked out in doubles: where it truly is on the screen. */
  function onScreen(camera: TargetCamera, point: Vector3): [number, number] {
    const v = Vector3.TransformCoordinates(point.subtract(camera.globalPosition), camera.getViewMatrix().getRotationMatrix());
    const m = camera.getProjectionMatrix().m;
    return [(v.x * m[0]!) / v.z, (v.y * m[5]!) / v.z];
  }

  it('find a still point where it was a frame ago as the eye moves 1 m at the Moon, with nothing but the two poses', () => {
    const { camera } = world();
    camera.computeWorldMatrix();
    const point = EYE.add(camera.getDirection(Vector3.Forward()).scale(30)).add(new Vector3(2, 1, 0));
    const before = poseOf(camera);
    const was = onScreen(camera, point);
    camera.position.addInPlaceFromFloats(0.6, 0, 0.8);
    camera.computeWorldMatrix();
    const now = poseOf(camera);
    const is = onScreen(camera, point);
    expect(continuous(before.position, now.position)).toBe(true);
    // As the pass's shader has it: this frame's clip point, through the matrix, cut to single precision.
    const m = Array.from(Float32Array.from(reprojection(now, [0, 0], before)));
    const v = Vector3.TransformCoordinates(point.subtract(camera.globalPosition), camera.getViewMatrix().getRotationMatrix());
    const p = now.projection;
    const clip = [v.x * p[0]!, v.y * p[5]!, v.z * p[10]! + p[14]!, v.z];
    const out = [0, 1, 2, 3].map((j) => clip[0]! * m[j]! + clip[1]! * m[4 + j]! + clip[2]! * m[8 + j]! + clip[3]! * m[12 + j]!);
    expect(Math.hypot(is[0] - was[0], is[1] - was[1])).toBeGreaterThan(1e-3);
    expect(Math.hypot(out[0]! / out[3]! - was[0], out[1]! / out[3]! - was[1])).toBeLessThan(1e-5);
  });

  it('with the eye’s place cut to single precision first, as a matrix kept in single precision would give it, the same point is lost', () => {
    const { camera } = world();
    camera.computeWorldMatrix();
    const cut = (pose: CameraPose): CameraPose => ({ ...pose, position: [Math.fround(pose.position[0]), Math.fround(pose.position[1]), Math.fround(pose.position[2])] });
    const before = cut(poseOf(camera));
    camera.position.addInPlaceFromFloats(0.6, 0, 0.8);
    camera.computeWorldMatrix();
    const now = cut(poseOf(camera));
    const moved = Math.hypot(now.position[0] - before.position[0], now.position[1] - before.position[1], now.position[2] - before.position[2]);
    // The eye moved 1 m; read from single precision it moved not at all, or by tens of metres.
    expect(Math.abs(moved - 1)).toBeGreaterThan(0.5);
  });
});
