// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * Water through the session: a 4.0 world with a `water:body` draws a surface
 * that is not walkable and makes the visitor over it swim; a 3.1 world's
 * `water` and `waterblocker` entities map onto the same code through the
 * profile's migration; a world without water never loads the chunk and
 * reports no water at all.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView, type WorldSession } from '../../src/scene/worldSession';
import type { WaterChunkModule } from '../../src/scene/water/water';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

const URL_ = 'https://worlds.example/lake/index.veml';

const WORLD_40 = `<?xml version="1.0"?>
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0"
      xmlns:water="http://www.fivesqd.com/schemas/veml/4.0/profiles/water" version="4.0">
  <metadata><title>Lakeside</title><profile>water</profile></metadata>
  <environment>
    <background color="#87ceebff"/>
    <entry-point id="default"><position x="0" y="1" z="-20"/></entry-point>
    <primitive tag="bed" shape="cube" color="#6b7a4aff">
      <transform><position x="0" y="-3.5" z="-20"/><scale x="200" y="1" z="120"/></transform>
    </primitive>
    <water:body color="#2a6f97ff" deep-color="#0b2a3aff" clarity="6" waves="0.2">
      <transform><position x="0" y="0" z="-20"/><scale x="200" y="4" z="120"/></transform>
    </water:body>
    <water:blocker>
      <transform><position x="40" y="0" z="-20"/><scale x="8" y="4" z="6"/></transform>
    </water:blocker>
  </environment>
</veml>`;

const WORLD_31 = `<?xml version="1.0"?><veml><environment>
  <entity xsi:type="cubemesh" tag="bed">
    <transform xsi:type="scaletransform"><position x="0" y="-3.5" z="0"></position><rotation x="0" y="0" z="0" w="1"></rotation><scale x="200" y="1" z="200"></scale></transform>
  </entity>
  <entity xsi:type="water" tag="lake">
    <transform xsi:type="scaletransform"><position x="0" y="0" z="0"></position><rotation x="0" y="0" z="0" w="1"></rotation><scale x="200" y="4" z="200"></scale></transform>
    <shallow-color>#2a6f97ff</shallow-color>
    <deep-color>#0b2a3aff</deep-color>
    <deep-end>6</deep-end>
    <wave-amplitude>0.2</wave-amplitude>
  </entity>
  <entity xsi:type="waterblocker" tag="boathouse-hull">
    <transform xsi:type="scaletransform"><position x="40" y="0" z="0"></position><rotation x="0" y="0" z="0" w="1"></rotation><scale x="8" y="4" z="6"></scale></transform>
  </entity>
</environment></veml>`;

const DRY_WORLD = `<?xml version="1.0"?><veml><environment>
  <entity xsi:type="planemesh" tag="floor">
    <transform xsi:type="scaletransform"><position x="0" y="0" z="0"></position><rotation x="0" y="0" z="0" w="1"></rotation><scale x="40" y="1" z="40"></scale></transform>
  </entity>
</environment></veml>`;

function makeInput(): LocomotionInputSource {
  return { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
}

function fakeWaterChunk(): { loader: () => Promise<WaterChunkModule>; calls: () => number } {
  let calls = 0;
  return {
    calls: () => calls,
    loader: async () => ({
      createWaterMaterial(_spec, scene) {
        calls += 1;
        const material = new StandardMaterial('fake-water', scene);
        return { material, setTime() {}, isReady: () => true, dispose: () => material.dispose() };
      },
    }),
  };
}

function makeSession(waterChunkLoader: () => Promise<WaterChunkModule>): { session: WorldSession; engine: NullEngine } {
  const engine = new NullEngine();
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
  const noWorld: ActiveView = { scene: noScene, camera, controller };
  const session = createWorldSession({
    engine,
    input: makeInput(),
    noWorld,
    waterChunkLoader,
    sandboxLoader: async () => {
      throw new Error('no sandbox in this test');
    },
  });
  return { session, engine };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('water through the session', () => {
  it('a 4.0 body draws one surface that is not walkable, and the visitor spawned over it swims instead of standing on the bed', async () => {
    vi.stubGlobal('fetch', (async () => new Response(WORLD_40, { status: 200 })) as unknown as typeof fetch);
    const chunk = fakeWaterChunk();
    const { session, engine } = makeSession(chunk.loader);
    await session.loadWorld(URL_);
    const state = session.state();
    expect(state.water).toMatchObject({ bodies: 1, blockers: 1, surfaces: 1 });
    const surfaces = session.active().scene.meshes.filter((m) => m.name.startsWith('water:'));
    expect(surfaces).toHaveLength(1);
    expect(session.walkableMeshes()).not.toContain(surfaces[0]);
    expect(chunk.calls()).toBe(1);

    const controller = session.active().controller;
    for (let i = 0; i < 180; i += 1) controller.tick(1 / 60);
    expect(session.state().water.swimming).toBe(true);
    const feet = controller.feetPosition();
    expect(feet.y).toBeLessThan(0); // under the surface
    expect(feet.y).toBeGreaterThan(-2.5); // not standing on the bed at -3
    session.dispose();
    engine.dispose();
  });

  it('a 3.1 water entity and its blocker map onto the same water through the profile migration, and are no longer a capability gap', async () => {
    vi.stubGlobal('fetch', (async () => new Response(WORLD_31, { status: 200 })) as unknown as typeof fetch);
    const chunk = fakeWaterChunk();
    const { session, engine } = makeSession(chunk.loader);
    await session.loadWorld(URL_);
    const state = session.state();
    expect(state.water).toMatchObject({ bodies: 1, blockers: 1, surfaces: 1 });
    expect(state.capabilities.gaps.map((g) => g.feature)).not.toContain('water');
    expect(state.capabilities.gaps.map((g) => g.feature)).not.toContain('waterblocker');
    // The body took the 3.x values through the profile's mapping: deep-end → clarity, amplitude → waves.
    const surfaces = session.active().scene.meshes.filter((m) => m.name.startsWith('water:'));
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]!.position.y).toBeCloseTo(0, 5);
    session.dispose();
    engine.dispose();
  });

  it('a world without water never loads the chunk and reports no water', async () => {
    vi.stubGlobal('fetch', (async () => new Response(DRY_WORLD, { status: 200 })) as unknown as typeof fetch);
    const loader = vi.fn(fakeWaterChunk().loader);
    const { session, engine } = makeSession(loader);
    await session.loadWorld(URL_);
    expect(loader).not.toHaveBeenCalled();
    expect(session.state().water).toMatchObject({ bodies: 0, blockers: 0, surfaces: 0, swimming: false });
    session.dispose();
    engine.dispose();
  });

  it('unloading the world disposes its surfaces', async () => {
    vi.stubGlobal('fetch', (async () => new Response(WORLD_40, { status: 200 })) as unknown as typeof fetch);
    const { session, engine } = makeSession(fakeWaterChunk().loader);
    await session.loadWorld(URL_);
    const scene = session.active().scene;
    expect(scene.meshes.some((m) => m.name.startsWith('water:'))).toBe(true);
    await session.unloadWorld();
    expect(session.state().water).toMatchObject({ bodies: 0, surfaces: 0 });
    expect(scene.isDisposed || !scene.meshes.some((m) => m.name.startsWith('water:'))).toBe(true);
    session.dispose();
    engine.dispose();
  });
});
