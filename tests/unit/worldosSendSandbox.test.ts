// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * `WorldServer.Send`, `WorldServer.GetSendCounts` and a `Subscribe` that
 * asks for a rate, through the real sandbox (script interface §11).
 *
 * A send crosses as names and plain data and answers a boolean at once; a
 * send that goes nowhere is counted where the script can read it. However
 * fast a topic is told, a script's callback runs at most once a frame for
 * each subscription, with the latest.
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

function world(o: { src?: string | null; late?: boolean; capabilities?: SandboxOptions['capabilities']; takes?: boolean } = {}) {
  const sends: Array<{ plugin: string; verb: string; body: unknown }> = [];
  const subscribed: Array<{ plugin: string; topic: string; rate: number | undefined; cb: (body: unknown, n: number) => void }> = [];
  const counts = { sent: 0, dropped: 0 };
  const client: WorldosScriptHost = {
    request: async () => null,
    subscribe: (plugin, topic, cb, rate) => {
      subscribed.push({ plugin, topic, rate, cb });
      return subscribed.length;
    },
    unsubscribe: () => true,
    send: (plugin, verb, body) => {
      sends.push({ plugin, verb, body });
      if (o.takes === false) {
        counts.dropped += 1;
        return false;
      }
      counts.sent += 1;
      return true;
    },
    sendCounts: () => ({ ...counts }),
  };
  let there = !o.late;
  const people: PeopleScriptHost = {
    hintsGet: (name) => (name === 'placements.src' ? (o.src === undefined ? 'placements.json' : o.src) : null),
    hintsSet: () => false,
    chatPost: () => false,
    onChat: () => () => {},
    worldos: () => (there ? client : undefined),
  };
  const said: string[] = [];
  let t = 0;
  const test = new TestQuickJSWASMModule(base);
  const sandbox = createSandboxFromModule(test, {
    peopleHost: people,
    capabilityWarn: (m) => said.push(m),
    now: () => t,
    ...(o.capabilities ? { capabilities: o.capabilities } : {}),
  });
  const run = (code: string) => {
    const r = sandbox.evaluate(/;\s*$/.test(code) ? `${code} 0` : code);
    if (!r.ok) throw new Error(r.error.message);
    return r.value;
  };
  const turn = async (ms = 16) => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
    t += ms;
    sandbox.tick(ms);
  };
  return { sends, subscribed, counts, said, run, turn, arrive: () => (there = true), done: () => (sandbox.dispose(), test.disposeAll()) };
}

const ALL = new Set<string>(CAPABILITY_GROUPS);

describe('WorldServer.Send', () => {
  it('hands the store names and plain data, and answers true at once', () => {
    const w = world();
    expect(w.run(`WorldServer.Send('sim', 'fly', { stick: [0.5, -1], fire: false })`)).toBe(true);
    expect(w.sends).toEqual([{ plugin: 'sim', verb: 'fly', body: { stick: [0.5, -1], fire: false } }]);
    expect(w.run(`WorldServer.Send('sim', 'fly')`)).toBe(true);
    expect(w.sends[1]!.body).toBeNull();
    w.done();
  });

  it('answers nothing a script could await: a boolean, never the store’s answer', () => {
    const w = world();
    expect(w.run(`typeof WorldServer.Send('sim', 'fly', 1)`)).toBe('boolean');
    w.done();
  });

  it('answers false, reaches no host and counts a drop for a name that is not a token, or a body far too large', () => {
    const w = world();
    expect(w.run(`WorldServer.Send('Sim', 'fly', 1)`)).toBe(false);
    expect(w.run(`WorldServer.Send('sim', 'a/b', 1)`)).toBe(false);
    expect(w.run(`WorldServer.Send(7, 'fly', 1)`)).toBe(false);
    expect(w.run(`WorldServer.Send('sim', 'fly', new Array(70000).join('x'))`)).toBe(false);
    expect(w.sends).toEqual([]);
    expect(w.run(`WorldServer.GetSendCounts()`)).toEqual({ sent: 0, dropped: 4 });
    w.done();
  });

  it('answers false when the store refuses it, and the count is the store client’s and the sandbox’s together', () => {
    const w = world({ takes: false });
    expect(w.run(`WorldServer.Send('sim', 'fly', 1)`)).toBe(false);
    expect(w.run(`WorldServer.Send('sim', '!', 1)`)).toBe(false);
    expect(w.run(`WorldServer.GetSendCounts()`)).toEqual({ sent: 0, dropped: 2 });
    w.done();
  });

  it('counts what was sent', () => {
    const w = world();
    w.run(`for (var i = 0; i < 5; i++) WorldServer.Send('sim', 'fly', i);`);
    expect(w.run(`WorldServer.GetSendCounts()`)).toEqual({ sent: 5, dropped: 0 });
    w.done();
  });

  it('does not wait for a store that has not been read: the send is dropped and counted', async () => {
    const w = world({ late: true });
    expect(w.run(`WorldServer.Send('sim', 'fly', 1)`)).toBe(false);
    expect(w.run(`WorldServer.GetSendCounts()`)).toEqual({ sent: 0, dropped: 1 });
    w.arrive();
    await w.turn();
    expect(w.sends).toEqual([]);
    expect(w.run(`WorldServer.Send('sim', 'fly', 2)`)).toBe(true);
    expect(w.run(`WorldServer.GetSendCounts()`)).toEqual({ sent: 1, dropped: 1 });
    w.done();
  });

  it('answers false, and counts null, with no placements description', () => {
    const w = world({ src: null });
    expect(w.run(`WorldServer.Send('sim', 'fly', 1)`)).toBe(false);
    expect(w.run(`WorldServer.GetSendCounts() === null`)).toBe(true);
    expect(w.sends).toEqual([]);
    w.done();
  });

  it('answers false without the group, reaches no host, and says so once', () => {
    const without = new Set([...ALL].filter((g) => g !== 'world-server'));
    const w = world({ capabilities: { listed: new Set(['world-server']), supported: without } });
    expect(w.run(`WorldServer.Send('sim', 'fly', 1)`)).toBe(false);
    expect(w.run(`WorldServer.Send('sim', 'fly', 2)`)).toBe(false);
    expect(w.run(`WorldServer.GetSendCounts() === null`)).toBe(true);
    expect(w.sends).toEqual([]);
    expect(w.said.filter((m) => m.includes('veml:9:unsupported-capability') && m.includes("'world-server'"))).toHaveLength(1);
    w.done();
  });
});

describe('WorldServer.Subscribe with a rate', () => {
  it('hands the store the rate asked, held to 1 through 30', () => {
    const w = world();
    w.run(`WorldServer.Subscribe('sim', 'a', function () {}, { rate: 30 }); WorldServer.Subscribe('sim', 'b', function () {}, { rate: 500 }); WorldServer.Subscribe('sim', 'c', function () {}, { rate: 0.01 }); WorldServer.Subscribe('sim', 'd', function () {});  WorldServer.Subscribe('sim', 'e', function () {}, {});`);
    expect(w.subscribed.map((s) => [s.topic, s.rate])).toEqual([['a', 30], ['b', 30], ['c', 1], ['d', undefined], ['e', undefined]]);
    w.done();
  });

  it('answers null for options it cannot read, and subscribes to nothing', () => {
    const w = world();
    expect(w.run(`WorldServer.Subscribe('sim', 'a', function () {}, { rate: 'fast' }) === null`)).toBe(true);
    expect(w.run(`WorldServer.Subscribe('sim', 'a', function () {}, { rate: NaN }) === null`)).toBe(true);
    expect(w.run(`WorldServer.Subscribe('sim', 'a', function () {}, 30) === null`)).toBe(true);
    expect(w.run(`globalThis.before = __cb.count(); WorldServer.Subscribe('sim', 'a', function () {}, 'x'); __cb.count() - before`)).toBe(0);
    expect(w.subscribed).toEqual([]);
    w.done();
  });

  it('calls fn once a frame for each subscription, with the latest of what arrived since the last', async () => {
    const w = world();
    w.run(`globalThis.a = []; globalThis.b = []; WorldServer.Subscribe('sim', 'a', function (body, n) { a.push([body, n]); }, { rate: 30 }); WorldServer.Subscribe('sim', 'b', function (body, n) { b.push(n); }, { rate: 30 });`);
    for (let n = 1; n <= 500; n++) w.subscribed[0]!.cb({ at: n }, n);
    w.subscribed[1]!.cb('one', 1);
    expect(w.run('a.length + b.length')).toBe(0);
    await w.turn();
    expect(w.run('a')).toEqual([[{ at: 500 }, 500]]);
    expect(w.run('b')).toEqual([1]);
    await w.turn();
    expect(w.run('a.length')).toBe(1);
    w.subscribed[0]!.cb({ at: 501 }, 501);
    await w.turn();
    expect(w.run('a.length')).toBe(2);
    w.done();
  });

  it('a telling that arrives for a subscription already dropped reaches nobody', async () => {
    const w = world();
    w.run(`globalThis.heard = 0; globalThis.id = WorldServer.Subscribe('sim', 'a', function () { heard += 1; }, { rate: 30 });`);
    w.subscribed[0]!.cb(1, 1);
    w.run(`WorldServer.Unsubscribe(id);`);
    await w.turn();
    expect(w.run('heard')).toBe(0);
    w.done();
  });
});
