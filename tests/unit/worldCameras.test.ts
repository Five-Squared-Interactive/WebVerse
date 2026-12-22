// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A world's own cameras, the rules (script-interface §6.2):
 *
 *  - nothing is loaded until the first `Camera.Create`, and then once;
 *  - four a world: a fifth answers null with `veml:9:camera-limit`, and
 *    removing one frees its place;
 *  - a camera is shown on, or attached to, only the document's own entities,
 *    and on a named material only where the entity has it;
 *  - a rectangle of the view only for the root world, and not in a headset;
 *  - a camera carried by an entity is where the entity puts it, and LookAt
 *    aims it in world space whatever carries it;
 *  - every call on a removed camera answers nothing.
 */
import { describe, expect, it, vi } from 'vitest';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import {
  CAMERA_FOV,
  createWorldCameras,
  DEFAULT_RATE,
  HEADSET_DRAW,
  LOW_QUALITY_DRAW,
  SURFACE_SIZE,
  surfaceBudget,
  WORLD_CAMERA_LIMIT,
  worldPoseOf,
  type WorldCamerasDeps,
} from '../../src/scene/cameras/worldCameras';

function make(over: Partial<WorldCamerasDeps> = {}) {
  const warn = vi.fn();
  const load = vi.fn(async () => ({ dispose: vi.fn() }));
  const poses = new Map<string, { position: { x: number; y: number; z: number }; rotation: { x: number; y: number; z: number; w: number } }>();
  poses.set('ship', { position: { x: 10, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } });
  const cams = createWorldCameras({
    ownsEntity: (id) => id === 'ship' || id === 'screen',
    // An included document's billboard has a surface too: only whose it is keeps a camera off it.
    hasSurface: (id, material) => (id === 'screen' || id === 'included-billboard') && (material === undefined || material === 'Screen'),
    entityPose: (id) => poses.get(id) ?? null,
    presenting: () => false,
    root: true,
    load,
    warn,
    ...over,
  } as WorldCamerasDeps);
  return { cams, warn, load, poses };
}

describe('what a picture on a surface is drawn at', () => {
  it('is what the world asked on a good setting off a headset', () => {
    expect(surfaceBudget(2048, 1024, 30, { low: false, presenting: false })).toEqual({ width: 2048, height: 1024, rate: 30 });
  });

  it('is smaller and less often on the lowest setting, keeping the shape', () => {
    expect(surfaceBudget(2048, 1024, 30, { low: true, presenting: false })).toEqual({ width: LOW_QUALITY_DRAW.side, height: LOW_QUALITY_DRAW.side / 2, rate: LOW_QUALITY_DRAW.rate });
  });

  it('is smaller and less often in a headset, and a still picture stays still', () => {
    expect(surfaceBudget(2048, 2048, 60, { low: false, presenting: true })).toEqual({ width: HEADSET_DRAW.side, height: HEADSET_DRAW.side, rate: HEADSET_DRAW.rate });
    expect(surfaceBudget(512, 512, 0, { low: true, presenting: true }).rate).toBe(0);
  });

  it('holds four 2048 surfaces at 30 a second to a quarter of the texels and a third of the draws on the lowest setting', () => {
    const asked = 4 * 2048 * 2048 * 30;
    const b = surfaceBudget(2048, 2048, 30, { low: true, presenting: false });
    expect(4 * b.width * b.height * b.rate).toBeLessThanOrEqual(asked / 16 / 3);
  });
});

describe('the root-only guard', () => {
  it('refuses a rectangle unless the caller is said to be the root world', () => {
    const unsaid = make({ root: undefined as unknown as boolean });
    expect(unsaid.cams.call(unsaid.cams.create({})!, 'showInViewport', [0, 0, 0.5, 0.5])).toBe(false);
  });
});

describe("a world's own cameras", () => {
  it('loads nothing until a camera is made, then loads once', async () => {
    const { cams, load } = make();
    expect(cams.loaded()).toBe(false);
    expect(load).not.toHaveBeenCalled();
    cams.create({});
    cams.create({});
    expect(load).toHaveBeenCalledTimes(1);
    expect(cams.loaded()).toBe(true);
  });

  it('holds four, answers null with camera-limit for a fifth, and frees a place on remove', () => {
    const { cams, warn } = make();
    const ids = Array.from({ length: WORLD_CAMERA_LIMIT }, () => cams.create({}));
    expect(ids.every((id) => typeof id === 'string')).toBe(true);
    expect(cams.create({})).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('veml:9:camera-limit'));
    expect(cams.call(ids[0]!, 'remove', [])).toBe(true);
    expect(cams.all()).toHaveLength(WORLD_CAMERA_LIMIT - 1);
    expect(cams.create({})).not.toBeNull();
  });

  it('clamps a lens out of range at Create, with a warning, as SetFieldOfView does', () => {
    const { cams, warn } = make();
    const id = cams.create({ fov: 500 })!;
    expect(cams.call(id, 'getFieldOfView', [])).toBe(CAMERA_FOV.max);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('field of view 500 clamped'));
  });

  it('starts from its options, with a 60° lens and a rate of 30', () => {
    const { cams } = make();
    const id = cams.create({ position: { x: 1, y: 2, z: 3 }, fov: 2, near: 0.00001, far: 10000 })!;
    const s = cams.states().find((c) => c.id === id)!;
    expect(s.position).toEqual({ x: 1, y: 2, z: 3 });
    expect(s.fovDeg).toBe(2);
    expect(s.near).toBe(0.00001);
    expect(s.far).toBe(10000);
    expect(s.rate).toBe(DEFAULT_RATE);
    const plainId = cams.create({})!;
    const plain = cams.states().find((c) => c.id === plainId)!;
    expect(plain.fovDeg).toBe(CAMERA_FOV.default);
    expect(plain.near).toBeUndefined();
  });

  it('shows on the document\'s own entity, a named material only where it is, and never on another document\'s', () => {
    const { cams } = make();
    const id = cams.create({})!;
    expect(cams.call(id, 'showOnEntity', ['screen', { material: 'Screen', width: 4096, height: 10 }])).toBe(true);
    const s = cams.states()[0]!;
    expect(s.shown).toEqual({ kind: 'surface', entityId: 'screen', material: 'Screen', width: SURFACE_SIZE.max, height: SURFACE_SIZE.min });
    expect(cams.call(id, 'showOnEntity', ['screen', { material: 'Hull' }])).toBe(false);
    expect(cams.call(id, 'showOnEntity', ['included-billboard', {}])).toBe(false);
    expect(cams.call(id, 'attachToEntity', ['included-billboard', null, null])).toBe(false);
  });

  it('draws in a rectangle for the root world only, and not in a headset', () => {
    const root = make();
    const id = root.cams.create({})!;
    expect(root.cams.call(id, 'showInViewport', [0.72, 0.04, 0.25, 0.25])).toBe(true);
    expect(root.cams.states()[0]!.shown).toEqual({ kind: 'viewport', x: 0.72, y: 0.04, width: 0.25, height: 0.25 });

    const included = make({ root: false });
    expect(included.cams.call(included.cams.create({})!, 'showInViewport', [0, 0, 0.5, 0.5])).toBe(false);

    const headset = make({ presenting: () => true });
    expect(headset.cams.call(headset.cams.create({})!, 'showInViewport', [0, 0, 0.5, 0.5])).toBe(false);
  });

  it('is carried by an entity, and LookAt aims it in world space', () => {
    const { cams, poses } = make();
    const id = cams.create({})!;
    expect(cams.call(id, 'attachToEntity', ['ship', { x: 0, y: 0, z: 1 }, null])).toBe(true);
    const s = cams.states()[0]!;
    let pose = worldPoseOf(s, (e) => poses.get(e) ?? null)!;
    expect(pose.position.x).toBeCloseTo(10, 9);
    expect(pose.position.z).toBeCloseTo(1, 9);
    // The ship turns a quarter about Y: the camera ahead of it swings with it.
    const q = Quaternion.RotationYawPitchRoll(Math.PI / 2, 0, 0);
    poses.set('ship', { position: { x: 10, y: 0, z: 0 }, rotation: { x: q.x, y: q.y, z: q.z, w: q.w } });
    pose = worldPoseOf(s, (e) => poses.get(e) ?? null)!;
    expect(pose.position.x).toBeCloseTo(11, 9);
    expect(pose.position.z).toBeCloseTo(0, 9);
    // Aimed at a point straight below the camera in world space, whatever the ship's turn.
    expect(cams.call(id, 'lookAt', [{ x: 11, y: -5, z: 0.0001 }])).toBe(true);
    pose = worldPoseOf(cams.states()[0]!, (e) => poses.get(e) ?? null)!;
    const forward = new Vector3(0, 0, 1).rotateByQuaternionToRef(
      new Quaternion(pose.rotation.x, pose.rotation.y, pose.rotation.z, pose.rotation.w),
      new Vector3(),
    );
    expect(forward.y).toBeLessThan(-0.99);
    // Let go, it stays where it was.
    expect(cams.call(id, 'attachToEntity', [null])).toBe(true);
    expect(cams.states()[0]!.attach).toBeNull();
    expect(cams.states()[0]!.position.x).toBeCloseTo(11, 9);
  });

  it('refuses unusable planes and rates, clamps the lens, and answers nothing once removed', () => {
    const { cams, warn } = make();
    const id = cams.create({})!;
    expect(cams.call(id, 'setClipPlanes', [10, 5])).toBe(false);
    expect(cams.call(id, 'setClipPlanes', [0.001, 100])).toBe(true);
    expect(cams.call(id, 'setRate', [-1])).toBe(false);
    expect(cams.call(id, 'setRate', [0])).toBe(true);
    expect(cams.call(id, 'setFieldOfView', [500])).toBe(true);
    expect(cams.call(id, 'getFieldOfView', [])).toBe(CAMERA_FOV.max);
    expect(warn).toHaveBeenCalled();
    const before = cams.states()[0]!.version;
    cams.call(id, 'hide', []);
    expect(cams.states()[0]!.version).toBe(before + 1);
    expect(cams.call(id, 'remove', [])).toBe(true);
    expect(cams.call(id, 'getPosition', [])).toBeNull();
    expect(cams.call(id, 'setPosition', [{ x: 0, y: 0, z: 0 }])).toBe(false);
    expect(cams.call(id, 'readPixels', [])).toBe(false);
  });

  it('answers no unknown method, so no call can hand back a picture', () => {
    const { cams } = make();
    const id = cams.create({})!;
    for (const m of ['readPixels', 'getTexture', 'toDataURL', 'getPicture', '__proto__', 'constructor']) {
      expect(cams.call(id, m, [])).toBeNull();
    }
  });
});
