// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests: the legacy World API (Types, Logging, Time, Context, Storage).
// Exercises the World-API PRELUDE (src/sandbox/worldApiPrelude.ts) + the host
// bridges (src/sandbox/sandboxCore.ts) against the singlefile CJS-DEBUG-sync
// variant so the handle-leak sanitizer has teeth (a full prelude + Logging +
// Time + Storage + dispose cycle must free every handle).
//
// Covers: WorldTypes math + statics (in-sandbox, no host call), Logging level
// routing, Time.SetInterval→UUID tick-driven (closure + name-string) +
// StopInterval + SetTimeout, Context define/get, WorldStorage world-scoped,
// LocalStorage cross-world via a stub backend + the webverse:ls: namespace, and
// the bigint/symbol/function boundary coercion.
import { beforeAll, describe, expect, it } from 'vitest';
import {
  newQuickJSWASMModuleFromVariant,
  TestQuickJSWASMModule,
  type QuickJSWASMModule,
} from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type {
  Sandbox,
  SandboxOptions,
  LogLevel,
  LocalStorageBackend,
} from '../../src/sandbox/sandboxTypes';

let baseModule: QuickJSWASMModule;

beforeAll(async () => {
  baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
});

/** A Map-backed LocalStorage stub (records the fully-namespaced keys). */
function makeLocalStorageStub(): LocalStorageBackend & { map: Map<string, string> } {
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

async function withSandbox(
  options: SandboxOptions,
  body: (sandbox: Sandbox) => void,
): Promise<void> {
  const testModule = new TestQuickJSWASMModule(baseModule);
  const sandbox = createSandboxFromModule(testModule, options);
  try {
    body(sandbox);
  } finally {
    sandbox.dispose();
  }
  testModule.disposeAll();
  testModule.assertNoMemoryAllocated();
}

describe('World API — WorldTypes (sandbox-side, no host call)', () => {
  it('Vector3: constructor defaults, fields, statics, magnitude, normalize, dot, cross', async () => {
    await withSandbox({}, (sandbox) => {
      expect(sandbox.evaluate('var z = Vector3.zero; [z.x, z.y, z.z]')).toEqual({ ok: true, value: [0, 0, 0] });
      expect(sandbox.evaluate('var o = Vector3.one; [o.x, o.y, o.z]')).toEqual({ ok: true, value: [1, 1, 1] });
      expect(sandbox.evaluate('var u = Vector3.up; [u.x, u.y, u.z]')).toEqual({ ok: true, value: [0, 1, 0] });
      expect(sandbox.evaluate('new Vector3().x')).toEqual({ ok: true, value: 0 });
      expect(sandbox.evaluate('new Vector3(3,4,0).magnitude')).toEqual({ ok: true, value: 5 });
      expect(sandbox.evaluate('new Vector3(3,4,0).squaredMagnitude')).toEqual({ ok: true, value: 25 });
      expect(sandbox.evaluate('var n = new Vector3(0,5,0).GetNormalized(); [n.x,n.y,n.z]')).toEqual({
        ok: true,
        value: [0, 1, 0],
      });
      expect(sandbox.evaluate('Vector3.GetDotProduct(new Vector3(1,2,3), new Vector3(4,5,6))')).toEqual({
        ok: true,
        value: 32,
      });
      expect(sandbox.evaluate('var c = Vector3.GetCrossProduct(new Vector3(1,0,0), new Vector3(0,1,0)); [c.x,c.y,c.z]')).toEqual({
        ok: true,
        value: [0, 0, 1],
      });
      expect(sandbox.evaluate('new Vector3(1,2,3).ToString()')).toEqual({ ok: true, value: '(1, 2, 3)' });
      // statics are fresh instances (mutating one must not poison another)
      expect(sandbox.evaluate('var a = Vector3.zero; a.x = 9; Vector3.zero.x')).toEqual({ ok: true, value: 0 });
    });
  });

  it('Quaternion: identity, Combine (Hamilton product), dot, ToString', async () => {
    await withSandbox({}, (sandbox) => {
      expect(sandbox.evaluate('var q = Quaternion.identity; [q.x,q.y,q.z,q.w]')).toEqual({ ok: true, value: [0, 0, 0, 1] });
      expect(sandbox.evaluate('new Quaternion().w')).toEqual({ ok: true, value: 0 }); // default is (0,0,0,0), not identity
      // identity * identity = identity
      expect(sandbox.evaluate('var r = Quaternion.Combine(Quaternion.identity, Quaternion.identity); [r.x,r.y,r.z,r.w]')).toEqual({
        ok: true,
        value: [0, 0, 0, 1],
      });
      expect(sandbox.evaluate('Quaternion.GetDotProduct(Quaternion.identity, Quaternion.identity)')).toEqual({
        ok: true,
        value: 1,
      });
    });
  });

  it('Color: named statics + constructor fields', async () => {
    await withSandbox({}, (sandbox) => {
      expect(sandbox.evaluate('var r = Color.red; [r.r,r.g,r.b,r.a]')).toEqual({ ok: true, value: [1, 0, 0, 1] });
      expect(sandbox.evaluate('var g = Color.gray; [g.r,g.g,g.b,g.a]')).toEqual({ ok: true, value: [0.5, 0.5, 0.5, 1] });
      expect(sandbox.evaluate('Color.grey.a')).toEqual({ ok: true, value: 1 });
      expect(sandbox.evaluate('var c = new Color(0.1,0.2,0.3,0.4); [c.r,c.g,c.b,c.a]')).toEqual({
        ok: true,
        value: [0.1, 0.2, 0.3, 0.4],
      });
    });
  });

  it('UUID: NewUUID uses the host __uuid; Parse + ToString round-trip; empty default', async () => {
    let calls = 0;
    await withSandbox({ uuid: () => `stub-uuid-${++calls}` }, (sandbox) => {
      expect(sandbox.evaluate('UUID.NewUUID().ToString()')).toEqual({ ok: true, value: 'stub-uuid-1' });
      expect(sandbox.evaluate('UUID.NewUUID().ToString()')).toEqual({ ok: true, value: 'stub-uuid-2' });
      expect(sandbox.evaluate('new UUID().ToString()')).toEqual({
        ok: true,
        value: '00000000-0000-0000-0000-000000000000',
      });
      expect(sandbox.evaluate('UUID.Parse("abc-123").ToString()')).toEqual({ ok: true, value: 'abc-123' });
    });
  });
});

describe('World API — Logging (host-bridged → runtime logger)', () => {
  it('routes Log/LogDebug/LogWarning/LogError to the sink with mapped levels', async () => {
    const captured: Array<{ level: LogLevel; message: string }> = [];
    const rawLog: string[] = [];
    await withSandbox(
      { logSink: (level, message) => captured.push({ level, message }), onLog: (m) => rawLog.push(m) },
      (sandbox) => {
        sandbox.runScript('Logging.Log("default-msg")', 'l.js');
        sandbox.runScript('Logging.LogDebug("dbg")', 'l.js');
        sandbox.runScript('Logging.LogWarning("warn")', 'l.js');
        sandbox.runScript('Logging.LogError("err")', 'l.js');
        sandbox.runScript('Logging.Log("as-error", Logging.Type.Error)', 'l.js');
      },
    );
    expect(captured).toEqual([
      { level: 'default', message: 'default-msg' },
      { level: 'debug', message: 'dbg' },
      { level: 'warning', message: 'warn' },
      { level: 'error', message: 'err' },
      { level: 'error', message: 'as-error' },
    ]);
    // The raw passthrough (scriptReport.testLog surface) sees every message.
    expect(rawLog).toEqual(['default-msg', 'dbg', 'warn', 'err', 'as-error']);
  });
});

describe('World API — Time (rides the 6.1 tick timer plumbing)', () => {
  it('SetInterval returns a UUID and fires tick-driven; StopInterval halts it', async () => {
    const log: string[] = [];
    await withSandbox({ onLog: (m) => log.push(m), uuid: () => 'interval-uuid' }, (sandbox) => {
      const r = sandbox.evaluate('typeof Time.SetInterval(function(){ Logging.Log("i"); }, 0.01).ToString');
      expect(r).toEqual({ ok: true, value: 'function' }); // returns a UUID (has ToString)
      sandbox.tick(10);
      sandbox.tick(10);
      expect(log).toEqual(['i', 'i']);
      // Stash the id and stop it.
      sandbox.runScript('globalThis.__id = Time.SetInterval(function(){ Logging.Log("j"); }, 0.01)', 's.js');
      sandbox.tick(10);
      sandbox.runScript('Time.StopInterval(globalThis.__id)', 's.js');
      const before = log.length;
      sandbox.tick(10);
      sandbox.tick(10);
      // "i" keeps firing (still active), "j" stopped.
      expect(log.slice(before).every((m) => m === 'i')).toBe(true);
    });
  });

  it('SetInterval accepts a function-NAME string (the Unity B.3 convention)', async () => {
    const log: string[] = [];
    await withSandbox({ onLog: (m) => log.push(m), uuid: () => 'u' }, (sandbox) => {
      sandbox.runScript('globalThis.named = function(){ Logging.Log("named"); }; Time.SetInterval("named", 0.01)', 's.js');
      sandbox.tick(10);
      sandbox.tick(10);
      expect(log).toEqual(['named', 'named']);
    });
  });

  it('SetTimeout fires once (a one-shot)', async () => {
    const log: string[] = [];
    await withSandbox({ onLog: (m) => log.push(m), uuid: () => 'u' }, (sandbox) => {
      sandbox.runScript('Time.SetTimeout(function(){ Logging.Log("once"); }, 0)', 's.js');
      expect(log).toEqual([]);
      sandbox.tick(1);
      expect(log).toEqual(['once']);
      sandbox.tick(1);
      expect(log).toEqual(['once']); // does not repeat
    });
  });
});

describe('World API — Context (sandbox-side, shared across scripts)', () => {
  it('DefineContext in one runScript is readable via GetContext in another (cross-file)', async () => {
    const log: string[] = [];
    await withSandbox({ onLog: (m) => log.push(m) }, (sandbox) => {
      // Two SEPARATE runScript calls = two <script> files of the SAME world.
      sandbox.runScript('Context.DefineContext("shared", { n: 42, greet: function(){ return "hi"; } })', 'a.js');
      sandbox.runScript('Logging.Log("ctx=" + Context.GetContext("shared").n)', 'b.js');
      // A function-valued context member SURVIVES (the reason for sandbox-side).
      sandbox.runScript('Logging.Log("greet=" + Context.GetContext("shared").greet())', 'c.js');
      expect(log).toEqual(['ctx=42', 'greet=hi']);
    });
  });

  it('an absent context returns null; prototype keys do not resolve', async () => {
    await withSandbox({}, (sandbox) => {
      expect(sandbox.evaluate('Context.GetContext("nope")')).toEqual({ ok: true, value: null });
      expect(sandbox.evaluate('Context.GetContext("constructor")')).toEqual({ ok: true, value: null });
    });
  });
});

describe('World API — Storage (WorldStorage world-scoped, LocalStorage cross-world)', () => {
  it('WorldStorage set/get within a world; a FRESH sandbox does not see it (world-scoped)', async () => {
    // First sandbox = world A: set a value.
    const testModuleA = new TestQuickJSWASMModule(baseModule);
    const sandboxA = createSandboxFromModule(testModuleA, {});
    sandboxA.runScript('WorldStorage.SetItem("k", "A")', 'a.js');
    expect(sandboxA.evaluate('WorldStorage.GetItem("k")')).toEqual({ ok: true, value: 'A' });
    sandboxA.dispose();
    testModuleA.disposeAll();
    testModuleA.assertNoMemoryAllocated();

    // Second sandbox = world B (a fresh per-world Map): the item is gone.
    await withSandbox({}, (sandbox) => {
      expect(sandbox.evaluate('WorldStorage.GetItem("k")')).toEqual({ ok: true, value: null });
    });
  });

  it('LocalStorage is host-mediated, namespaced webverse:ls:, and persists cross-world', async () => {
    const stub = makeLocalStorageStub();
    // World A sets an item.
    const testModuleA = new TestQuickJSWASMModule(baseModule);
    const sandboxA = createSandboxFromModule(testModuleA, { localStorage: stub });
    sandboxA.runScript('LocalStorage.SetItem("token", "xyz")', 'a.js');
    sandboxA.dispose();
    testModuleA.disposeAll();
    testModuleA.assertNoMemoryAllocated();

    // The backend key is namespaced (deny-by-default isolation from app keys).
    expect(stub.map.get('webverse:ls:token')).toBe('xyz');
    expect(stub.map.has('token')).toBe(false);

    // World B (a fresh sandbox) reads the SAME backend → cross-world persistence.
    await withSandbox({ localStorage: stub }, (sandbox) => {
      expect(sandbox.evaluate('LocalStorage.GetItem("token")')).toEqual({ ok: true, value: 'xyz' });
      sandbox.runScript('LocalStorage.RemoveItem("token")', 'b.js');
      expect(sandbox.evaluate('LocalStorage.GetItem("token")')).toEqual({ ok: true, value: null });
    });
    expect(stub.map.has('webverse:ls:token')).toBe(false);
  });

  it('deny-by-default: the sandbox cannot reach localStorage directly', async () => {
    await withSandbox({ localStorage: makeLocalStorageStub() }, (sandbox) => {
      expect(sandbox.evaluate('typeof localStorage')).toEqual({ ok: true, value: 'undefined' });
    });
  });
});

describe('World API — the bigint/symbol/function boundary coercion (6.1 deferral)', () => {
  it('a bigint arg degrades to a number (safe) or string (unsafe); no host crash', async () => {
    await withSandbox({}, (sandbox) => {
      const received: unknown[] = [];
      sandbox.expose('capture', (v) => {
        received.push(v);
        return null;
      });
      expect(sandbox.evaluate('capture(10n); "ok"')).toEqual({ ok: true, value: 'ok' });
      expect(sandbox.evaluate('capture(99999999999999999999n); "ok"')).toEqual({ ok: true, value: 'ok' });
      expect(received[0]).toBe(10); // safe integer → number
      expect(typeof received[1]).toBe('string'); // out-of-safe-range → string
    });
  });

  it('symbol / function args are dropped (never a live reference); undefined → null', async () => {
    await withSandbox({}, (sandbox) => {
      let received: unknown = 'unset';
      sandbox.expose('capture', (v) => {
        received = v;
        return null;
      });
      sandbox.evaluate('capture(Symbol("s"))');
      expect(received).toBe(null);
      sandbox.evaluate('capture(function(){})');
      expect(typeof received).not.toBe('function');
      sandbox.evaluate('capture(undefined)');
      expect(received).toBe(null);
    });
  });

  it('a bigint passed to a real host bridge (WorldStorage) does not crash the host', async () => {
    const log: string[] = [];
    await withSandbox({ onLog: (m) => log.push(m) }, (sandbox) => {
      const err = sandbox.runScript('WorldStorage.SetItem("k", 10n); Logging.Log("survived")', 's.js');
      expect(err).toBeNull();
      expect(log).toEqual(['survived']);
      // The value was string-coerced by the prelude before crossing.
      expect(sandbox.evaluate('WorldStorage.GetItem("k")')).toEqual({ ok: true, value: '10' });
    });
  });

  it('a host fn returning a bigint/function degrades to undefined in-sandbox (no throw)', async () => {
    await withSandbox({}, (sandbox) => {
      sandbox.expose('giveBig', () => 5n as unknown as number);
      sandbox.expose('giveFn', () => (() => 1) as unknown as number);
      // Return coercion: bigint 5n → number 5 (safe); function → undefined.
      expect(sandbox.evaluate('giveBig()')).toEqual({ ok: true, value: 5 });
      expect(sandbox.evaluate('typeof giveFn()')).toEqual({ ok: true, value: 'undefined' });
    });
  });
});
