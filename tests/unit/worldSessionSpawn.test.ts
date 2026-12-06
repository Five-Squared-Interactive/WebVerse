// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tests: the spawn WIRING. resolveSpawn's result must reach the
// controller (feet + initialYawRad) and the session state block. The chain math
// itself is covered by spawnResolve/spawnAutoFrame; here we prove the seam:
// loadWorld a spawn fixture -> state().spawn reflects it and the live camera is
// at spawn feet + eye height with the spawn yaw; unload clears the block. The
// top-level VEML fetch is stubbed (global fetch); a pure-primitive fixture
// fetches nothing else.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createFirstPersonController } from '../../src/controller/firstPersonController';
import { EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView } from '../../src/scene/worldSession';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

const HALF_PI = Math.PI / 2;

// A 3.1 spawn world: floor spanning the spawn column + a spawn at (2,0,-5) with
// a 90-degree yaw. Pure primitives -> no asset fetch.
const SPAWN_WORLD = `<veml xmlns="http://www.fivesqd.com/schemas/veml/3.1">
  <metadata><title>Spawn Wiring</title></metadata>
  <environment>
    <spawn>
      <position x="2" y="0" z="-5"></position>
      <rotation x="0" y="0.7071068" z="0" w="0.7071068"></rotation>
    </spawn>
    <entity xsi:type="planemesh" tag="floor">
      <transform xsi:type="scaletransform">
        <position x="0" y="0" z="0"></position>
        <rotation x="0" y="0" z="0" w="1"></rotation>
        <scale x="20" y="1" z="20"></scale>
      </transform>
      <color>#3a5f3aff</color>
    </entity>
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

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('worldSession spawn wiring (Story 2.7)', () => {
  it('resolves a 3.1 spawn into the controller pose and the state block', async () => {
    vi.stubGlobal('fetch', async () => new Response(SPAWN_WORLD, { status: 200 }));
    const engine = new NullEngine();
    const noScene = new Scene(engine);
    const session = createWorldSession({
      engine,
      input: makeInput(),
      noWorld: makeNoWorld(noScene),
    });

    const result = await session.loadWorld('/spawn.veml');
    expect(result.ok).toBe(true);

    const st = session.state();
    expect(st.spawn.source).toBe('spawn');
    expect(st.spawn.feet.x).toBeCloseTo(2, 5);
    expect(st.spawn.feet.z).toBeCloseTo(-5, 5);
    expect(st.spawn.yawRad).toBeCloseTo(HALF_PI, 4);

    // The live controller/camera reflect the resolved pose: camera at feet +
    // eye height (x/z exact; y may settle onto the floor via grounding), yaw
    // equal to the spawn heading.
    const { camera, controller } = session.active();
    expect(camera.position.x).toBeCloseTo(2, 4);
    expect(camera.position.z).toBeCloseTo(-5, 4);
    expect(controller.yaw).toBeCloseTo(HALF_PI, 4);

    session.dispose();
    engine.dispose();
  });

  it('clears the spawn block on unload', async () => {
    vi.stubGlobal('fetch', async () => new Response(SPAWN_WORLD, { status: 200 }));
    const engine = new NullEngine();
    const noScene = new Scene(engine);
    const session = createWorldSession({
      engine,
      input: makeInput(),
      noWorld: makeNoWorld(noScene),
    });

    await session.loadWorld('/spawn.veml');
    expect(session.state().spawn.source).toBe('spawn');

    session.unloadWorld();
    const st = session.state();
    expect(st.loaded).toBe(false);
    expect(st.spawn.source).toBe('origin');
    expect(st.spawn.contentCenter).toBeNull();

    session.dispose();
    engine.dispose();
  });
});
