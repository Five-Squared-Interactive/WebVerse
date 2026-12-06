// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * Picking an entity along a ray, the way a VR controller aims: the same
 * candidate set the desktop click uses (every loaded entity with meshes, a
 * button's pickable plane included), so a trigger press reaches what a
 * mouse click reaches.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Ray } from '@babylonjs/core/Culling/ray.core';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView, type WorldSession } from '../../src/scene/worldSession';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

const URL_ = 'https://worlds.example/room/index.veml';
const WORLD = `<?xml version="1.0"?><veml><environment>
  <entity xsi:type="planemesh" tag="floor">
    <transform xsi:type="scaletransform"><position x="0" y="0" z="0"></position><rotation x="0" y="0" z="0" w="1"></rotation><scale x="40" y="1" z="40"></scale></transform>
  </entity>
  <entity xsi:type="cubemesh" tag="crate" id="crate-1">
    <transform xsi:type="scaletransform"><position x="0" y="1" z="5"></position><rotation x="0" y="0" z="0" w="1"></rotation><scale x="1" y="1" z="1"></scale></transform>
  </entity>
</environment></veml>`;

function makeInput(): LocomotionInputSource {
  return { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
}

function makeSession(): WorldSession {
  const engine = new NullEngine();
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
  const noWorld: ActiveView = { scene: noScene, camera, controller };
  return createWorldSession({
    engine,
    input: makeInput(),
    noWorld,
    sandboxLoader: async () => {
      throw new Error('no sandbox in this test');
    },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('pickEntityAlongRay', () => {
  it('returns the entity a ray hits, by its registry id, and null when it misses', async () => {
    vi.stubGlobal('fetch', (async () => new Response(WORLD, { status: 200 })) as unknown as typeof fetch);
    const session = makeSession();
    await session.loadWorld(URL_);
    session.active().scene.meshes.forEach((m) => m.computeWorldMatrix(true));
    const hit = session.pickEntityAlongRay(new Ray(new Vector3(0, 1, 0), new Vector3(0, 0, 1), 20));
    expect(hit).toBe('crate-1');
    const miss = session.pickEntityAlongRay(new Ray(new Vector3(0, 1, 0), new Vector3(1, 0, 0), 20));
    expect(miss).toBeNull();
  });

  it('is null with no world loaded', () => {
    const session = makeSession();
    expect(session.pickEntityAlongRay(new Ray(new Vector3(0, 1, 0), new Vector3(0, 0, 1), 20))).toBeNull();
  });
});
