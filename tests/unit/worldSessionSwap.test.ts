// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tests: the LOAD-THEN-SWAP failure
// semantics. A navigation whose fetch/parse FAILS must leave the player in the
// CURRENT world (the outgoing world is torn down only after the target's
// fetch+parse SUCCEEDS). A teardown at the top of the load would drop a failed
// load to the blank no-world scene — this guards against that.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createFirstPersonController } from '../../src/controller/firstPersonController';
import { EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import {
  createWorldSession,
  type ActiveView,
  type WorldLifecycleEvent,
} from '../../src/scene/worldSession';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

function world(title: string, floorTag: string): string {
  return `<veml>
    <metadata><title>${title}</title></metadata>
    <environment>
      <entity xsi:type="planemesh" tag="${floorTag}">
        <transform xsi:type="scaletransform">
          <position x="0" y="0" z="0"></position>
          <rotation x="0" y="0" z="0" w="1"></rotation>
          <scale x="20" y="1" z="20"></scale>
        </transform>
        <color>#3a5f3aff</color>
      </entity>
    </environment>
  </veml>`;
}
const WORLD_A = world('World A', 'floor-a');
const WORLD_B = world('World B', 'floor-b');

function makeInput(): LocomotionInputSource {
  return { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
}
function makeNoWorld(scene: Scene): ActiveView {
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), scene);
  const controller = createFirstPersonController(scene, camera, makeInput(), Vector3.Zero(), () => []);
  return { scene, camera, controller };
}

// Route fetch by URL: A/B are valid worlds; /bad.veml is a 404 (unreachable).
function routeFetch(): void {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/a.veml')) return new Response(WORLD_A, { status: 200 });
    if (url.includes('/b.veml')) return new Response(WORLD_B, { status: 200 });
    return new Response('not found', { status: 404 });
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('worldSession load-then-swap (Story 4.4 AC3 / F.14)', () => {
  it('a failed navigation leaves the CURRENT world intact (no unload, error reported)', async () => {
    routeFetch();
    const engine = new NullEngine();
    const events: WorldLifecycleEvent[] = [];
    const session = createWorldSession({
      engine,
      input: makeInput(),
      noWorld: makeNoWorld(new Scene(engine)),
      onLifecycle: (e) => events.push(e),
    });

    // Enter world A.
    expect((await session.loadWorld('/a.veml')).ok).toBe(true);
    const activeA = session.active();
    const countA = session.state().registryCount;
    expect(session.state().loaded).toBe(true);
    expect(countA).toBeGreaterThan(0);

    events.length = 0;
    // Navigate to an UNREACHABLE URL.
    const bad = await session.loadWorld('/bad.veml');
    expect(bad.ok).toBe(false);

    // Still in world A — same scene, same registry, still loaded.
    expect(session.active()).toBe(activeA);
    expect(session.state().loaded).toBe(true);
    expect(session.state().url).toContain('/a.veml');
    expect(session.state().registryCount).toBe(countA);
    // The failure was reported; the world was NOT unloaded.
    expect(events.map((e) => e.kind)).toContain('load-failed');
    expect(events.map((e) => e.kind)).not.toContain('unloaded');

    session.dispose();
    engine.dispose();
  });

  it('a successful navigation swaps A → B (old world replaced, no leak)', async () => {
    routeFetch();
    const engine = new NullEngine();
    const session = createWorldSession({
      engine,
      input: makeInput(),
      noWorld: makeNoWorld(new Scene(engine)),
    });

    await session.loadWorld('/a.veml');
    const sceneA = session.active().scene;
    expect(session.state().entities.some((e) => e.tag === 'floor-a')).toBe(true);

    await session.loadWorld('/b.veml');
    expect(session.state().loaded).toBe(true);
    expect(session.state().url).toContain('/b.veml');
    expect(session.state().entities.some((e) => e.tag === 'floor-b')).toBe(true);
    expect(session.state().entities.some((e) => e.tag === 'floor-a')).toBe(false);
    expect(sceneA.isDisposed).toBe(true); // the outgoing world's scene was torn down

    session.dispose();
    engine.dispose();
  });
});
