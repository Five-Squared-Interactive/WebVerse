// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// A bare model URL whose model cannot be fetched is a FAILED load,
// not an empty world that reports `loaded: true`.
//
// For an AUTHORED world, one asset failing registers an errored entity and
// the rest of the world still loads. In the synthesized model world the
// model IS the world — there is nothing else — so the same rule would give a
// black screen, `loaded: true` and zero content: a failed load and an empty
// world would be the same state, and nothing downstream could tell them apart.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView, type WorldLifecycleEvent } from '../../src/scene/worldSession';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import { readFixture } from '../helpers/fixtures';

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

function makeSession(events: WorldLifecycleEvent[]) {
  const engine = new NullEngine();
  const noScene = new Scene(engine);
  const session = createWorldSession({
    engine,
    input: makeInput(),
    noWorld: makeNoWorld(noScene),
    onLifecycle: (e) => events.push(e),
  });
  return { engine, noScene, session };
}

/** A fetch where every `.glb` 404s and `file:` is refused the way Chrome refuses it. */
function fetchWithMissingModels(vemlByPath: Record<string, string> = {}): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith('file:')) {
      throw new TypeError(`Fetch API cannot load ${url}. URL scheme "file" is not supported.`);
    }
    for (const [path, body] of Object.entries(vemlByPath)) {
      if (url.endsWith(path)) return new Response(body, { status: 200, headers: { 'content-type': 'application/xml' } });
    }
    return new Response('nope', { status: 404, statusText: 'Not Found' });
  }) as typeof fetch;
}

afterEach(() => vi.unstubAllGlobals());

describe('a bare model URL that cannot be fetched is a failed load (#165)', () => {
  it('404: loadWorld reports NOT ok, the session stays on noWorld, and load-failed names the URL', async () => {
    vi.stubGlobal('fetch', fetchWithMissingModels());
    const events: WorldLifecycleEvent[] = [];
    const { engine, noScene, session } = makeSession(events);

    const result = await session.loadWorld('/models/missing.glb');
    expect(result.ok, 'a world whose only model 404d reported ok').toBe(false);
    expect(session.state().loaded, 'loaded: true with nothing loaded').toBe(false);
    expect(session.active().scene, 'a partial world was entered').toBe(noScene);

    const failed = events.find((e) => e.kind === 'load-failed');
    expect(failed, 'no load-failed was emitted — the feedback surface never hears about it').toBeDefined();
    if (failed?.kind === 'load-failed') {
      expect(failed.url).toBe('/models/missing.glb');
      const err = failed.errors[0]!;
      expect(err.kind).toBe('fetch');
      expect(err).toMatchObject({ phase: 'http' });
      expect((err as { url?: string }).url).toContain('missing.glb');
      expect(err.message).toMatch(/404/);
    }
    // ...and the world never "entered".
    expect(events.some((e) => e.kind === 'world-entered')).toBe(false);

    // Observability: a failed load is distinguishable from an empty world.
    expect(session.state().lastFailure).toMatchObject({ url: '/models/missing.glb', kind: 'fetch' });

    session.dispose();
    engine.dispose();
  });

  it('file:// — the fetch is refused before a response exists: phase network, URL kept for the copy', async () => {
    vi.stubGlobal('fetch', fetchWithMissingModels());
    const events: WorldLifecycleEvent[] = [];
    const { engine, session } = makeSession(events);

    const result = await session.loadWorld('file:///C:/Users/me/model.glb');
    expect(result.ok).toBe(false);
    const failed = events.find((e) => e.kind === 'load-failed');
    expect(failed).toBeDefined();
    if (failed?.kind === 'load-failed') {
      expect(failed.errors[0]).toMatchObject({ kind: 'fetch', phase: 'network' });
      expect((failed.errors[0] as { url?: string }).url).toMatch(/^file:/);
    }
    session.dispose();
    engine.dispose();
  });

  it('a later good load clears the failure (the state is per load, not sticky)', async () => {
    vi.stubGlobal('fetch', fetchWithMissingModels({ 'entity-scene.veml': readFixture('entity-scene.veml') }));
    const events: WorldLifecycleEvent[] = [];
    const { engine, session } = makeSession(events);
    await session.loadWorld('/models/missing.glb');
    expect(session.state().lastFailure).not.toBeNull();
    const ok = await session.loadWorld('/entity-scene.veml');
    expect(ok.ok).toBe(true);
    expect(session.state().lastFailure).toBeNull();
    session.dispose();
    engine.dispose();
  });

  it('PIN (Story 2.3 AC3): an AUTHORED world with a missing asset still loads, with the entity errored', async () => {
    // The model world is the special case; this must not regress the rule
    // it is an exception to.
    vi.stubGlobal('fetch', fetchWithMissingModels({ 'entity-scene.veml': readFixture('entity-scene.veml') }));
    const events: WorldLifecycleEvent[] = [];
    const { engine, session } = makeSession(events);

    const result = await session.loadWorld('/entity-scene.veml');
    expect(result.ok).toBe(true);
    expect(session.state().loaded).toBe(true);
    expect(session.state().entities.some((e) => e.status === 'errored')).toBe(true);
    expect(events.some((e) => e.kind === 'world-entered')).toBe(true);
    expect(events.some((e) => e.kind === 'load-failed')).toBe(false);
    expect(session.state().lastFailure).toBeNull();

    session.dispose();
    engine.dispose();
  });
});
