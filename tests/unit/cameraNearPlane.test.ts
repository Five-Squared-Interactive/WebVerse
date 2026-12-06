// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// The world camera's near plane must not clip the world away at arm's reach:
// Babylon defaults minZ to 1 m, but the capsule can legitimately rest
// CAPSULE_RADIUS_M (0.3 m) from a wall, so anything nearer than the radius is
// visible geometry the player is standing against (live-walk finding: the
// window frame read as cut open). Invariant: minZ < CAPSULE_RADIUS_M.
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { CAMERA_NEAR_PLANE_M, createWorldSession, type ActiveView } from '../../src/scene/worldSession';
import { CAPSULE_RADIUS_M, createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

const WORLD = `<?xml version="1.0" encoding="UTF-8"?>
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata><title>Near Plane</title></metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="0"/></entry-point>
    <primitive tag="floor" shape="plane" color="#808080ff">
      <transform><position x="0" y="0" z="0"/><scale x="20" y="1" z="20"/></transform>
    </primitive>
  </environment>
</veml>`;

function makeInput(): LocomotionInputSource {
  return {
    moveAxes: () => ({ forward: 0, strafe: 0 }),
    consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }),
  };
}

function makeNoWorld(scene: Scene): ActiveView {
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), scene);
  const controller = createFirstPersonController(scene, camera, makeInput(), Vector3.Zero(), () => []);
  return { scene, camera, controller };
}

describe('world camera near plane', () => {
  it('is nearer than the capsule radius, so a wall you stand against still renders', async () => {
    expect(CAMERA_NEAR_PLANE_M).toBeLessThan(CAPSULE_RADIUS_M);
    expect(CAMERA_NEAR_PLANE_M).toBeGreaterThan(0);

    vi.stubGlobal('fetch', async () => new Response(WORLD, { status: 200 }));
    const engine = new NullEngine();
    const noScene = new Scene(engine);
    const session = createWorldSession({ engine, input: makeInput(), noWorld: makeNoWorld(noScene) });

    const result = await session.loadWorld('/near.veml');
    expect(result.ok).toBe(true);
    // The Babylon default (1 m) would clip a wall the player is touching.
    expect(session.active().camera.minZ).toBe(CAMERA_NEAR_PLANE_M);
    expect(session.active().camera.minZ).toBeLessThan(CAPSULE_RADIUS_M);

    session.dispose();
    engine.dispose();
    vi.unstubAllGlobals();
  });
});
