// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * `world.actions` in the REAL QuickJS sandbox (the prelude's own code), over
 * a host seam that behaves as the session's does: `on` records the name,
 * `fire` refuses `veml.*` and anything unhandled, and a handled fire comes back
 * as `deferResume(id, [name, data])` on the next tick.
 *
 * Covered: a fire from one script reaches a handler another script registered
 * (one sandbox per world); the data crosses as plain JSON; a
 * built-in fired from script is refused; `on` returns a working unsubscribe;
 * a throwing handler does not take the others down.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import {
  newQuickJSWASMModuleFromVariant,
  TestQuickJSWASMModule,
  type QuickJSWASMModule,
} from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { ActionsScriptHost, Sandbox, SerializableValue } from '../../src/sandbox/sandboxTypes';

let baseModule: QuickJSWASMModule;
beforeAll(async () => {
  baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
});

function harness() {
  const logged: string[] = [];
  const fired: Array<{ name: string; data: SerializableValue }> = [];
  const names = new Set<string>();
  let deliverCbId = 0;
  let sandbox: Sandbox | undefined;
  const host: ActionsScriptHost = {
    init: (id) => {
      deliverCbId = id;
    },
    on: (name) => {
      names.add(name);
      return true;
    },
    off: (name) => {
      names.delete(name);
    },
    fire: (name, data) => {
      fired.push({ name, data });
      if (name.startsWith('veml.')) return false; // the bus's reservation, from any script source
      if (!names.has(name) || !sandbox || deliverCbId <= 0) return false;
      sandbox.deferResume(deliverCbId, [name, data], false);
      return true;
    },
  };
  sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), {
    actionsHost: host,
    logSink: (_level, message) => logged.push(message),
  });
  const run = (src: string): void => {
    const err = sandbox!.runScript(src, '(unit)');
    if (err) throw new Error(`script error: ${err.message}`);
  };
  return { sandbox: sandbox!, run, logged, fired, names, deliverCbId: () => deliverCbId };
}

describe('world.actions in the real sandbox', () => {
  it('the prelude hands the host one delivery callback at install', () => {
    const h = harness();
    expect(h.deliverCbId()).toBeGreaterThan(0);
    h.sandbox.dispose();
  });

  it('a fire from one script reaches a handler another script registered, with its data, on the next tick', () => {
    const h = harness();
    h.run(`world.actions.on('toggle', function (d) { Logging.Log('toggled:' + d.n + ':' + d.who); });`);
    h.run(`Logging.Log('fire:' + world.actions.fire('toggle', { n: 1, who: 'b' }));`);
    expect(h.names.has('toggle')).toBe(true);
    expect(h.fired).toEqual([{ name: 'toggle', data: { n: 1, who: 'b' } }]);
    // Not yet: delivery is a deferred resume.
    expect(h.logged).toEqual(['fire:true']);
    h.sandbox.tick(16);
    expect(h.logged).toEqual(['fire:true', 'toggled:1:b']);
    h.sandbox.dispose();
  });

  it('a built-in fired from a script is refused by the host; the script sees false', () => {
    const h = harness();
    h.run(`world.actions.on('veml.interact', function () { Logging.Log('never'); });
           Logging.Log('builtin:' + world.actions.fire('veml.interact', null));`);
    h.sandbox.tick(16);
    expect(h.logged).toEqual(['builtin:false']);
    h.sandbox.dispose();
  });

  it('on() returns an unsubscribe; the last one off tells the host the name is unhandled', () => {
    const h = harness();
    h.run(`var off = world.actions.on('x', function () { Logging.Log('x'); }); off();
           Logging.Log('after-off:' + world.actions.fire('x', null));`);
    h.sandbox.tick(16);
    expect(h.names.has('x')).toBe(false);
    expect(h.logged).toEqual(['after-off:false']);
    h.sandbox.dispose();
  });

  it('a throwing handler is reported and does not stop the next one', () => {
    const h = harness();
    h.run(`world.actions.on('t', function () { throw new Error('boom'); });
           world.actions.on('t', function () { Logging.Log('second ran'); });
           world.actions.fire('t', null);`);
    h.sandbox.tick(16);
    expect(h.logged.some((m) => m.includes('boom'))).toBe(true);
    expect(h.logged).toContain('second ran');
    h.sandbox.dispose();
  });

  it('without a host, on() registers nothing and fire() is false (an embedder without the bus)', () => {
    const sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), {});
    const value = (expr: string): unknown => {
      const r = sandbox.evaluate(expr);
      return r.ok ? r.value : `error: ${r.error.message}`;
    };
    expect(value(`world.actions.fire('a', 1)`)).toBe(false);
    expect(value(`typeof world.actions.on('a', function () {})`)).toBe('function');
    sandbox.dispose();
  });
});
