// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tests: the worldSession buildWorld
// THROW path. Per-asset failures are contained INSIDE buildWorld,
// so the doLoad catch only fires for genuinely unexpected throws — there is
// no injectable seam that reaches it, hence buildWorld is module-mocked here
// (this file only; the real implementation is used by every other suite).
//
// Proves: (1) an unexpected build throw emits a synthesized
// `load-failed {kind:'fatal'}` for the CURRENT generation and rethrows;
// (2) a load superseded by an unload BEFORE its build throws stays SILENT
// (the generation-guard contract — no stale error card over the winner).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import {
  createFirstPersonController,
  EYE_HEIGHT_M,
} from '../../src/controller/firstPersonController';
import {
  createWorldSession,
  type ActiveView,
  type WorldLifecycleEvent,
} from '../../src/scene/worldSession';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

// Test-controlled buildWorld behavior; null → delegate to the real module.
const mockState = vi.hoisted(() => ({
  behavior: null as (() => Promise<void>) | null,
}));

vi.mock('../../src/scene/buildWorld', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/scene/buildWorld')>();
  return {
    ...real,
    buildWorld: (...args: Parameters<typeof real.buildWorld>) =>
      mockState.behavior ? mockState.behavior() : real.buildWorld(...args),
  };
});

const WORLD = `<veml xmlns="http://www.fivesqd.com/schemas/veml/3.1">
  <metadata><title>Build Throw World</title></metadata>
  <environment>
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
  const controller = createFirstPersonController(
    scene,
    camera,
    makeInput(),
    Vector3.Zero(),
    () => [],
  );
  return { scene, camera, controller };
}

function makeSession(events: WorldLifecycleEvent[]) {
  const engine = new NullEngine();
  const noScene = new Scene(engine);
  const session = createWorldSession({
    engine,
    input: makeInput(),
    noWorld: makeNoWorld(noScene),
    onLifecycle: (e) => events.push(e),
  });
  return { engine, session };
}

afterEach(() => {
  mockState.behavior = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('worldSession buildWorld throw path (Story 4.1 review)', () => {
  it('an unexpected build throw emits load-failed {kind: fatal} and rethrows', async () => {
    vi.stubGlobal('fetch', async () => new Response(WORLD, { status: 200 }));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockState.behavior = () => Promise.reject(new Error('build exploded'));
    const events: WorldLifecycleEvent[] = [];
    const { engine, session } = makeSession(events);

    await expect(session.loadWorld('/boom.veml')).rejects.toThrow('build exploded');
    expect(events.map((e) => e.kind)).toEqual([
      'load-started',
      'document-parsed',
      'load-failed',
    ]);
    const failed = events[2] as Extract<WorldLifecycleEvent, { kind: 'load-failed' }>;
    expect(failed.errors).toEqual([{ kind: 'fatal', message: 'build exploded' }]);
    expect(session.state().loaded).toBe(false);
    expect(errorSpy).toHaveBeenCalled(); // full detail to the console

    session.dispose();
    engine.dispose();
  });

  it('a build throw on a SUPERSEDED load stays silent — no stale error card over the winner', async () => {
    vi.stubGlobal('fetch', async () => new Response(WORLD, { status: 200 }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let releaseBuild!: () => void;
    const buildGate = new Promise<void>((r) => (releaseBuild = r));
    let signalBuildStarted!: () => void;
    const buildStarted = new Promise<void>((r) => (signalBuildStarted = r));
    mockState.behavior = async () => {
      signalBuildStarted();
      await buildGate;
      throw new Error('late build explosion');
    };
    const events: WorldLifecycleEvent[] = [];
    const { engine, session } = makeSession(events);

    const pending = session.loadWorld('/late-boom.veml');
    await buildStarted;
    // The unload supersedes the in-flight load (and emits `unloaded`); the
    // loser's subsequent throw must emit NOTHING (generation guard).
    session.unloadWorld();
    releaseBuild();
    await expect(pending).rejects.toThrow('late build explosion');
    expect(events.map((e) => e.kind)).toEqual([
      'load-started',
      'document-parsed',
      'unloaded',
      // no load-failed: the superseded loser is silent
    ]);
    expect(session.state().loaded).toBe(false);

    session.dispose();
    engine.dispose();
  });
});
