// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The main view turns about the way it faces (script-interface §6.1):
 * Camera.SetRotation takes the whole rotation, roll included, the view's top
 * follows it, looking about keeps it, and a roll of zero puts world up back.
 * Shell interface meshes carry the mask a world's camera never sees.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createFirstPersonController } from '../../src/controller/firstPersonController';
import { createScriptEntityApi } from '../../src/scene/scriptEntityApi';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { createNameLabelPlane } from '../../src/scene/uiEntity';
import { createVrMessagesHud, VR_MESSAGES_MESH } from '../../src/messages/vrMessagesHud';
import { SHELL_INTERFACE_MASK, WORLD_CAMERA_LAYER } from '../../src/scene/cameras/cameraLayers';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

function rig(look = { yawPx: 0, pitchPx: 0 }) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('eye', new Vector3(0, 1.7, 0), scene);
  scene.activeCamera = camera;
  const input: LocomotionInputSource = { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => look };
  const controller = createFirstPersonController(scene, camera, input, Vector3.Zero(), () => []);
  return { engine, scene, camera, controller };
}

const upOf = (camera: FreeCamera): Vector3 => {
  camera.getViewMatrix(true);
  return camera.upVector.clone();
};

describe("the main view's roll", () => {
  it('is set by Camera.SetRotation with a whole rotation, and reported back by Camera.GetRotation', () => {
    const { engine, scene, camera, controller } = rig();
    const api = createScriptEntityApi({ scene, registry: createEntityRegistry(), camera, controller, worldUrl: 'https://w.example/' });
    const tilt = Quaternion.RotationYawPitchRoll(0.3, 0.1, Math.PI / 6);
    expect(api.cameraSetRotation({ x: tilt.x, y: tilt.y, z: tilt.z, w: tilt.w }, false)).toBe(true);
    expect(controller.roll).toBeCloseTo(Math.PI / 6, 9);
    expect(camera.rotation.z).toBeCloseTo(Math.PI / 6, 9);
    const back = api.cameraGetRotation(false)!;
    const q = new Quaternion(back.x, back.y, back.z, back.w);
    expect(q.toEulerAngles().z).toBeCloseTo(Math.PI / 6, 9);
    engine.dispose();
  });

  it("turns the view's top with it, keeps it while looking about, and gives world up back at zero", () => {
    const look = { yawPx: 0, pitchPx: 0 };
    const { engine, camera, controller } = rig(look);
    controller.setOrientation(0, 0, Math.PI / 2);
    let up = upOf(camera);
    // Rolled a quarter turn about +Z, the top points along the side.
    expect(Math.abs(up.y)).toBeLessThan(1e-6);
    expect(Math.abs(up.x)).toBeCloseTo(1, 6);
    // Looking about turns yaw and pitch; the roll stays.
    controller.setOrientation(1.2, 0.2);
    expect(controller.roll).toBeCloseTo(Math.PI / 2, 9);
    up = upOf(camera);
    const forward = camera.getDirection(Vector3.Forward());
    expect(Math.abs(Vector3.Dot(up, forward))).toBeLessThan(1e-6);
    expect(Math.abs(up.y)).toBeLessThan(0.5);
    // No roll: world up, as before roll existed.
    controller.setOrientation(0, 0, 0);
    expect(camera.updateUpVectorFromRotation).toBe(false);
    expect(upOf(camera).y).toBeCloseTo(1, 9);
    engine.dispose();
  });

  it('leaves a camera with no roll exactly as it was', () => {
    const { engine, camera, controller } = rig();
    controller.setOrientation(0.5, 0.2);
    expect(camera.rotation.z).toBe(0);
    expect(camera.updateUpVectorFromRotation).toBe(false);
    expect(camera.upVector.equals(Vector3.Up())).toBe(true);
    engine.dispose();
  });
});

describe("the shell's interface, out of a world camera's sight", () => {
  it('gives names over heads and the headset messages panel the shell interface mask', () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const label = createNameLabelPlane('ada', 'Ada', scene);
    expect(label.mesh.layerMask).toBe(SHELL_INTERFACE_MASK);
    expect(label.mesh.layerMask & WORLD_CAMERA_LAYER).toBe(0);
    const hud = createVrMessagesHud(scene);
    const panel = scene.getMeshByName(VR_MESSAGES_MESH)!;
    expect(panel.layerMask).toBe(SHELL_INTERFACE_MASK);
    hud.dispose();
    engine.dispose();
  });

  it('sees every other mesh by default', () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const plain = new FreeCamera('plain', Vector3.Zero(), scene);
    const crate = createNameLabelPlane('x', 'x', scene).mesh.clone('crate');
    crate.layerMask = plain.layerMask;
    expect(crate.layerMask & WORLD_CAMERA_LAYER).toBe(WORLD_CAMERA_LAYER);
    engine.dispose();
  });
});
