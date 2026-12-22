// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * ICE servers through the session: what the document declares reaches the
 * rendezvous, the client setting overrides it, and a visitor whose network
 * cannot reach the others is told so, once.
 *
 *  1  A declaration with `ice-servers` → the rendezvous is opened with those
 *     servers, parsed.
 *  2  A client setting → the rendezvous is opened with the setting's servers
 *     instead; with neither, the default list.
 *  3  The rendezvous reports unreachable → one `unreachable` shell message,
 *     however many times it reports.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView, type WorldSession } from '../../src/scene/worldSession';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import type { RendezvousAwareDeps } from '../../src/net/rendezvousSocket';
import type { WebSocketLike } from '../../src/net/worldsyncSession';
import { DEFAULT_ICE_SERVERS } from '../../src/net/iceServers';

const URL_ = 'https://worlds.example/lobby/index.veml';
const NS = 'http://www.fivesqd.com/schemas/veml/4.0';
const WORLD = (attrs: string): string => `<veml xmlns="${NS}" version="4.0">
  <metadata>
    <title>t</title>
    <synchronization-service type="worldsync" address="wss://rv.example/" id="main" session="lobby"${attrs}/>
  </metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="4"/></entry-point>
    <primitive tag="floor" shape="plane"><transform><scale x="40" y="1" z="40"/></transform></primitive>
  </environment>
</veml>`;

function makeInput(): LocomotionInputSource {
  return { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
}

/** A socket that never opens: enough for the session to have asked. */
const silentSocket = (): WebSocketLike => ({ send: () => undefined, close: () => undefined, addEventListener: () => undefined });

function makeSession(opts: { iceServers?: readonly string[]; fetchedSync?: string[] } = {}): {
  session: WorldSession;
  opened: RendezvousAwareDeps[];
  said: Array<[string, string, Record<string, string>]>;
} {
  const engine = new NullEngine();
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
  const noWorld: ActiveView = { scene: noScene, camera, controller };
  const opened: RendezvousAwareDeps[] = [];
  const said: Array<[string, string, Record<string, string>]> = [];
  const session = createWorldSession({
    engine,
    input: makeInput(),
    noWorld,
    sandboxLoader: async () => {
      throw new Error('no sandbox in this test');
    },
    onMessage: (channel, kind, fields) => said.push([channel, kind, fields]),
    openRendezvous: (_url, deps) => {
      opened.push(deps);
      return silentSocket();
    },
    ...(opts.iceServers ? { iceServers: () => opts.iceServers! } : {}),
    ...(opts.fetchedSync
      ? {
          syncChunkLoader: () => {
            opts.fetchedSync!.push('sync');
            return import('../../src/net/syncChunk');
          },
        }
      : {}),
  });
  return { session, opened, said };
}

const serve = (body: string): typeof fetch =>
  (async () => new Response(body, { status: 200, headers: { 'content-type': 'application/xml' } })) as unknown as typeof fetch;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ICE servers through the session', () => {
  it('1 — the declaration’s ice-servers reach the rendezvous, parsed', async () => {
    vi.stubGlobal('fetch', serve(WORLD(' ice-servers="stun:doc.example:3478 turn:u:p@relay.example:3478"')));
    const { session, opened } = makeSession();
    await session.loadWorld(URL_);
    await session.syncIdle();
    expect(opened).toHaveLength(1);
    expect(opened[0]!.iceServers).toEqual([
      { urls: 'stun:doc.example:3478' },
      { urls: 'turn:relay.example:3478', username: 'u', credential: 'p' },
    ]);
  });

  it('2 — the client setting overrides the document; with neither, the default list', async () => {
    vi.stubGlobal('fetch', serve(WORLD(' ice-servers="stun:doc.example:3478"')));
    const configured = makeSession({ iceServers: ['turns:relay.example:5349'] });
    await configured.session.loadWorld(URL_);
    await configured.session.syncIdle();
    expect(configured.opened[0]!.iceServers).toEqual([{ urls: 'turns:relay.example:5349' }]);

    vi.stubGlobal('fetch', serve(WORLD('')));
    const plain = makeSession();
    await plain.session.loadWorld(URL_);
    await plain.session.syncIdle();
    expect(plain.opened[0]!.iceServers).toEqual([...DEFAULT_ICE_SERVERS]);
  });

  it('3 — unreachable is said once as a shell notice, however often the rendezvous reports it', async () => {
    vi.stubGlobal('fetch', serve(WORLD('')));
    const { session, opened, said } = makeSession();
    await session.loadWorld(URL_);
    await session.syncIdle();
    const deps = opened[0]!;
    expect(deps.onUnreachable).toBeDefined();
    deps.onUnreachable!();
    deps.onUnreachable!();
    expect(said.filter(([, kind]) => kind === 'unreachable')).toEqual([['shell', 'unreachable', {}]]);
  });
});

describe('the code for a world that syncs is fetched only for one (§7)', () => {
  it('a world with no synchronization service never fetches it; one that declares a service does', async () => {
    const PLAIN = WORLD('')
      .split('\n')
      .filter((line) => !line.includes('<synchronization-service'))
      .join('\n');
    vi.stubGlobal('fetch', serve(PLAIN));
    const plainFetched: string[] = [];
    const plain = makeSession({ fetchedSync: plainFetched });
    await plain.session.loadWorld(URL_);
    await plain.session.syncIdle();
    expect(plainFetched).toEqual([]);
    expect(plain.opened).toHaveLength(0);

    vi.stubGlobal('fetch', serve(WORLD('')));
    const syncingFetched: string[] = [];
    const syncing = makeSession({ fetchedSync: syncingFetched });
    await syncing.session.loadWorld(URL_);
    await syncing.session.syncIdle();
    expect(syncingFetched).toEqual(['sync']);
    expect(syncing.opened).toHaveLength(1);
  });
});

describe('a member’s avatar stays in the world’s address space', () => {
  /** The deps the session hands the sync session, caught on their way through the real sync chunk. */
  const depsFor = async (worldUrl: string) => {
    const real = await import('../../src/net/syncChunk');
    let caught: Parameters<typeof real.createWorldsyncSession>[0] | undefined;
    vi.stubGlobal('fetch', serve(WORLD('')));
    const engine = new NullEngine();
    const noScene = new Scene(engine);
    const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
    const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
    const session = createWorldSession({
      engine,
      input: makeInput(),
      noWorld: { scene: noScene, camera, controller },
      sandboxLoader: async () => {
        throw new Error('no sandbox in this test');
      },
      openRendezvous: () => silentSocket(),
      syncChunkLoader: async () => ({
        ...real,
        createWorldsyncSession: (deps: Parameters<typeof real.createWorldsyncSession>[0]) => {
          caught = deps;
          return real.createWorldsyncSession(deps);
        },
      }),
    });
    await session.loadWorld(worldUrl);
    await session.syncIdle();
    return caught;
  };

  it('a public world refuses a member’s avatar on the visitor’s machine or network, and takes a public one', async () => {
    const deps = await depsFor(URL_);
    expect(deps?.avatarAllowed).toBeTypeOf('function');
    expect(deps!.avatarAllowed!('https://127.0.0.1:8443/me.glb')).toBe(false);
    expect(deps!.avatarAllowed!('https://192.168.1.1/admin/me.glb')).toBe(false);
    expect(deps!.avatarAllowed!('https://avatars.example/me.glb')).toBe(true);
  });

  it('a world on this machine takes a member’s avatar only from its own origin', async () => {
    const deps = await depsFor('https://localhost:8443/lobby/index.veml');
    // The world's own origin, in any folder of it.
    expect(deps!.avatarAllowed!('https://localhost:8443/avatars/me.glb')).toBe(true);
    // This machine at another port or name: the same address space, and still refused.
    expect(deps!.avatarAllowed!('https://localhost:9000/me.glb')).toBe(false);
    expect(deps!.avatarAllowed!('https://127.0.0.1:8443/me.glb')).toBe(false);
    expect(deps!.avatarAllowed!('http://localhost:8443/me.glb')).toBe(false);
    // The local network, and public names, one of which resolves to this machine.
    expect(deps!.avatarAllowed!('https://192.168.1.1/me.glb')).toBe(false);
    expect(deps!.avatarAllowed!('https://avatars.example/me.glb')).toBe(false);
    expect(deps!.avatarAllowed!('https://localtest.me:8443/me.glb')).toBe(false);
    expect(deps!.avatarAllowed!('not an address')).toBe(false);
  });

  it('a world on the local network takes a member’s avatar only from its own origin', async () => {
    const deps = await depsFor('https://192.168.1.20/lobby/index.veml');
    expect(deps!.avatarAllowed!('https://192.168.1.20/avatars/me.glb')).toBe(true);
    expect(deps!.avatarAllowed!('https://192.168.1.21/me.glb')).toBe(false);
    expect(deps!.avatarAllowed!('https://192.168.1.20:8443/me.glb')).toBe(false);
    expect(deps!.avatarAllowed!('https://nas.local/me.glb')).toBe(false);
    expect(deps!.avatarAllowed!('https://avatars.example/me.glb')).toBe(false);
  });
});

describe('a member’s avatar in a world on this machine is fetched with redirects refused', () => {
  const LOCAL = 'https://localhost:8443/lobby/index.veml';
  const OWN = 'https://localhost:8443/avatars/bob.glb';
  /** The session's sync deps, and every request made for anything but the world's document, with its options. */
  const start = async (worldUrl: string) => {
    const real = await import('../../src/net/syncChunk');
    let caught: Parameters<typeof real.createWorldsyncSession>[0] | undefined;
    const asked: Array<{ url: string; init: RequestInit | undefined }> = [];
    vi.stubGlobal('fetch', (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === worldUrl) return new Response(WORLD(''), { status: 200, headers: { 'content-type': 'application/xml' } });
      asked.push({ url, init });
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-length': '3' } });
    }) as unknown as typeof fetch);
    const engine = new NullEngine();
    const noScene = new Scene(engine);
    const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
    const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
    const session = createWorldSession({
      engine,
      input: makeInput(),
      noWorld: { scene: noScene, camera, controller },
      sandboxLoader: async () => {
        throw new Error('no sandbox in this test');
      },
      openRendezvous: () => silentSocket(),
      syncChunkLoader: async () => ({
        ...real,
        createWorldsyncSession: (deps: Parameters<typeof real.createWorldsyncSession>[0]) => {
          caught = deps;
          return real.createWorldsyncSession(deps);
        },
      }),
    });
    await session.loadWorld(worldUrl);
    await session.syncIdle();
    return { deps: caught!, asked };
  };
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
  };

  it('the size check asks with redirects refused, HEAD and GET alike', async () => {
    const { deps, asked } = await start(LOCAL);
    expect(deps.avatarAllowed!(OWN)).toBe(true);
    await deps.avatarFits!(OWN);
    const forAvatar = asked.filter((a) => a.url === OWN);
    expect(forAvatar.length).toBeGreaterThan(0);
    for (const a of forAvatar) expect(a.init?.redirect).toBe('error');
  });

  it('the model itself is fetched with redirects refused', async () => {
    const { deps, asked } = await start(LOCAL);
    expect(deps.avatarAllowed!(OWN)).toBe(true);
    deps.bridge!.createMirror({ type: 'character', id: 'peer-1', tag: 'Bob', url: OWN, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } });
    await settle();
    const forModel = asked.filter((a) => a.url === OWN);
    expect(forModel.length).toBeGreaterThan(0);
    for (const a of forModel) expect(a.init?.redirect).toBe('error');
  });

  it('a public world fetches avatars as it fetches anything else', async () => {
    const pub = 'https://avatars.example/bob.glb';
    const { deps, asked } = await start(URL_);
    expect(deps.avatarAllowed!(pub)).toBe(true);
    await deps.avatarFits!(pub);
    for (const a of asked.filter((x) => x.url === pub)) expect(a.init?.redirect).toBeUndefined();
  });
});
