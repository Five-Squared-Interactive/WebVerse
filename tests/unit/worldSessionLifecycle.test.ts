// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tests: worldSession lifecycle events (the feedback-surface
// / embedder seam). Proves emission ORDER and the generation guard: only the
// winning load reaches world-entered; a parse/fetch failure emits load-failed
// with the report's errors (incl. the additive fetch `phase`); a throwing
// listener never breaks the load (observability, not control flow).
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

const WORLD = `<veml xmlns="http://www.fivesqd.com/schemas/veml/3.1">
  <metadata><title>Lifecycle World</title></metadata>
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
  const controller = createFirstPersonController(scene, camera, makeInput(), Vector3.Zero(), () => []);
  return { scene, camera, controller };
}

function makeSession(events: WorldLifecycleEvent[], listener?: (e: WorldLifecycleEvent) => void) {
  const engine = new NullEngine();
  const noScene = new Scene(engine);
  const session = createWorldSession({
    engine,
    input: makeInput(),
    noWorld: makeNoWorld(noScene),
    onLifecycle: (e) => {
      events.push(e);
      listener?.(e);
    },
  });
  return { engine, session };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('worldSession lifecycle events (Story 4.1)', () => {
  it('happy path: load-started → document-parsed → world-entered, then unloaded', async () => {
    vi.stubGlobal('fetch', async () => new Response(WORLD, { status: 200 }));
    const events: WorldLifecycleEvent[] = [];
    const { engine, session } = makeSession(events);

    const result = await session.loadWorld('/lifecycle.veml');
    expect(result.ok).toBe(true);
    expect(events.map((e) => e.kind)).toEqual([
      'load-started',
      'document-parsed',
      'world-entered',
    ]);
    const parsed = events[1] as Extract<WorldLifecycleEvent, { kind: 'document-parsed' }>;
    expect(parsed.title).toBe('Lifecycle World');
    expect(parsed.url).toBe('/lifecycle.veml');
    const entered = events[2] as Extract<WorldLifecycleEvent, { kind: 'world-entered' }>;
    expect(entered.title).toBe('Lifecycle World');

    session.unloadWorld();
    expect(events.map((e) => e.kind)).toEqual([
      'load-started',
      'document-parsed',
      'world-entered',
      'unloaded',
    ]);
    // A second unload with nothing active emits nothing further.
    session.unloadWorld();
    expect(events).toHaveLength(4);

    session.dispose();
    engine.dispose();
  });

  it('fetch failure: load-started → load-failed carrying the report errors (phase=http), no scene change', async () => {
    vi.stubGlobal(
      'fetch',
      async () => new Response('missing', { status: 404, statusText: 'Not Found' }),
    );
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const events: WorldLifecycleEvent[] = [];
    const { engine, session } = makeSession(events);

    const result = await session.loadWorld('/gone.veml');
    expect(result.ok).toBe(false);
    expect(events.map((e) => e.kind)).toEqual(['load-started', 'load-failed']);
    const failed = events[1] as Extract<WorldLifecycleEvent, { kind: 'load-failed' }>;
    expect(failed.errors).toHaveLength(1);
    expect(failed.errors[0]?.kind).toBe('fetch');
    expect((failed.errors[0] as { phase?: string }).phase).toBe('http');
    expect(session.state().loaded).toBe(false);
    // Full detail went to the console (error level always prints).
    expect(errorSpy).toHaveBeenCalled();

    session.dispose();
    engine.dispose();
  });

  it('network rejection carries phase=network (the CORS-hint signal)', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const events: WorldLifecycleEvent[] = [];
    const { engine, session } = makeSession(events);

    const result = await session.loadWorld('http://other-origin.example/world.veml');
    expect(result.ok).toBe(false);
    const failed = events[1] as Extract<WorldLifecycleEvent, { kind: 'load-failed' }>;
    expect((failed.errors[0] as { phase?: string }).phase).toBe('network');

    session.dispose();
    engine.dispose();
  });

  it('superseded load (unload while fetch in flight) never emits world-entered', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let signalFetchStarted!: () => void;
    const fetchStarted = new Promise<void>((r) => (signalFetchStarted = r));
    vi.stubGlobal('fetch', async () => {
      signalFetchStarted();
      await gate;
      return new Response(WORLD, { status: 200 });
    });
    const events: WorldLifecycleEvent[] = [];
    const { engine, session } = makeSession(events);

    const pending = session.loadWorld('/slow.veml');
    // Wait until the load is genuinely awaiting the fetch, THEN unload: the
    // generation guard trips and the loser discards silently — but the
    // CANCELLING unload itself emits `unloaded` (the surface must never
    // keep a loading overlay for an abandoned load).
    await fetchStarted;
    session.unloadWorld();
    expect(events.map((e) => e.kind)).toEqual(['load-started', 'unloaded']);
    release();
    const result = await pending;
    expect(result.ok).toBe(true); // the PARSE succeeded — the session just discarded it
    // The loser emitted NOTHING after the cancel — no world-entered, no
    // load-failed, no second unloaded.
    expect(events.map((e) => e.kind)).toEqual(['load-started', 'unloaded']);
    expect(session.state().loaded).toBe(false);
    // A repeated unload with nothing in flight and nothing loaded is silent.
    session.unloadWorld();
    expect(events).toHaveLength(2);

    session.dispose();
    engine.dispose();
  });

  it('load-during-load: back-to-back loadWorld calls serialize; each load runs its full lifecycle in order', async () => {
    vi.stubGlobal('fetch', async () => new Response(WORLD, { status: 200 }));
    const events: WorldLifecycleEvent[] = [];
    const { engine, session } = makeSession(events);

    // Fire the second load while the first promise is still pending — the
    // session's op queue serializes them (the surface always tracks exactly
    // one load; the WINNER is simply the last one).
    const first = session.loadWorld('/first.veml');
    const second = session.loadWorld('/second.veml');
    await Promise.all([first, second]);

    // LOAD-THEN-SWAP: the second load tears the first world down only
    // AFTER its own fetch+parse succeeds, and that swap does NOT emit `unloaded`
    // (that event means "now in the no-world state" — an explicit unload/Back/
    // cancel; the feedback surface hides a live loading overlay on it). A swap
    // goes straight A→B, so the incoming `world-entered` is the only signal.
    expect(events.map((e) => e.kind)).toEqual([
      'load-started', // first
      'document-parsed',
      'world-entered',
      'load-started', // second (no `unloaded` between successful loads)
      'document-parsed',
      'world-entered',
    ]);
    const urls = events.map((e) => ('url' in e ? e.url : null));
    expect(urls[0]).toBe('/first.veml');
    expect(urls[3]).toBe('/second.veml');
    expect(urls[5]).toBe('/second.veml'); // the winner entered last
    expect(session.state().loaded).toBe(true);
    expect(session.state().url).toContain('second.veml');

    session.dispose();
    engine.dispose();
  });

  it('a throwing lifecycle listener never breaks the load (world still enters)', async () => {
    vi.stubGlobal('fetch', async () => new Response(WORLD, { status: 200 }));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const events: WorldLifecycleEvent[] = [];
    const { engine, session } = makeSession(events, () => {
      throw new Error('listener boom');
    });

    const result = await session.loadWorld('/lifecycle.veml');
    expect(result.ok).toBe(true);
    expect(session.state().loaded).toBe(true);
    // All three events were still attempted (the throw is swallowed per event).
    expect(events.map((e) => e.kind)).toEqual([
      'load-started',
      'document-parsed',
      'world-entered',
    ]);
    expect(
      warnSpy.mock.calls.some((c) => String(c[0]).includes('lifecycle listener threw')),
    ).toBe(true);

    session.dispose();
    engine.dispose();
  });
});
