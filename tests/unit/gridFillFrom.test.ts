// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A grid filled from the world's own server (script interface §2.6;
 * client-hints profile, a plugin's data): `SetGridPositionsFrom` and
 * `SetGridShadeFrom`.
 *
 * A script names a plugin and its data; the shell reads the bytes and
 * writes the grid. The script is never given them. These hold the shell to
 * the one request it may make (a plain GET under the plugins address the
 * store vouched for, with the visitor's pass and nothing else of theirs),
 * to taking only the data and only at exactly the grid's length, and to the
 * last call winning however the answers arrive.
 */
import '@babylonjs/core/Collisions/collisionCoordinator';
import { beforeAll, describe, expect, it } from 'vitest';
import { newQuickJSWASMModuleFromVariant, TestQuickJSWASMModule, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { createScriptEntityApi } from '../../src/scene/scriptEntityApi';
import { createWorldosClient, DATA_WAIT_MS, MAX_DATA_IN_FLIGHT, MAX_DATA_WAITING } from '../../src/scene/placements/worldosClient';
import { groupOfCall } from '../../src/capabilities/capabilityRule';
import type { FirstPersonController } from '../../src/controller/firstPersonController';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { PeopleScriptHost, Sandbox, WorldosScriptHost } from '../../src/sandbox/sandboxTypes';

const ORIGIN = 'https://store.example';
const DESC = 'https://worlds.example/w/moon/placements.json';
const PLUGINS = `${ORIGIN}/w/moon/plugins`;
const VOUCH = `${ORIGIN}/.well-known/placement-writes.json`;
const DOC = 'https://worlds.example/w/moon/index.veml';
const DATA = `${PLUGINS}/terrain/data/near-positions`;

const floats = (values: ArrayLike<number>): Uint8Array => new Uint8Array(new Float32Array(values).buffer);
/** The store's answer for a plugin's data. */
const octets = (bytes: Uint8Array, init: { status?: number; type?: string | null; length?: string } = {}): Response => {
  const headers: Record<string, string> = {};
  if (init.type !== null) headers['content-type'] = init.type ?? 'application/octet-stream';
  if (init.length !== undefined) headers['content-length'] = init.length;
  return new Response(bytes as unknown as BodyInit, { status: init.status ?? 200, headers });
};

interface Call {
  url: string;
  init: RequestInit | undefined;
}

/** A store that vouches (or not) and answers each address from `answers`; every request it was sent is kept whole. */
function store(o: { vouches?: boolean; documents?: string[]; answers?: Record<string, (init?: RequestInit) => Response | Promise<Response>> } = {}) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url === VOUCH) {
      const plugins = { [DESC]: { address: PLUGINS, documents: o.documents ?? [DOC] } };
      return new Response(JSON.stringify({ descriptions: o.vouches === false ? [] : [DESC], plugins }));
    }
    const answer = o.answers?.[url];
    if (!answer) return new Response(JSON.stringify({ code: 'NOT_FOUND' }), { status: 404, headers: { 'content-type': 'application/json' } });
    return answer(init);
  }) as typeof fetch;
  return { fetchImpl, calls, sent: () => calls.filter((c) => c.url !== VOUCH) };
}
/** What `reading` answers, when it answers within two seconds: a read told to stop must not wait out its own time limit. */
const soon = <T>(reading: Promise<T>): Promise<T | 'still waiting'> =>
  Promise.race([reading, new Promise<'still waiting'>((resolve) => setTimeout(() => resolve('still waiting'), 2000))]);
const client = (s: ReturnType<typeof store>, o: { pass?: string | null; plugins?: string | undefined; now?: () => number } = {}) =>
  createWorldosClient({ plugins: 'plugins' in o ? o.plugins : PLUGINS, writeOrigin: ORIGIN, descriptionUrl: DESC, documentUrl: DOC, fetchImpl: s.fetchImpl, pass: () => o.pass ?? null, ...(o.now ? { now: o.now } : {}) });

describe('reading a plugin’s data from the store', () => {
  const twelve = floats([1, 2, 3]);

  it('is one plain GET under the vouched plugins address, asking for bytes, with the pass and nothing else of the visitor’s', async () => {
    const s = store({ answers: { [DATA]: () => octets(twelve) } });
    const got = await client(s, { pass: 'the-pass' }).data('terrain', 'near-positions', 12);
    expect(Array.from(got!)).toEqual(Array.from(twelve));
    expect(s.sent().length).toBe(1);
    const { url, init } = s.sent()[0]!;
    expect(url).toBe('https://store.example/w/moon/plugins/terrain/data/near-positions');
    expect(init?.method).toBe('GET');
    expect(init?.headers).toEqual({ accept: 'application/octet-stream', authorization: 'Bearer the-pass' });
    expect(init?.redirect).toBe('error');
    expect(init?.credentials).toBe('omit');
    expect(init?.body).toBeUndefined();
  });

  it('carries no pass for a visitor who holds none', async () => {
    const s = store({ answers: { [DATA]: () => octets(twelve) } });
    expect(await client(s).data('terrain', 'near-positions', 12)).not.toBeNull();
    expect(s.sent()[0]!.init?.headers).toEqual({ accept: 'application/octet-stream' });
  });

  it('sends nothing unless the store vouches for the description, its plugins address and this document', async () => {
    for (const s of [store({ vouches: false }), store({ documents: ['https://elsewhere.example/other.veml'] })]) {
      expect(await client(s, { pass: 'the-pass' }).data('terrain', 'near-positions', 12)).toBeNull();
      expect(s.sent()).toEqual([]);
    }
    const none = store();
    expect(await client(none, { plugins: undefined }).data('terrain', 'near-positions', 12)).toBeNull();
    expect(none.calls).toEqual([]);
  });

  it('sends nothing for a name that could be part of an address, or a length that is no length', async () => {
    const s = store({ answers: { [DATA]: () => octets(twelve) } });
    const c = client(s);
    for (const [plugin, name] of [['terrain', '../data'], ['terrain', 'a/b'], ['terrain', 'Near'], ['terrain', ''], ['..', 'near-positions'], ['terrain', 'x'.repeat(33)], ['terrain', 'near%2fx'], ['terrain', 'near?x=1']]) {
      expect(await c.data(plugin!, name!, 12), `${plugin}/${name}`).toBeNull();
    }
    for (const bytes of [0, -4, 1.5, NaN, Infinity]) expect(await c.data('terrain', 'near-positions', bytes), String(bytes)).toBeNull();
    expect(s.calls).toEqual([]);
  });

  it('takes only a 200 that is the data, of exactly the length asked for', async () => {
    const refused: Array<[string, () => Response]> = [
      ['a body one number short', () => octets(floats([1, 2]))],
      ['a body one number long', () => octets(floats([1, 2, 3, 4]))],
      ['a body one byte long', () => octets(new Uint8Array(13))],
      ['an empty body', () => octets(new Uint8Array(0))],
      ['JSON', () => octets(twelve, { type: 'application/json' })],
      ['no type at all', () => octets(twelve, { type: null })],
      ['text', () => octets(twelve, { type: 'text/plain' })],
      ['404, as a store written before data answers', () => new Response(JSON.stringify({ code: 'NOT_FOUND' }), { status: 404, headers: { 'content-type': 'application/json' } })],
      ['404 with bytes', () => octets(twelve, { status: 404 })],
      ['401', () => octets(twelve, { status: 401 })],
      ['403', () => octets(twelve, { status: 403 })],
      ['206', () => octets(twelve, { status: 206 })],
      ['500', () => octets(twelve, { status: 500 })],
    ];
    for (const [what, answer] of refused) {
      const s = store({ answers: { [DATA]: answer } });
      expect(await client(s).data('terrain', 'near-positions', 12), what).toBeNull();
      expect(s.sent().length, what).toBe(1);
    }
    const typed = store({ answers: { [DATA]: () => octets(twelve, { type: 'Application/Octet-Stream; charset=binary', length: '12' }) } });
    expect(await client(typed).data('terrain', 'near-positions', 12)).not.toBeNull();
    // A body sent compressed is announced at its compressed length: the body as read is what counts.
    const compressed = store({ answers: { [DATA]: () => octets(twelve, { length: '9' }) } });
    expect(await client(compressed).data('terrain', 'near-positions', 12)).not.toBeNull();
  });

  it('stops reading a body that runs past the length asked for', async () => {
    let pulled = 0;
    let cancelled = false;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(8));
      },
      cancel() {
        cancelled = true;
      },
    });
    const s = store({ answers: { [DATA]: () => new Response(endless, { headers: { 'content-type': 'application/octet-stream' } }) } });
    expect(await client(s).data('terrain', 'near-positions', 12)).toBeNull();
    expect(pulled).toBeLessThan(6);
    expect(cancelled).toBe(true);
  });

  it('refuses a body that goes on after the length asked for, however it is cut into pieces', async () => {
    const pieces = (...sizes: number[]): Response => {
      const left = [...sizes];
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          const size = left.shift();
          if (size === undefined) controller.close();
          else controller.enqueue(new Uint8Array(size));
        },
      });
      return new Response(body, { headers: { 'content-type': 'application/octet-stream' } });
    };
    for (const sizes of [[12, 1], [12, 12], [4, 4, 4, 4], [11, 2]]) {
      const s = store({ answers: { [DATA]: () => pieces(...sizes) } });
      expect(await client(s).data('terrain', 'near-positions', 12), sizes.join('+')).toBeNull();
    }
    const whole = store({ answers: { [DATA]: () => pieces(5, 4, 3) } });
    expect((await client(whole).data('terrain', 'near-positions', 12))?.length).toBe(12);
  });

  it('answers nothing for a failed request, a redirect the browser refuses, and a read no longer wanted', async () => {
    const failing = store({ answers: { [DATA]: () => Promise.reject(new TypeError('redirect refused')) } });
    expect(await client(failing).data('terrain', 'near-positions', 12)).toBeNull();

    const stop = new AbortController();
    let signal: AbortSignal | null | undefined;
    const silent = store({
      answers: {
        [DATA]: (init) => {
          signal = init?.signal;
          return new Promise<Response>(() => {});
        },
      },
    });
    const waiting = client(silent).data('terrain', 'near-positions', 12, stop.signal);
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(signal?.aborted).toBe(false);
    stop.abort();
    expect(await soon(waiting)).toBeNull();
    expect(signal?.aborted).toBe(true);

    const already = new AbortController();
    already.abort();
    const s = store({ answers: { [DATA]: () => octets(twelve) } });
    expect(await client(s).data('terrain', 'near-positions', 12, already.signal)).toBeNull();
    expect(s.calls).toEqual([]);
  });

  /** A store whose data reads answer only when the test lets each one go, in the order they were sent. */
  function slowStore(names: string[]) {
    const letGo: Array<() => void> = [];
    const answers: Record<string, () => Promise<Response>> = {};
    for (const name of names) {
      answers[`${PLUGINS}/terrain/data/${name}`] = () =>
        new Promise<Response>((resolve) => {
          letGo.push(() => resolve(octets(twelve)));
        });
    }
    const s = store({ answers });
    const asked = (): string[] => s.sent().map((c) => c.url.slice(c.url.lastIndexOf('/') + 1));
    return { ...s, letGo, asked };
  }
  const settled = async (): Promise<void> => {
    for (let i = 0; i < 40; i++) await Promise.resolve();
  };

  it('sends a few reads at once and makes the rest wait their turn, in order: six asked together all arrive', async () => {
    expect(DATA_WAIT_MS).toBeLessThanOrEqual(60_000);
    expect(MAX_DATA_IN_FLIGHT).toBe(4);
    const names = ['a-positions', 'a-shade', 'b-positions', 'b-shade', 'c-positions', 'c-shade'];
    const s = slowStore(names);
    const c = client(s);
    const all = names.map((name) => c.data('terrain', name, 12));
    await settled();
    expect(s.asked()).toEqual(names.slice(0, 4));
    s.letGo[0]!();
    await settled();
    expect(s.asked()).toEqual(names.slice(0, 5));
    s.letGo[1]!();
    await settled();
    expect(s.asked()).toEqual(names);
    for (const go of s.letGo.slice(2)) go();
    const got = await soon(Promise.all(all));
    expect(got).not.toBe('still waiting');
    expect((got as Array<Uint8Array | null>).map((b) => b?.length)).toEqual([12, 12, 12, 12, 12, 12]);
  });

  it('never sends a read that was told to stop while it waited, and gives its turn to the next', async () => {
    const names = ['one', 'two', 'three', 'four', 'stopped', 'last'];
    const s = slowStore(names);
    const c = client(s);
    const stop = new AbortController();
    const first = names.slice(0, 4).map((name) => c.data('terrain', name, 12));
    const stopped = c.data('terrain', 'stopped', 12, stop.signal);
    const last = c.data('terrain', 'last', 12);
    await settled();
    stop.abort();
    expect(await soon(stopped)).toBeNull();
    s.letGo[0]!();
    await settled();
    expect(s.asked()).toEqual(['one', 'two', 'three', 'four', 'last']);
    for (const go of s.letGo.slice(1)) go();
    expect(((await soon(last)) as Uint8Array | null)?.length).toBe(12);
    expect((await Promise.all(first)).every((b) => b?.length === 12)).toBe(true);
    expect(s.asked()).not.toContain('stopped');
  });

  it('of many fills of one thing asked together, each overtaking the last, sends only the newest', async () => {
    const names = ['v1', 'v2', 'v3', 'v4', 'v5', 'v6'];
    const s = slowStore(names);
    const c = client(s);
    let before: AbortController | undefined;
    const all = names.map((name) => {
      // As the sandbox does for a grid's positions: the one before is told to stop as the next is asked.
      before?.abort();
      before = new AbortController();
      return c.data('terrain', name, 12, before.signal);
    });
    await settled();
    expect(s.asked()).toEqual(['v6']);
    s.letGo[0]!();
    const got = (await soon(Promise.all(all))) as Array<Uint8Array | null>;
    expect(got.map((b) => b?.length ?? null)).toEqual([null, null, null, null, null, 12]);
  });

  it('refuses a read at once only past the number that may wait, and one stopped leaves no place taken', async () => {
    const silent = store({ answers: { [DATA]: () => new Promise<Response>(() => {}) } });
    const c = client(silent);
    const stop = new AbortController();
    const held = Array.from({ length: MAX_DATA_IN_FLIGHT + MAX_DATA_WAITING }, () => c.data('terrain', 'near-positions', 12, stop.signal));
    await settled();
    expect(silent.sent().length).toBe(MAX_DATA_IN_FLIGHT);
    expect(await soon(c.data('terrain', 'near-positions', 12))).toBeNull();
    stop.abort();
    expect(await soon(Promise.all(held))).toEqual(held.map(() => null));
    // Every place is free again: as many as before are taken.
    const again = new AbortController();
    const more = Array.from({ length: MAX_DATA_IN_FLIGHT + 1 }, () => c.data('terrain', 'near-positions', 12, again.signal));
    await settled();
    expect(silent.sent().length).toBe(MAX_DATA_IN_FLIGHT * 2);
    again.abort();
    expect(await soon(Promise.all(more))).toEqual(more.map(() => null));
  });

  it('answers a read still waiting its turn when the world is closed, and never sends it', async () => {
    const silent = store({ answers: { [DATA]: () => new Promise<Response>(() => {}) } });
    const c = client(silent);
    for (let i = 0; i < MAX_DATA_IN_FLIGHT; i++) void c.data('terrain', 'near-positions', 12);
    const waiting = c.data('terrain', 'near-positions', 12);
    await settled();
    c.dispose();
    expect(await soon(waiting)).toBeNull();
    expect(silent.sent().length).toBe(MAX_DATA_IN_FLIGHT);
  });

  it('reads nothing once the world is closed', async () => {
    const s = store({ answers: { [DATA]: () => octets(twelve) } });
    const c = client(s);
    c.dispose();
    expect(await c.data('terrain', 'near-positions', 12)).toBeNull();
    expect(s.calls).toEqual([]);
  });
});

describe('the two calls are the world-server group’s', () => {
  it('so a client without the group answers false and asks nothing', () => {
    expect(groupOfCall('__gridFillFrom', [])).toEqual({ group: 'world-server', answer: false });
  });
});

describe('from a script', () => {
  let baseModule: QuickJSWASMModule;
  beforeAll(async () => {
    baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
  });

  interface Asked {
    plugin: string;
    name: string;
    bytes: number;
    stop: AbortSignal | undefined;
    answer: (bytes: Uint8Array | null) => void;
  }
  /** A world of one 2 by 2 grid `g` and a plain entity `box`, whose store answers a data read when the test says. */
  async function scripted(body: (w: { value: (code: string) => unknown; asked: Asked[]; positions: () => number[]; shades: () => number[]; turn: () => Promise<void>; sandbox: Sandbox }) => Promise<void>, o: { host?: 'none' | 'no-data' | 'late'; named?: boolean } = {}): Promise<void> {
    const scene = new Scene(new NullEngine());
    const camera = new FreeCamera('c', new Vector3(0, 2, -10), scene);
    const reg = createEntityRegistry();
    const api = createScriptEntityApi({ scene, registry: reg, camera, controller: { feetPosition: () => new Vector3() } as unknown as FirstPersonController, worldUrl: DOC });
    const asked: Asked[] = [];
    const host: WorldosScriptHost = {
      request: async () => null,
      subscribe: () => null,
      unsubscribe: () => false,
      ...(o.host === 'no-data'
        ? {}
        : {
            data: (plugin: string, name: string, bytes: number, stop?: AbortSignal) =>
              new Promise<Uint8Array | null>((resolve) => {
                asked.push({ plugin, name, bytes, stop, answer: resolve });
              }),
          }),
    };
    let arrived = o.host !== 'late';
    const people = {
      hintsGet: (key: string) => (key === 'placements.src' && o.named !== false ? DESC : null),
      ...(o.host === 'none' ? {} : { worldos: () => (arrived ? host : undefined) }),
    } as unknown as PeopleScriptHost;
    const sandbox: Sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), { entityApi: api, peopleHost: people });
    const meshOf = (): Mesh => (api.entityModel!('g')!.root as TransformNode).getChildMeshes(true)[0] as Mesh;
    const value = (code: string): unknown => {
      const r = sandbox.evaluate(code);
      expect(r.ok, `${code}: ${JSON.stringify(r)}`).toBe(true);
      return (r as { value: unknown }).value;
    };
    /** Lets what the store answered reach the grid, and the script's promises settle. */
    const turn = async (): Promise<void> => {
      for (let i = 0; i < 4; i++) {
        for (let k = 0; k < 20; k++) await Promise.resolve();
        sandbox.tick(16);
      }
    };
    try {
      value(`var g = MeshEntity.CreateGrid(null, { columns: 2, rows: 2, positions: new Float32Array(12) }, new Vector3(0, 0, 0), Quaternion.identity, 'g');
             var box = ContainerEntity.Create(null, new Vector3(0, 0, 0), Quaternion.identity, null, false, null, 'box');
             var results = {};
             function fill(key, entity, which, plugin, name) {
               var p = which === 'shade' ? entity.SetGridShadeFrom(plugin, name) : entity.SetGridPositionsFrom(plugin, name);
               results[key] = 'waiting';
               p.then(function (ok) { results[key] = ok; }, function () { results[key] = 'rejected'; });
             }
             0`);
      await body({
        value,
        asked,
        positions: () => Array.from(meshOf().getVerticesData('position')!),
        shades: () => Array.from(meshOf().getVerticesData('color')!).filter((_, i) => i % 4 === 0),
        turn,
        sandbox,
        ...({ arrive: () => (arrived = true) } as object),
      });
    } finally {
      sandbox.dispose();
    }
  }
  const twelve = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

  it('SetGridPositionsFrom asks the store for exactly the grid’s positions and writes them, and the script is told only true', async () => {
    await scripted(async (w) => {
      w.value(`fill('a', g, 'positions', 'terrain', 'near-positions'); 0`);
      expect(w.asked.map((a) => [a.plugin, a.name, a.bytes])).toEqual([['terrain', 'near-positions', 48]]);
      expect(w.value('results.a')).toBe('waiting');
      w.asked[0]!.answer(floats(twelve));
      await w.turn();
      expect(w.value('results.a')).toBe(true);
      expect(w.positions()).toEqual(twelve);
    });
  });

  it('SetGridShadeFrom asks for one number a point and writes the shades, held to 0 to 1', async () => {
    await scripted(async (w) => {
      w.value(`fill('a', g, 'shade', 'terrain', 'near-shade'); 0`);
      expect(w.asked.map((a) => [a.plugin, a.name, a.bytes])).toEqual([['terrain', 'near-shade', 16]]);
      w.asked[0]!.answer(floats([0, 0.5, 1, 7]));
      await w.turn();
      expect(w.value('results.a')).toBe(true);
      expect(w.shades()).toEqual([0, 0.5, 1, 1]);
    });
  });

  it('resolves false, with the grid as it was, when the store gave no data, the wrong length, or a place that is not a number', async () => {
    await scripted(async (w) => {
      const answers: Array<Uint8Array | null> = [null, floats([1, 2, 3]), floats([...twelve, 13]), floats([1, 2, 3, NaN, 5, 6, 7, 8, 9, 10, 11, 12]), new Uint8Array(47)];
      for (const [i, answer] of answers.entries()) {
        w.value(`fill('r${i}', g, 'positions', 'terrain', 'near-positions'); 0`);
        w.asked.at(-1)!.answer(answer);
        await w.turn();
        expect(w.value(`results.r${i}`), String(i)).toBe(false);
      }
      expect(w.positions()).toEqual(new Array(12).fill(0));
    });
  });

  it('the last call wins: an earlier fill still being read writes nothing, whenever it arrives', async () => {
    await scripted(async (w) => {
      w.value(`fill('first', g, 'positions', 'terrain', 'old'); fill('second', g, 'positions', 'terrain', 'new'); 0`);
      expect(w.asked.length).toBe(2);
      // The read that was overtaken is told it is no longer wanted.
      expect(w.asked[0]!.stop?.aborted).toBe(true);
      expect(w.asked[1]!.stop?.aborted).toBe(false);
      w.asked[1]!.answer(floats(twelve));
      await w.turn();
      expect(w.value('results.second')).toBe(true);
      // The older answer arrives after the newer, whole and well formed, and is still not used.
      w.asked[0]!.answer(floats(twelve.map((v) => v * 100)));
      await w.turn();
      expect(w.value('results.first')).toBe(false);
      expect(w.positions()).toEqual(twelve);
    });
  });

  it('the last call wins when the earlier answer arrives first, too', async () => {
    await scripted(async (w) => {
      w.value(`fill('first', g, 'positions', 'terrain', 'old'); fill('second', g, 'positions', 'terrain', 'new'); 0`);
      w.asked[0]!.answer(floats(twelve.map((v) => v * 100)));
      await w.turn();
      expect(w.value('results.first')).toBe(false);
      expect(w.positions()).toEqual(new Array(12).fill(0));
      w.asked[1]!.answer(floats(twelve));
      await w.turn();
      expect(w.value('results.second')).toBe(true);
      expect(w.positions()).toEqual(twelve);
    });
  });

  it('positions the script writes itself overtake a fill still being read; refused ones do not', async () => {
    await scripted(async (w) => {
      w.value(`fill('a', g, 'positions', 'terrain', 'near-positions'); 0`);
      expect(w.value('g.SetGridPositions(new Float32Array(3))')).toBe(false);
      expect(w.asked[0]!.stop?.aborted).toBe(false);
      expect(w.value('g.SetGridPositions(new Float32Array([9,9,9, 9,9,9, 9,9,9, 9,9,9]))')).toBe(true);
      expect(w.asked[0]!.stop?.aborted).toBe(true);
      w.asked[0]!.answer(floats(twelve));
      await w.turn();
      expect(w.value('results.a')).toBe(false);
      expect(w.positions()).toEqual(new Array(12).fill(9));
    });
  });

  it('shade is overtaken only by shade, and positions only by positions', async () => {
    await scripted(async (w) => {
      w.value(`fill('p', g, 'positions', 'terrain', 'near-positions'); fill('s', g, 'shade', 'terrain', 'near-shade'); g.SetGridShade(new Float32Array(4)); 0`);
      expect(w.asked[0]!.stop?.aborted).toBe(false);
      expect(w.asked[1]!.stop?.aborted).toBe(true);
      w.asked[0]!.answer(floats(twelve));
      w.asked[1]!.answer(floats([1, 1, 1, 1]));
      await w.turn();
      expect([w.value('results.p'), w.value('results.s')]).toEqual([true, false]);
      expect(w.positions()).toEqual(twelve);
      expect(w.shades()).toEqual([0, 0, 0, 0]);
    });
  });

  it('asks the store nothing for an entity that is no grid, or a name that is not one, and resolves false', async () => {
    await scripted(async (w) => {
      w.value(`fill('box', box, 'positions', 'terrain', 'near-positions');
               fill('up', g, 'positions', 'terrain', '../../entities');
               fill('slash', g, 'positions', 'ter/rain', 'near');
               fill('url', g, 'shade', 'terrain', 'https://elsewhere.example/x');
               fill('number', g, 'positions', 7, 'near');
               fill('none', g, 'positions');
               0`);
      await w.turn();
      expect(w.asked).toEqual([]);
      for (const key of ['box', 'up', 'slash', 'url', 'number', 'none']) expect(w.value(`results.${key}`), key).toBe(false);
    });
  });

  it('resolves false where the world names no store, the shell has none, or the shell reads no data', async () => {
    for (const o of [{ named: false }, { host: 'none' as const }, { host: 'no-data' as const }]) {
      await scripted(async (w) => {
        w.value(`fill('a', g, 'positions', 'terrain', 'near-positions'); 0`);
        await w.turn();
        expect(w.asked).toEqual([]);
        expect(w.value('results.a'), JSON.stringify(o)).toBe(false);
      }, o);
    }
  });

  it('waits for a store that has not been read yet, then fills', async () => {
    await scripted(
      async (w) => {
        w.value(`fill('a', g, 'positions', 'terrain', 'near-positions'); 0`);
        await w.turn();
        expect(w.asked).toEqual([]);
        expect(w.value('results.a')).toBe('waiting');
        (w as unknown as { arrive: () => void }).arrive();
        await w.turn();
        expect(w.asked.length).toBe(1);
        w.asked[0]!.answer(floats(twelve));
        await w.turn();
        expect(w.value('results.a')).toBe(true);
        expect(w.positions()).toEqual(twelve);
      },
      { host: 'late' },
    );
  });

  it('holds a world to sixteen fills unanswered: the seventeenth resolves false at once and is not asked', async () => {
    await scripted(async (w) => {
      // Positions and shade in turn, each overtaking the one before it of its kind; the store answers none.
      w.value(`for (var i = 0; i < 17; i++) fill('f' + i, g, i % 2 ? 'shade' : 'positions', 'terrain', 'n' + i); 0`);
      await w.turn();
      expect(w.asked.length).toBe(16);
      expect(w.value('results.f16')).toBe(false);
      expect(w.value('results.f15')).toBe('waiting');
      // As they are answered, there is room again.
      for (const a of w.asked) a.answer(null);
      await w.turn();
      w.value(`fill('again', g, 'positions', 'terrain', 'near-positions'); 0`);
      expect(w.asked.length).toBe(17);
    });
  });

  it('a grid deleted while its data is being read is left alone, and the call resolves false', async () => {
    await scripted(async (w) => {
      w.value(`fill('a', g, 'positions', 'terrain', 'near-positions'); g.Delete(); 0`);
      w.asked[0]!.answer(floats(twelve));
      await w.turn();
      expect(w.value('results.a')).toBe(false);
    });
  });

  it('a read that fails outright resolves false and never rejects', async () => {
    await scripted(async (w) => {
      w.value(`fill('a', g, 'positions', 'terrain', 'near-positions'); 0`);
      const real = w.asked[0]!;
      real.answer(Promise.reject(new Error('lost')) as unknown as Uint8Array);
      await w.turn();
      expect(w.value('results.a')).toBe(false);
    });
  });

  it('gives the script nothing but true or false: no bytes, no status, no length', async () => {
    await scripted(async (w) => {
      w.value(`var seen = []; g.SetGridPositionsFrom('terrain', 'near-positions').then(function () { seen = Array.prototype.slice.call(arguments); }); 0`);
      w.asked[0]!.answer(floats(twelve));
      await w.turn();
      expect(w.value('JSON.stringify(seen)')).toBe('[true]');
    });
  });
});

describe('a world that names no store', () => {
  let baseModule: QuickJSWASMModule;
  beforeAll(async () => {
    baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
  });
  /** A sandbox in a shell that can reach a world's store, for a world whose hints name one or do not. */
  function sandboxed(named: boolean, shellReaches = true) {
    const scene = new Scene(new NullEngine());
    const camera = new FreeCamera('c', new Vector3(0, 2, -10), scene);
    const api = createScriptEntityApi({ scene, registry: createEntityRegistry(), camera, controller: { feetPosition: () => new Vector3() } as unknown as FirstPersonController, worldUrl: DOC });
    const host: WorldosScriptHost = { request: async () => null, subscribe: () => 1, unsubscribe: () => true, send: () => true, sendCounts: () => ({ sent: 0, dropped: 0 }), data: async () => null };
    const people = { hintsGet: (key: string) => (named && key === 'placements.src' ? DESC : null), ...(shellReaches ? { worldos: () => host } : {}) } as unknown as PeopleScriptHost;
    const warnings: string[] = [];
    const sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), { entityApi: api, peopleHost: people, warn: (m) => warnings.push(m) });
    const value = (code: string): unknown => {
      const r = sandbox.evaluate(code);
      expect(r.ok, `${code}: ${JSON.stringify(r)}`).toBe(true);
      return (r as { value: unknown }).value;
    };
    return { sandbox, value, warnings };
  }
  const CALLS = [
    "(WorldServer.Request('terrain', 'make', null), 0)",
    "(WorldServer.Subscribe('terrain', 'progress', function () {}), 0)",
    "(WorldServer.Send('terrain', 'steer', null), 0)",
    "(WorldServer.GetSendCounts(), 0)",
    "(g.SetGridPositionsFrom('terrain', 'near-positions'), 0)",
    "(g.SetGridShadeFrom('terrain', 'near-shade'), 0)",
  ];
  const GRID = `var g = MeshEntity.CreateGrid(null, { columns: 2, rows: 2, positions: new Float32Array(12) }, new Vector3(0, 0, 0), Quaternion.identity, 'g'); 0`;

  it('is told why its calls to the world’s server answer nothing, once, whichever call is first', () => {
    for (const first of CALLS) {
      const w = sandboxed(false);
      try {
        w.value(GRID);
        w.value(first);
        expect(w.warnings.length, first).toBe(1);
        expect(w.warnings[0], first).toContain('client-hints');
        expect(w.warnings[0], first).toContain('hints:placements');
        expect(w.warnings[0], first).toMatch(/^\[webverse\] WorldServer:/);
        for (const call of CALLS) w.value(call);
        expect(w.warnings.length, first).toBe(1);
      } finally {
        w.sandbox.dispose();
      }
    }
  });

  it('is told nothing where the world names its store, or the shell reaches none', () => {
    for (const w of [sandboxed(true), sandboxed(false, false)]) {
      try {
        w.value(GRID);
        for (const call of CALLS) w.value(call);
        expect(w.warnings).toEqual([]);
      } finally {
        w.sandbox.dispose();
      }
    }
  });
});
