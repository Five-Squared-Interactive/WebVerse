// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * Capabilities and consent through the session (VEML 4.0 §9), with the real
 * QuickJS sandbox so the script surface is the one a world sees. jsdom for
 * the 3.x parser's DOMParser; the 4.0 path needs no DOM.
 *
 *  1  A 4.0 world that declares persistent-storage gets nothing from
 *     `LocalStorage` until the visitor allows it; the host is asked once,
 *     with the world's origin; a grant takes effect on the next call.
 *  2  A denial keeps storage empty; the client says so once.
 *  3  A remembered decision is honoured without asking.
 *  4  position-reporting gates `Camera.GetPosition` the same way.
 *  5  An unknown name is denied with a warning; a name the client has no
 *     feature for is denied by construction; neither is asked about.
 *  6  A 3.x world is untouched: no gate, no prompt.
 *  7  An included document's declarations gate nothing and ask nothing.
 *  8  Forgetting the origin's decisions makes the next load ask again.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { newQuickJSWASMModuleFromVariant, TestQuickJSWASMModule, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { LocalStorageBackend, SandboxModule, SandboxOptions } from '../../src/sandbox/sandboxTypes';
import { createWorldSession, type ActiveView, type ConsentRequest, type WorldSession } from '../../src/scene/worldSession';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import { CONSENT_STORE_PREFIX } from '../../src/capabilities/consent';
import { log } from '../../src/logging/runtimeLog';

const ROOT_URL = 'https://worlds.example/hall/index.veml';
const ORIGIN = 'https://worlds.example';
const NS = 'http://www.fivesqd.com/schemas/veml/4.0';

let baseModule: QuickJSWASMModule;
beforeAll(async () => {
  baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
});

const realSandbox: SandboxModule = {
  createSandbox: async (options?: SandboxOptions) => createSandboxFromModule(new TestQuickJSWASMModule(baseModule), options),
};

const world40 = (capabilities: string[], body = ''): string => `<veml xmlns="${NS}" version="4.0">
  <metadata><title>t</title>${capabilities.map((c) => `<capability>${c}</capability>`).join('')}<script src="game.js"/><input-binding input="use" action="probe"/></metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="4"/><rotation x="0" y="0" z="0" w="1"/></entry-point>
    <primitive tag="floor" shape="plane"><transform><position x="0" y="0" z="0"/><scale x="40" y="1" z="40"/></transform></primitive>
    ${body}
  </environment>
</veml>`;

const WORLD_31 = `<veml xmlns="http://www.fivesqd.com/schemas/veml/3.1">
  <metadata><title>old</title><capability>persistent-storage</capability><script>game.js</script></metadata>
  <environment><entity xsi:type="planemesh" tag="floor"><transform xsi:type="scaletransform"><scale x="20" y="1" z="20"></scale></transform></entity></environment>
</veml>`;

/** The probe every test's script runs: once on load, and again whenever the host fires `probe`. */
const GAME = `
function probe() {
  LocalStorage.SetItem('visits', 'yes');
  var stored = LocalStorage.GetItem('visits');
  var pos = Camera.GetPosition(false);
  Logging.Log('probe storage=' + (stored === null ? 'null' : 'ok') + ' position=' + (pos === null ? 'null' : 'ok'));
}
probe();
world.actions.on('probe', probe);
`;

function stubStore(): LocalStorageBackend & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

function routedFetch(routes: Record<string, string>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    for (const [suffix, body] of Object.entries(routes)) if (url.endsWith(suffix)) return new Response(body, { status: 200 });
    return new Response('not found', { status: 404, statusText: 'Not Found' });
  }) as unknown as typeof fetch;
}

function makeInput(): LocomotionInputSource {
  return { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
}

/** A consent host the test answers by hand. */
function makeHost() {
  const requests: ConsentRequest[] = [];
  let resolve: ((answers: Record<string, 'granted' | 'denied'>) => void) | undefined;
  return {
    requests,
    host: {
      request: (req: ConsentRequest) => {
        requests.push(req);
        return new Promise<Record<string, 'granted' | 'denied'>>((r) => {
          resolve = r;
        });
      },
    },
    answer(answers: Record<string, 'granted' | 'denied'>): void {
      resolve?.(answers);
      resolve = undefined;
    },
  };
}

function makeSession(opts: {
  host?: { request: (req: ConsentRequest) => Promise<Record<string, 'granted' | 'denied'>> };
  worldStorage: LocalStorageBackend;
  consentStore?: LocalStorageBackend;
}): WorldSession {
  const engine = new NullEngine();
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
  const noWorld: ActiveView = { scene: noScene, camera, controller };
  return createWorldSession({
    engine,
    input: makeInput(),
    noWorld,
    sandboxLoader: async () => realSandbox,
    localStorage: opts.worldStorage,
    consent: opts.host,
    consentStore: opts.consentStore,
  });
}

/** Fire the script's probe (the world binds `use` to it) and let the sandbox deliver it. */
async function probe(session: WorldSession): Promise<string> {
  session.coreInput('use', {});
  session.tickScripts(16);
  await new Promise((r) => setTimeout(r, 0));
  session.tickScripts(16);
  const log = session.state().scriptReport.testLog;
  return log[log.length - 1] ?? '';
}

const decisions = (session: WorldSession): Record<string, string> =>
  Object.fromEntries(session.state().consent.entries.map((e) => [e.capability, e.decision]));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('persistent-storage is nothing until allowed (test 1)', () => {
  it('asks once with the origin; a grant takes effect on the next call', async () => {
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': world40(['persistent-storage']), 'game.js': GAME }));
    const worldStorage = stubStore();
    const { host, requests, answer } = makeHost();
    const session = makeSession({ host, worldStorage });
    await session.loadWorld(ROOT_URL);

    expect(session.state().consent.origin).toBe(ORIGIN);
    expect(decisions(session)).toEqual({ 'persistent-storage': 'pending' });
    expect(requests).toEqual([
      expect.objectContaining({ origin: ORIGIN, worldUrl: ROOT_URL, capabilities: ['persistent-storage'] }),
    ]);
    // The script ran on load and got nothing.
    expect(session.state().scriptReport.testLog.at(-1)).toBe('probe storage=null position=null');
    expect(worldStorage.map.size).toBe(0);

    answer({ 'persistent-storage': 'granted' });
    await new Promise((r) => setTimeout(r, 0));
    expect(decisions(session)).toEqual({ 'persistent-storage': 'granted' });
    expect(await probe(session)).toBe('probe storage=ok position=null');
    expect([...worldStorage.map.keys()].some((k) => k.endsWith('visits'))).toBe(true);
  });
});

describe('a denial keeps storage empty (test 2)', () => {
  it('and the client says so once', async () => {
    const warned: string[] = [];
    vi.spyOn(log, 'warn').mockImplementation((m: string) => {
      warned.push(m);
    });
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': world40(['persistent-storage']), 'game.js': GAME }));
    const worldStorage = stubStore();
    const { host, answer } = makeHost();
    const session = makeSession({ host, worldStorage });
    await session.loadWorld(ROOT_URL);
    answer({ 'persistent-storage': 'denied' });
    await new Promise((r) => setTimeout(r, 0));
    expect(await probe(session)).toBe('probe storage=null position=null');
    expect(await probe(session)).toBe('probe storage=null position=null');
    expect(worldStorage.map.size).toBe(0);
    expect(warned.filter((w) => /persistent-storage/.test(w))).toHaveLength(1);
  });
});

describe('a remembered decision is honoured without asking (test 3)', () => {
  it('a remembered grant works at once and the host is never called', async () => {
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': world40(['persistent-storage']), 'game.js': GAME }));
    const consentStore = stubStore();
    consentStore.setItem(`${CONSENT_STORE_PREFIX}${ORIGIN}/hall/|persistent-storage`, 'granted');
    const { host, requests } = makeHost();
    const session = makeSession({ host, worldStorage: stubStore(), consentStore });
    await session.loadWorld(ROOT_URL);
    expect(requests).toEqual([]);
    expect(decisions(session)).toEqual({ 'persistent-storage': 'granted' });
    expect(session.state().scriptReport.testLog.at(-1)).toBe('probe storage=ok position=null');
  });

  it('an answer is written to the store for next time', async () => {
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': world40(['persistent-storage']), 'game.js': GAME }));
    const consentStore = stubStore();
    const { host, answer } = makeHost();
    const session = makeSession({ host, worldStorage: stubStore(), consentStore });
    await session.loadWorld(ROOT_URL);
    answer({ 'persistent-storage': 'denied' });
    await new Promise((r) => setTimeout(r, 0));
    expect(consentStore.getItem(`${CONSENT_STORE_PREFIX}${ORIGIN}/hall/|persistent-storage`)).toBe('denied');
  });
});

describe('position-reporting gates where the visitor stands (test 4)', () => {
  it('Camera.GetPosition is null until allowed', async () => {
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': world40(['position-reporting']), 'game.js': GAME }));
    const { host, answer } = makeHost();
    const session = makeSession({ host, worldStorage: stubStore() });
    await session.loadWorld(ROOT_URL);
    expect(session.state().scriptReport.testLog.at(-1)).toBe('probe storage=null position=null');
    answer({ 'position-reporting': 'granted' });
    await new Promise((r) => setTimeout(r, 0));
    expect(await probe(session)).toBe('probe storage=null position=ok');
  });

  it('the pointer ray is null until allowed, while a press still names what it landed on', async () => {
    // Walls on every side at eye height, so the crosshair meets one whichever way the entry faces.
    const walls = [
      ['north', 0, -4, 20, 1],
      ['south', 0, 12, 20, 1],
      ['east', 8, 4, 1, 20],
      ['west', -8, 4, 1, 20],
    ]
      .map(([tag, x, z, sx, sz]) => `<primitive tag="${tag}" shape="cube"><transform><position x="${x}" y="2" z="${z}"/><scale x="${sx}" y="4" z="${sz}"/></transform></primitive>`)
      .join('');
    const PRESS = `
world.actions.on('probe', function (data) {
  var pressed = data && data.entity != null ? Entity.Get(data.entity) : null;
  var ray = Input.GetPointerRaycast();
  var rayHit = ray && ray.entity ? ray.entity : null;
  Logging.Log('press=' + (pressed ? pressed.tag : 'null') + ' ray=' + (ray === null ? 'null' : rayHit ? rayHit.tag : 'nothing'));
});`;
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': world40(['position-reporting'], walls), 'game.js': PRESS }));
    const { host, answer } = makeHost();
    const session = makeSession({ host, worldStorage: stubStore() });
    await session.loadWorld(ROOT_URL);
    const press = async (): Promise<string> => {
      session.coreInput('use', { entity: session.pickScriptEntityAt(0, 0, true) });
      session.tickScripts(16);
      await new Promise((r) => setTimeout(r, 0));
      session.tickScripts(16);
      return session.state().scriptReport.testLog.at(-1) ?? '';
    };

    const before = await press();
    expect(before).toMatch(/^press=(north|south|east|west) ray=null$/);
    const wall = before.slice('press='.length, before.indexOf(' '));

    answer({ 'position-reporting': 'granted' });
    await new Promise((r) => setTimeout(r, 0));
    expect(await press()).toBe(`press=${wall} ray=${wall}`);
  });
});

describe('unknown and unsupported names (test 5)', () => {
  it('are denied, said, and never asked about', async () => {
    const warned: string[] = [];
    vi.spyOn(log, 'warn').mockImplementation((m: string) => {
      warned.push(m);
    });
    vi.stubGlobal(
      'fetch',
      routedFetch({
        'hall/index.veml': world40(['bogus', 'microphone', 'camera', 'network:https://x.example', 'network:not-an-origin']),
        'game.js': GAME,
      }),
    );
    const { host, requests } = makeHost();
    const session = makeSession({ host, worldStorage: stubStore() });
    await session.loadWorld(ROOT_URL);
    expect(requests).toEqual([]);
    expect(decisions(session)).toEqual({
      bogus: 'unknown',
      microphone: 'unsupported',
      camera: 'unsupported',
      'network:https://x.example': 'unsupported',
      'network:not-an-origin': 'unknown',
    });
    expect(session.state().consent.entries.find((e) => e.capability === 'bogus')?.recognized).toBe(false);
    expect(warned.some((w) => /bogus/.test(w) && /capabilit/i.test(w))).toBe(true);
    expect(warned.some((w) => /microphone/.test(w))).toBe(true);
  });
});

describe('a 3.x world is untouched (test 6)', () => {
  it('storage works, nothing is asked, the report is empty', async () => {
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': WORLD_31, 'game.js': GAME.replace("world.actions.on('probe', probe);", '') }));
    const worldStorage = stubStore();
    const { host, requests } = makeHost();
    const session = makeSession({ host, worldStorage });
    const result = await session.loadWorld(ROOT_URL);
    expect(result.ok, JSON.stringify(result.report.errors)).toBe(true);
    expect(requests).toEqual([]);
    expect(session.state().consent.entries).toEqual([]);
    expect(session.state().scriptReport.errors).toEqual([]);
    expect(session.state().scriptReport.scriptCount).toBe(1);
    expect(session.state().scriptReport.testLog.at(-1)).toBe('probe storage=ok position=ok');
  });
});

describe('an included document gates nothing and asks nothing (test 7)', () => {
  it('its declarations do not appear in the root’s report', async () => {
    vi.stubGlobal(
      'fetch',
      routedFetch({
        'hall/index.veml': world40([], `<container tag="annex" id="annex"><include href="annex.veml"/></container>`),
        'hall/annex.veml': `<veml xmlns="${NS}" version="4.0"><metadata><title>a</title><capability>persistent-storage</capability><capability>microphone</capability></metadata><environment><primitive tag="cube" shape="cube"/></environment></veml>`,
        'game.js': GAME,
      }),
    );
    const { host, requests } = makeHost();
    const session = makeSession({ host, worldStorage: stubStore() });
    await session.loadWorld(ROOT_URL);
    const until = Date.now() + 2000;
    while (!session.state().includes.settled && Date.now() < until) await new Promise((r) => setTimeout(r, 5));
    expect(session.state().includes.entries[0]?.status).toBe('composed');
    expect(requests).toEqual([]);
    expect(session.state().consent.entries).toEqual([]);
  });
});

describe('forgetting (test 8)', () => {
  it('clears the origin’s remembered decisions so the next load asks again', async () => {
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': world40(['persistent-storage']), 'game.js': GAME }));
    const consentStore = stubStore();
    consentStore.setItem(`${CONSENT_STORE_PREFIX}${ORIGIN}/hall/|persistent-storage`, 'granted');
    const { host, requests } = makeHost();
    const session = makeSession({ host, worldStorage: stubStore(), consentStore });
    await session.loadWorld(ROOT_URL);
    expect(requests).toHaveLength(0);
    session.forgetConsent();
    expect(consentStore.map.size).toBe(0);
    await session.loadWorld(ROOT_URL);
    expect(requests).toHaveLength(1);
    expect(decisions(session)).toEqual({ 'persistent-storage': 'pending' });
  });
});
