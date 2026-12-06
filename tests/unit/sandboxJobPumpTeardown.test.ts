// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Regression: the job-pump lets a world grow the QuickJS pending-job queue. A
// promise FANOUT
// (`function fan(){ for(i<200) Promise.resolve().then(fan); }`) grows the queue
// FASTER than the per-tick pump (MAX_JOBS_PER_TICK) drains it — MAX_JOBS bounds
// WORK-per-tick, not QUEUE SIZE. Disposing such a world's runtime can trip a
// QuickJS `assert(list_empty(&rt->gc_obj_list))` INSIDE JS_FreeRuntime on the
// RELEASE WASM build (the shipped browser variant), which throws out of
// `sandbox.dispose()`. Because `worldSession.teardownWorld` calls
// `sandbox.dispose()` FIRST, such a throw would abort teardown — leaking
// the outgoing world's Babylon scene and breaking the navigation swap.
//
// This failure is RELEASE-ONLY (the cjs-debug variant used by the other unit
// suites TOLERATES the un-drained free), so this regression pins it against the
// same browser-release variant the product ships. sandboxCore.dispose drains
// the pending-job queue under an immediate interrupt before freeing, with
// guarded frees as the safety net — dispose NEVER throws.
import { beforeAll, describe, expect, it } from 'vitest';
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import releaseVariant from '@jitl/quickjs-singlefile-browser-release-sync';
import { createSandboxFromModule, DISPOSE_DRAIN_BUDGET_MS } from '../../src/sandbox/sandboxCore';

const FANOUT = `function fan(){ for (var i = 0; i < 200; i++) Promise.resolve().then(fan); } Promise.resolve().then(fan);`;

let baseModule: QuickJSWASMModule;
beforeAll(async () => {
  // The RELEASE variant — this is where the JS_FreeRuntime assertion fires.
  baseModule = await newQuickJSWASMModuleFromVariant(releaseVariant);
});

describe('6.5 job-pump teardown safety (release WASM)', () => {
  it('disposing a promise-FANOUT world never throws, across escalating pump ticks', () => {
    for (const ticks of [2, 3, 10, 30]) {
      const sandbox = createSandboxFromModule(baseModule, { tickCallbackBudgetMs: 8 });
      sandbox.runScript(FANOUT, '(fanout)');
      for (let i = 0; i < ticks; i++) sandbox.tick(16);
      // Pre-fix this THREW `Aborted(Assertion failed: list_empty(&rt->gc_obj_list))`.
      expect(() => sandbox.dispose()).not.toThrow();
    }
  });

  it('the shared module stays usable after a fanout-world teardown (no brick, no leaked throw)', () => {
    // Navigate "through" a fanout world on the SHARED module (real navigation
    // reuses one WASM module singleton — sandboxChunk.getModule).
    const a = createSandboxFromModule(baseModule, { tickCallbackBudgetMs: 8 });
    a.runScript(FANOUT, '(fanout)');
    for (let i = 0; i < 5; i++) a.tick(16);
    a.dispose();
    // The next world must load + evaluate normally on the same module.
    const b = createSandboxFromModule(baseModule, {});
    const r = b.evaluate('6 * 7');
    b.dispose();
    expect(r.ok && r.value).toBe(42);
  });

  it('an unbounded fanout hits the CATCHABLE memory limit, not a fatal WASM abort', () => {
    const sandbox = createSandboxFromModule(baseModule, {
      tickCallbackBudgetMs: 8,
      memoryLimitBytes: 32 * 1024 * 1024,
    });
    sandbox.runScript(FANOUT, '(fanout)');
    // The pump keeps the tick bounded every frame; the queue grows until the
    // memory limit trips INSIDE the sandbox — surfaced as a CATCHABLE result,
    // NEVER a fatal host/WASM abort thrown out of tick.
    expect(() => {
      for (let i = 0; i < 60; i++) sandbox.tick(16);
    }).not.toThrow();
    // evaluate() must return a result object (ok OR a caught error) — never throw.
    expect(() => sandbox.evaluate('1 + 1')).not.toThrow();
    // And teardown of the exhausted world is clean (the review fix).
    expect(() => sandbox.dispose()).not.toThrow();
  });

  // Why the dispose drain is bounded by WALL-CLOCK TIME, not a pass count.
  // QuickJS's interrupt handler only cuts off a job that ITSELF runs long
  // enough to hit an interrupt checkpoint; a fanout reaction's body (200 loop
  // iterations) never does, so every drained job runs to completion and
  // re-queues 200 more. A drain gated only by a pass COUNT therefore GROWS the
  // backlog instead of shrinking it, and its cost scales with the backlog
  // (seconds per dispose()). Nor does a drain reliably avoid the
  // `JS_FreeRuntime` assertion — a large enough backlog trips it either way;
  // the guarded frees are what make "never throws" hold. So the drain checks
  // WALL-CLOCK TIME before EVERY SINGLE job (mirroring the tick pump's per-job
  // floor), and dispose() cost is deterministic — a small multiple of
  // `DISPOSE_DRAIN_BUDGET_MS` — regardless of how large or self-requeuing the
  // backlog is.
  it('dispose() of a large fanout backlog is bounded by wall-clock time, not backlog size (#61 load-flake fix)', () => {
    const sandbox = createSandboxFromModule(baseModule, { tickCallbackBudgetMs: 8 });
    sandbox.runScript(FANOUT, '(fanout)');
    // Escalate well past the regression test's own max (30) so the pending-job
    // queue is deep before dispose() ever runs.
    for (let i = 0; i < 60; i++) sandbox.tick(16);
    const startMs = Date.now();
    expect(() => sandbox.dispose()).not.toThrow();
    const elapsedMs = Date.now() - startMs;
    // Pre-fix this measured ~3100-6000ms for a comparable backlog. A generous
    // multiple of the drain budget still catches a regression back to an
    // unbounded-by-wall-clock (pass-count-only) drain.
    expect(elapsedMs).toBeLessThan(DISPOSE_DRAIN_BUDGET_MS * 100);
  });
});
