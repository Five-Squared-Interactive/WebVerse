// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests: async error channel + job-pump hardening. Teeth-first proofs, over
// the cjs-DEBUG-sync variant for the behavioural assertions PLUS the
// browser-RELEASE variant for the dispose/teardown paths (lifetime/leak tests
// MUST run against RELEASE, which aborts on a non-empty GC list the debug build
// tolerates).
import { beforeAll, describe, expect, it } from 'vitest';
import {
  newQuickJSWASMModuleFromVariant,
  TestQuickJSWASMModule,
  type QuickJSWASMModule,
} from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import releaseVariant from '@jitl/quickjs-singlefile-browser-release-sync';
import {
  createSandboxFromModule,
  MAX_JOBS_PER_TICK,
  MIN_JOB_BUDGET_MS,
  MAX_DISPOSE_DRAIN_PASSES,
} from '../../src/sandbox/sandboxCore';
import type {
  Sandbox,
  SandboxOptions,
  LogLevel,
  EntityApiHost,
  CreateEntitySpec,
} from '../../src/sandbox/sandboxTypes';

let debugModule: QuickJSWASMModule;
let releaseModule: QuickJSWASMModule;
beforeAll(async () => {
  debugModule = await newQuickJSWASMModuleFromVariant(debugVariant);
  releaseModule = await newQuickJSWASMModuleFromVariant(releaseVariant);
});

/**
 * A fake EntityApiHost that (a) records every spec it receives, and (b) can FAIL a
 * mesh create ASYNCHRONOUSLY when `spec.id === 'BAD'` — it fires `onError` (via the
 * deferResume the host bridge wired) so the promise-returning factory REJECTS. Non-
 * failing creates fire `onLoaded`. Mirrors the real scriptEntityApi contract for the
 * fields the async error channel exercises.
 */
function makeFakeHost(): { host: EntityApiHost; specs: CreateEntitySpec[]; entities: Set<string> } {
  const specs: CreateEntitySpec[] = [];
  const entities = new Set<string>();
  let n = 0;
  const host: EntityApiHost = {
    createEntity(spec, onLoaded, onError) {
      specs.push(spec);
      const id = spec.id && spec.id.length > 0 ? spec.id : `e${++n}`;
      // A mesh with the BAD marker fails asynchronously → the error channel.
      if (spec.kind === 'mesh' && spec.id === 'BAD') {
        if (onError) onError('bad asset: 404');
        else if (onLoaded) onLoaded(); // sync-path fallback
        return id;
      }
      entities.add(id);
      if (onLoaded) onLoaded();
      return id;
    },
    get: (id) => (entities.has(id) ? id : null),
    getByTag: () => null,
    getAll: () => [...entities],
    getTag: () => null,
    getType: () => null,
    createMirror: () => false,
    moveMirror: () => false,
    rotateMirror: () => false,
    animateMirror: () => false,
    deleteMirror: () => false,
    isMirror: () => false,
    getPosition: () => null,
    setPosition: () => true,
    getRotation: () => null,
    setRotation: () => true,
    getScale: () => null,
    setScale: () => true,
    getTransform: () => null,
    getSize: () => null,
    setSize: () => true,
    getEulerRotation: () => null,
    setEulerRotation: () => true,
    getParent: () => null,
    setParent: () => true,
    getChildren: () => [],
    getVisibility: () => false,
    setVisibility: () => true,
    getHighlight: () => false,
    setHighlight: () => true,
    delete: (id) => entities.delete(id),
    compare: (a, b) => a === b && entities.has(a),
    worldGetQueryParam: () => null,
    worldLoadWorld: () => {},
    worldLoadWebPage: () => {},
    worldGetLoadState: () => 'loadedworld',
    cameraGetPosition: () => null,
    cameraSetPosition: () => true,
    cameraGetRotation: () => null,
    cameraSetRotation: () => true,
    environmentSetSkyTexture: () => false,
    environmentSetSolidColorSky: () => false,
    environmentSetSky: () => false,
    environmentSetEnvironmentMap: () => false,
    lightSetType: () => false,
    lightSetProperties: () => false,
    entitySetInteractionState: () => false,
    entityGetInteractionState: () => null,
    entityGetSolid: () => null,
    entitySetSolid: () => false,
    entityGetSoundNames: () => [],
    entityPlaySound: () => false,
    entityStopSound: () => false,
    entitySetSoundVolume: () => false,
    soundPlayFile: () => null,
    soundStop: () => false,
    soundSetVolume: () => false,
    entitySetText: () => false,
    entityGetText: () => null,
    canvasMakeScreenCanvas: () => false,
    canvasMakeWorldCanvas: () => false,
    canvasIsScreenCanvas: () => false,
    inputGetMoveValue: () => ({ x: 0, y: 0 }),
    inputGetLookValue: () => ({ x: 0, y: 0 }),
    inputGetKeyValue: () => false,
    inputGetPointerRaycast: () => null,
    inputIsVR: () => false,
    cameraAttachToEntity: () => false,
    cameraAddFollower: () => false,
    cameraRemoveFollower: () => false,
    entityPlaceCameraOn: () => false,
    inputAddRigFollower: () => false,
    inputRemoveRigFollower: () => false,
    updateFollowers: () => {},
    characterMove: () => false,
    characterJump: () => false,
    characterSetPhysicalProperties: () => false,
    characterGetPhysicalProperties: () => null,
    updateCharacters: () => {},
  };
  return { host, specs, entities };
}

interface Harness {
  sandbox: Sandbox;
  log: string[];
  levels: Array<{ level: LogLevel; message: string }>;
  specs: CreateEntitySpec[];
  run: (src: string) => void;
}

function withSandbox(body: (h: Harness) => void, options: SandboxOptions = {}): void {
  const testModule = new TestQuickJSWASMModule(debugModule);
  const log: string[] = [];
  const levels: Array<{ level: LogLevel; message: string }> = [];
  const fake = makeFakeHost();
  const sandbox = createSandboxFromModule(testModule, {
    onLog: (m) => log.push(m),
    logSink: (level, message) => levels.push({ level, message }),
    entityApi: fake.host,
    ...options,
  });
  const run = (src: string): void => {
    const e = sandbox.runScript(src, '(unit)');
    if (e) throw new Error(`script error: ${e.message}`);
  };
  try {
    body({ sandbox, log, levels, specs: fake.specs, run });
  } finally {
    sandbox.dispose();
  }
  testModule.disposeAll();
  testModule.assertNoMemoryAllocated();
}

// #1 — the async create ERROR channel.
describe('6.6 #1 — async entity-create failure REJECTS catchably (never hangs / dead-handle)', () => {
  it('await CreateAsync(badGlb) REJECTS (catchable) via the onError channel', () => {
    withSandbox(({ run, sandbox, log }) => {
      run(`
        (async () => {
          try {
            await MeshEntity.CreateAsync(null, 'bad.glb', ['bad.glb'], new Vector3(0,1,0), Quaternion.identity, 'BAD');
            Logging.Log('NOREJECT');
          } catch (e) { Logging.Log('rejected=' + e.message); }
        })();
      `);
      sandbox.tick(16); // deferred onError → reject queued → pump runs the catch
      sandbox.tick(16);
      expect(log.some((m) => m.startsWith('rejected='))).toBe(true);
      expect(log.includes('NOREJECT')).toBe(false);
    });
  });

  it('the SYNC Create path is UNCHANGED — a primitive still fires onLoaded once', () => {
    withSandbox(({ run, sandbox, log }) => {
      run(`MeshEntity.CreateCube(null, Color.red, new Vector3(0,1,0), Quaternion.identity, 'c', function () { Logging.Log('loaded'); });`);
      sandbox.tick(16);
      expect(log.filter((m) => m === 'loaded').length).toBe(1);
    });
  });
});

// #2 — async handler exceptions are LOGGED (same surface as a sync throw).
describe('6.6 #2 — async handler / callback exceptions are surfaced via console.error', () => {
  it('an async TIMER callback that throws is logged (via __cb.resume)', () => {
    withSandbox(({ run, sandbox, levels }) => {
      run(`setTimeout(async function () { throw new Error('async-timer-boom'); }, 10);`);
      sandbox.tick(20); // timer fires → async fn rejects → resume routes to console.error
      sandbox.tick(1); // pump the rejection reaction
      const errs = levels.filter((l) => l.level === 'error').map((l) => l.message);
      expect(errs.some((m) => m.includes('async-timer-boom'))).toBe(true);
    });
  });

  it('an async DISPATCH handler that throws is logged (via sandbox.dispatch guard)', () => {
    withSandbox(({ run, sandbox, levels }) => {
      run(`globalThis.h = async function () { throw new Error('async-dispatch-boom'); };`);
      const err = sandbox.dispatch('h()', '(inputevent)');
      expect(err).toBeNull(); // the async fn didn't throw synchronously
      sandbox.tick(1); // pump the rejection reaction
      const errs = levels.filter((l) => l.level === 'error').map((l) => l.message);
      expect(errs.some((m) => m.includes('async-dispatch-boom'))).toBe(true);
    });
  });
});

// #3 — fire-and-forget *Async rejection surfaces; awaited/caught does NOT double-log.
describe('6.6 #3 — fire-and-forget *Async rejection surfaces, handled rejection does not', () => {
  it('an UNAWAITED failing *Async is logged once (Uncaught in promise)', () => {
    withSandbox(({ run, sandbox, levels }) => {
      run(`MeshEntity.CreateAsync(null, 'bad.glb', ['bad.glb'], new Vector3(0,1,0), Quaternion.identity, 'BAD');`);
      for (let i = 0; i < 4; i++) sandbox.tick(16);
      const errs = levels.filter((l) => l.level === 'error').map((l) => l.message);
      const hits = errs.filter((m) => m.includes('Uncaught (in promise)'));
      expect(hits.length).toBe(1);
      expect(hits[0]).toContain('bad asset');
    });
  });

  it('an AWAITED/caught failing *Async is catchable and NOT double-logged', () => {
    withSandbox(({ run, sandbox, levels, log }) => {
      run(`
        (async () => {
          try { await MeshEntity.CreateAsync(null, 'bad.glb', ['bad.glb'], new Vector3(0,1,0), Quaternion.identity, 'BAD'); }
          catch (e) { Logging.Log('handled=' + e.message); }
        })();
      `);
      for (let i = 0; i < 4; i++) sandbox.tick(16);
      expect(log.some((m) => m.startsWith('handled='))).toBe(true);
      const uncaught = levels.filter((l) => l.level === 'error' && l.message.includes('Uncaught (in promise)'));
      expect(uncaught.length).toBe(0); // handled → not surfaced as unhandled
    });
  });
});

// #4 — a legit multi-job burst crossing the budget SPILLS, never corrupts a reaction.
describe('6.6 #4 — a legit promise burst crossing the tick budget is never turned into a rejection', () => {
  it('200 legit awaits all resolve across ticks; NONE throw "deadline exceeded"', () => {
    withSandbox(
      ({ run, sandbox, log }) => {
        run(`
          globalThis.done = 0;
          for (var i = 0; i < 200; i++) { (async () => { await Promise.resolve(); globalThis.done++; })(); }
        `);
        for (let i = 0; i < 200; i++) sandbox.tick(4);
        const done = sandbox.evaluate('globalThis.done');
        expect(done.ok && done.value).toBe(200); // every legit reaction completed
        expect(log.some((m) => /interrupt|deadline/i.test(m))).toBe(false); // none corrupted
      },
      { tickCallbackBudgetMs: 4 }, // tight budget → the burst spans many ticks
    );
  });

  it('a genuine post-await runaway is BOUNDED by the per-job deadline; the world survives', () => {
    // A while(true) INSIDE an async continuation is a single job; the per-job
    // deadline interrupts it (its rejection is bare/fire-and-forget → dropped, like
    // any bare unhandled rejection — the documented residual, same as the 6.5
    // deadline-across-await test). The point is: it does NOT hang the tick, and a
    // legit reaction is never corrupted by it.
    withSandbox(
      ({ run, sandbox, log }) => {
        run(`(async () => { await Promise.resolve(); Logging.Log('before'); while (true) {} })();`);
        const t0 = Date.now();
        sandbox.tick(16);
        // A "not a hang" guard, not a timing claim: the unbounded failure is
        // forever, and 1500 ms is 30x the 50 ms budget, so load cannot reach it.
        expect(Date.now() - t0).toBeLessThan(1500);
        expect(log.includes('before')).toBe(true);
        const alive = sandbox.evaluate('1+1');
        expect(alive.ok && alive.value).toBe(2); // world survives
      },
      { tickCallbackBudgetMs: 50 },
    );
  });
});

// #6 — the whole tick is budgeted from ONE origin (pump gets tickBudget − elapsed).
describe('6.6 #6 — the pump budget is measured from a single tick origin (no fresh full budget)', () => {
  // Asserted on an injected clock, not the wall clock: a wall-clock bound is a
  // claim about the machine as much as the code. Here a script SPENDS time by logging `spend:<ms>`,
  // and every pump job logs `job` and costs exactly 1 ms, so the number of jobs
  // the pump runs IS the budget it was given — nothing depends on how fast the
  // machine is.
  function clocked(tickBudgetMs: number, spendMs: number): { jobs: number; clockAfter: number } {
    let clock = 1_000;
    let jobs = 0;
    let counting = false;
    withSandbox(
      ({ run, sandbox }) => {
        run(`
          setTimeout(function () { Logging.Log('spend:${spendMs}'); }, 0);
          (function loop(){ Logging.Log('job'); Promise.resolve().then(loop); })();
        `);
        counting = true;
        sandbox.tick(1);
        counting = false;
      },
      {
        tickCallbackBudgetMs: tickBudgetMs,
        now: () => clock,
        onLog: (m) => {
          const spend = /^spend:(\d+)$/.exec(m);
          if (spend) clock += Number(spend[1]);
          else if (m === 'job' && counting) {
            clock += 1;
            jobs += 1;
          }
        },
      },
    );
    return { jobs, clockAfter: clock };
  }

  it('a timer step that consumed the WHOLE budget leaves the pump only the per-job floor (#189 test 1)', () => {
    // Single origin: deadline = max(start + 100, now + MIN_JOB_BUDGET_MS) = now + 4.
    // A fresh full step-3 budget (the regression) would run 100 jobs here.
    expect(clocked(100, 100).jobs).toBe(MIN_JOB_BUDGET_MS);
  });

  it('a timer step that consumed HALF the budget leaves the pump exactly the other half (#189 test 2)', () => {
    expect(clocked(100, 50).jobs).toBe(50);
  });

  it('with no timer cost the pump gets the whole budget from the tick origin', () => {
    expect(clocked(100, 0).jobs).toBe(100);
  });

  it('the single-origin budget still guarantees MINIMAL PUMP PROGRESS: a busy timer EVERY tick does NOT starve a pending await (#6 floor)', () => {
    // Regression for the review finding: a self-rescheduling timer that burns the
    // WHOLE budget each tick would leave step-3 with `now >= tickStart+budget`, so a
    // naive `while (now < deadline)` gate runs ZERO jobs and a legit pending await
    // STARVES forever. AC-B #6 promises a "sane floor so the pump still makes minimal
    // progress"; the pump deadline must be floored at `now + MIN_JOB_BUDGET_MS`.
    withSandbox(
      ({ run, sandbox }) => {
        run(`
          globalThis.done = 0;
          (async () => { await Promise.resolve(); await Promise.resolve(); globalThis.done = 1; })();
          (function f(){ setTimeout(f, 0); var e = Date.now() + 300; while (Date.now() < e) {} })();
        `);
        for (let i = 0; i < 12; i++) sandbox.tick(4);
        const done = sandbox.evaluate('globalThis.done');
        expect(done.ok && done.value).toBe(1); // await resolved despite the budget-burning timer
      },
      { tickCallbackBudgetMs: 30 },
    );
  });
});

// #5 — a throwing ToString getter must not throw into the world.
describe('6.6 #5 — console.log of an object with a throwing ToString getter logs a fallback', () => {
  it('does not throw; logs the guarded fallback', () => {
    withSandbox(({ sandbox, levels }) => {
      const err = sandbox.runScript(
        `console.log({ get ToString() { throw new Error('nope'); } });`,
        '(unit)',
      );
      expect(err).toBeNull(); // the diagnostic did NOT throw into the script
      expect(levels.length).toBe(1);
      expect(levels[0]?.level).toBe('default');
      expect(levels[0]?.message).toBe('[object]'); // JSON.stringify also hits the getter → guarded
    });
  });
});

// #8 — async factory delegation produces a registry-identical spec to the sync path.
describe('6.6 #8 — *Async factories delegate to the SAME spec-builder as the sync form', () => {
  it('CreateCube and CreateCubeAsync build byte-identical specs (minus the id)', () => {
    withSandbox(({ run, specs }) => {
      run(`
        MeshEntity.CreateCube(null, Color.red, new Vector3(1,2,3), Quaternion.identity, 'sync');
        MeshEntity.CreateCubeAsync(null, Color.red, new Vector3(1,2,3), Quaternion.identity, 'async');
      `);
      const sync = specs.find((s) => s.id === 'sync')!;
      const asy = specs.find((s) => s.id === 'async')!;
      expect(sync).toBeTruthy();
      expect(asy).toBeTruthy();
      const { id: _s, ...syncRest } = sync;
      const { id: _a, ...asyRest } = asy;
      expect(asyRest).toEqual(syncRest); // same kind/parentId/color/position/rotation
    });
  });
});

// #7 — the two constants are distinct with correct units.
describe('6.6 #7 — the tick-pump and dispose-drain caps are distinct constants', () => {
  it('MAX_JOBS_PER_TICK (total jobs) and MAX_DISPOSE_DRAIN_PASSES (passes) + MIN_JOB_BUDGET_MS are separate positives', () => {
    expect(MAX_JOBS_PER_TICK).toBeGreaterThan(0);
    expect(MAX_DISPOSE_DRAIN_PASSES).toBeGreaterThan(0);
    expect(MIN_JOB_BUDGET_MS).toBeGreaterThan(0);
  });
});

// RELEASE-variant lifetime/teardown (the memory rule) — an async-hardened world with
// pending failing creates + async handler throws + a self-requeue disposes CLEAN.
describe('6.6 lifetime — async-hardened world disposes clean on the RELEASE WASM', () => {
  it('a fire-and-forget failing *Async + async-throw timer + self-requeue tears down without throwing', () => {
    const { host } = makeFakeHost();
    for (const ticks of [2, 5, 20]) {
      const sandbox = createSandboxFromModule(releaseModule, {
        tickCallbackBudgetMs: 8,
        entityApi: host,
      });
      sandbox.runScript(
        `
        MeshEntity.CreateAsync(null, 'bad.glb', ['bad.glb'], new Vector3(0,1,0), Quaternion.identity, 'BAD');
        setTimeout(async function () { throw new Error('boom'); }, 5);
        (function loop(){ Promise.resolve().then(loop); })();
        `,
        '(hardening)',
      );
      for (let i = 0; i < ticks; i++) sandbox.tick(16);
      expect(() => sandbox.dispose()).not.toThrow();
    }
  });

  it('the shared RELEASE module stays usable after an async-hardened teardown', () => {
    const { host } = makeFakeHost();
    const a = createSandboxFromModule(releaseModule, { tickCallbackBudgetMs: 8, entityApi: host });
    a.runScript(`MeshEntity.CreateAsync(null, 'x', ['x'], new Vector3(), Quaternion.identity, 'BAD');`, '(a)');
    for (let i = 0; i < 5; i++) a.tick(16);
    a.dispose();
    const b = createSandboxFromModule(releaseModule, {});
    const r = b.evaluate('6 * 7');
    b.dispose();
    expect(r.ok && r.value).toBe(42);
  });
});
