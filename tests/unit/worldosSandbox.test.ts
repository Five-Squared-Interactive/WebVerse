// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * `WorldServer.Request`, `WorldServer.Subscribe` and `WorldServer.Unsubscribe` through
 * the real sandbox (script interface §11).
 *
 * The script side is given names and plain data and nothing else: what it
 * says crosses to the host as strings, and what the store answered crosses
 * back as JSON, on a later tick. A world that names no placements
 * description, or a client without the group, answers null and reaches no
 * host at all.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { newQuickJSWASMModuleFromVariant, TestQuickJSWASMModule, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { PeopleScriptHost, SandboxOptions, WorldosScriptHost } from '../../src/sandbox/sandboxTypes';
import { CAPABILITY_GROUPS } from '../../src/capabilities/capabilityGroups';

let base: QuickJSWASMModule;
beforeAll(async () => {
  base = await newQuickJSWASMModuleFromVariant(debugVariant);
});

interface Asked {
  plugin: string;
  verb: string;
  body: unknown;
}

/** A sandbox over a fake store client. `src` is the document's placements description, or none. */
function world(o: { src?: string | null; late?: boolean; never?: boolean; capabilities?: SandboxOptions['capabilities']; answer?: (a: Asked) => Promise<{ status: number; body: unknown } | null> } = {}) {
  const asked: Asked[] = [];
  const subscribed: Array<{ id: number; plugin: string; topic: string; cb: (body: unknown, n: number) => void }> = [];
  const unsubscribed: number[] = [];
  let nextId = 100;
  const client: WorldosScriptHost = {
    request: (plugin, verb, body) => {
      asked.push({ plugin, verb, body });
      return (o.answer ?? (async () => ({ status: 200, body: { echoed: body } })))({ plugin, verb, body });
    },
    subscribe: (plugin, topic, cb) => {
      const id = nextId++;
      subscribed.push({ id, plugin, topic, cb });
      return id;
    },
    unsubscribe: (id) => {
      unsubscribed.push(id);
      return true;
    },
  };
  let there = !o.late && !o.never;
  const people: PeopleScriptHost = {
    hintsGet: (name) => (name === 'placements.src' ? (o.src === undefined ? 'placements.json' : o.src) : null),
    hintsSet: () => false,
    chatPost: () => false,
    onChat: () => () => {},
    worldos: () => (there ? client : undefined),
  };
  const logs: string[] = [];
  const said: string[] = [];
  let t = 0;
  let clockReads = 0;
  const test = new TestQuickJSWASMModule(base);
  const sandbox = createSandboxFromModule(test, {
    peopleHost: people,
    onLog: (m) => logs.push(m),
    capabilityWarn: (m) => said.push(m),
    now: () => {
      clockReads += 1;
      return t;
    },
    ...(o.capabilities ? { capabilities: o.capabilities } : {}),
  });
  const run = (code: string) => {
    // A script run for what it does, not what it answers, ends in `;`: it is given a value to answer with.
    const r = sandbox.evaluate(/;\s*$/.test(code) ? `${code} 0` : code);
    if (!r.ok) throw new Error(r.error.message);
    return r.value;
  };
  // An answer of null is compared inside the sandbox (`=== null`): the test surface cannot carry a bare null out.
  /** Lets the host's promises settle, then gives the sandbox a tick. */
  const turn = async (ms = 16) => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
    t += ms;
    sandbox.tick(ms);
    for (let i = 0; i < 10; i++) await Promise.resolve();
    sandbox.tick(0);
  };
  return { asked, subscribed, unsubscribed, logs, said, run, turn, clockReads: () => clockReads, arrive: () => (there = true), done: () => (sandbox.dispose(), test.disposeAll()) };
}

const ALL = new Set<string>(CAPABILITY_GROUPS);

describe('WorldServer.Request', () => {
  it('asks the store by names, and resolves { status, body } on a later tick', async () => {
    const w = world();
    w.run(`globalThis.out = 'waiting'; WorldServer.Request('desk', 'echo', { n: [1, 2] }).then(function (a) { globalThis.out = a; });`);
    expect(w.asked).toEqual([{ plugin: 'desk', verb: 'echo', body: { n: [1, 2] } }]);
    expect(w.run('out')).toBe('waiting');
    await w.turn();
    expect(w.run('out')).toEqual({ status: 200, body: { echoed: { n: [1, 2] } } });
    w.done();
  });

  it('works with await', async () => {
    const w = world();
    w.run(`(async function () { var a = await WorldServer.Request('desk', 'echo', 'hi'); globalThis.out = a.status + ':' + a.body.echoed; })();`);
    await w.turn();
    await w.turn();
    expect(w.run('out')).toBe('200:hi');
    w.done();
  });

  it('answers null at once, and asks nothing, for a name that is not a token', () => {
    const w = world();
    for (const name of ['a/b', '..', 'a%2fb', 'Desk', '', 'x'.repeat(33), 'https://elsewhere.example/x']) {
      expect(w.run(`(WorldServer.Request(${JSON.stringify(name)}, 'echo', 1)) === null`), name).toBe(true);
      expect(w.run(`(WorldServer.Request('desk', ${JSON.stringify(name)}, 1)) === null`), name).toBe(true);
    }
    // A name is a string or it is no name: nothing is turned into one.
    expect(w.run(`WorldServer.Request({ toString: function () { return 'desk'; } }, 'echo', 1) === null`)).toBe(true);
    expect(w.run(`WorldServer.Request(7, 'echo', 1) === null`)).toBe(true);
    expect(w.run(`(WorldServer.Request(undefined, 'echo', 1)) === null`)).toBe(true);
    expect(w.asked).toEqual([]);
    w.done();
  });

  it('answers null at once for a body far over the limit, and asks nothing', () => {
    const w = world();
    expect(w.run(`(WorldServer.Request('desk', 'echo', new Array(70 * 1024).join('a'))) === null`)).toBe(true);
    expect(w.asked).toEqual([]);
    w.done();
  });

  it('resolves null when the store answered nothing usable', async () => {
    const w = world({ answer: async () => null });
    w.run(`globalThis.out = 'waiting'; WorldServer.Request('desk', 'echo', 1).then(function (a) { globalThis.out = a; });`);
    await w.turn();
    expect(w.run('out === null')).toBe(true);
    w.done();
  });

  it('resolves null when the host fails, and never rejects', async () => {
    const w = world({ answer: async () => Promise.reject(new Error('host bug')) });
    w.run(`globalThis.out = 'waiting'; WorldServer.Request('desk', 'echo', 1).then(function (a) { globalThis.out = a; }, function () { globalThis.out = 'rejected'; });`);
    await w.turn();
    expect(w.run('out === null')).toBe(true);
    w.done();
  });

  it('gives the script plain data: nothing in an answer is run, and no host object crosses', async () => {
    const w = world({ answer: async () => ({ status: 200, body: { __proto__: null, then: 'not a function', code: 'globalThis.pwned = 1', constructor: 'x' } as unknown }) });
    w.run(`WorldServer.Request('desk', 'echo', 1).then(function (a) { globalThis.out = typeof a.body.code + ':' + typeof a.body.then + ':' + (typeof globalThis.pwned); });`);
    await w.turn();
    await w.turn();
    expect(w.run('out')).toBe('string:string:undefined');
    w.done();
  });

  it('a script asked before the store was read is answered once it is', async () => {
    const w = world({ late: true });
    w.run(`globalThis.out = 'waiting'; WorldServer.Request('desk', 'echo', 7).then(function (a) { globalThis.out = a; });`);
    await w.turn();
    expect(w.asked).toEqual([]);
    expect(w.run('out')).toBe('waiting');
    w.arrive();
    await w.turn();
    await w.turn();
    expect(w.asked).toHaveLength(1);
    expect(w.run('out')).toEqual({ status: 200, body: { echoed: 7 } });
    w.done();
  });

  it('a script whose store never comes is answered null, not left waiting for good', async () => {
    const w = world({ never: true });
    w.run(`globalThis.out = 'waiting'; WorldServer.Request('desk', 'echo', 7).then(function (a) { globalThis.out = a; });`);
    await w.turn(1000);
    expect(w.run('out')).toBe('waiting');
    await w.turn(20_000);
    await w.turn();
    expect(w.run('out === null')).toBe(true);
    expect(w.asked).toEqual([]);
    w.done();
  });

  it('holds only so many requests waiting for the store', () => {
    const w = world({ never: true });
    const answers = w.run(`var a = []; for (var i = 0; i < 40; i++) a.push(WorldServer.Request('desk', 'echo', i) === null); a`) as boolean[];
    expect(answers.filter((isNull) => !isNull).length).toBe(16);
    expect(answers.slice(16).every((isNull) => isNull)).toBe(true);
    w.done();
  });
});

describe('a world with no store, or a client without the group', () => {
  it('answers null with no placements description, and reaches no host', async () => {
    const w = world({ src: null });
    expect(w.run(`(WorldServer.Request('desk', 'echo', 1)) === null`)).toBe(true);
    expect(w.run(`(WorldServer.Subscribe('desk', 'progress', function () {})) === null`)).toBe(true);
    expect(w.run(`WorldServer.Unsubscribe(1)`)).toBe(false);
    await w.turn();
    expect(w.asked).toEqual([]);
    expect(w.subscribed).toEqual([]);
    w.done();
  });

  it('answers null without the group, reaches no host, and says so once', async () => {
    const without = new Set([...ALL].filter((g) => g !== 'world-server'));
    const w = world({ capabilities: { listed: new Set(['world-server']), supported: without } });
    expect(w.run(`(WorldServer.Request('desk', 'echo', 1)) === null`)).toBe(true);
    expect(w.run(`(WorldServer.Request('desk', 'echo', 2)) === null`)).toBe(true);
    expect(w.run(`(WorldServer.Subscribe('desk', 'progress', function () {})) === null`)).toBe(true);
    expect(w.run(`WorldServer.Unsubscribe(1)`)).toBe(false);
    await w.turn();
    expect(w.asked).toEqual([]);
    expect(w.subscribed).toEqual([]);
    expect(w.said.filter((m) => m.includes('veml:9:unsupported-capability') && m.includes("'world-server'"))).toHaveLength(1);
    w.done();
  });

  it('is a group this client has', () => {
    expect(ALL.has('world-server')).toBe(true);
  });

  it('works unlisted, and is said once for the group', async () => {
    const w = world({ capabilities: { listed: new Set(), supported: ALL } });
    w.run(`WorldServer.Request('desk', 'echo', 1); WorldServer.Request('desk', 'echo', 2);`);
    expect(w.asked).toHaveLength(2);
    expect(w.said.filter((m) => m.includes("'world-server'"))).toHaveLength(1);
    w.done();
  });
});

describe('WorldServer.Subscribe', () => {
  it('answers an id, and calls fn(body, n) on the next tick, never inside the telling', async () => {
    const w = world();
    const id = w.run(`globalThis.heard = []; WorldServer.Subscribe('desk', 'progress', function (body, n) { heard.push([body, n]); })`);
    expect(typeof id).toBe('number');
    expect(w.subscribed.map((s) => [s.plugin, s.topic])).toEqual([['desk', 'progress']]);
    w.subscribed[0]!.cb({ done: 0.5 }, 7);
    expect(w.run('heard')).toEqual([]);
    await w.turn();
    expect(w.run('heard')).toEqual([[{ done: 0.5 }, 7]]);
    w.subscribed[0]!.cb({ done: 1 }, 8);
    await w.turn();
    expect(w.run('heard')).toEqual([[{ done: 0.5 }, 7], [{ done: 1 }, 8]]);
    w.done();
  });

  it('answers null for a bad name or a callback that is not a function', () => {
    const w = world();
    expect(w.run(`(WorldServer.Subscribe('a/b', 'progress', function () {})) === null`)).toBe(true);
    expect(w.run(`(WorldServer.Subscribe('desk', '..', function () {})) === null`)).toBe(true);
    expect(w.run(`(WorldServer.Subscribe('desk', 'progress', 7)) === null`)).toBe(true);
    expect(w.run(`(WorldServer.Subscribe('desk', 'progress')) === null`)).toBe(true);
    expect(w.subscribed).toEqual([]);
    w.done();
  });

  it('Unsubscribe stops it, releases the callback, and answers false for an id that is not live', async () => {
    const w = world();
    w.run(`globalThis.heard = []; globalThis.before = __cb.count(); globalThis.id = WorldServer.Subscribe('desk', 'progress', function (body) { heard.push(body); });`);
    expect(w.run('__cb.count() - before')).toBe(1);
    expect(w.run('WorldServer.Unsubscribe(id)')).toBe(true);
    expect(w.unsubscribed).toEqual([w.subscribed[0]!.id]);
    expect(w.run('__cb.count() - before')).toBe(0);
    expect(w.run('WorldServer.Unsubscribe(id)')).toBe(false);
    expect(w.run('WorldServer.Unsubscribe(9999)')).toBe(false);
    expect(w.run(`WorldServer.Unsubscribe('1')`)).toBe(false);
    // Something still on its way when the script stopped listening reaches nobody.
    w.subscribed[0]!.cb('late', 9);
    await w.turn();
    expect(w.run('heard')).toEqual([]);
    w.done();
  });

  it('refuses a seventeenth subscription, and releases its callback', () => {
    const w = world();
    const ids = w.run(`var ids = []; globalThis.before = __cb.count(); for (var i = 0; i < 17; i++) ids.push(WorldServer.Subscribe('desk', 't' + i, function () {})); ids`) as Array<number | null>;
    expect(ids.slice(0, 16).every((id) => typeof id === 'number')).toBe(true);
    expect(ids[16]).toBeNull();
    expect(w.run('__cb.count() - before')).toBe(16);
    w.done();
  });

  it('a callback that throws keeps its subscription', async () => {
    const w = world();
    w.run(`globalThis.calls = 0; WorldServer.Subscribe('desk', 'progress', function () { calls += 1; throw new Error('the world’s own bug'); });`);
    w.subscribed[0]!.cb(1, 1);
    await w.turn();
    w.subscribed[0]!.cb(2, 2);
    await w.turn();
    expect(w.run('calls')).toBe(2);
    expect(w.unsubscribed).toEqual([]);
    w.done();
  });

  it('a script that subscribed before the store was read is attached once it is', async () => {
    const w = world({ late: true });
    const id = w.run(`globalThis.heard = []; WorldServer.Subscribe('desk', 'progress', function (body, n) { heard.push([body, n]); })`);
    expect(typeof id).toBe('number');
    expect(w.subscribed).toEqual([]);
    w.arrive();
    await w.turn();
    expect(w.subscribed).toHaveLength(1);
    w.subscribed[0]!.cb('x', 3);
    await w.turn();
    expect(w.run('heard')).toEqual([['x', 3]]);
    w.done();
  });

  it('one unsubscribed before the store was read is never attached', async () => {
    const w = world({ late: true });
    w.run(`WorldServer.Unsubscribe(WorldServer.Subscribe('desk', 'progress', function () {}));`);
    w.arrive();
    await w.turn();
    expect(w.subscribed).toEqual([]);
    w.done();
  });

  it('holds nothing for a subscription unsubscribed before the store was read, however many there were', async () => {
    // A world that subscribes and unsubscribes in a loop, against a store that never answers, must not grow
    // what the host holds. Each call still held when its wait runs out costs one reading of the clock, so the
    // readings in that frame count what was held.
    const w = world({ never: true });
    w.run(`for (var i = 0; i < 3000; i++) WorldServer.Unsubscribe(WorldServer.Subscribe('desk', 'progress', function () {}));`);
    // Sixteen that stay, the most a world may have: these are held, and are all that is.
    w.run(`for (var i = 0; i < 16; i++) WorldServer.Subscribe('desk', 't' + i, function () {});`);
    await w.turn(1000);
    const before = w.clockReads();
    await w.turn(20_000);
    expect(w.clockReads() - before).toBeLessThan(100);
    expect(w.subscribed).toEqual([]);
    w.done();
  });

  it('a subscription made after many were dropped is still attached when the store is read', async () => {
    const w = world({ late: true });
    w.run(`for (var i = 0; i < 3000; i++) WorldServer.Unsubscribe(WorldServer.Subscribe('desk', 'gone', function () {}));`);
    w.run(`globalThis.heard = []; WorldServer.Subscribe('desk', 'progress', function (body, n) { heard.push([body, n]); });`);
    w.arrive();
    await w.turn();
    expect(w.subscribed.map((x) => x.topic)).toEqual(['progress']);
    w.subscribed[0]!.cb('x', 1);
    await w.turn();
    expect(w.run('heard')).toEqual([['x', 1]]);
    w.done();
  });

  it('closing the world lets go of every subscription at the store', () => {
    const w = world();
    w.run(`WorldServer.Subscribe('desk', 'a', function () {}); WorldServer.Subscribe('desk', 'b', function () {});`);
    const ids = w.subscribed.map((s) => s.id);
    w.done();
    expect(w.unsubscribed.sort()).toEqual(ids.sort());
  });
});
