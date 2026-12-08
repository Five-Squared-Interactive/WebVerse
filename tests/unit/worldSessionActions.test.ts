// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The action bus in a live world session (VEML 4.0 §8), over the injected fake
 * sandbox (never the QuickJS chunk).
 *
 * Covered:
 *  1  a 4.0 `input-binding` routes a core input to the script's handler, and
 *     an unbound `use` fires nothing
 *  2  a defaulted input (interact → veml.interact) is consumed by the client:
 *     logged, never delivered to a script
 *  3  an entity's 4.0 `on-load` is an ACTION, fired after the scripts ran, on
 *     the first tick, with the entity id — not a `Handler("id")` call
 *  4  a script firing `veml.*` is ignored with a warning (§8.1)
 *  5  binding `move` to the document's own action switches the client's
 *     locomotion off for that input: the controller no longer walks
 *  6  an `html` entity's posted message fires its `on-message` action
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import {
  createFirstPersonController,
  EYE_HEIGHT_M,
} from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView } from '../../src/scene/worldSession';
import { createScriptInputDispatcher } from '../../src/input/scriptInputDispatcher';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import { HTML_MESSAGES_PER_SECOND } from '../../src/scene/htmlMessageLimit';
import type { Sandbox, SandboxModule, SandboxOptions } from '../../src/sandbox/sandboxTypes';

const DELIVER_CB = 7;

const world40 = (metadataExtra: string, entitiesExtra = ''): string => `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata>
    <title>Actions</title>
    <script src="game.js"/>
    ${metadataExtra}
  </metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="4"/><rotation x="0" y="0" z="0" w="1"/></entry-point>
    <primitive tag="floor" shape="plane">
      <transform><position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/><scale x="40" y="1" z="40"/></transform>
    </primitive>
    ${entitiesExtra}
  </environment>
</veml>`;

function makeInput(forward = 0): LocomotionInputSource {
  return {
    moveAxes: () => ({ forward, strafe: 0 }),
    consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }),
  };
}

function makeNoWorld(scene: Scene): ActiveView {
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), scene);
  const controller = createFirstPersonController(scene, camera, makeInput(), Vector3.Zero(), () => []);
  return { scene, camera, controller };
}

/**
 * A fake sandbox whose "script" registers for the names in `handles`
 * through the actions host, exactly as the prelude's `world.actions.on` does,
 * and optionally fires one action itself. Deliveries are recorded.
 */
function makeActionsSandboxModule(
  handles: string[],
  fires?: { name: string; data: unknown },
  duringRun?: () => void,
) {
  const state = {
    deliveries: [] as Array<{ cbId: number; args: unknown[]; release: boolean | undefined }>,
    options: undefined as SandboxOptions | undefined,
  };
  const module: SandboxModule = {
    createSandbox: async (options?: SandboxOptions): Promise<Sandbox> => {
      state.options = options;
      return {
        runScript: () => {
          options?.actionsHost?.init(DELIVER_CB);
          for (const name of handles) options?.actionsHost?.on(name);
          if (fires) options?.actionsHost?.fire(fires.name, fires.data as never);
          duringRun?.();
          return null;
        },
        evaluate: () => ({ ok: true, value: null }),
        dispatch: () => null,
        expose: () => {},
        deferResume: (cbId, args, release) => {
          state.deliveries.push({ cbId, args, release });
        },
        tick: () => {},
        dispose: () => {},
      };
    },
  };
  return { state, loader: async () => module };
}

function routedFetch(routes: Record<string, string>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    for (const [suffix, body] of Object.entries(routes)) {
      if (url.endsWith(suffix)) return new Response(body, { status: 200 });
    }
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
}

function makeSession(
  loader: () => Promise<SandboxModule>,
  input: LocomotionInputSource = makeInput(),
  onAction?: (name: string, data: unknown, source: string) => void,
) {
  const engine = new NullEngine();
  const noScene = new Scene(engine);
  return createWorldSession({
    engine,
    input,
    noWorld: makeNoWorld(noScene),
    sandboxLoader: loader,
    htmlHost: { document },
    onAction,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('input bindings route core inputs (test 1, 2)', () => {
  it('a bound `use` reaches the script handler with the input data; the log records it', async () => {
    vi.stubGlobal(
      'fetch',
      routedFetch({
        'index.veml': world40(`<input-binding input="use" action="game.use"/>`),
        'game.js': '/* registers via the host */',
      }),
    );
    const fake = makeActionsSandboxModule(['game.use']);
    const session = makeSession(fake.loader);
    await session.loadWorld('http://worlds.example/w/index.veml');

    session.coreInput('use', { x: 1, y: 2, button: 2, entity: null });
    expect(fake.state.deliveries).toEqual([
      { cbId: DELIVER_CB, args: ['game.use', { x: 1, y: 2, button: 2, entity: null }], release: false },
    ]);
    expect(session.state().actionLog).toContainEqual({ name: 'game.use', source: 'input-binding', handled: true });
    session.dispose();
  });

  it('binding `interact` to the document\'s own action delivers it, and the built-in no longer appears', async () => {
    vi.stubGlobal(
      'fetch',
      routedFetch({
        'index.veml': world40(`<input-binding input="interact" action="toggle"/>`),
        'game.js': '1;',
      }),
    );
    const fake = makeActionsSandboxModule(['toggle']);
    const session = makeSession(fake.loader);
    await session.loadWorld('http://worlds.example/w/index.veml');
    session.coreInput('interact', { x: 5, y: 6, button: 0, entity: 'door-1' });
    expect(fake.state.deliveries).toEqual([
      { cbId: DELIVER_CB, args: ['toggle', { x: 5, y: 6, button: 0, entity: 'door-1' }], release: false },
    ]);
    expect(session.state().actionLog.some((e) => e.name === 'veml.interact')).toBe(false);
    session.dispose();
  });

  it('an unbound `use` fires nothing on the bus; a defaulted `interact` is the client\'s and never reaches a script', async () => {
    vi.stubGlobal(
      'fetch',
      routedFetch({ 'index.veml': world40(''), 'game.js': '1;' }),
    );
    const fake = makeActionsSandboxModule(['veml.interact', 'game.use']);
    const session = makeSession(fake.loader);
    await session.loadWorld('http://worlds.example/w/index.veml');

    session.coreInput('use', { x: 0, y: 0, button: 2, entity: null });
    session.coreInput('interact', { x: 0, y: 0, button: 0, entity: 'e1' });
    expect(fake.state.deliveries).toEqual([]);
    const log = session.state().actionLog;
    expect(log.filter((e) => e.name === 'veml.interact')).toEqual([
      { name: 'veml.interact', source: 'input-binding', handled: true },
    ]);
    expect(log.some((e) => e.source === 'input-binding' && e.name !== 'veml.interact')).toBe(false);
    session.dispose();
  });
});

describe('on-load is an action (test 3)', () => {
  it('fires after the scripts ran, on the first tick, carrying the entity id; never as a JS call', async () => {
    vi.stubGlobal(
      'fetch',
      routedFetch({
        'index.veml': world40(
          '',
          `<primitive tag="crate" id="crate-1" shape="cube" on-load="game.ready">
             <transform><position x="0" y="0.5" z="0"/><rotation x="0" y="0" z="0" w="1"/><scale x="1" y="1" z="1"/></transform>
           </primitive>`,
        ),
        'game.js': '1;',
      }),
    );
    const fake = makeActionsSandboxModule(['game.ready']);
    const session = makeSession(fake.loader);
    await session.loadWorld('http://worlds.example/w/index.veml');

    // Not before the first tick.
    expect(fake.state.deliveries).toEqual([]);
    session.tickScripts(16);
    expect(fake.state.deliveries).toEqual([
      { cbId: DELIVER_CB, args: ['game.ready', { entity: 'crate-1' }], release: false },
    ]);
    // Once.
    session.tickScripts(16);
    expect(fake.state.deliveries).toHaveLength(1);
    expect(session.state().actionLog).toContainEqual({ name: 'game.ready', source: 'on-load', handled: true });
    session.dispose();
  });
});

describe('an embedder can watch the bus', () => {
  it('is told of a fire nobody handles, with its name, its data and its source', async () => {
    vi.stubGlobal('fetch', routedFetch({ 'index.veml': world40(''), 'game.js': '1;' }));
    const fake = makeActionsSandboxModule([], { name: 'suite.loot', data: { found: ['a'] } });
    const seen: Array<{ name: string; data: unknown; source: string }> = [];
    const session = makeSession(fake.loader, makeInput(), (name, data, source) => seen.push({ name, data, source }));
    await session.loadWorld('http://worlds.example/w/index.veml');
    session.tickScripts(16);
    expect(seen).toContainEqual({ name: 'suite.loot', data: { found: ['a'] }, source: 'script' });
    // The log, capped and without data, still records it as unhandled.
    expect(session.state().actionLog).toContainEqual({ name: 'suite.loot', source: 'script', handled: false });
    session.dispose();
  });

  it('is told before the handlers run, so a handler that never returns cannot hide the fire', async () => {
    vi.stubGlobal(
      'fetch',
      routedFetch({
        'index.veml': world40(
          '',
          `<primitive tag="crate" id="crate-1" shape="cube" on-load="game.ready">
             <transform><position x="0" y="0.5" z="0"/><rotation x="0" y="0" z="0" w="1"/><scale x="1" y="1" z="1"/></transform>
           </primitive>`,
        ),
        'game.js': '1;',
      }),
    );
    const fake = makeActionsSandboxModule(['game.ready']);
    const deliveriesWhenTold: number[] = [];
    const session = makeSession(fake.loader, makeInput(), (name) => {
      if (name === 'game.ready') deliveriesWhenTold.push(fake.state.deliveries.length);
    });
    await session.loadWorld('http://worlds.example/w/index.veml');
    session.tickScripts(16);
    expect(fake.state.deliveries).toHaveLength(1);
    expect(deliveriesWhenTold).toEqual([0]);
    session.dispose();
  });
});

describe('the veml.* reservation holds for scripts (test 4)', () => {
  it('a script firing veml.character.move is ignored and logged as unhandled', async () => {
    vi.stubGlobal('fetch', routedFetch({ 'index.veml': world40(''), 'game.js': '1;' }));
    const fake = makeActionsSandboxModule(['veml.character.move'], {
      name: 'veml.character.move',
      data: { x: 1, y: 0 },
    });
    const session = makeSession(fake.loader);
    await session.loadWorld('http://worlds.example/w/index.veml');
    session.tickScripts(16);
    expect(fake.state.deliveries).toEqual([]);
    expect(session.state().actionLog).toContainEqual({
      name: 'veml.character.move',
      source: 'script',
      handled: false,
    });
    session.dispose();
  });
});

describe('rebinding move switches the client locomotion off (test 5)', () => {
  it('with the default binding the controller walks; with move bound elsewhere it stands still', async () => {
    const run = async (metadata: string): Promise<number> => {
      vi.stubGlobal('fetch', routedFetch({ 'index.veml': world40(metadata), 'game.js': '1;' }));
      const fake = makeActionsSandboxModule(['game.move']);
      const session = makeSession(fake.loader, makeInput(1));
      await session.loadWorld('http://worlds.example/w/index.veml');
      const { controller } = session.active();
      const before = controller.feetPosition().clone();
      for (let i = 0; i < 30; i++) controller.tick(1 / 60);
      const moved = Vector3.Distance(before, controller.feetPosition());
      const gate = session.locomotionGate();
      session.dispose();
      return gate.move ? moved : -moved;
    };
    const walked = await run('');
    expect(walked).toBeGreaterThan(0.05);
    const held = await run(`<input-binding input="move" action="game.move"/>`);
    // Negative = the gate reports move is NOT the client's; magnitude = distance (must be ~0).
    expect(held).toBeLessThanOrEqual(0);
    expect(Math.abs(held)).toBeLessThan(1e-6);
  });
});

describe('an html entity posts to the bus (test 6)', () => {
  it('a message from the embedded page fires its on-message action with the payload', async () => {
    vi.stubGlobal(
      'fetch',
      routedFetch({
        'index.veml': world40(
          '',
          `<html tag="panel" url="panel/index.html" on-message="panel.hello">
             <transform><position x="0" y="1.5" z="-2"/><rotation x="0" y="0" z="0" w="1"/><scale x="2" y="1" z="1"/></transform>
           </html>`,
        ),
        'game.js': '1;',
      }),
    );
    const fake = makeActionsSandboxModule(['panel.hello']);
    const session = makeSession(fake.loader);
    await session.loadWorld('http://worlds.example/w/index.veml');

    const iframe = document.querySelector('iframe');
    expect(iframe).not.toBeNull();
    window.dispatchEvent(
      new MessageEvent('message', { data: { hello: 'world' }, source: iframe!.contentWindow }),
    );
    expect(fake.state.deliveries).toEqual([
      { cbId: DELIVER_CB, args: ['panel.hello', { hello: 'world' }], release: false },
    ]);
    // A message from anywhere else is not the panel's.
    window.dispatchEvent(new MessageEvent('message', { data: 'stranger', source: window }));
    expect(fake.state.deliveries).toHaveLength(1);

    session.dispose();
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('a message posted while the world is still loading is held and fired once it commits, after the scripts', async () => {
    // The real failure: a page that posts on load posts before the session
    // has a live world — the iframe loads while the scripts are still being
    // fetched. The fake script runs DURING the load and posts from the frame
    // at that moment, the way the page would.
    vi.stubGlobal(
      'fetch',
      routedFetch({
        'index.veml': world40(
          '',
          `<html tag="panel" url="panel/index.html" on-message="panel.hello">
             <transform><position x="0" y="1.5" z="-2"/><rotation x="0" y="0" z="0" w="1"/><scale x="2" y="1" z="1"/></transform>
           </html>`,
        ),
        'game.js': '1;',
      }),
    );
    const fake = makeActionsSandboxModule(['panel.hello'], undefined, () => {
      const iframe = document.querySelector('iframe')!;
      window.dispatchEvent(new MessageEvent('message', { data: { early: true }, source: iframe.contentWindow }));
    });
    const session = makeSession(fake.loader);
    await session.loadWorld('http://worlds.example/w/index.veml');
    expect(fake.state.deliveries).toEqual([
      { cbId: DELIVER_CB, args: ['panel.hello', { early: true }], release: false },
    ]);
    session.dispose();
  });

  it('a page that floods the channel is cut off: its excess fires nothing, and its frame is navigated away', async () => {
    vi.stubGlobal(
      'fetch',
      routedFetch({
        'index.veml': world40(
          '',
          `<html tag="panel" url="panel/index.html" on-message="panel.hello">
             <transform><position x="0" y="1.5" z="-2"/><rotation x="0" y="0" z="0" w="1"/><scale x="2" y="1" z="1"/></transform>
           </html>`,
        ),
        'game.js': '1;',
      }),
    );
    const fake = makeActionsSandboxModule(['panel.hello']);
    const fired: string[] = [];
    const session = makeSession(fake.loader, makeInput(), (name) => fired.push(name));
    await session.loadWorld('http://worlds.example/w/index.veml');
    const iframe = document.querySelector('iframe')!;
    // The limits are per second, so the flood arrives at one moment of a
    // clock the test holds: how fast this machine runs decides nothing.
    const now = vi.spyOn(performance, 'now').mockReturnValue(10_000);
    try {
      for (let i = 0; i < 1000; i += 1) {
        window.dispatchEvent(new MessageEvent('message', { data: { n: i }, source: iframe.contentWindow }));
      }
    } finally {
      now.mockRestore();
    }
    expect(fired.length).toBe(HTML_MESSAGES_PER_SECOND);
    expect(iframe.getAttribute('src')).toBe('about:blank');
    session.dispose();
  });

  it('a flood is cut off on a device that reads too slowly to reach the count: the time spent reading is bounded too', async () => {
    vi.stubGlobal(
      'fetch',
      routedFetch({
        'index.veml': world40(
          '',
          `<html tag="panel" url="panel/index.html" on-message="panel.hello">
             <transform><position x="0" y="1.5" z="-2"/><rotation x="0" y="0" z="0" w="1"/><scale x="2" y="1" z="1"/></transform>
           </html>`,
        ),
        'game.js': '1;',
      }),
    );
    const fake = makeActionsSandboxModule(['panel.hello']);
    const fired: string[] = [];
    const session = makeSession(fake.loader, makeInput(), (name) => fired.push(name));
    await session.loadWorld('http://worlds.example/w/index.veml');
    const iframe = document.querySelector('iframe')!;
    // A clock the test moves: reading each message's data takes 16 ms, so
    // sixty arrive in a second, half the count.
    let clock = 10_000;
    const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
    try {
      for (let i = 0; i < 60; i += 1) {
        const ev = new MessageEvent('message', { source: iframe.contentWindow });
        Object.defineProperty(ev, 'data', {
          get: () => {
            clock += 16;
            return { n: i };
          },
        });
        window.dispatchEvent(ev);
      }
    } finally {
      now.mockRestore();
    }
    expect(fired.length).toBeLessThan(30);
    expect(iframe.getAttribute('src')).toBe('about:blank');
    session.dispose();
  });

  it('the page that flooded is ended at once: its frame is taken out of the page and put back empty, in the same place', async () => {
    vi.stubGlobal(
      'fetch',
      routedFetch({
        'index.veml': world40(
          '',
          `<html tag="panel" url="panel/index.html" on-message="panel.hello">
             <transform><position x="0" y="1.5" z="-2"/><rotation x="0" y="0" z="0" w="1"/><scale x="2" y="1" z="1"/></transform>
           </html>`,
        ),
        'game.js': '1;',
      }),
    );
    const fake = makeActionsSandboxModule(['panel.hello']);
    const fired: string[] = [];
    const session = makeSession(fake.loader, makeInput(), (name) => fired.push(name));
    await session.loadWorld('http://worlds.example/w/index.veml');
    const iframe = document.querySelector('iframe')!;
    const after = document.createElement('span');
    iframe.after(after);
    const flooding = iframe.contentWindow;
    // A navigation waits its turn behind the messages already sent; the
    // frame leaving the page does not. Seen here as the frame being attached
    // again after the flood: it was taken out, and is back where it was.
    let attached = 0;
    const watch = new MutationObserver((records) => {
      for (const record of records) for (const node of record.addedNodes) if (node === iframe) attached += 1;
    });
    watch.observe(iframe.parentNode!, { childList: true });
    const now = vi.spyOn(performance, 'now').mockReturnValue(10_000);
    try {
      for (let i = 0; i < 1000; i += 1) {
        window.dispatchEvent(new MessageEvent('message', { data: { n: i }, source: flooding }));
      }
    } finally {
      now.mockRestore();
    }
    const records = watch.takeRecords();
    for (const record of records) for (const node of record.addedNodes) if (node === iframe) attached += 1;
    watch.disconnect();
    expect(attached).toBe(1);
    expect(iframe.isConnected).toBe(true);
    expect(iframe.nextSibling).toBe(after);
    expect(iframe.getAttribute('src')).toBe('about:blank');
    // What the flooding page sent before it ended still fires nothing.
    expect(fired.length).toBe(HTML_MESSAGES_PER_SECOND);
    session.dispose();
  });
});

// The city binds `interact` to its own action and reads `data.entity` to know a tram was pressed
// (`world.actions.on('block.tap', function (data) { ... Entity.Get(data.entity) ... })`).
describe('a trigger pulled in a headset at a tram reaches the world as the city binds it', () => {
  it('the hand’s trigger, pointing at the tram, delivers the bound action with the tram as its entity', async () => {
    vi.stubGlobal('fetch', routedFetch({ 'index.veml': world40(`<input-binding input="interact" action="block.tap"/>`), 'game.js': '1;' }));
    const fake = makeActionsSandboxModule(['block.tap']);
    const session = makeSession(fake.loader);
    await session.loadWorld('http://worlds.example/w/index.veml');
    const canvas = { clientWidth: 800, clientHeight: 600, addEventListener: () => undefined, removeEventListener: () => undefined };
    const d = createScriptInputDispatcher({
      getWorldInputEvents: () => [],
      getWorldToken: () => 'w',
      dispatch: () => undefined,
      isPointerLocked: () => false,
      pickEntityAt: () => null,
      canvas: canvas as never,
      log: () => undefined,
      onCoreInput: (input, data, meta) => session.coreInput(input, data, meta),
    });
    d.onXrInput({ leftStick: { x: 0, y: 0 }, rightStick: { x: 0, y: 0 }, trigger: true, grip: false, entity: 'tram-hill' });
    d.drain();
    expect(fake.state.deliveries).toEqual([{ cbId: DELIVER_CB, args: ['block.tap', expect.objectContaining({ entity: 'tram-hill', button: 0 })], release: false }]);
    // Aboard, a trigger at nothing still counts: the action arrives with no entity.
    d.onXrInput({ leftStick: { x: 0, y: 0 }, rightStick: { x: 0, y: 0 }, trigger: false, grip: false });
    d.onXrInput({ leftStick: { x: 0, y: 0 }, rightStick: { x: 0, y: 0 }, trigger: true, grip: false, entity: null });
    d.drain();
    expect(fake.state.deliveries[1]?.args).toEqual(['block.tap', expect.objectContaining({ entity: null })]);
    session.dispose();
  });
});
