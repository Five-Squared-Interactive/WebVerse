// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * What a world's script saves is its own source's, through the real session
 * and the real sandbox, over one store shared by every world a page opens.
 *
 *  1  A world that declares no version 4.0 has no permission gate at all:
 *     it reads and writes at once. A world from another source reads the
 *     same key and gets nothing, and what it writes there leaves the first
 *     world's value as it was.
 *  2  The same for 4.0 worlds the visitor allowed to save.
 *  3  Two worlds from one source do share.
 *  4  A world made from a file keeps what it saves for the visit only.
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
import { createWorldSession, type ActiveView, type WorldSession } from '../../src/scene/worldSession';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

const A = 'https://a.example';
const B = 'https://b.example';

let baseModule: QuickJSWASMModule;
beforeAll(async () => {
  baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
});

const realSandbox: SandboxModule = {
  createSandbox: async (options?: SandboxOptions) => createSandboxFromModule(new TestQuickJSWASMModule(baseModule), options),
};

/** A world with no version 4.0 declared: no permission is asked of the visitor for anything. */
const WORLD_31 = `<veml xmlns="http://www.fivesqd.com/schemas/veml/3.1">
  <metadata><title>old</title><script>game.js</script></metadata>
  <environment><entity xsi:type="planemesh" tag="floor"><transform xsi:type="scaletransform"><scale x="20" y="1" z="20"></scale></transform></entity></environment>
</veml>`;

const WORLD_40 = `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata><title>t</title><capability>persistent-storage</capability><script src="game.js"/><input-binding input="use" action="probe"/></metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="4"/><rotation x="0" y="0" z="0" w="1"/></entry-point>
    <primitive tag="floor" shape="plane"><transform><position x="0" y="0" z="0"/><scale x="40" y="1" z="40"/></transform></primitive>
  </environment>
</veml>`;

/** Says what is under the key, then leaves `mine` there. Run on load, and again when the host fires `probe`. */
const game = (mine: string): string => `
function probe() {
  var found = LocalStorage.GetItem('shared-key');
  Logging.Log('found=' + (found === null ? 'nothing' : found));
  LocalStorage.SetItem('shared-key', ${JSON.stringify(mine)});
}
probe();
if (typeof world !== 'undefined' && world.actions) world.actions.on('probe', probe);
`;

function stubStore(): LocalStorageBackend & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

/** Addresses asked for that no route answers: a test that passes with any of these was not testing what it says. */
const missed: string[] = [];

/** Each address in full, and what it answers with. */
function fetchOf(routes: Record<string, string>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const asked = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const body = routes[asked.split(/[?#]/)[0]!];
    if (body === undefined) missed.push(asked);
    return body === undefined ? new Response('not found', { status: 404, statusText: 'Not Found' }) : new Response(body, { status: 200 });
  }) as unknown as typeof fetch;
}

function makeInput(): LocomotionInputSource {
  return { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
}

/** A session over `worldStorage`. `allow`: the visitor grants what is asked. `answers`: where answers are remembered. `asked`: the worlds that asked. */
function makeSession(worldStorage: LocalStorageBackend, allow = false, answers?: LocalStorageBackend, asked: string[] = []): WorldSession {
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
    localStorage: worldStorage,
    consent: allow
      ? {
          request: async (req) => {
            asked.push(req.worldUrl);
            return Object.fromEntries(req.capabilities.map((c) => [c, 'granted' as const]));
          },
        }
      : undefined,
    consentStore: answers,
  });
}

/** What the world's script last said it found. */
const found = (session: WorldSession): string => session.state().scriptReport.testLog.at(-1) ?? '';

/** Fire the script's probe and let the sandbox deliver it. */
async function probe(session: WorldSession): Promise<string> {
  session.coreInput('use', {});
  session.tickScripts(16);
  await new Promise((r) => setTimeout(r, 0));
  session.tickScripts(16);
  return found(session);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  // Nothing a world's document or script needed went unanswered.
  const unanswered = missed.splice(0).filter((url) => /\.(veml|js)$/.test(url));
  expect(unanswered).toEqual([]);
});

describe('a world that asks no permission (no version 4.0 declared)', () => {
  const routes = {
    [`${A}/w/index.veml`]: WORLD_31,
    [`${A}/w/game.js`]: game('left by A'),
    [`${A}/other/index.veml`]: WORLD_31,
    [`${A}/other/game.js`]: game('left by A, another world'),
    [`${B}/w/index.veml`]: WORLD_31,
    [`${B}/w/game.js`]: game('left by B'),
  };

  it("reads and writes at once; a world from another source reads the same key and gets nothing", async () => {
    vi.stubGlobal('fetch', fetchOf(routes));
    const store = stubStore();
    const first = makeSession(store);
    await first.loadWorld(`${A}/w/index.veml`);
    expect(found(first)).toBe('found=nothing');
    expect([...store.map.values()]).toEqual(['left by A']);

    const second = makeSession(store);
    await second.loadWorld(`${B}/w/index.veml`);
    expect(found(second)).toBe('found=nothing');
  });

  it("what the other source's world writes under that key leaves the first world's value as it was", async () => {
    vi.stubGlobal('fetch', fetchOf(routes));
    const store = stubStore();
    await makeSession(store).loadWorld(`${A}/w/index.veml`);
    await makeSession(store).loadWorld(`${B}/w/index.veml`);
    expect([...store.map.values()].sort()).toEqual(['left by A', 'left by B']);

    const again = makeSession(store);
    await again.loadWorld(`${A}/w/index.veml`);
    expect(found(again)).toBe('found=left by A');
  });

  it('one session going from one source to the other carries nothing across', async () => {
    vi.stubGlobal('fetch', fetchOf(routes));
    const store = stubStore();
    const session = makeSession(store);
    await session.loadWorld(`${A}/w/index.veml`);
    await session.loadWorld(`${B}/w/index.veml`);
    expect(found(session)).toBe('found=nothing');
    await session.loadWorld(`${A}/w/index.veml`);
    expect(found(session)).toBe('found=left by A');
  });

  it('two documents in one folder share what they saved', async () => {
    vi.stubGlobal('fetch', fetchOf({ ...routes, [`${A}/w/room.veml`]: WORLD_31 }));
    const store = stubStore();
    await makeSession(store).loadWorld(`${A}/w/index.veml`);
    const room = makeSession(store);
    await room.loadWorld(`${A}/w/room.veml`);
    expect(found(room)).toBe('found=left by A');
  });

  // A host serves many authors' worlds from one origin and gives each a folder: the origin is too wide a unit.
  it('two worlds in two folders of one site share nothing, and neither changes the other', async () => {
    vi.stubGlobal('fetch', fetchOf(routes));
    const store = stubStore();
    await makeSession(store).loadWorld(`${A}/w/index.veml`);
    const neighbour = makeSession(store);
    await neighbour.loadWorld(`${A}/other/index.veml`);
    expect(found(neighbour)).toBe('found=nothing');

    const again = makeSession(store);
    await again.loadWorld(`${A}/w/index.veml`);
    expect(found(again)).toBe('found=left by A');
    expect([...store.map.keys()].sort()).toEqual([`webverse:ls:${A}/other/|shared-key`, `webverse:ls:${A}/w/|shared-key`]);
  });

  it('every key in the store names the folder it belongs to', async () => {
    vi.stubGlobal('fetch', fetchOf(routes));
    const store = stubStore();
    await makeSession(store).loadWorld(`${A}/w/index.veml`);
    await makeSession(store).loadWorld(`${B}/w/index.veml`);
    expect([...store.map.keys()].sort()).toEqual([`webverse:ls:${A}/w/|shared-key`, `webverse:ls:${B}/w/|shared-key`]);
  });

  it('a world whose address hides a slash in an escape is given no store: it saves nothing and finds nothing', async () => {
    const odd = `${A}/w/..%2Fother%2Findex.veml`;
    vi.stubGlobal('fetch', fetchOf({ ...routes, [odd]: WORLD_31, [`${A}/w/game.js`]: game('left by a world with two addresses') }));
    const store = stubStore();
    await makeSession(store).loadWorld(`${A}/other/index.veml`);
    const session = makeSession(store);
    await session.loadWorld(odd);
    expect(found(session)).toBe('found=nothing');
    expect([...store.map.values()]).toEqual(['left by A, another world']);
  });
});

describe('a 4.0 world the visitor allowed to save', () => {
  const routes = {
    [`${A}/w/index.veml`]: WORLD_40,
    [`${A}/w/game.js`]: game('left by A'),
    [`${B}/w/index.veml`]: WORLD_40,
    [`${B}/w/game.js`]: game('left by B'),
  };

  it("reads nothing of another source's under the same key, and cannot change it", async () => {
    vi.stubGlobal('fetch', fetchOf(routes));
    const store = stubStore();
    const first = makeSession(store, true);
    await first.loadWorld(`${A}/w/index.veml`);
    await new Promise((r) => setTimeout(r, 0));
    await probe(first);
    // Saving works for it: it finds what it left itself.
    expect(await probe(first)).toBe('found=left by A');

    const second = makeSession(store, true);
    await second.loadWorld(`${B}/w/index.veml`);
    await new Promise((r) => setTimeout(r, 0));
    await probe(second);
    await probe(second);
    // Saving works for this one too (it finds its own), and at no point did it find the other's.
    const said = second.state().scriptReport.testLog;
    expect(said.at(-1)).toBe('found=left by B');
    expect(said.filter((line) => line.includes('left by A'))).toEqual([]);

    const again = makeSession(store, true);
    await again.loadWorld(`${A}/w/index.veml`);
    await new Promise((r) => setTimeout(r, 0));
    expect(await probe(again)).toBe('found=left by A');
    expect([...store.map.keys()].sort()).toEqual([`webverse:ls:${A}/w/|shared-key`, `webverse:ls:${B}/w/|shared-key`]);
  });
});

describe('what a visitor allowed is remembered for the world\'s folder', () => {
  const routes = {
    [`${A}/w/index.veml`]: WORLD_40,
    [`${A}/w/game.js`]: game('left by A'),
    [`${A}/other/index.veml`]: WORLD_40,
    [`${A}/other/game.js`]: game('left by A, another world'),
  };

  it('a second world in another folder of the same site asks for itself; the first is not asked twice', async () => {
    vi.stubGlobal('fetch', fetchOf(routes));
    const answers = stubStore();
    const asked: string[] = [];
    for (const world of [`${A}/w/index.veml`, `${A}/w/index.veml`, `${A}/other/index.veml`, `${A}/other/index.veml`]) {
      const session = makeSession(stubStore(), true, answers, asked);
      await session.loadWorld(world);
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(asked).toEqual([`${A}/w/index.veml`, `${A}/other/index.veml`]);
    expect([...answers.map.keys()].sort()).toEqual([`webverse:consent:${A}/other/|persistent-storage`, `webverse:consent:${A}/w/|persistent-storage`]);
  });

  it('forgetting a site forgets every folder of it: each world asks again', async () => {
    vi.stubGlobal('fetch', fetchOf(routes));
    const answers = stubStore();
    const asked: string[] = [];
    const visit = async (world: string): Promise<WorldSession> => {
      const session = makeSession(stubStore(), true, answers, asked);
      await session.loadWorld(world);
      await new Promise((r) => setTimeout(r, 0));
      return session;
    };
    await visit(`${A}/w/index.veml`);
    const last = await visit(`${A}/other/index.veml`);
    last.forgetConsent();
    expect(answers.map.size).toBe(0);
    await visit(`${A}/w/index.veml`);
    await visit(`${A}/other/index.veml`);
    expect(asked).toHaveLength(4);
  });

  it('a world whose address hides a slash in an escape is asked nothing and allowed nothing', async () => {
    const odd = `${A}/w/..%2Fother%2Findex.veml`;
    vi.stubGlobal('fetch', fetchOf({ ...routes, [odd]: WORLD_40 }));
    const answers = stubStore();
    answers.setItem(`webverse:consent:${A}/w/|persistent-storage`, 'granted');
    answers.setItem(`webverse:consent:${A}/other/|persistent-storage`, 'granted');
    const asked: string[] = [];
    const store = stubStore();
    const session = makeSession(store, true, answers, asked);
    await session.loadWorld(odd);
    await new Promise((r) => setTimeout(r, 0));
    await probe(session);
    expect(asked).toEqual([]);
    expect(session.state().consent.entries.map((e) => e.decision)).toEqual(['denied']);
    expect(store.map.size).toBe(0);
  });

  it('a world made from a file is answered for the visit only: nothing is remembered, and the next such world asks again', async () => {
    const PAGE = 'https://frames.example';
    vi.stubGlobal(
      'fetch',
      fetchOf({
        [`${PAGE}/__import/one/index.veml`]: WORLD_40,
        [`${PAGE}/__import/one/game.js`]: game('left by a file'),
        [`${PAGE}/__import/two/index.veml`]: WORLD_40,
        [`${PAGE}/__import/two/game.js`]: game('left by another file'),
      }),
    );
    const answers = stubStore();
    const asked: string[] = [];
    for (const world of ['one', 'two', 'one']) {
      const session = makeSession(stubStore(), true, answers, asked);
      await session.loadWorld(`${PAGE}/__import/${world}/index.veml`);
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(asked).toHaveLength(3);
    expect(answers.map.size).toBe(0);
  });
});

describe('a world made from a file on the visitor\'s computer', () => {
  const PAGE = 'https://frames.example';
  const routes = {
    [`${PAGE}/__import/one/index.veml`]: WORLD_31,
    [`${PAGE}/__import/one/game.js`]: game('left by a file'),
    [`${PAGE}/__import/two/index.veml`]: WORLD_31,
    [`${PAGE}/__import/two/game.js`]: game('left by another file'),
  };

  it('keeps what it saves for the visit only: nothing is written, and another such world finds nothing', async () => {
    vi.stubGlobal('fetch', fetchOf(routes));
    const store = stubStore();
    const first = makeSession(store);
    await first.loadWorld(`${PAGE}/__import/one/index.veml`);
    expect(found(first)).toBe('found=nothing');
    expect(store.map.size).toBe(0);

    const second = makeSession(store);
    await second.loadWorld(`${PAGE}/__import/two/index.veml`);
    expect(found(second)).toBe('found=nothing');
    expect(store.map.size).toBe(0);
  });

});

describe('a world reached by a redirect', () => {
  it("is the world of the address its document really came from: it saves under that source, not the one first asked", async () => {
    const moved = new Response(WORLD_31, { status: 200 });
    Object.defineProperty(moved, 'url', { value: `${B}/w/index.veml` });
    const plain = fetchOf({
      [`${B}/w/game.js`]: game('left by B'),
      [`${A}/w/index.veml`]: WORLD_31,
      [`${A}/w/game.js`]: game('left by A'),
      [`${B}/w/index.veml`]: WORLD_31,
    });
    vi.stubGlobal('fetch', (async (input: RequestInfo | URL) => (String(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url) === `${A}/go/index.veml` ? moved : plain(input))) as unknown as typeof fetch);
    const store = stubStore();
    const session = makeSession(store);
    await session.loadWorld(`${A}/go/index.veml`);
    expect(found(session)).toBe('found=nothing');
    expect([...store.map.keys()]).toEqual([`webverse:ls:${B}/w/|shared-key`]);

    // A's own world sees none of it, and B's world, opened by its own address, does.
    const own = makeSession(store);
    await own.loadWorld(`${A}/w/index.veml`);
    expect(found(own)).toBe('found=nothing');
    const direct = makeSession(store);
    await direct.loadWorld(`${B}/w/index.veml`);
    expect(found(direct)).toBe('found=left by B');
  });
});
