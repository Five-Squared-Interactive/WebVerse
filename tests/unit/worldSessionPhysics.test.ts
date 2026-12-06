// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * Physics through the session: a world with no physical entity never loads
 * the engine and reports none; the report is part of the session state; the
 * rig is disposed with the world.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView, type WorldSession } from '../../src/scene/worldSession';
import type { PhysicsChunkLoader } from '../../src/scene/physics/physics';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

const URL_ = 'https://worlds.example/room/index.veml';
const WORLD = `<?xml version="1.0"?><veml><environment>
  <entity xsi:type="planemesh" tag="floor">
    <transform xsi:type="scaletransform"><position x="0" y="0" z="0"></position><rotation x="0" y="0" z="0" w="1"></rotation><scale x="40" y="1" z="40"></scale></transform>
  </entity>
  <entity xsi:type="cubemesh" tag="crate">
    <transform xsi:type="scaletransform"><position x="0" y="1" z="5"></position><rotation x="0" y="0" z="0" w="1"></rotation><scale x="1" y="1" z="1"></scale></transform>
  </entity>
</environment></veml>`;

function makeInput(): LocomotionInputSource {
  return { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
}

function makeSession(physicsChunkLoader: PhysicsChunkLoader): { session: WorldSession; engine: NullEngine } {
  const engine = new NullEngine();
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
  const noWorld: ActiveView = { scene: noScene, camera, controller };
  const session = createWorldSession({
    engine,
    input: makeInput(),
    noWorld,
    physicsChunkLoader,
    sandboxLoader: async () => {
      throw new Error('no sandbox in this test');
    },
  });
  return { session, engine };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('physics through the session', () => {
  it('a world with no physical entity never loads the physics chunk and reports no engine', async () => {
    vi.stubGlobal('fetch', (async () => new Response(WORLD, { status: 200 })) as unknown as typeof fetch);
    const loader = vi.fn<PhysicsChunkLoader>(async () => {
      throw new Error('must not be called');
    });
    const { session, engine } = makeSession(loader);
    await session.loadWorld(URL_);
    const controller = session.active().controller;
    for (let i = 0; i < 30; i += 1) {
      controller.tick(1 / 60);
      session.updatePhysics(1000 / 60);
    }
    expect(loader).not.toHaveBeenCalled();
    expect(session.state().physics).toEqual({ engine: 'none', dynamic: 0, static: 0, animated: 0 });
    await session.unloadWorld();
    expect(session.state().physics).toEqual({ engine: 'none', dynamic: 0, static: 0, animated: 0 });
    session.dispose();
    engine.dispose();
  });
});
