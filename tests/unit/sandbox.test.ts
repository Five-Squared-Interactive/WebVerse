// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests: the QuickJS sandbox core. Exercises the variant-agnostic
// core (src/sandbox/sandboxCore.ts) against the singlefile CJS-DEBUG-sync
// variant (node) so handle-leak assertions have teeth: the debug build tracks
// every allocation and `TestQuickJSWASMModule.assertNoMemoryAllocated()` throws
// (or the WASM hard-aborts) if the sandbox leaks a handle/context/runtime.
//
// Covers: deny-by-default isolation (no host globals leak in), the
// serializable-only boundary (expose marshalling), the in-sandbox callback
// registry + timer plumbing driven by tick (setTimeout/setInterval), the
// cooperative deadline interrupting a runaway script, declaration-order
// execution, and the handle-leak discipline (a full load+tick+dispose cycle
// frees everything).
import { beforeAll, describe, expect, it } from 'vitest';
import {
  newQuickJSWASMModuleFromVariant,
  TestQuickJSWASMModule,
  type QuickJSWASMModule,
} from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { Sandbox, SandboxOptions } from '../../src/sandbox/sandboxTypes';

let baseModule: QuickJSWASMModule;

beforeAll(async () => {
  baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
});

/**
 * Run a body with a fresh leak-tracked module + sandbox, ALWAYS dispose the
 * sandbox, then assert zero leaked handles/contexts/runtimes. The debug build
 * aborts hard if a handle outlives the runtime, so disposal order matters
 * (the core disposes handles → context → runtime).
 */
async function withSandbox(
  options: SandboxOptions,
  body: (sandbox: Sandbox, log: string[]) => void,
): Promise<void> {
  const testModule = new TestQuickJSWASMModule(baseModule);
  const log: string[] = [];
  const sandbox = createSandboxFromModule(testModule, {
    onLog: (m) => log.push(m),
    ...options,
  });
  try {
    body(sandbox, log);
  } finally {
    sandbox.dispose();
  }
  // The leak assertion — the handle-leak discipline. The sandbox
  // has already disposed its context+runtime; `disposeAll` reconciles the
  // TestQuickJSWASMModule tracking sets, then `assertNoMemoryAllocated` runs the
  // WASM leak sanitizer (QTS_RecoverableLeakCheck) — a leaked marshalling handle
  // or callback-registry handle reddens HERE ("Leak sanitizer detected un-freed
  // memory"; verified to have teeth against a deliberately leaked handle).
  testModule.disposeAll();
  testModule.assertNoMemoryAllocated();
}

describe('sandbox core — deny-by-default isolation', () => {
  it('a fresh sandbox exposes NO host globals (fetch/window/process/require/XHR)', async () => {
    await withSandbox({}, (sandbox) => {
      for (const g of ['fetch', 'window', 'process', 'require', 'XMLHttpRequest', 'globalThis.document']) {
        const r = sandbox.evaluate(`typeof ${g.includes('.') ? g : g}`);
        expect(r.ok).toBe(true);
        if (r.ok) expect(r.value).toBe('undefined');
      }
    });
  });

  it('only what we expose crosses in; the World-API Logging surface is present (6.2)', async () => {
    await withSandbox({}, (sandbox) => {
      // Logging goes through the real Logging surface.
      expect(sandbox.evaluate('typeof __sandboxLog')).toEqual({ ok: true, value: 'undefined' });
      expect(sandbox.evaluate('typeof Logging')).toEqual({ ok: true, value: 'object' });
      expect(sandbox.evaluate('typeof Logging.Log')).toEqual({ ok: true, value: 'function' });
    });
  });
});

describe('sandbox core — serializable-only boundary (expose)', () => {
  it('marshals primitives, arrays, and plain objects both directions', async () => {
    await withSandbox({}, (sandbox) => {
      sandbox.expose('echo', (v) => v);
      expect(sandbox.evaluate('echo(42)')).toEqual({ ok: true, value: 42 });
      expect(sandbox.evaluate('echo("hi")')).toEqual({ ok: true, value: 'hi' });
      expect(sandbox.evaluate('echo(true)')).toEqual({ ok: true, value: true });
      expect(sandbox.evaluate('echo([1,2,3])')).toEqual({ ok: true, value: [1, 2, 3] });
      expect(sandbox.evaluate('echo({a:1,b:"x"})')).toEqual({ ok: true, value: { a: 1, b: 'x' } });
    });
  });

  it('a function argument does NOT cross as a reference (dumps to undefined/null)', async () => {
    await withSandbox({}, (sandbox) => {
      let received: unknown = 'unset';
      sandbox.expose('capture', (v) => {
        received = v;
      });
      const r = sandbox.evaluate('capture(function(){ return 1; }); "ok"');
      expect(r.ok).toBe(true);
      // A function reference is NOT serializable — it never arrives as a callable.
      expect(typeof received).not.toBe('function');
    });
  });

  it('a host function throw becomes a catchable sandbox exception (host survives)', async () => {
    await withSandbox({}, (sandbox) => {
      sandbox.expose('boom', () => {
        throw new Error('host-boom');
      });
      const r = sandbox.evaluate('try { boom(); "no" } catch (e) { "caught:" + e.message }');
      expect(r.ok).toBe(true);
      if (r.ok) expect(String(r.value)).toContain('host-boom');
    });
  });
});

describe('sandbox core — scripts run in declaration order (AC1)', () => {
  it('runScript executes sources in the order called; test bridge records it', async () => {
    await withSandbox({}, (sandbox, log) => {
      expect(sandbox.runScript('Logging.Log("a")', 'a.js')).toBeNull();
      expect(sandbox.runScript('Logging.Log("b")', 'b.js')).toBeNull();
      expect(sandbox.runScript('Logging.Log("c")', 'c.js')).toBeNull();
      expect(log).toEqual(['a', 'b', 'c']);
    });
  });

  it('a throwing script is reported (not re-thrown) and later scripts still run (AC1)', async () => {
    await withSandbox({}, (sandbox, log) => {
      const err = sandbox.runScript('throw new Error("boom")', 'bad.js');
      expect(err).not.toBeNull();
      expect(err?.source).toBe('bad.js');
      expect(err?.message).toContain('boom');
      // The world (host) survives; the next script runs.
      expect(sandbox.runScript('Logging.Log("after")', 'ok.js')).toBeNull();
      expect(log).toEqual(['after']);
    });
  });
});

describe('sandbox core — the cooperative deadline (AC2 / NFR5)', () => {
  it('interrupts a while(true){} runaway and reports it as interrupted', async () => {
    await withSandbox({ scriptBudgetMs: 50 }, (sandbox) => {
      const started = Date.now();
      const err = sandbox.runScript('while (true) {}', 'runaway.js');
      const elapsed = Date.now() - started;
      expect(err).not.toBeNull();
      expect(err?.interrupted).toBe(true);
      expect(err?.message).toMatch(/interrupt/i);
      // It returned promptly (near the budget) rather than hanging forever.
      expect(elapsed).toBeLessThan(2000);
      // The sandbox is still usable after an interrupt (the host wasn't killed).
      expect(sandbox.runScript('1 + 1', 'ok.js')).toBeNull();
    });
  });
});

describe('sandbox core — callback registry + timers driven by tick (AC3)', () => {
  it('setTimeout fires a deferred one-shot on the next tick, once', async () => {
    await withSandbox({}, (sandbox, log) => {
      sandbox.runScript('setTimeout(function(){ Logging.Log("t"); }, 0)', 's.js');
      expect(log).toEqual([]); // no event loop — nothing fires until tick
      sandbox.tick(16);
      expect(log).toEqual(['t']);
      sandbox.tick(16); // one-shot does not repeat
      expect(log).toEqual(['t']);
    });
  });

  it('setInterval fires repeatedly across ticks until cleared', async () => {
    await withSandbox({}, (sandbox, log) => {
      sandbox.runScript(
        'var id = setInterval(function(){ Logging.Log("i"); }, 10); globalThis.__id = id;',
        's.js',
      );
      sandbox.tick(10);
      sandbox.tick(10);
      sandbox.tick(10);
      expect(log).toEqual(['i', 'i', 'i']);
      sandbox.runScript('clearInterval(globalThis.__id)', 'c.js');
      sandbox.tick(10);
      expect(log).toEqual(['i', 'i', 'i']); // cleared — no more
    });
  });

  it('a timer whose delay has not elapsed does not fire early', async () => {
    await withSandbox({}, (sandbox, log) => {
      sandbox.runScript('setTimeout(function(){ Logging.Log("late"); }, 100)', 's.js');
      sandbox.tick(50);
      expect(log).toEqual([]);
      sandbox.tick(60);
      expect(log).toEqual(['late']);
    });
  });

  it('deferResume queues an in-sandbox callback id for the next tick (the 6.3 seam)', async () => {
    await withSandbox({}, (sandbox, log) => {
      // A host-exposed capture lets the test grab a stored callback id, the way
      // an entity factory will in 6.3.
      let capturedId = 0;
      sandbox.expose('__capture', (id) => {
        capturedId = Number(id);
      });
      sandbox.runScript('__capture(__cb.store(function(x){ Logging.Log("resumed:" + x); }))', 's.js');
      expect(capturedId).toBeGreaterThan(0);
      sandbox.deferResume(capturedId, ['Z'], true);
      expect(log).toEqual([]); // deferred — fires on tick
      sandbox.tick(1);
      expect(log).toEqual(['resumed:Z']);
    });
  });
});

describe('sandbox core — handle-leak discipline (AC4)', () => {
  it('a full load + tick + dispose cycle frees every handle/context/runtime', async () => {
    // withSandbox already asserts no memory allocated after dispose; this test
    // exercises the busy path (scripts + host fns + timers + a resume) so the
    // leak check covers marshalling + the callback registry, not just init.
    await withSandbox({}, (sandbox, log) => {
      sandbox.expose('add', (a, b) => Number(a) + Number(b));
      sandbox.runScript('Logging.Log("start:" + add(2, 3))', 's.js');
      sandbox.runScript('setInterval(function(){ Logging.Log("tick"); }, 5)', 't.js');
      sandbox.tick(5);
      sandbox.tick(5);
      expect(log).toEqual(['start:5', 'tick', 'tick']);
    });
  });

  it('dispose is idempotent', async () => {
    const testModule = new TestQuickJSWASMModule(baseModule);
    const sandbox = createSandboxFromModule(testModule, {});
    sandbox.runScript('1+1', 'x.js');
    sandbox.dispose();
    expect(() => sandbox.dispose()).not.toThrow();
    // Post-dispose calls are inert, not crashes.
    expect(sandbox.runScript('1+1', 'y.js')).toBeNull();
    expect(() => sandbox.tick(16)).not.toThrow();
    testModule.disposeAll();
    testModule.assertNoMemoryAllocated();
  });
});
