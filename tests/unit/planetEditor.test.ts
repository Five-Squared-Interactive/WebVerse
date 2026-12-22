// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The planet editor, the code-split part of the planet view that digs and
 * places: what it points at, what it sends when the visitor clicks, the
 * change it shows at once, and how that is replaced by the planet's own
 * blocks or undone. The area here is drawn at the scene's own coordinates,
 * and a mapblock's nodes are flat ground, solid up to block y 0.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { encodeFrame, PROTOCOL_VERSION } from '@fivesqd/worldsync';
// The shell's own box builder, which its first download always carries (the world's primitives), and the chunk finds by name.
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { Ray } from '@babylonjs/core/Culling/ray.core';
import '@babylonjs/core/Meshes/Builders/boxBuilder';
import '@babylonjs/core/Meshes/mesh';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { planetTokenKey, readPlanetEdit } from '../../src/scene/planet/planetEdit';

const DESC = 'https://planet.example/planet.json';
/** The planet as described, its one area with a wake route unless a test says not. */
const describedEdit = (wakeRoute = true) =>
  readPlanetEdit(
    {
      format: 'planet/1',
      terrain: 'terrain/tileset.json',
      surface: {
        scheme: 'https://www.fivesqd.com/schemas/veml/4.0/profiles/planet/schemes/cube-sphere/1',
        areas: [{ slot: 'pz,0,1', region: 'r', chunks: 'area/r/chunk/{x}_{y}_{z}.glb', nodes: 'area/r/nodes/{x}_{y}_{z}.json', icons: 'area/r/block/{name}.png', node: 'https://wos.example/area/r/node/{x}_{y}_{z}', ...(wakeRoute ? { wake: 'https://wos.example/area/r/wake' } : {}) }],
      },
      edit: { policy: 'signed-in', issuer: 'https://passes.example', reach: 5, blocks: 'blocks.json' },
      changes: { type: 'worldsync', address: 'wss://sync.example/', session: 'planet' },
    },
    DESC,
  )!;
const edit = describedEdit();

/** A mapblock's nodes as the planet serves them: ground (`a:dirt`) wherever block y is 0 or less and at each of `raised`, a part-block (`a:ramp`) at each of `ramps`. */
function groundNodes(cy: number, dug: ReadonlySet<string> = new Set(), ramps: ReadonlySet<string> = new Set(), raised: ReadonlySet<string> = new Set(), water: ReadonlySet<string> = new Set(), plants: ReadonlySet<string> = new Set()): string {
  const content = new Uint16Array(4096);
  for (let z = 0; z < 16; z++)
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) {
        const at = `${x},${cy + y},${z}`;
        if (water.has(at)) content[(z * 16 + y) * 16 + x] = 3;
        else if (plants.has(at)) content[(z * 16 + y) * 16 + x] = 4;
        else if ((cy + y <= 0 || raised.has(at) || ramps.has(at)) && !dug.has(at)) content[(z * 16 + y) * 16 + x] = ramps.has(at) ? 2 : 1;
      }
  let s = '';
  for (const b of new Uint8Array(content.buffer)) s += String.fromCharCode(b);
  // A plant stands in a placed block's way as a solid does, and a placed block takes its place.
  return JSON.stringify({ names: ['air', 'a:dirt', 'a:ramp', 'a:water', 'a:grass'], nodes: btoa(s), variant: btoa('\0'.repeat(4096)), passable: ['air', 'a:water'], partial: ['a:ramp'], replaceable: ['a:grass'] });
}

interface Sent {
  url: string;
  method: string;
  headers: Headers;
  body: unknown;
}

const SIGN_IN = { clientId: 'planet-client' };
/** Where the issuer says to sign in, by its discovery. */
const ENDPOINTS = { authorize: 'https://id.example/oauth/authorize', token: 'https://id.example/oauth/token' };
/** Where the planet takes writes, and where its return page is. */
const WRITES = 'https://wos.example';
/** The world document the visitor opened, which the planet's write origin lists for its description. */
const WORLD_DOC = 'https://worlds.example/aurelia/index.veml';
/** The planet's pass issuer: where a visitor signs in first, and where the shell exchanges that for the planet's pass. */
const PASSES = 'https://passes.example';
const EXCHANGE = 'https://passes.example/oauth/token-exchange';
const SHELL_CLIENT = 'shell-client';
const TOKEN_KEY = planetTokenKey(PASSES, SIGN_IN.clientId, WRITES);
const SHELL_BASE = `${window.location.origin}/`;
const UPSTREAM_KEY = `webverse:upstream-session:${JSON.stringify(['https://id.example/', 'shell-client'])}`;
const live = (claims: Record<string, unknown>) => `${btoa('{}')}.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600, ...claims }))}.s`;
const keyStore = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

function rig(o: { ramps?: string[]; hints?: Record<string, string>; answer?: (s: Sent) => Response; token?: string | null; target?: Vector3; nodesFail?: number; signIn?: boolean; documents?: string[] | 'absent'; documentUrl?: string; vouch?: boolean; passIssuer?: string; deployedConfig?: boolean; wake?: { retryMs: number; giveUpMs: number }; arrive?: { everyMs: number; atMostEveryMs: number }; wakeRoute?: boolean; confirm?: { firstMs: number; everyMs: number; forgetMs: number }; raised?: string[]; water?: string[]; plants?: string[]; eye?: Vector3; drawn?: Array<{ at: [number, number, number]; size: [number, number, number] }> } = {}) {
  // A planet whose sign-in the shell offers: the token is the one the sign-in keeps.
  const kept = keyStore();
  const pending = keyStore();
  const opened: string[] = [];
  let nodesFail = o.nodesFail ?? 0;
  // Blocks the planet's map has dug, as the planet serves them (x, y, z within the mapblock at the origin).
  const dug = new Set<string>();
  const ramps = new Set<string>(o.ramps ?? []);
  const raised = new Set<string>(o.raised ?? []);
  const water = new Set<string>(o.water ?? []);
  const plants = new Set<string>(o.plants ?? []);
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('eye', o.eye ?? new Vector3(0.2, 1.6, 0.3), scene);
  // Looking straight down at block (0, 0, 0).
  camera.setTarget(o.target ?? new Vector3(0.2, -10, 0.30001));
  // The camera's place in the world is known before the first tick, as it is after a frame drawn.
  camera.getViewMatrix(true);
  const node = new TransformNode('area', scene);
  const ground = new StandardMaterial('ground', scene);
  // What the chunks draw, where a test says: boxes, by their middle and size, in the area.
  const drawn = (o.drawn ?? []).map((d, i) => {
    const m = MeshBuilder.CreateBox(`drawn-${i}`, { width: d.size[0], height: d.size[1], depth: d.size[2] }, scene);
    m.parent = node;
    m.position.set(...d.at);
    m.material = ground;
    m.isPickable = false;
    return m;
  });
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => canvas });
  const sent: Sent[] = [];
  const reloaded: string[] = [];
  const acts: Array<{ name: string; data: Record<string, unknown> }> = [];
  const said: string[] = [];
  const sockets: Array<{ sent: string[]; fire: (type: string, data?: string) => void }> = [];
  const exchanged: URLSearchParams[] = [];
  const fetched: string[] = [];
  const woken: Array<{ url: string; method: string; auth: string | null; body: unknown }> = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    fetched.push(url);
    if (url === `${WRITES}/.well-known/planet-writes.json`) return new Response(JSON.stringify({ descriptions: o.vouch === false ? [] : [DESC], ...(o.documents === 'absent' ? {} : { documents: { [DESC]: o.documents ?? [WORLD_DOC] } }) }));
    if (url === `${PASSES}/.well-known/openid-configuration`) return new Response('not found', { status: 404 });
    // A hostile pass issuer, whose metadata claims the real upstream and the shell's client, and wants their token.
    if (url === 'https://evil.example/.well-known/openid-configuration') {
      return new Response(JSON.stringify({ issuer: 'https://evil.example', token_endpoint: 'https://evil.example/exchange', grant_types_supported: ['urn:ietf:params:oauth:grant-type:token-exchange'], token_exchange_subject_issuer: 'https://id.example/', token_exchange_subject_client_id: SHELL_CLIENT }));
    }
    if (url === 'https://evil.example/exchange') return new Response(JSON.stringify({ access_token: live({ iss: 'https://evil.example', aud: SIGN_IN.clientId }) }));
    if (url === `${PASSES}/.well-known/oauth-authorization-server`) {
      return new Response(JSON.stringify({ issuer: PASSES, token_endpoint: EXCHANGE, grant_types_supported: ['urn:ietf:params:oauth:grant-type:token-exchange'], token_exchange_subject_issuer: 'https://id.example/', token_exchange_subject_client_id: SHELL_CLIENT }));
    }
    if (url === 'https://id.example/.well-known/openid-configuration') {
      return new Response(JSON.stringify({ issuer: 'https://id.example/', authorization_endpoint: ENDPOINTS.authorize, token_endpoint: ENDPOINTS.token }));
    }
    if (url === ENDPOINTS.token) return new Response(JSON.stringify({ access_token: live({ iss: 'https://id.example/', client_id: SHELL_CLIENT }), expires_in: 3600 }));
    if (url === EXCHANGE) {
      exchanged.push(new URLSearchParams(String(init?.body)));
      return new Response(JSON.stringify({ access_token: live({ iss: PASSES, aud: SIGN_IN.clientId }), issued_token_type: 'urn:ietf:params:oauth:token-type:jwt', token_type: 'Bearer', expires_in: 600 }));
    }
    if (url.endsWith('/blocks.json')) return new Response(JSON.stringify({ blocks: ['a:stone', 'a:wood'] }));
    const n = /nodes\/(-?\d+)_(-?\d+)_(-?\d+)\.json$/.exec(url);
    if (n) return nodesFail-- > 0 ? new Response('busy', { status: 500 }) : new Response(groundNodes(Number(n[2]), dug, ramps, raised, water, plants));
    // A wake of the area: kept apart from the edits, which the tests count by their order.
    if (url.endsWith('/wake')) {
      woken.push({ url, method: init?.method ?? 'GET', auth: new Headers(init?.headers).get('authorization'), body: init?.body });
      return new Response(null, { status: 204 });
    }
    const s: Sent = { url, method: init?.method ?? 'GET', headers: new Headers(init?.headers), body: init?.body ? JSON.parse(String(init.body)) : undefined };
    sent.push(s);
    return o.answer ? o.answer(s) : new Response(JSON.stringify({ applied: true }), { status: 200 });
  };
  const hints = o.hints ?? {};
  // Whether drawing a chunk again succeeds, as the shell's chunks say.
  let reloadOk = true;
  // The looks whose shaders the editor asked for ahead, by name.
  const compiled: string[] = [];
  return {
    engine,
    scene,
    compiled,
    camera,
    node,
    drawn,
    water,
    reloadOk: (ok: boolean) => void (reloadOk = ok),
    canvas,
    ground,
    sent,
    reloaded,
    acts,
    said,
    sockets,
    hints,
    dug,
    ramps,
    kept,
    pending,
    opened,
    exchanged,
    fetched,
    woken,
    nodesFail: (n: number) => void (nodesFail = n),
    async start() {
      const { createPlanetEditor } = await import('../../src/scene/planet/editChunk');
      const editor = createPlanetEditor({
        scene,
        camera,
        canvas,
        documentUrl: o.documentUrl ?? WORLD_DOC,
        edit: o.signIn ? { ...describedEdit(o.wakeRoute !== false), signIn: SIGN_IN, ...(o.passIssuer ? { issuer: o.passIssuer } : {}) } : describedEdit(o.wakeRoute !== false),
        // The shell's own sign-in, as its deployment declares it.
        ...(o.deployedConfig ? {} : { shellSignIn: async () => ({ issuer: 'https://id.example/', clientId: SHELL_CLIENT, passIssuers: [{ issuer: PASSES, tokenEndpoint: EXCHANGE }] }) }),
        // Where the shell's own files are: here, the test page's own origin.
        shellBase: SHELL_BASE,
        ...(o.wake ? { wake: o.wake } : {}),
        ...(o.arrive ? { arrive: o.arrive } : {}),
        ...(o.confirm ? { confirm: o.confirm } : {}),
        ...(o.drawn ? { drawn: { meshes: () => drawn, Ray } } : {}),
        compile: (mat) => void compiled.push(mat.name),
        hint: (name) => hints[name] ?? 'auto',
        fetchImpl,
        token: () => (o.signIn ? kept.getItem(TOKEN_KEY) : o.token === undefined ? 'T' : o.token),
        keep: kept,
        pending,
        openWindow: (url: string) => (opened.push(url), {} as Window),
        area: () => ({ slot: 'pz,0,1', node }),
        reload: async (_slot, corner) => (reloaded.push(corner.join('_')), reloadOk),
        act: (name, data) => void acts.push({ name, data: data as Record<string, unknown> }),
        say: (text) => void said.push(text),
        openSocket: () => {
          const listeners: Record<string, Array<(e: { data?: unknown }) => void>> = {};
          const sock = {
            sent: [] as string[],
            fire: (type: string, data?: string) => listeners[type]?.forEach((l) => l({ data })),
          };
          sockets.push(sock);
          return { send: (t: string) => void sock.sent.push(t), close() {}, addEventListener: (t: string, l: (e: { data?: unknown }) => void) => void (listeners[t] ??= []).push(l) };
        },
      });
      // The nodes about the eye, and the blocks offered, arrive.
      for (let i = 0; i < 5; i++) {
        editor.tick();
        await editor.idle();
      }
      return editor;
    },
    click(button: number) {
      canvas.dispatchEvent(new MouseEvent('mousedown', { button, bubbles: true }));
    },
  };
}

const cutBoxes = (m: StandardMaterial) => (m.pluginManager?.getPlugin<{ boxes(): number[][] }>('DigCut')?.boxes() ?? []);

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the planet editor', () => {
  it('asks again for a block’s icon that fails to arrive, waiting longer each time, and gives up after a few', async () => {
    const r = rig();
    const e = await r.start();
    const icon = [...document.querySelectorAll('img')].find((i) => i.src.endsWith('/area/r/block/a%3Astone.png'));
    expect(icon).toBeDefined();
    const src = icon!.src;
    // Each time the image's address is set it is asked for again: count those.
    let asked = 0;
    const own = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!;
    Object.defineProperty(icon!, 'src', { configurable: true, get: () => own.get!.call(icon), set: (v: string) => (asked++, own.set!.call(icon, v)) });
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      icon!.dispatchEvent(new Event('error'));
      vi.advanceTimersByTime(999);
      expect(asked).toBe(0);
      vi.advanceTimersByTime(1);
      expect(asked).toBe(1);
      expect(icon!.src).toBe(src);
      // Failing again: asked again after twice the wait.
      icon!.dispatchEvent(new Event('error'));
      vi.advanceTimersByTime(1999);
      expect(asked).toBe(1);
      vi.advanceTimersByTime(1);
      expect(asked).toBe(2);
      // And so on, until it gives up.
      for (let i = 0; i < 20; i++) {
        icon!.dispatchEvent(new Event('error'));
        vi.advanceTimersByTime(60_000);
      }
      expect(asked).toBeLessThanOrEqual(8);
    } finally {
      vi.useRealTimers();
    }
    e.dispose();
    r.engine.dispose();
  });

  it('outlines the block under the crosshair within reach', async () => {
    const r = rig();
    const e = await r.start();
    expect(e.state().pointed).toEqual({ block: [0, 0, 0], face: [0, 1, 0], place: [0, 1, 0], name: 'a:dirt' });
    expect(r.scene.getMeshByName('planet-edit-outline')?.isEnabled()).toBe(true);
    // A script shortens the reach to a metre: the ground, 1.1 m below the eye, is out of it.
    r.hints['planet.reach'] = '1';
    e.tick();
    expect(e.state().pointed).toBeNull();
    expect(r.scene.getMeshByName('planet-edit-outline')?.isEnabled()).toBe(false);
    e.dispose();
    r.engine.dispose();
  });

  it('wakes the area on arrival and keeps it awake: a POST to its wake route with the pass, at most once a minute, again every five', async () => {
    // The five minutes are 1.5 s here: long past what starting the rig takes on a busy machine, short enough to wait out.
    const r = rig({ arrive: { everyMs: 1500, atMostEveryMs: 100 } });
    const e = await r.start();
    expect(r.woken).toEqual([{ url: 'https://wos.example/area/r/wake', method: 'POST', auth: 'Bearer T', body: undefined }]);
    // Ticks within the minute send nothing more; past the five minutes, one more.
    for (let i = 0; i < 3; i++) e.tick();
    expect(r.woken).toHaveLength(1);
    await new Promise((ok) => setTimeout(ok, 1600));
    e.tick();
    await e.idle();
    expect(r.woken).toHaveLength(2);
    e.dispose();
    r.engine.dispose();
  });

  it('wakes nothing without a pass, and nothing for an area that names no wake route', async () => {
    const none = rig({ token: null, arrive: { everyMs: 60, atMostEveryMs: 20 } });
    const e1 = await none.start();
    expect(none.woken).toHaveLength(0);
    e1.dispose();
    none.engine.dispose();
    const plain = rig({ arrive: { everyMs: 60, atMostEveryMs: 20 }, wakeRoute: false });
    const e2 = await plain.start();
    expect(plain.woken).toHaveLength(0);
    e2.dispose();
    plain.engine.dispose();
  });

  it('asks for no node documents beyond the map’s edge: an eye in orbit over a region has nothing there to point at', async () => {
    const r = rig({ eye: new Vector3(0.2, 184_752, 0.3) });
    const e = await r.start();
    expect(r.fetched.filter((u) => u.includes('/nodes/'))).toEqual([]);
    expect(e.state().pointed).toBeNull();
    e.dispose();
    r.engine.dispose();
  });

  it('cuts out eight digs the planet has not shown yet, one beside another, each at once', async () => {
    // Waiting on a region that is waking, digs gather: each still shows dug.
    const r = rig();
    const e = await r.start();
    for (let i = 0; i < 8; i++) {
      r.camera.position.set(0.2 + i, 1.6, 0.3);
      r.camera.setTarget(new Vector3(0.2 + i, -10, 0.30001));
      r.camera.getViewMatrix(true);
      e.tick();
      await e.idle();
      r.click(0);
      await e.idle();
    }
    expect(cutBoxes(r.ground)).toHaveLength(8);
    expect(new Set(cutBoxes(r.ground).map((b) => b.join(',')))).toEqual(new Set(Array.from({ length: 8 }, (_, i) => `${i},0,0`)));
    e.dispose();
    r.engine.dispose();
  });

  it('draws the things the planet’s room says move in the area about the visitor, under that area', async () => {
    const r = rig();
    const e = await r.start();
    const sock = r.sockets[0]!;
    sock.fire('open');
    sock.fire('message', encodeFrame({ v: PROTOCOL_VERSION, type: 'session/welcome', body: { session: 'planet', member: 2, epoch: 1, world_seq: 0, snapshot_from: 'x', roster: [] } }));
    const train = { id: 'w1', kind: 'advtrains:engine_japan', pos: [3, 1, -2], yaw: 0, box: [-1, -0.5, -2, 1, 2.5, 2] };
    sock.fire('message', encodeFrame({ v: PROTOCOL_VERSION, type: 'op/apply', body: { epoch: 1, seq: 1, path: 'planet/area/r/objects', intent: { area: 'r', at: Date.now(), objects: [train] }, wid: 'w' } }));
    e.tick();
    const drawn = r.scene.getMeshByName('planet-thing-w1');
    expect(drawn?.parent).toBe(r.node);
    expect(drawn?.position.asArray()).toEqual([3, 1, -2]);
    // Not a chunk's change: nothing is drawn again for it.
    await e.idle();
    expect(r.reloaded).toEqual([]);
    e.dispose();
    expect(r.scene.getMeshByName('planet-thing-w1')).toBeNull();
    r.engine.dispose();
  });

  it('digs on the primary button: the hole shows at once, the planet is asked, and the region’s change replaces the guess', async () => {
    const r = rig();
    const e = await r.start();
    r.click(0);
    // Within the frame: the dug block is cut out of the chunks drawn.
    expect(cutBoxes(r.ground)).toEqual([[0, 0, 0]]);
    await e.idle();
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0]).toMatchObject({ url: 'https://wos.example/area/r/node/0_0_0', method: 'DELETE' });
    expect(r.sent[0]!.headers.get('if-match')).toBe('"a:dirt"');
    expect(r.sent[0]!.headers.get('authorization')).toBe('Bearer T');
    expect(r.acts.at(-1)).toEqual({ name: 'planet.edit', data: { op: 'dig', x: 0, y: 0, z: 0, node: 'a:dirt', result: 'applied' } });
    // The room tells of the mapblock's change, now in the planet's map: it is drawn again, and the guess goes once it is.
    r.dug.add('0,0,0');
    const sock = r.sockets[0]!;
    sock.fire('open');
    sock.fire('message', encodeFrame({ v: PROTOCOL_VERSION, type: 'session/welcome', body: { session: 'planet', member: 2, epoch: 1, world_seq: 0, snapshot_from: 'x', roster: [] } }));
    sock.fire('message', encodeFrame({ v: PROTOCOL_VERSION, type: 'op/apply', body: { epoch: 1, seq: 1, path: 'planet/area/r/chunk/0/0/0', intent: { version: 7 }, wid: 'w' } }));
    await e.idle();
    // Its own chunk first, then those whose solid blocks the hole uncovers a face of (the dug block is at a corner).
    expect(r.reloaded[0]).toBe('0_0_0');
    expect(new Set(r.reloaded)).toEqual(new Set(['0_0_0', '0_-16_0', '-16_0_0', '0_0_-16']));
    expect(cutBoxes(r.ground)).toEqual([]);
    e.dispose();
    r.engine.dispose();
  });

  it('where no room tells of the change, draws the edited chunk again until the planet’s blocks show it, the guess kept till then', async () => {
    const r = rig({ confirm: { firstMs: 5, everyMs: 5, forgetMs: 5_000 } });
    const e = await r.start();
    r.click(0);
    await e.idle();
    // The region has not saved the dig yet: each drawing still has the block, and the hole stays shown.
    for (let i = 0; i < 200 && r.reloaded.length < 3; i++) {
      await new Promise((done) => setTimeout(done, 5));
      await e.idle();
    }
    expect(r.reloaded.length).toBeGreaterThanOrEqual(3);
    expect(cutBoxes(r.ground)).toEqual([[0, 0, 0]]);
    // Now it has: the next drawing shows it, the guess goes, and the chunk is not drawn again.
    r.dug.add('0,0,0');
    for (let i = 0; i < 200 && cutBoxes(r.ground).length > 0; i++) {
      await new Promise((done) => setTimeout(done, 5));
      await e.idle();
    }
    expect(cutBoxes(r.ground)).toEqual([]);
    const drawn = r.reloaded.length;
    await new Promise((done) => setTimeout(done, 40));
    await e.idle();
    expect(r.reloaded).toHaveLength(drawn);
    e.dispose();
    r.engine.dispose();
  });

  it('draws a mapblock again for every change the room tells after the shell joins, of its own region only', async () => {
    const r = rig();
    const e = await r.start();
    const sock = r.sockets[0]!;
    sock.fire('open');
    // The room had told 185 changes before this shell joined; its welcome says so.
    sock.fire('message', encodeFrame({ v: PROTOCOL_VERSION, type: 'session/welcome', body: { session: 'planet', member: 2, epoch: 0, world_seq: 185, snapshot_from: 'x', roster: [] } }));
    sock.fire('message', encodeFrame({ v: PROTOCOL_VERSION, type: 'op/apply', body: { epoch: 0, seq: 186, path: 'planet/area/r/chunk/1/0/0', intent: { version: 9 }, wid: 'w' } }));
    sock.fire('message', encodeFrame({ v: PROTOCOL_VERSION, type: 'op/apply', body: { epoch: 0, seq: 187, path: 'planet/area/r/chunk/2/0/0', intent: { version: 10 }, wid: 'w' } }));
    // Another region's change is not drawn here.
    sock.fire('message', encodeFrame({ v: PROTOCOL_VERSION, type: 'op/apply', body: { epoch: 0, seq: 188, path: 'planet/area/other/chunk/3/0/0', intent: { version: 11 }, wid: 'w' } }));
    await e.idle();
    expect(r.reloaded).toEqual(['16_0_0', '32_0_0']);
    e.dispose();
    r.engine.dispose();
  });

  it('draws a mapblock told of many times at once no more than twice, and not again for a change it has already drawn', async () => {
    const r = rig();
    const e = await r.start();
    const sock = r.sockets[0]!;
    sock.fire('open');
    sock.fire('message', encodeFrame({ v: PROTOCOL_VERSION, type: 'session/welcome', body: { session: 'planet', member: 2, epoch: 0, world_seq: 0, snapshot_from: 'x', roster: [] } }));
    for (let i = 1; i <= 20; i++) sock.fire('message', encodeFrame({ v: PROTOCOL_VERSION, type: 'op/apply', body: { epoch: 0, seq: i, path: 'planet/area/r/chunk/1/0/0', intent: { version: i }, wid: 'w' } }));
    await e.idle();
    expect(r.reloaded.length).toBeGreaterThanOrEqual(1);
    expect(r.reloaded.length).toBeLessThanOrEqual(2);
    const drawn = r.reloaded.length;
    // A change at a version already drawn is not drawn again.
    sock.fire('message', encodeFrame({ v: PROTOCOL_VERSION, type: 'op/apply', body: { epoch: 0, seq: 21, path: 'planet/area/r/chunk/1/0/0', intent: { version: 5 }, wid: 'w' } }));
    await e.idle();
    expect(r.reloaded).toHaveLength(drawn);
    e.dispose();
    r.engine.dispose();
  });

  it('keeps the guess while the planet’s blocks do not show the change yet, and lets it go once they do', async () => {
    const r = rig();
    const e = await r.start();
    r.click(0);
    await e.idle();
    const sock = r.sockets[0]!;
    sock.fire('open');
    sock.fire('message', encodeFrame({ v: PROTOCOL_VERSION, type: 'session/welcome', body: { session: 'planet', member: 2, epoch: 0, world_seq: 0, snapshot_from: 'x', roster: [] } }));
    // Another change in the same mapblock is told first, before this dig is in the planet's map.
    sock.fire('message', encodeFrame({ v: PROTOCOL_VERSION, type: 'op/apply', body: { epoch: 0, seq: 1, path: 'planet/area/r/chunk/0/0/0', intent: { version: 1 }, wid: 'w' } }));
    await e.idle();
    expect(cutBoxes(r.ground)).toEqual([[0, 0, 0]]);
    e.tick();
    expect(e.state().pointed?.block).not.toEqual([0, 0, 0]);
    // Now the map has it.
    r.dug.add('0,0,0');
    sock.fire('message', encodeFrame({ v: PROTOCOL_VERSION, type: 'op/apply', body: { epoch: 0, seq: 2, path: 'planet/area/r/chunk/0/0/0', intent: { version: 2 }, wid: 'w' } }));
    await e.idle();
    expect(cutBoxes(r.ground)).toEqual([]);
    e.tick();
    // Pointing down the hole at the block under it.
    expect(e.state().pointed?.block).toEqual([0, -1, 0]);
    e.dispose();
    r.engine.dispose();
  });

  it('places on the secondary button the chosen block on the outlined face, drawn at once', async () => {
    // Looking down at the top of block (2, 0, 0), two blocks ahead.
    const r = rig({ target: new Vector3(2, 0.5, 0) });
    const e = await r.start();
    expect(e.state().pointed).toMatchObject({ block: [2, 0, 0], place: [2, 1, 0] });
    r.click(2);
    const guess = r.scene.getMeshByName('planet-edit-place');
    expect(guess?.isEnabled()).toBe(true);
    expect(guess!.position.asArray()).toEqual([2, 1, 0]);
    await e.idle();
    expect(r.sent[0]).toMatchObject({ url: 'https://wos.example/area/r/node/2_1_0', method: 'PUT', body: { node: 'a:stone', variant: 0 } });
    expect(r.sent[0]!.headers.get('if-match')).toBe('"air"');
    // The next block on the bar: a number key picks it.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '2' }));
    expect(e.state().selected).toBe('a:wood');
    e.dispose();
    r.engine.dispose();
  });

  it('builds on a part-block: it shows whole at once, the planet is told what was built on, and a fill the planet did not make goes', async () => {
    const answers: unknown[] = [{ applied: true, node: 'a:stone', filled: 'a:dirt' }, { applied: true, node: 'a:stone' }];
    // Looking down at the top of the ramp at (2, 0, 0).
    const r = rig({ target: new Vector3(2, 0.5, 0), ramps: ['2,0,0'], answer: () => new Response(JSON.stringify(answers.shift()), { status: 200 }) });
    const e = await r.start();
    expect(e.state().pointed).toMatchObject({ block: [2, 0, 0], place: [2, 1, 0], name: 'a:ramp' });
    const fills = () => r.scene.meshes.filter((m) => m.name === 'planet-edit-fill' && !m.isDisposed());
    r.click(2);
    // Within the frame: the block placed, and the ramp under it drawn whole, as the block it is.
    expect(fills().map((m) => m.position.asArray())).toEqual([[2, 0, 0]]);
    await e.idle();
    expect(r.sent[0]!.body).toMatchObject({ node: 'a:stone', on: { at: [2, 0, 0], node: 'a:ramp' } });
    // The planet made it whole: the guess stays until its blocks show it.
    expect(fills()).toHaveLength(1);
    const sock = r.sockets[0]!;
    sock.fire('open');
    sock.fire('message', encodeFrame({ v: PROTOCOL_VERSION, type: 'session/welcome', body: { session: 'planet', member: 2, epoch: 0, world_seq: 0, snapshot_from: 'x', roster: [] } }));
    r.ramps.delete('2,0,0');
    sock.fire('message', encodeFrame({ v: PROTOCOL_VERSION, type: 'op/apply', body: { epoch: 0, seq: 1, path: 'planet/area/r/chunk/0/0/0', intent: { version: 1 }, wid: 'w' } }));
    await e.idle();
    expect(fills()).toHaveLength(0);
    e.dispose();
    r.engine.dispose();

    // Built on where the planet leaves the ramp as it was (its own rule, or the ramp changed): the whole one shown
    // goes as the answer comes, and so does it where the place is refused.
    for (const answer of [{ status: 200, body: { applied: true, node: 'a:stone' } }, { status: 403, body: { reason: 'protected' } }]) {
      const again = rig({ target: new Vector3(2, 0.5, 0), ramps: ['2,0,0'], answer: () => new Response(JSON.stringify(answer.body), { status: answer.status }) });
      const ae = await again.start();
      const shown = () => again.scene.meshes.filter((m) => m.name === 'planet-edit-fill' && !m.isDisposed());
      again.click(2);
      expect(shown(), JSON.stringify(answer)).toHaveLength(1);
      await ae.idle();
      expect(shown(), JSON.stringify(answer)).toHaveLength(0);
      ae.dispose();
      again.engine.dispose();
    }
  });

  it('points at a ramp whose drawn top rises into the block over it where the crosshair meets that top, not at the block behind', async () => {
    // A ramp at (0, 0, 0) rising to 1.2, drawn into (0, 1, 0), with ground at (1, 1, 0) behind it; the eye sees the
    // ramp's rising side at (-0.5, 1.05, 0).
    const r = rig({
      ramps: ['0,0,0'],
      raised: ['1,1,0'],
      eye: new Vector3(-2, 1.5, 0),
      target: new Vector3(1, 0.6, 0),
      drawn: [
        { at: [0, 0.35, 0], size: [1, 1.7, 1] },
        { at: [1, 1, 0], size: [1, 1, 1] },
      ],
    });
    const e = await r.start();
    e.tick();
    expect(e.state().pointed).toMatchObject({ block: [0, 0, 0], face: [-1, 0, 0] });
    e.dispose();
    r.engine.dispose();
  });

  it('shows a dug block’s hole at once with walls in the looks of the blocks about it, not a black gap', async () => {
    const r = rig();
    const e = await r.start();
    r.click(0);
    // Within the frame: a wall for each whole block about (0, 0, 0) — below and the four sides; above is air.
    const hole = r.scene.getMeshByName('planet-edit-hole');
    expect(hole?.isEnabled()).toBe(true);
    const walls = hole!.getChildMeshes();
    expect(walls).toHaveLength(5);
    // Every wall starts in the one plain look (drawn this frame), each wanting the dirt's pictured look once ready.
    expect(new Set(walls.map((w) => w.material?.name))).toEqual(new Set(['planet-edit-plain']));
    expect(new Set(walls.map((w) => (w.metadata as { wants?: { name: string } } | null)?.wants?.name))).toEqual(new Set(['planet-edit-wall-a:dirt']));
    await e.idle();
    e.dispose();
    r.engine.dispose();
  });

  it('draws walls for a dug part-block too, the block under it among them, whose top the chunks drew nowhere, and lights a hole’s walls as the chunks are lit', async () => {
    const r = rig({ ramps: ['0,0,0'] });
    const e = await r.start();
    r.click(0);
    const walls = r.scene.getMeshByName('planet-edit-hole')?.getChildMeshes() ?? [];
    expect(walls.some((w) => w.position.y < -0.4)).toBe(true);
    await e.idle();
    e.dispose();
    r.engine.dispose();
    // A whole block's hole: its walls are lit by the scene, not glowing in their pictures' own light.
    const w = rig();
    const f = await w.start();
    w.click(0);
    const wall = w.scene.getMeshByName('planet-edit-hole')!.getChildMeshes()[0]!.material as StandardMaterial;
    expect(wall.disableLighting).toBe(false);
    expect(wall.emissiveTexture).toBeNull();
    await f.idle();
    f.dispose();
    w.engine.dispose();
  });

  it('outlines a part-block only as high as it is drawn, so a low one is not outlined as the block over it', async () => {
    // A part-block at (0, 0, 0) a quarter high: drawn from -0.5 to -0.25. The eye looks straight down at it.
    const r = rig({ ramps: ['0,0,0'], drawn: [{ at: [0, -0.375, 0], size: [1, 0.25, 1] }] });
    const e = await r.start();
    e.tick();
    expect(e.state().pointed).toMatchObject({ block: [0, 0, 0] });
    const outline = r.scene.getMeshByName('planet-edit-outline')!;
    const { min, max } = outline.getHierarchyBoundingVectors(true);
    expect(min.y).toBeCloseTo(-0.5, 1);
    expect(max.y).toBeCloseTo(-0.25, 1);
    e.dispose();
    r.engine.dispose();
  });

  it('outlines a slope rising to one corner as high as it stands at its middle, not as the whole block over it', async () => {
    // A part-block at (0, 0, 0) drawn a quarter high, but for a post at one corner rising to its top.
    const r = rig({
      ramps: ['0,0,0'],
      drawn: [
        { at: [0, -0.375, 0], size: [1, 0.25, 1] },
        { at: [0.4, 0, 0.4], size: [0.2, 1, 0.2] },
      ],
    });
    const e = await r.start();
    e.tick();
    expect(e.state().pointed).toMatchObject({ block: [0, 0, 0] });
    const { max } = r.scene.getMeshByName('planet-edit-outline')!.getHierarchyBoundingVectors(true);
    expect(max.y).toBeCloseTo(-0.25, 1);
    e.dispose();
    r.engine.dispose();
  });

  it('outlines a part-block drawn at or just under its floor (a shore cap at the water) as a thin slab at its floor', async () => {
    // A part-block at (0, 0, 0) over water, drawn with its top at -0.6, a little under its floor.
    const r = rig({ ramps: ['0,0,0'], water: ['0,-1,0'], drawn: [{ at: [0, -0.7, 0], size: [1, 0.2, 1] }] });
    const e = await r.start();
    e.tick();
    expect(e.state().pointed).toMatchObject({ block: [0, 0, 0] });
    const { max } = r.scene.getMeshByName('planet-edit-outline')!.getHierarchyBoundingVectors(true);
    expect(max.y).toBeLessThan(-0.35);
    e.dispose();
    r.engine.dispose();
  });

  it('points at the sunk part-block whose drawn top the crosshair meets, not at one whose empty top the ray only crosses', async () => {
    // Shore caps at (0, 0, 0) and (1, 0, 0) over water, both drawn at -0.6. The eye, low and to the side, looks at the
    // drawn top of (1, 0, 0); on its way its ray crosses the empty top of (0, 0, 0).
    const r = rig({
      ramps: ['0,0,0', '1,0,0'],
      water: ['0,-1,0', '1,-1,0'],
      eye: new Vector3(-1.5, 0.4, 0),
      target: new Vector3(1, -0.6, 0),
      drawn: [
        { at: [0, -0.7, 0], size: [1, 0.2, 1] },
        { at: [1, -0.7, 0], size: [1, 0.2, 1] },
      ],
    });
    const e = await r.start();
    e.tick();
    expect(e.state().pointed).toMatchObject({ block: [1, 0, 0], face: [0, 1, 0] });
    e.dispose();
    r.engine.dispose();
  });

  it('points at nothing where the ray crosses only a part-block’s empty top and meets what is drawn beyond reach', async () => {
    // A shore cap at (0, 0, 0) drawn at -0.6; the drawn ground the crosshair meets is 6 m off, past the 5 m reach.
    const r = rig({
      ramps: ['0,0,0'],
      water: ['0,-1,0'],
      eye: new Vector3(-2, 1, 0),
      target: new Vector3(4, -0.6, 0),
      drawn: [
        { at: [0, -0.7, 0], size: [1, 0.2, 1] },
        { at: [4, -0.7, 0], size: [1, 0.2, 1] },
      ],
    });
    const e = await r.start();
    e.tick();
    expect(e.state().pointed).toBeNull();
    e.dispose();
    r.engine.dispose();
  });

  it('draws the outline light while the eye is under water, where black would not show', async () => {
    const r = rig({ water: ['0,1,0', '0,2,0'] });
    const e = await r.start();
    e.tick();
    expect(e.state().pointed).toMatchObject({ block: [0, 0, 0] });
    const lit = () => (r.scene.getMaterialByName('planet-edit-outline') as StandardMaterial).emissiveColor.r;
    expect(lit()).toBeGreaterThan(0.5);
    e.dispose();
    r.engine.dispose();
  });

  it('points past a low part-block’s empty top at the block the crosshair meets behind it', async () => {
    // A part-block at (0, 1, 0) a quarter high, drawn to 0.75; the eye looks over it at the ground at (1, 1, 0).
    const r = rig({
      ramps: ['0,1,0'],
      raised: ['1,1,0'],
      eye: new Vector3(-2, 2, 0),
      target: new Vector3(1, 1.1, 0),
      drawn: [
        { at: [0, 0.625, 0], size: [1, 0.25, 1] },
        { at: [1, 1, 0], size: [1, 1, 1] },
      ],
    });
    const e = await r.start();
    e.tick();
    expect(e.state().pointed).toMatchObject({ block: [1, 1, 0], face: [-1, 0, 0] });
    e.dispose();
    r.engine.dispose();
  });

  it('cuts a dug block’s own faces out, but not the faces about its hole, which lie on the same planes facing in', async () => {
    const { selectDigCutCode } = await import('../../src/scene/planet/editChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const code = selectDigCutCode(kind).fragment;
      // Which way a face on the block's boundary faces decides it: out of the block, cut; into it, kept.
      expect(code).toMatch(/vNormalW/);
      expect(code).toMatch(/dot\(/);
    }
  });

  it('keeps the bar’s pictures across its redrawings, so a slot drawn again shows its picture at once, not a blank cell', async () => {
    const r = rig();
    const e = await r.start();
    e.tick();
    const bar = document.querySelector('[data-planet-bar]') as HTMLElement;
    const before = [...bar.querySelectorAll('img')];
    expect(before.length).toBeGreaterThan(0);
    // The bar drawn again, for another slot of the bar chosen.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '2' }));
    e.tick();
    const after = [...bar.querySelectorAll('img')];
    expect(after.length).toBe(before.length);
    expect(after.every((img, i) => img === before[i])).toBe(true);
    e.dispose();
    r.engine.dispose();
  });

  describe('placing onto what a block takes the place of (#799)', () => {
    it('places onto a plant in the plant’s own block, expecting the plant, with no fill', async () => {
      // Grass at (0, 1, 0) on the ground, the eye two blocks off looking down at it (not standing on it).
      const r = rig({ plants: ['0,1,0'], eye: new Vector3(2.2, 2.6, 0.3), target: new Vector3(0, 1, 0.3) });
      const e = await r.start();
      e.tick();
      expect(e.state().pointed).toMatchObject({ block: [0, 1, 0], name: 'a:grass' });
      r.click(2);
      // The guess stands where the grass was.
      expect(r.scene.getMeshByName('planet-edit-place')!.position.asArray().map(Math.round)).toEqual([0, 1, 0]);
      await e.idle();
      expect(r.sent[0]).toMatchObject({ method: 'PUT', url: 'https://wos.example/area/r/node/0_1_0' });
      expect(r.sent[0]!.headers.get('if-match')).toBe('"a:grass"');
      expect((r.sent[0]!.body as { on?: unknown }).on).toBeUndefined();
      e.dispose();
      r.engine.dispose();
    });
  });

  describe('round 6, the founder’s shore (#799)', () => {
    it('draws the chunk under a dug block at a chunk seam again before letting the hole’s floor go, so the hole has a bottom', async () => {
      // (0, 0, 0) is the lowest layer of its chunk: the block under it is in the chunk below, whose top face was never
      // drawn while the dug block covered it.
      const r = rig({ confirm: { firstMs: 5, everyMs: 20, forgetMs: 5_000 } });
      const e = await r.start();
      r.click(0);
      await e.idle();
      r.dug.add('0,0,0');
      for (let i = 0; i < 40 && cutBoxes(r.ground).length > 0; i++) {
        await new Promise((done) => setTimeout(done, 5));
        await e.idle();
      }
      expect(cutBoxes(r.ground)).toEqual([]);
      // The chunks whose solid blocks the hole uncovers a face of: under it, and the two beside it at this corner.
      expect(new Set(r.reloaded)).toEqual(new Set(['0_0_0', '0_-16_0', '-16_0_0', '0_0_-16']));
      e.dispose();
      r.engine.dispose();
    });

    it('lights a guess and a hole’s walls from all sides, as the planet’s blocks are lit, not black away from the sun', async () => {
      const r = rig({ target: new Vector3(2, 0.5, 0) });
      const e = await r.start();
      r.click(2);
      const look = r.scene.getMeshByName('planet-edit-place')!.material as StandardMaterial;
      expect(look.emissiveColor.r).toBeGreaterThan(0.15);
      expect(look.emissiveColor.r).toBeLessThan(0.7);
      await e.idle();
      e.dispose();
      r.engine.dispose();
    });

    it('marks the water’s top with a flat square at the surface, not a block’s outline, and only where a block can be placed', async () => {
      const r = rig({ water: ['0,1,0', '0,2,0', '0,3,0'], eye: new Vector3(0.2, 6.5, 0.3) });
      const e = await r.start();
      e.tick();
      expect(e.state().pointed).toMatchObject({ block: [0, 3, 0], liquid: true });
      const { min, max } = r.scene.getMeshByName('planet-edit-outline')!.getHierarchyBoundingVectors(true);
      expect(max.y - min.y).toBeLessThan(0.2);
      expect(max.y).toBeCloseTo(3.5, 1);
      e.dispose();
      r.engine.dispose();
      // A world that lets visitors dig but not place: nothing is marked on the water.
      const d = rig({ water: ['0,1,0', '0,2,0', '0,3,0'], eye: new Vector3(0.2, 6.5, 0.3), hints: { 'planet.edit': 'dig' } });
      const f = await d.start();
      f.tick();
      expect(f.state().pointed).toBeNull();
      expect(d.scene.getMeshByName('planet-edit-outline')?.isEnabled()).toBe(false);
      f.dispose();
      d.engine.dispose();
    });
  });

  describe('round 5, the founder’s black holes (#799)', () => {
    it('draws a placed block’s guess lit as the chunks are, plain before its picture comes, so it does not change look when the chunk takes it', async () => {
      const r = rig({ target: new Vector3(2, 0.5, 0) });
      const e = await r.start();
      r.click(2);
      const look = r.scene.getMeshByName('planet-edit-place')!.material as StandardMaterial;
      expect(look.disableLighting).toBe(false);
      expect(look.name).toBe('planet-edit-plain');
      expect(look.emissiveColor.r).toBeGreaterThan(0.1);
      await e.idle();
      e.dispose();
      r.engine.dispose();
    });

    it('draws a hole’s walls at once in a plain colour, ready before their pictures come, which are put on when they do', async () => {
      const r = rig();
      const e = await r.start();
      r.click(0);
      const wall = r.scene.getMeshByName('planet-edit-hole')!.getChildMeshes()[0]!;
      const look = wall.material as StandardMaterial;
      // The one plain look every wall and guess starts in, its shader built when the editor started: it draws the frame
      // the hole is dug. The block's own pictured look replaces it once that is ready, which takes frames.
      expect(look.name).toBe('planet-edit-plain');
      expect(look.diffuseTexture).toBeNull();
      expect(look.diffuseColor.r).toBeGreaterThan(0.2);
      expect(r.compiled[0]).toBe('planet-edit-plain');
      // The pictured look was made while the pointer rested on the block; the wall wants it once its picture has come.
      expect(r.scene.getMaterialByName('planet-edit-wall-a:dirt')).not.toBeNull();
      expect((wall.metadata as { wants?: StandardMaterial } | null)?.wants?.name).toBe('planet-edit-wall-a:dirt');
      await e.idle();
      e.dispose();
      r.engine.dispose();
    });

    it('walls a hole against a part-block neighbour too, and plainly where the neighbour’s blocks are not known yet', async () => {
      // A quarter-high ramp at (1, 0, 0) beside the block dug at (0, 0, 0): the chunk drew no face between them. Its
      // wall is only as high as the ramp is drawn, from the floor: a wall a whole block high would stand over the ramp.
      const r = rig({ ramps: ['1,0,0'], drawn: [{ at: [1, -0.375, 0], size: [1, 0.25, 1] }] });
      const e = await r.start();
      e.tick();
      r.click(0);
      const walls = r.scene.getMeshByName('planet-edit-hole')!.getChildMeshes();
      const side = walls.find((w) => w.position.x > 0.4)!;
      expect(side).toBeDefined();
      expect(side.scaling.y).toBeCloseTo(0.25, 1);
      expect(side.position.y).toBeCloseTo(-0.375, 1);
      await e.idle();
      e.dispose();
      r.engine.dispose();
    });

  });

  describe('round 4 of review and sweep (#799)', () => {
    it('has the walls’ looks of the blocks about the pointed one ready before the dig, their pictures loading meanwhile', async () => {
      const r = rig();
      const e = await r.start();
      e.tick();
      expect(e.state().pointed?.block).toEqual([0, 0, 0]);
      expect(r.scene.getMaterialByName('planet-edit-wall-a:dirt')).not.toBeNull();
      e.dispose();
      r.engine.dispose();
    });
  });

  describe('round 3 of review and sweep (#799)', () => {
    it('asks again for nodes it could not read again, keeping what it had meanwhile', async () => {
      const r = rig();
      const e = await r.start();
      e.tick();
      expect(e.state().pointed?.block).toEqual([0, 0, 0]);
      // A change told while the map is being written: its nodes cannot be read then.
      r.nodesFail(1);
      r.dug.add('0,0,0');
      const sock = r.sockets[0]!;
      sock.fire('open');
      sock.fire('message', encodeFrame({ v: PROTOCOL_VERSION, type: 'session/welcome', body: { session: 'planet', member: 2, epoch: 0, world_seq: 0, snapshot_from: 'x', roster: [] } }));
      sock.fire('message', encodeFrame({ v: PROTOCOL_VERSION, type: 'op/apply', body: { epoch: 0, seq: 1, path: 'planet/area/r/chunk/0/0/0', intent: { version: 1 }, wid: 'w' } }));
      await e.idle();
      // Still pointed at what it had; asked again a little later, it sees the dig.
      e.tick();
      expect(e.state().pointed?.block).toEqual([0, 0, 0]);
      await new Promise((done) => setTimeout(done, 2_100));
      for (let i = 0; i < 3; i++) {
        e.tick();
        await e.idle();
      }
      expect(e.state().pointed?.block).toEqual([0, -1, 0]);
      e.dispose();
      r.engine.dispose();
    });

    it('cuts a dug part-block tall only where nothing solid stands over it', async () => {
      // A ramp at (0, 0, 0) under a whole block at (0, 1, 0), seen side on from a hole at (-1, 0, 0).
      const r = rig({ ramps: ['0,0,0'], raised: ['0,1,0'], eye: new Vector3(-1.6, 0.1, 0), target: new Vector3(0, 0.1, 0) });
      r.dug.add('15,0,0');
      const e = await r.start();
      for (let i = 0; i < 3; i++) {
        e.tick();
        await e.idle();
      }
      expect(e.state().pointed?.block).toEqual([0, 0, 0]);
      r.click(0);
      const plugin = r.ground.pluginManager?.getPlugin<{ tall(): boolean[] }>('DigCut');
      expect(plugin?.tall()).toEqual([false]);
      await e.idle();
      e.dispose();
      r.engine.dispose();
    });

    it('draws the outline over the rest only from the air through water’s surface, not from under the water', async () => {
      const r = rig({ water: ['0,1,0', '0,2,0'] });
      const e = await r.start();
      e.tick();
      const look = r.scene.getMaterialByName('planet-edit-outline') as StandardMaterial;
      expect(look.emissiveColor.r).toBeGreaterThan(0.5);
      expect(look.depthFunction).toBe(0);
      e.dispose();
      r.engine.dispose();
    });

    it('drops a queued place whose block, once the edit before it is answered, is whole and solid', async () => {
      let release!: () => void;
      const held = new Promise<void>((done) => (release = done));
      const r = rig({
        target: new Vector3(2, 0.5, 0),
        answer: (s) => (s.method === 'DELETE' ? held.then(() => new Response(JSON.stringify({ reason: 'protected' }), { status: 403 })) : new Response(JSON.stringify({ applied: true, node: 'a:stone' }), { status: 200 })) as unknown as Response,
      });
      const e = await r.start();
      e.tick();
      // Dig (2, 0, 0); while it waits, place into the hole it leaves.
      r.click(0);
      e.tick();
      expect(e.state().pointed).toMatchObject({ place: [2, 0, 0] });
      r.click(2);
      release();
      await e.idle();
      expect(r.sent.map((s) => s.method)).toEqual(['DELETE']);
      e.dispose();
      r.engine.dispose();
    });
  });

  describe('round 2 of review and sweep (#799)', () => {
    it('draws a placed block’s guess a hair over the block’s faces, so the chunk drawn with it in does not show through', async () => {
      const r = rig({ target: new Vector3(2, 0.5, 0) });
      const e = await r.start();
      r.click(2);
      const box = r.scene.getMeshByName('planet-edit-place')!;
      expect(box.scaling.x).toBeGreaterThan(1);
      await e.idle();
      e.dispose();
      r.engine.dispose();
    });

    it('sends a dig queued behind a place expecting what the place left there, not what was there at the click', async () => {
      let release!: () => void;
      const held = new Promise<void>((done) => (release = done));
      const r = rig({
        ramps: ['0,0,0'],
        eye: new Vector3(-1.2, 1.9, 0),
        target: new Vector3(0, -0.2, 0),
        drawn: [{ at: [0, -0.375, 0], size: [1, 0.25, 1] }],
        answer: (s) =>
          (s.method === 'PUT'
            ? held.then(() => new Response(JSON.stringify({ applied: true, node: 'a:stone', filled: 'a:dirt' }), { status: 200 }))
            : new Response(JSON.stringify({ applied: true, node: 'air' }), { status: 200 })) as unknown as Response,
      });
      r.dug.add('15,0,0');
      const e = await r.start();
      e.tick();
      r.click(2);
      // The ramp's side, from the hole beside it, while the place is still unanswered.
      r.camera.position.set(-1.6, 0.1, 0);
      r.camera.setTarget(new Vector3(0, 0.1, 0));
      // The nodes about the eye there arrive (the place's answer still held).
      for (let i = 0; i < 3; i++) {
        e.tick();
        await new Promise((done) => setTimeout(done, 5));
      }
      e.tick();
      expect(e.state().pointed).toMatchObject({ block: [0, 0, 0] });
      r.click(0);
      release();
      await e.idle();
      const dig = r.sent.find((s) => s.method === 'DELETE')!;
      expect(dig.headers.get('if-match')).toBe('"a:dirt"');
      e.dispose();
      r.engine.dispose();
    });

    it('cuts a dug part-block out up to where a ramp may rise, over its own block', async () => {
      const r = rig({ ramps: ['0,0,0'] });
      const e = await r.start();
      r.click(0);
      const plugin = r.ground.pluginManager?.getPlugin<{ tall(): boolean[] }>('DigCut');
      expect(plugin?.tall()).toEqual([true]);
      await e.idle();
      e.dispose();
      r.engine.dispose();
    });
  });

  describe('round 1 of the founder’s testing (#799)', () => {
    const settle = async (e: { idle(): Promise<void> }, ms: number) => {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        await new Promise((done) => setTimeout(done, 5));
        await e.idle();
      }
    };
    const FAST = { firstMs: 5, everyMs: 20, forgetMs: 5_000 };

    it('never shows an older guess at a block again once a newer one there is confirmed', async () => {
      const r = rig({ target: new Vector3(2, 0.5, 0), confirm: FAST });
      const e = await r.start();
      r.click(2);
      e.tick();
      r.click(0);
      await e.idle();
      // The planet has the place and then the dig: air.
      await settle(e, 120);
      expect(r.scene.getMeshByName('planet-edit-place')?.isEnabled() ?? false).toBe(false);
      expect(cutBoxes(r.ground)).toEqual([]);
      e.tick();
      expect(e.state().pointed?.block).toEqual([2, 0, 0]);
      e.dispose();
      r.engine.dispose();
    });

    it('takes a dig as shown once the block there is no longer the one dug, though water has come in', async () => {
      const r = rig({ confirm: FAST });
      const e = await r.start();
      r.click(0);
      await e.idle();
      r.water.add('0,0,0');
      await settle(e, 80);
      expect(cutBoxes(r.ground)).toEqual([]);
      const drawn = r.reloaded.length;
      await settle(e, 80);
      expect(r.reloaded).toHaveLength(drawn);
      e.dispose();
      r.engine.dispose();
    });

    it('draws a chunk with several edits waiting in it again once at a time, not once for each', async () => {
      const r = rig({ target: new Vector3(2, 0.5, 0), confirm: { firstMs: 5, everyMs: 40, forgetMs: 5_000 } });
      const e = await r.start();
      r.click(0);
      e.tick();
      r.click(0);
      await e.idle();
      await settle(e, 200);
      // One loop: at most one drawing per 40 ms.
      expect(r.reloaded.length).toBeLessThanOrEqual(7);
      e.dispose();
      r.engine.dispose();
    });

    it('keeps a guess when drawing its chunk again failed, though the planet’s blocks show the change', async () => {
      const r = rig({ confirm: FAST });
      r.reloadOk(false);
      const e = await r.start();
      r.click(0);
      await e.idle();
      r.dug.add('0,0,0');
      await settle(e, 80);
      expect(cutBoxes(r.ground)).toEqual([[0, 0, 0]]);
      r.reloadOk(true);
      await settle(e, 80);
      expect(cutBoxes(r.ground)).toEqual([]);
      e.dispose();
      r.engine.dispose();
    });

    it('points at a block just placed on a ramp, not through it at the ramp under it', async () => {
      const r = rig({ ramps: ['0,0,0'], eye: new Vector3(-1.2, 1.9, 0), target: new Vector3(0, -0.2, 0), drawn: [{ at: [0, -0.375, 0], size: [1, 0.25, 1] }] });
      const e = await r.start();
      e.tick();
      expect(e.state().pointed).toMatchObject({ block: [0, 0, 0], face: [0, 1, 0] });
      r.click(2);
      e.tick();
      expect(e.state().pointed).toMatchObject({ block: [0, 1, 0] });
      await e.idle();
      e.dispose();
      r.engine.dispose();
    });

    it('knows a ramp the planet made whole under a place as the whole block it named', async () => {
      const r = rig({
        ramps: ['0,0,0'],
        eye: new Vector3(-1.2, 1.9, 0),
        target: new Vector3(0, -0.2, 0),
        drawn: [{ at: [0, -0.375, 0], size: [1, 0.25, 1] }],
        answer: (s) => new Response(JSON.stringify(s.method === 'PUT' ? { applied: true, node: 'a:stone', filled: 'a:dirt' } : { applied: true, node: 'air' }), { status: 200 }),
      });
      // A hole beside the ramp, at (-1, 0, 0), to look at its side from.
      r.dug.add('15,0,0');
      const e = await r.start();
      e.tick();
      r.click(2);
      await e.idle();
      // Looking at the filled block's side, from the hole beside it.
      r.camera.position.set(-1.6, 0.1, 0);
      r.camera.setTarget(new Vector3(0, 0.1, 0));
      for (let i = 0; i < 3; i++) {
        e.tick();
        await e.idle();
      }
      expect(e.state().pointed).toMatchObject({ block: [0, 0, 0], name: 'a:dirt' });
      e.dispose();
      r.engine.dispose();
    });

    it('measures a part-block’s drawn height again once its chunk is drawn, not keeping a miss', async () => {
      const r = rig({ ramps: ['0,0,0'], drawn: [] });
      const e = await r.start();
      e.tick();
      const top = () => r.scene.getMeshByName('planet-edit-outline')!.getHierarchyBoundingVectors(true).max.y;
      expect(top()).toBeGreaterThan(0.4);
      const m = MeshBuilder.CreateBox('drawn-late', { width: 1, height: 0.25, depth: 1 }, r.scene);
      m.parent = r.node;
      m.position.set(0, -0.375, 0);
      m.material = r.ground;
      r.drawn.push(m);
      e.tick();
      expect(top()).toBeCloseTo(-0.25, 1);
      e.dispose();
      r.engine.dispose();
    });

    it('draws the outline light and over the water where the ray to the pointed block passes through water', async () => {
      const r = rig({ water: ['0,1,0'] });
      const e = await r.start();
      e.tick();
      expect(e.state().pointed).toMatchObject({ block: [0, 0, 0] });
      expect((r.scene.getMaterialByName('planet-edit-outline') as StandardMaterial).emissiveColor.r).toBeGreaterThan(0.5);
      // Drawn after the water and not hidden by its depth, in the scene's own group: another group's depth clearing would
      // let what is drawn after it (the clouds) show through the ground.
      const outline = r.scene.getMeshByName('planet-edit-outline')!;
      const look = r.scene.getMaterialByName('planet-edit-outline') as StandardMaterial;
      expect(outline.renderingGroupId).toBe(0);
      expect(look.needAlphaBlending()).toBe(true);
      expect(look.depthFunction).toBe(519);
      // Out of the water again: tested against what is in front of it as before.
      r.camera.position.set(0.2, 3.6, 0.3);
      r.water.clear();
      e.tick();
      e.dispose();
      r.engine.dispose();
    });

    it('points at the water’s top block where nothing solid is within reach below it, and places into it', async () => {
      const r = rig({ water: ['0,1,0', '0,2,0', '0,3,0'], eye: new Vector3(0.2, 6.5, 0.3) });
      const e = await r.start();
      e.tick();
      expect(e.state().pointed).toMatchObject({ block: [0, 3, 0], face: [0, 1, 0], place: [0, 3, 0] });
      r.click(0);
      await e.idle();
      expect(r.sent).toEqual([]);
      r.click(2);
      await e.idle();
      expect(r.sent[0]).toMatchObject({ method: 'PUT', url: 'https://wos.example/area/r/node/0_3_0' });
      expect(r.sent[0]!.headers.get('if-match')).toBe('"a:water"');
      e.dispose();
      r.engine.dispose();
    });

    it('sends a place again, once, expecting the water the planet says came in', async () => {
      let n = 0;
      const r = rig({
        target: new Vector3(2, 0.5, 0),
        answer: () => (n++ === 0 ? new Response(JSON.stringify({ reason: 'changed', node: 'a:water' }), { status: 412 }) : new Response(JSON.stringify({ applied: true, node: 'a:stone' }), { status: 200 })),
      });
      const e = await r.start();
      r.click(2);
      // Water flows in meanwhile, as the planet's blocks then say.
      r.water.add('2,1,0');
      await e.idle();
      expect(r.sent.map((s) => s.headers.get('if-match'))).toEqual(['"air"', '"a:water"']);
      expect(r.acts.at(-1)!.data).toMatchObject({ result: 'applied' });
      e.dispose();
      r.engine.dispose();
    });

    it('places nothing into a whole block, whichever face the drawn surface named', async () => {
      const r = rig({
        ramps: ['0,0,0'],
        raised: ['1,1,0'],
        eye: new Vector3(-2, 1.5, 0),
        target: new Vector3(1, 0.6, 0),
        drawn: [
          { at: [0, 0.35, 0], size: [1, 1.7, 1] },
          { at: [1, 1, 0], size: [1, 1, 1] },
        ],
      });
      const e = await r.start();
      e.tick();
      expect(e.state().pointed).toMatchObject({ place: [-1, 0, 0] });
      r.click(2);
      await e.idle();
      expect(r.sent).toEqual([]);
      e.dispose();
      r.engine.dispose();
    });
  });

  it('sends an edit at a block another edit there is still under way for only once that one is answered', async () => {
    // A place on top of (2, 0, 0) answered late, as while a region wakes; a dig of the placed block, made meanwhile,
    // went out at once expecting it while the planet still had air there, and was refused.
    let release!: () => void;
    const held = new Promise<void>((done) => (release = done));
    const r = rig({
      target: new Vector3(2, 0.5, 0),
      answer: (s) =>
        (s.method === 'PUT'
          ? held.then(() => new Response(JSON.stringify({ applied: true, node: 'a:stone' }), { status: 200 }))
          : new Response(JSON.stringify({ applied: true, node: 'air' }), { status: 200 })) as unknown as Response,
    });
    const e = await r.start();
    expect(e.state().pointed).toMatchObject({ block: [2, 0, 0], place: [2, 1, 0] });
    r.click(2);
    e.tick();
    // The place shown: the placed block is what is pointed at, and it is dug.
    expect(e.state().pointed).toMatchObject({ block: [2, 1, 0] });
    r.click(0);
    await new Promise((done) => setTimeout(done, 20));
    expect(r.sent.map((s) => s.method)).toEqual(['PUT']);
    release();
    await e.idle();
    expect(r.sent.map((s) => s.method)).toEqual(['PUT', 'DELETE']);
    expect(r.sent[1]!.headers.get('if-match')).toBe('"a:stone"');
    e.dispose();
    r.engine.dispose();
  });

  it('keeps one edit’s guess at a block when another edit there is refused', async () => {
    let release!: () => void;
    const held = new Promise<void>((done) => (release = done));
    const r = rig({
      target: new Vector3(2, 0.5, 0),
      answer: (s) =>
        (s.method === 'PUT'
          ? held.then(() => new Response(JSON.stringify({ applied: true, node: 'a:stone' }), { status: 200 }))
          : new Response(JSON.stringify({ reason: 'protected' }), { status: 403 })) as unknown as Response,
    });
    const e = await r.start();
    r.click(2);
    e.tick();
    r.click(0);
    release();
    await e.idle();
    e.tick();
    // The dig was sent, and refused; the place, applied, is still shown: the placed block is what is pointed at.
    expect(r.sent.map((s) => s.method)).toEqual(['PUT', 'DELETE']);
    expect(e.state().pointed).toMatchObject({ block: [2, 1, 0] });
    expect(r.scene.getMeshByName('planet-edit-place')?.isEnabled()).toBe(true);
    e.dispose();
    r.engine.dispose();
  });

  it('stops showing a block placed once it is dug, before either is answered', async () => {
    const r = rig({ target: new Vector3(2, 0.5, 0) });
    const e = await r.start();
    r.click(2);
    e.tick();
    expect(r.scene.getMeshByName('planet-edit-place')?.isEnabled()).toBe(true);
    r.click(0);
    expect(r.scene.getMeshByName('planet-edit-place')?.isEnabled() ?? false).toBe(false);
    await e.idle();
    e.dispose();
    r.engine.dispose();
  });

  it('makes a part-block whole only when built on top of it, never against its side', async () => {
    // A hole dug beside the ramp at (2, 0, 0), and the ray down into it meeting the ramp's side.
    const r = rig({ target: new Vector3(2, -0.2, 0.3), ramps: ['2,0,0'] });
    r.dug.add('1,0,0');
    const e = await r.start();
    expect(e.state().pointed).toMatchObject({ block: [2, 0, 0], face: [-1, 0, 0], place: [1, 0, 0], name: 'a:ramp' });
    r.click(2);
    // Built beside it: the ramp is left as it is, nothing drawn over it and the planet not told it was built on.
    expect(r.scene.meshes.filter((m) => m.name === 'planet-edit-fill' && !m.isDisposed())).toHaveLength(0);
    await e.idle();
    expect((r.sent[0]!.body as { on?: unknown }).on).toBeUndefined();
    e.dispose();
    r.engine.dispose();
  });

  it('builds on a whole block as it is: nothing told built on, nothing drawn over it', async () => {
    const r = rig({ target: new Vector3(2, 0.5, 0) });
    const e = await r.start();
    r.click(2);
    expect(r.scene.meshes.filter((m) => m.name === 'planet-edit-fill')).toHaveLength(0);
    await e.idle();
    expect((r.sent[0]!.body as { on?: unknown }).on).toBeUndefined();
    e.dispose();
    r.engine.dispose();
  });

  it('asks again for nodes the planet could not give, a moment later', async () => {
    const r = rig({ nodesFail: 1000 });
    const e = await r.start();
    expect(e.state().pointed).toBeNull();
    // The planet answers again; the editor asks again within a few seconds.
    r.nodesFail(0);
    await new Promise((res) => setTimeout(res, 2200));
    for (let i = 0; i < 3; i++) {
      e.tick();
      await e.idle();
    }
    expect(e.state().pointed).toMatchObject({ block: [0, 0, 0] });
    e.dispose();
    r.engine.dispose();
  }, 20_000);

  it('covers the bar with a notice to sign in, and once signed in through the planet’s issuer, edits', async () => {
    const r = rig({ signIn: true });
    const e = await r.start();
    const notice = document.querySelector<HTMLButtonElement>('[data-planet-sign-in]');
    expect(notice?.textContent).toMatch(/sign in to edit/i);
    expect(e.state().pointed).toBeNull();
    notice!.click();
    await e.idle();
    expect(r.opened).toHaveLength(1);
    const authorize = new URL(r.opened[0]!);
    // Upstream, as the shell's own client, returning to the shell's own page.
    expect(authorize.origin + authorize.pathname).toBe(ENDPOINTS.authorize);
    expect(authorize.searchParams.get('client_id')).toBe(SHELL_CLIENT);
    expect(authorize.searchParams.get('redirect_uri')).toBe(`${SHELL_BASE}signin-done.html`);
    window.dispatchEvent(new MessageEvent('message', { origin: window.location.origin, data: { type: 'sign-in:return', code: 'c1', state: authorize.searchParams.get('state'), error: null } }));
    await e.idle();
    e.tick();
    await e.idle();
    e.tick();
    expect(document.querySelector('[data-planet-sign-in]')).toBeNull();
    expect(e.state().pointed).toMatchObject({ block: [0, 0, 0] });
    // The planet's pass, for this planet and its write origin, is what is kept for it; the upstream token is not.
    expect(Object.fromEntries(r.exchanged[0]!)).toMatchObject({ audience: SIGN_IN.clientId, resource: WRITES });
    expect(JSON.parse(atob(r.kept.getItem(TOKEN_KEY)!.split('.')[1]!))).toMatchObject({ iss: PASSES, aud: SIGN_IN.clientId });
    // Nowhere that outlives the tab holds the upstream token: not the page's local storage, nor where passes are kept.
    const issOf = (v: string) => {
      try {
        return (JSON.parse(atob(v.split('.')[1]!)) as { iss?: unknown }).iss;
      } catch {
        return undefined;
      }
    };
    const upstreamIn = (values: string[]) => values.some((v) => issOf(v) === 'https://id.example/');
    const local: string[] = [];
    for (let i = 0; i < localStorage.length; i++) local.push(localStorage.getItem(localStorage.key(i)!) ?? '');
    expect(upstreamIn(local)).toBe(false);
    expect(upstreamIn([r.kept.getItem(TOKEN_KEY)!])).toBe(false);
    r.click(0);
    await e.idle();
    expect(JSON.parse(atob(r.sent[0]!.headers.get('authorization')!.slice('Bearer '.length).split('.')[1]!))).toMatchObject({ iss: PASSES });
    e.dispose();
    r.engine.dispose();
  });

  it('gets the planet’s pass without asking the visitor again, from a pass issuer already used in this tab', async () => {
    const r = rig({ signIn: true });
    r.pending.setItem(UPSTREAM_KEY, live({ iss: 'https://id.example/', client_id: SHELL_CLIENT }));
    r.pending.setItem('webverse:pass-issuers-used', JSON.stringify([PASSES]));
    const e = await r.start();
    for (let i = 0; i < 3; i++) {
      e.tick();
      await e.idle();
    }
    expect(r.opened).toEqual([]);
    expect(r.exchanged).toHaveLength(1);
    expect(document.querySelector('[data-planet-sign-in]')).toBeNull();
    expect(e.state().pointed).toMatchObject({ block: [0, 0, 0] });
    e.dispose();
    r.engine.dispose();
  });

  it('asks the visitor before using their sign-in with a pass issuer not yet used in this tab, then needs no popup', async () => {
    const r = rig({ signIn: true });
    r.pending.setItem(UPSTREAM_KEY, live({ iss: 'https://id.example/', client_id: SHELL_CLIENT }));
    const e = await r.start();
    for (let i = 0; i < 3; i++) {
      e.tick();
      await e.idle();
    }
    expect(r.exchanged).toEqual([]);
    const notice = document.querySelector<HTMLButtonElement>('[data-planet-sign-in]');
    expect(notice?.textContent).toMatch(/sign in to edit this planet/i);
    notice!.click();
    await e.idle();
    expect(r.opened).toEqual([]);
    expect(r.exchanged).toHaveLength(1);
    e.dispose();
    r.engine.dispose();
  });

  it('never sends the visitor’s sign-in to a pass issuer the shell does not trust, signed in or not, and says it cannot edit there', async () => {
    const r = rig({ signIn: true, passIssuer: 'https://evil.example' });
    r.pending.setItem(UPSTREAM_KEY, live({ iss: 'https://id.example/', client_id: SHELL_CLIENT }));
    r.pending.setItem('webverse:pass-issuers-used', JSON.stringify(['https://evil.example']));
    const e = await r.start();
    for (let i = 0; i < 3; i++) {
      e.tick();
      await e.idle();
    }
    const notice = document.querySelector<HTMLButtonElement>('[data-planet-sign-in]');
    expect(notice?.textContent).toMatch(/can.t sign you in/i);
    notice!.click();
    await e.idle();
    expect(r.opened).toEqual([]);
    expect(r.exchanged).toEqual([]);
    expect(r.fetched.filter((u) => u.includes('evil.example'))).toEqual([]);
    expect(e.state().pointed).toBeNull();
    e.dispose();
    r.engine.dispose();
  });

  it('reads its sign-in from the deployment’s file beside the shell, and returns to the shell’s own page, whatever base the page declares', async () => {
    // The page is a world's, in the world author's folder, which could hold a config and a return page of its own.
    const base = document.createElement('base');
    base.href = 'https://evil.example/w/evil/';
    document.head.appendChild(base);
    const asked: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (u: string) => {
      asked.push(String(u));
      return String(u) === `${SHELL_BASE}webverse.config.json`
        ? new Response(JSON.stringify({ signIn: { issuer: 'https://id.example/', clientId: SHELL_CLIENT, passIssuers: [{ issuer: PASSES, tokenEndpoint: EXCHANGE }] } }))
        : new Response('{"signIn":{"issuer":"https://id.example/","clientId":"x","passIssuers":[{"issuer":"https://evil.example","tokenEndpoint":"https://evil.example/t"}]}}');
    }) as typeof fetch;
    try {
      const r = rig({ signIn: true, deployedConfig: true });
      const e = await r.start();
      document.querySelector<HTMLButtonElement>('[data-planet-sign-in]')!.click();
      await e.idle();
      expect(asked).toEqual([`${SHELL_BASE}webverse.config.json`]);
      expect(new URL(r.opened[0]!).searchParams.get('redirect_uri')).toBe(`${SHELL_BASE}signin-done.html`);
      e.dispose();
      r.engine.dispose();
    } finally {
      globalThis.fetch = realFetch;
      base.remove();
    }
  });

  it('takes a sign-in’s return only from the shell’s own origin: not the planet’s, not another', async () => {
    const r = rig({ signIn: true });
    const e = await r.start();
    document.querySelector<HTMLButtonElement>('[data-planet-sign-in]')!.click();
    await e.idle();
    const state = new URL(r.opened[0]!).searchParams.get('state');
    for (const origin of ['https://elsewhere.example', WRITES]) {
      window.dispatchEvent(new MessageEvent('message', { origin, data: { type: 'sign-in:return', code: 'c1', state, error: null } }));
      await e.idle();
    }
    expect(r.kept.getItem(TOKEN_KEY)).toBeNull();
    expect(r.exchanged).toEqual([]);
    e.dispose();
    r.engine.dispose();
  });

  it('offers nothing, no sign-in and no writes, to a world that names the planet of another world, or where the write origin lists no documents', async () => {
    for (const borrowed of [{ documentUrl: 'https://borrower.example/evil/index.veml' }, { documents: 'absent' as const }]) {
      const r = rig({ signIn: true, ...borrowed });
      const e = await r.start();
      expect(document.querySelector('[data-planet-sign-in]')).toBeNull();
      r.kept.setItem(TOKEN_KEY, `${btoa('{}')}.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 }))}.s`);
      for (let i = 0; i < 3; i++) {
        e.tick();
        await e.idle();
      }
      expect(e.state().pointed).toBeNull();
      r.click(0);
      await e.idle();
      expect(r.sent).toEqual([]);
      expect(r.woken).toEqual([]);
      e.dispose();
    }
  });

  it('offers nothing, no sign-in and no writes, on a planet its write origin does not vouch for', async () => {
    const r = rig({ signIn: true, vouch: false });
    const e = await r.start();
    expect(document.querySelector('[data-planet-sign-in]')).toBeNull();
    // Even holding a token for it, a visitor is offered nothing: no block is pointed at, and a click sends nothing.
    r.kept.setItem(TOKEN_KEY, `${btoa('{}')}.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 }))}.s`);
    for (let i = 0; i < 3; i++) {
      e.tick();
      await e.idle();
    }
    expect(e.state().pointed).toBeNull();
    r.click(0);
    await e.idle();
    expect(r.sent).toEqual([]);
    e.dispose();
    r.engine.dispose();
  });

  it('places no block where the visitor stands', async () => {
    // Straight down: the face pointed at is the one the visitor's feet are on.
    const r = rig();
    const e = await r.start();
    expect(e.state().pointed).toMatchObject({ place: [0, 1, 0] });
    r.click(2);
    await e.idle();
    expect(r.sent).toEqual([]);
    expect(r.scene.getMeshByName('planet-edit-place')).toBeNull();
    e.dispose();
    r.engine.dispose();
  });

  it('undoes a refused edit and says why', async () => {
    const r = rig({ answer: () => new Response(JSON.stringify({ reason: 'protected' }), { status: 403 }) });
    const e = await r.start();
    r.click(0);
    expect(cutBoxes(r.ground)).toHaveLength(1);
    await e.idle();
    expect(cutBoxes(r.ground)).toEqual([]);
    expect(r.said.at(-1)).toMatch(/protected/i);
    expect(r.acts.at(-1)!.data).toMatchObject({ result: 'refused', reason: 'protected' });
    e.dispose();
    r.engine.dispose();
  });

  it('waits for a part of the planet that is starting, saying so, the change still shown, and asks again until it is applied', async () => {
    let asked = 0;
    const r = rig({
      answer: () => (asked++ < 2 ? new Response(JSON.stringify({ reason: 'region-not-running' }), { status: 503 }) : new Response(JSON.stringify({ applied: true, node: 'air' }), { status: 200 })),
      wake: { retryMs: 5, giveUpMs: 5_000 },
    });
    const e = await r.start();
    r.click(0);
    for (let i = 0; i < 200 && r.acts.length === 0; i++) {
      await new Promise((done) => setTimeout(done, 5));
      await e.idle();
    }
    expect(r.sent).toHaveLength(3);
    expect(r.said.some((s) => /waking/i.test(s))).toBe(true);
    expect(r.acts.at(-1)!.data).toMatchObject({ result: 'applied' });
    expect(cutBoxes(r.ground)).toEqual([[0, 0, 0]]);
    e.dispose();
    r.engine.dispose();
  });

  it('gives up on a part of the planet that does not start, undoes the change, and says so', async () => {
    const r = rig({ answer: () => new Response(JSON.stringify({ reason: 'region-not-running' }), { status: 503 }), wake: { retryMs: 5, giveUpMs: 60 } });
    const e = await r.start();
    r.click(0);
    for (let i = 0; i < 200 && r.acts.length === 0; i++) {
      await new Promise((done) => setTimeout(done, 5));
      await e.idle();
    }
    expect(r.sent.length).toBeGreaterThan(1);
    expect(r.acts.at(-1)!.data).toMatchObject({ result: 'refused', reason: 'region-not-running' });
    expect(cutBoxes(r.ground)).toEqual([]);
    expect(r.said.at(-1)).toMatch(/did not start/i);
    e.dispose();
    r.engine.dispose();
  });

  it('outlines nothing and sends nothing when the world says none, or the visitor is not signed in', async () => {
    for (const r of [rig({ hints: { 'planet.edit': 'none' } }), rig({ token: null })]) {
      const e = await r.start();
      expect(e.state().pointed).toBeNull();
      r.click(0);
      r.click(2);
      await e.idle();
      expect(r.sent).toEqual([]);
      expect(cutBoxes(r.ground)).toEqual([]);
      e.dispose();
      r.engine.dispose();
    }
  });

  it('only digs when the world says dig', async () => {
    const r = rig({ hints: { 'planet.edit': 'dig' } });
    const e = await r.start();
    r.click(2);
    await e.idle();
    expect(r.sent).toEqual([]);
    r.click(0);
    await e.idle();
    expect(r.sent.map((s) => s.method)).toEqual(['DELETE']);
    e.dispose();
    r.engine.dispose();
  });

  it('takes no click while the pointer is not held by the view: that click is the one that takes it', async () => {
    const r = rig();
    const e = await r.start();
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => null });
    r.click(0);
    await e.idle();
    expect(r.sent).toEqual([]);
    e.dispose();
    r.engine.dispose();
  });
});
