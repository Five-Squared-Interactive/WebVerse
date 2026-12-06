// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tests: worldSession ↔ sandbox integration. Uses an INJECTED
// fake SandboxModule (never the real QuickJS chunk) to prove the seam without
// WASM: a scriptless world NEVER loads the chunk (both directions); a
// scripted world loads it ONCE, runs its <script> sources in DECLARATION ORDER,
// publishes the scriptReport, and DISPOSES the sandbox on unload AND on swap
// (the churn-plateau guard). Test doubles are plain objects
// (spreading a class instance drops its prototype methods). Real Babylon nodes
// run under NullEngine.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import {
  createFirstPersonController,
  EYE_HEIGHT_M,
} from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView } from '../../src/scene/worldSession';
import { shellMessageForLifecycle } from '../../src/messages/messageStream';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import type { Sandbox, SandboxModule, SandboxOptions } from '../../src/sandbox/sandboxTypes';

const SCRIPTLESS_WORLD = `<veml xmlns="http://www.fivesqd.com/schemas/veml/3.1">
  <metadata><title>Scriptless</title></metadata>
  <environment>
    <entity xsi:type="planemesh" tag="floor">
      <transform xsi:type="scaletransform"><scale x="20" y="1" z="20"></scale></transform>
      <color>#3a5f3aff</color>
    </entity>
  </environment>
</veml>`;

const SCRIPTED_WORLD = `<veml xmlns="http://www.fivesqd.com/schemas/veml/3.1">
  <metadata>
    <title>Scripted</title>
    <script>script-a.js</script>
    <script>script-b.js</script>
  </metadata>
  <environment>
    <entity xsi:type="planemesh" tag="floor">
      <transform xsi:type="scaletransform"><scale x="20" y="1" z="20"></scale></transform>
      <color>#3a5f3aff</color>
    </entity>
  </environment>
</veml>`;

// A scripted world declaring an <inputevent> + an entity carrying
// an on-load-event and a button carrying on-click-event.
const INPUT_WORLD = `<veml xmlns="http://www.fivesqd.com/schemas/veml/3.1">
  <metadata>
    <title>Input</title>
    <script>script-a.js</script>
    <inputevent input="key" event="OnKeyPress(?)" />
    <inputevent input="endkey" event="OnKeyUp(?)" />
  </metadata>
  <environment>
    <entity xsi:type="cubemesh" tag="greeter" id="cube-1" on-load-event="OnCubeLoad">
      <transform xsi:type="scaletransform"><position x="0" y="1" z="0"></position><scale x="1" y="1" z="1"></scale></transform>
      <color>#ff0000ff</color>
    </entity>
    <entity xsi:type="button" tag="go" id="btn-1" on-click-event="OnButton">
      <transform xsi:type="canvastransform"><position-percent x="0.5" y="0.5"></position-percent><size-percent x="0.2" y="0.1"></size-percent></transform>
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

/** A fake sandbox recording runScript labels, log passthrough, tick + dispose counts. */
function makeFakeSandboxModule() {
  const state = {
    createCalls: 0,
    ranLabels: [] as string[],
    dispatched: [] as string[],
    disposeCount: 0,
    tickCount: 0,
    lastOptions: undefined as SandboxOptions | undefined,
  };
  const module: SandboxModule = {
    createSandbox: async (options?: SandboxOptions): Promise<Sandbox> => {
      state.createCalls += 1;
      state.lastOptions = options;
      const sandbox: Sandbox = {
        runScript: (_source, label) => {
          state.ranLabels.push(label);
          // Exercise the World-API log sink so the report's testLog
          // is populated (worldSession wires `logSink`).
          options?.logSink?.('default', `ran:${label}`);
          return null;
        },
        evaluate: () => ({ ok: true, value: null }),
        dispatch: (expr, _label) => {
          state.dispatched.push(expr);
          return null;
        },
        expose: () => {},
        deferResume: () => {},
        tick: () => {
          state.tickCount += 1;
        },
        dispose: () => {
          state.disposeCount += 1;
        },
      };
      return sandbox;
    },
  };
  let loaderCalls = 0;
  const loader = async (): Promise<SandboxModule> => {
    loaderCalls += 1;
    return module;
  };
  return { state, loader, loaderCalls: () => loaderCalls };
}

function makeLoggingSandboxModule() {
  const module: SandboxModule = {
    createSandbox: async (options?: SandboxOptions): Promise<Sandbox> => ({
      runScript: (_source, _label) => {
        // A world that talks at all three levels. Only the DEFAULT one
        // is for a person in the room.
        options?.logSink?.('default', 'hello from the world');
        options?.logSink?.('warning', 'a developer warning');
        options?.logSink?.('error', 'a developer error');
        return null;
      },
      evaluate: () => ({ ok: true, value: null }),
      dispatch: () => null,
      expose: () => {},
      deferResume: () => {},
      tick: () => {},
      dispose: () => {},
    }),
  };
  return async (): Promise<SandboxModule> => module;
}

function fetchStub(worldBody: string): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('.js')) return new Response(`/* ${url} */ 1;`, { status: 200 });
    return new Response(worldBody, { status: 200 });
  }) as unknown as typeof fetch;
}

function makeSession(
  worldBody: string,
  sandboxLoader: () => Promise<SandboxModule>,
  capture?: { messages: Array<[string, string, Record<string, string>]> },
) {
  // The WORLD-document fetch uses the GLOBAL fetch (loadWorld.ts); scripts fall
  // back to it too (worldSession passes no fetchImpl here). Stub it to serve the
  // world body + any .js script source same-origin (mirrors the e2e's staged
  // dist/fixtures/).
  vi.stubGlobal('fetch', fetchStub(worldBody));
  const engine = new NullEngine();
  const noScene = new Scene(engine);
  const session = createWorldSession({
    engine,
    input: makeInput(),
    noWorld: makeNoWorld(noScene),
    sandboxLoader,
    // Capture what would reach the Messages stream, to test the two
    // wirings the panel depends on: the world-channel log-level gate, and (via
    // the pure mapper) the shell channel.
    ...(capture ? { onMessage: (channel, kind, fields) => capture.messages.push([channel, kind, fields]) } : {}),
  });
  return { engine, session };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('worldSession sandbox integration (Story 6.1)', () => {
  it('a SCRIPTLESS world never loads the sandbox chunk (AC1 both-directions)', async () => {
    const fake = makeFakeSandboxModule();
    const { session } = makeSession(SCRIPTLESS_WORLD, fake.loader);

    await session.loadWorld('/scriptless.veml');

    expect(fake.loaderCalls()).toBe(0); // the code-split chunk was NEVER fetched
    expect(fake.state.createCalls).toBe(0);
    const report = session.state().scriptReport;
    expect(report.chunkLoaded).toBe(false);
    expect(report.scriptCount).toBe(0);
    session.dispose();
  });

  it('a SCRIPTED world loads the chunk ONCE and runs scripts in DECLARATION ORDER (AC1)', async () => {
    const fake = makeFakeSandboxModule();
    const { session } = makeSession(SCRIPTED_WORLD, fake.loader);

    await session.loadWorld('/scripted.veml');

    expect(fake.loaderCalls()).toBe(1);
    expect(fake.state.createCalls).toBe(1);
    // Declaration order: script-a before script-b (each resolved to an absolute
    // URL against the world doc URL — resolveWorldUri).
    expect(fake.state.ranLabels).toHaveLength(2);
    expect(fake.state.ranLabels[0]).toMatch(/script-a\.js$/);
    expect(fake.state.ranLabels[1]).toMatch(/script-b\.js$/);
    const report = session.state().scriptReport;
    expect(report.chunkLoaded).toBe(true);
    expect(report.scriptCount).toBe(2);
    expect(report.errors).toEqual([]);
    expect(report.testLog).toHaveLength(2);
    expect(report.testLog[0]).toMatch(/^ran:.*script-a\.js$/);
    expect(report.testLog[1]).toMatch(/^ran:.*script-b\.js$/);
    session.dispose();
  });

  it('tickScripts drives the active world sandbox tick; no-op when scriptless', async () => {
    const fake = makeFakeSandboxModule();
    const { session } = makeSession(SCRIPTED_WORLD, fake.loader);
    await session.loadWorld('/scripted.veml');

    session.tickScripts(16);
    session.tickScripts(16);
    expect(fake.state.tickCount).toBe(2);

    // After unload there is no active sandbox — tick is a safe no-op.
    session.unloadWorld();
    expect(() => session.tickScripts(16)).not.toThrow();
    expect(fake.state.tickCount).toBe(2);
    session.dispose();
  });

  it('DISPOSES the sandbox on unload (AC4 — the churn-plateau guard)', async () => {
    const fake = makeFakeSandboxModule();
    const { session } = makeSession(SCRIPTED_WORLD, fake.loader);
    await session.loadWorld('/scripted.veml');
    expect(fake.state.disposeCount).toBe(0);

    session.unloadWorld();
    expect(fake.state.disposeCount).toBe(1);

    // A fresh load builds a FRESH sandbox (each world gets its own).
    await session.loadWorld('/scripted.veml');
    expect(fake.state.createCalls).toBe(2);
    session.dispose();
    expect(fake.state.disposeCount).toBe(2);
  });

  it('DISPOSES the outgoing sandbox on an A→B swap (load-then-swap; AC4)', async () => {
    const fake = makeFakeSandboxModule();
    const { session } = makeSession(SCRIPTED_WORLD, fake.loader);
    await session.loadWorld('/a.veml');
    expect(fake.state.createCalls).toBe(1);
    expect(fake.state.disposeCount).toBe(0);

    // Load B — swapTeardown disposes A's sandbox, then B builds a fresh one.
    await session.loadWorld('/b.veml');
    expect(fake.state.disposeCount).toBe(1); // A's sandbox disposed on swap
    expect(fake.state.createCalls).toBe(2); // B got a fresh sandbox
    session.dispose();
    expect(fake.state.disposeCount).toBe(2);
  });

  // --- inputevents + on-load-event wiring --------------------------------------

  it('exposes the active world <inputevent> list; empty when no world (Story 6.4)', async () => {
    const fake = makeFakeSandboxModule();
    const { session } = makeSession(INPUT_WORLD, fake.loader);
    expect(session.worldInputEvents()).toEqual([]);

    await session.loadWorld('/input.veml');
    const events = session.worldInputEvents();
    expect(events.map((e) => e.input)).toEqual(['key', 'endkey']);
    expect(events[0]?.event).toBe('OnKeyPress(?)');

    session.unloadWorld();
    expect(session.worldInputEvents()).toEqual([]);
    session.dispose();
  });

  it('worldToken changes across loads/unloads (dispatcher re-target key)', async () => {
    const fake = makeFakeSandboxModule();
    const { session } = makeSession(INPUT_WORLD, fake.loader);
    const noWorld = session.worldToken();
    await session.loadWorld('/input.veml');
    const a = session.worldToken();
    expect(a).not.toBe(noWorld);
    await session.loadWorld('/input.veml');
    expect(session.worldToken()).not.toBe(a); // a fresh active world
    session.unloadWorld();
    expect(session.worldToken()).toBe(noWorld);
    session.dispose();
  });

  it('fires entity on-load-event ONCE on the first tick after load, with the entity id (AC2)', async () => {
    const fake = makeFakeSandboxModule();
    const { session } = makeSession(INPUT_WORLD, fake.loader);
    await session.loadWorld('/input.veml');

    // Not dispatched at load time — only on the NEXT tick.
    expect(fake.state.dispatched).toEqual([]);
    session.tickScripts(16);
    expect(fake.state.dispatched).toEqual(['OnCubeLoad("cube-1")']);

    // Fires ONCE — a second tick does not re-dispatch it.
    session.tickScripts(16);
    expect(fake.state.dispatched).toEqual(['OnCubeLoad("cube-1")']);
    session.dispose();
  });

  it('dispatchScriptEvent forwards to the sandbox; no-op when no scripted world (Story 6.4)', async () => {
    const fake = makeFakeSandboxModule();
    const { session } = makeSession(INPUT_WORLD, fake.loader);
    // No world yet — safe no-op.
    expect(() => session.dispatchScriptEvent('OnKeyPress("a")')).not.toThrow();
    expect(fake.state.dispatched).toEqual([]);

    await session.loadWorld('/input.veml');
    session.dispatchScriptEvent('OnKeyPress("a")');
    expect(fake.state.dispatched).toContain('OnKeyPress("a")');
    session.dispose();
  });

  it('dispatchEntityClick fires a button on-click-event (closes 2.6); no-op for a non-button (Story 6.4)', async () => {
    const fake = makeFakeSandboxModule();
    const { session } = makeSession(INPUT_WORLD, fake.loader);
    await session.loadWorld('/input.veml');
    // A hit on the button fires its handler with the button id.
    session.dispatchEntityClick('btn-1');
    expect(fake.state.dispatched).toContain('OnButton("btn-1")');
    // A hit on a non-button entity (the cube) has no on-click-event → no-op.
    const before = fake.state.dispatched.length;
    session.dispatchEntityClick('cube-1');
    expect(fake.state.dispatched).toHaveLength(before);
    session.dispose();
  });

  // The dispatchEntityClick classification (call-string vs bare name).
  it('dispatchEntityClick runs a CALL-STRING verbatim but appends (id) to a BARE name', async () => {
    const CALLSTRING_WORLD = `<veml xmlns="http://www.fivesqd.com/schemas/veml/3.1">
  <metadata><title>Clicks</title><script>script-a.js</script></metadata>
  <environment>
    <entity xsi:type="button" tag="a" id="bare-1" on-click-event="OnBare">
      <transform xsi:type="canvastransform"><position-percent x="0.5" y="0.5"></position-percent><size-percent x="0.2" y="0.1"></size-percent></transform>
    </entity>
    <entity xsi:type="button" tag="b" id="paren-1" on-click-event="enterWorld()">
      <transform xsi:type="canvastransform"><position-percent x="0.5" y="0.5"></position-percent><size-percent x="0.2" y="0.1"></size-percent></transform>
    </entity>
    <entity xsi:type="button" tag="c" id="args-1" on-click-event="MoveCharacterOneStep(1, 0);">
      <transform xsi:type="canvastransform"><position-percent x="0.5" y="0.5"></position-percent><size-percent x="0.2" y="0.1"></size-percent></transform>
    </entity>
  </environment>
</veml>`;
    const fake = makeFakeSandboxModule();
    const { session } = makeSession(CALLSTRING_WORLD, fake.loader);
    await session.loadWorld('/clicks.veml');
    session.dispatchEntityClick('bare-1');
    session.dispatchEntityClick('paren-1');
    session.dispatchEntityClick('args-1');
    // BARE name → the v4 convenience id-append (unchanged from 6.4).
    expect(fake.state.dispatched).toContain('OnBare("bare-1")');
    // CALL-STRING (already has a call) → run VERBATIM, NOT enterWorld()("paren-1").
    expect(fake.state.dispatched).toContain('enterWorld()');
    expect(fake.state.dispatched).not.toContain('enterWorld()("paren-1")');
    // CALL-STRING with args + trailing ; → verbatim (the corpus's script-button form).
    expect(fake.state.dispatched).toContain('MoveCharacterOneStep(1, 0);');
    session.dispose();
  });
});

describe('#319 — Messages wiring at the worldSession seam', () => {
  it('a script Logging.Log reaches the world channel at the DEFAULT level only; warn/error stay in the console', async () => {
    const capture = { messages: [] as Array<[string, string, Record<string, string>]> };
    const { session } = makeSession(SCRIPTED_WORLD, makeLoggingSandboxModule(), capture);
    await session.loadWorld('/scripted.veml');
    const world = capture.messages.filter(([channel]) => channel === 'world');
    // Every script (there are two) logs at all three levels; ONLY the default
    // ones reach the world channel, and never the warning or the error.
    expect(world.length).toBeGreaterThan(0);
    expect(world.every(([, , fields]) => fields.text === 'hello from the world')).toBe(true);
    const allText = capture.messages.map(([, , fields]) => fields.text ?? '').join(' | ');
    expect(allText).not.toContain('developer warning');
    expect(allText).not.toContain('developer error');
    session.dispose();
  });

  it('entering a world fires the lifecycle event the shell mapper consumes', async () => {
    // The shell channel is posted in main.ts from onLifecycle via the pure
    // shellMessageForLifecycle (unit-tested in messageStream.test.ts). This
    // proves the event that mapper reads actually fires on a real enter, so
    // the mapping has a live input — the two halves meet.
    let enteredTitle: string | null | undefined;
    const engine = new NullEngine();
    const noScene = new Scene(engine);
    vi.stubGlobal('fetch', fetchStub(SCRIPTLESS_WORLD));
    const session = createWorldSession({
      engine,
      input: makeInput(),
      noWorld: makeNoWorld(noScene),
      sandboxLoader: makeFakeSandboxModule().loader,
      onLifecycle: (event) => {
        if (event.kind === 'world-entered') enteredTitle = event.title;
      },
    });
    await session.loadWorld('/scriptless.veml');
    expect(enteredTitle).not.toBeUndefined();
    expect(shellMessageForLifecycle({ kind: 'world-entered', title: enteredTitle ?? null })).toEqual({
      kind: 'entered',
      fields: { title: enteredTitle ?? '' },
    });
    session.dispose();
    engine.dispose();
  });
});


// The connection story is the SHELL channel, at the
// worldSession seam — the real wiring (say -> routeSessionMessage), a real
// world declaring worldsync, a stubbed global WebSocket. A drop after open puts
// the first rung on the reconnect ladder, and "reconnecting" must arrive on
// shell, never people.
describe('#319 AC2 — the reconnect story is the shell channel, through worldSession', () => {
  class StubSocket {
    static instances: StubSocket[] = [];
    private readonly listeners = new Map<string, Array<(e: unknown) => void>>();
    constructor(public readonly url: string) { StubSocket.instances.push(this); }
    addEventListener(type: string, fn: (e: unknown) => void): void { const l = this.listeners.get(type) ?? []; l.push(fn); this.listeners.set(type, l); }
    send(): void {}
    close(): void {}
    emit(type: string, e: unknown): void { for (const fn of this.listeners.get(type) ?? []) fn(e); }
  }

  it('a socket drop after open says "reconnecting" on the SHELL channel, not people', async () => {
    vi.stubGlobal('WebSocket', StubSocket);
    const body = readFileSync(join(process.cwd(), 'tests', 'fixtures', 'sync-declaration-40.veml'), 'utf8');
    const capture = { messages: [] as Array<[string, string, Record<string, string>]> };
    const { session } = makeSession(body, makeFakeSandboxModule().loader, capture);
    await session.loadWorld('/room.veml');
    await session.syncIdle(); // the session's code is fetched on demand
    const sock = StubSocket.instances[StubSocket.instances.length - 1];
    expect(sock, 'the world declares worldsync, so a socket must have been opened').toBeDefined();
    expect(sock!.url).toBe('wss://sync.example/room');
    sock!.emit('open', {});
    sock!.emit('close', { code: 1006 });
    const reconnecting = capture.messages.filter(([, kind]) => kind === 'reconnecting');
    expect(reconnecting).toEqual([['shell', 'reconnecting', { attempt: '1' }]]);
    expect(capture.messages.some(([ch, kind]) => ch === 'people' && kind === 'reconnecting')).toBe(false);
    session.dispose();
  });
});
