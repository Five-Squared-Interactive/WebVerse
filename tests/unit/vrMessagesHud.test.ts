// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * Chat in the headset. The messages panel is page DOM, which a headset
 * does not show; while presenting, the same lines are drawn on a small plane
 * held in view by the active (XR) camera. NullEngine; jsdom has no 2D canvas,
 * so the drawing itself is covered by the e2e screenshot.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { createVrMessagesHud, VR_MESSAGES_MESH } from '../../src/messages/vrMessagesHud';

let engine: NullEngine;
let scene: Scene;
let camera: FreeCamera;

beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  camera = new FreeCamera('cam', new Vector3(0, 1.6, 0), scene);
  scene.activeCamera = camera;
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});

describe('the headset messages panel (#429 test 1)', () => {
  it('lines appear on a plane held in view by the active camera', () => {
    const hud = createVrMessagesHud(scene);
    hud.show(['Bo joined', 'Bo: hello']);
    const mesh = scene.getMeshByName(VR_MESSAGES_MESH)!;
    expect(mesh).not.toBeNull();
    expect(mesh.parent).toBe(camera);
    expect(mesh.isVisible).toBe(true);
    // In front of the eyes, below and to the left: readable, out of the way.
    expect(mesh.position.z).toBeGreaterThan(0.5);
    expect(mesh.position.y).toBeLessThan(0);
    expect(mesh.position.x).toBeLessThan(0);
    expect(mesh.isPickable).toBe(false);
  });

  it('no lines, nothing drawn', () => {
    const hud = createVrMessagesHud(scene);
    hud.show(['x']);
    hud.show([]);
    expect(scene.getMeshByName(VR_MESSAGES_MESH)!.isVisible).toBe(false);
  });

  it('follows the camera that is active now (the XR camera replaces the flat one)', () => {
    const hud = createVrMessagesHud(scene);
    hud.show(['a']);
    const xr = new FreeCamera('xr', new Vector3(0, 1.6, 0), scene);
    scene.activeCamera = xr;
    hud.show(['a']);
    expect(scene.getMeshByName(VR_MESSAGES_MESH)!.parent).toBe(xr);
  });

  it('dispose removes it', () => {
    const hud = createVrMessagesHud(scene);
    hud.show(['a']);
    hud.dispose();
    expect(scene.getMeshByName(VR_MESSAGES_MESH)).toBeNull();
  });
});
