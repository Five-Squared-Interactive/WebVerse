// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests: the v4-native modern scripting tier. Exercises the
// modern surface added to the World-API PRELUDE (src/sandbox/worldApiPrelude.ts)
// + the job-queue PUMP in tick (src/sandbox/sandboxCore.ts), against the
// singlefile CJS-DEBUG-sync variant so the handle-leak sanitizer has teeth
// (a full modern-tier cycle — console + Date + async factories + pending
// timers/promises + dispose — must free every handle).
//
// Covers: console.* → the leveled logSink (log/info→default, debug→debug,
// warn→warning, error→error) + multi-arg join; native Date.now/new Date returns
// a sane wall-clock value; the modern ms-based setTimeout/setInterval timers
// (closure + name-string); the *Async promise factories resolving to a
// registry-identical handle + rejecting on sync-null; the tick job pump (an
// await resolves ACROSS ticks; an infinite self-requeue is BOUNDED — no hang;
// the cooperative deadline binds ACROSS an await boundary); and legacy + modern
// coexistence (Time.SetInterval name-string beside setInterval closure).
import { beforeAll, describe, expect, it } from 'vitest';
import {
  newQuickJSWASMModuleFromVariant,
  TestQuickJSWASMModule,
  type QuickJSWASMModule,
} from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule, MAX_JOBS_PER_TICK } from '../../src/sandbox/sandboxCore';
import type {
  Sandbox,
  SandboxOptions,
  LogLevel,
  EntityApiHost,
  CreateEntitySpec,
} from '../../src/sandbox/sandboxTypes';

let baseModule: QuickJSWASMModule;
beforeAll(async () => {
  baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
});

/** A minimal fake EntityApiHost — createEntity mints an id + fires onLoaded. */
function makeFakeHost(): { host: EntityApiHost; entities: Map<string, { visible: boolean }> } {
  const entities = new Map<string, { visible: boolean }>();
  let n = 0;
  const host: EntityApiHost = {
    createEntity(spec: CreateEntitySpec, onLoaded?: () => void) {
      const id = spec.id && spec.id.length > 0 ? spec.id : `e${++n}`;
      entities.set(id, { visible: false });
      if (onLoaded) onLoaded();
      return id;
    },
    get: (id) => (entities.has(id) ? id : null),
    getByTag: () => null,
    getAll: () => [...entities.keys()],
    getTag: () => null,
    getType: () => null,
    createMirror: () => false,
    moveMirror: () => false,
    rotateMirror: () => false,
    animateMirror: () => false,
    deleteMirror: () => false,
    isMirror: () => false,
    getPosition: (id) => (entities.has(id) ? { x: 0, y: 0, z: 0 } : null),
    setPosition: (id) => entities.has(id),
    getRotation: (id) => (entities.has(id) ? { x: 0, y: 0, z: 0, w: 1 } : null),
    setRotation: (id) => entities.has(id),
    getScale: (id) => (entities.has(id) ? { x: 1, y: 1, z: 1 } : null),
    setScale: (id) => entities.has(id),
    getTransform: () => null,
    getSize: () => null,
    setSize: () => false,
    getEulerRotation: () => null,
    setEulerRotation: () => false,
    getParent: () => null,
    setParent: () => true,
    getChildren: () => [],
    getVisibility: (id) => entities.get(id)?.visible ?? false,
    setVisibility: (id, v) => {
      const e = entities.get(id);
      if (!e) return false;
      e.visible = v;
      return true;
    },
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
  return { host, entities };
}

interface Harness {
  sandbox: Sandbox;
  log: string[];
  levels: Array<{ level: LogLevel; message: string }>;
  entities: Map<string, { visible: boolean }>;
  run: (src: string) => void;
}

/** Fresh leak-tracked module + sandbox, run body, dispose, assert no leak. */
function withSandbox(body: (h: Harness) => void, options: SandboxOptions = {}): void {
  const testModule = new TestQuickJSWASMModule(baseModule);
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
    body({ sandbox, log, levels, entities: fake.entities, run });
  } finally {
    sandbox.dispose();
  }
  testModule.disposeAll();
  testModule.assertNoMemoryAllocated();
}

describe('6.5 console → the one runtime-log surface', () => {
  it('routes each console method to the mapped log level', () => {
    withSandbox(({ run, levels }) => {
      run(`
        console.log('a');
        console.info('b');
        console.debug('c');
        console.warn('d');
        console.error('e');
      `);
      expect(levels).toEqual([
        { level: 'default', message: 'a' },
        { level: 'default', message: 'b' },
        { level: 'debug', message: 'c' },
        { level: 'warning', message: 'd' },
        { level: 'error', message: 'e' },
      ]);
    });
  });

  it('joins multiple args + stringifies objects sandbox-side', () => {
    withSandbox(({ run, levels }) => {
      run(`console.log('x=', {a:1}, 42, null, true);`);
      expect(levels[0]?.message).toBe('x= {"a":1} 42 null true');
    });
  });

  it('console is present ONLY as the modern surface — Logging still works (additive)', () => {
    withSandbox(({ run, levels }) => {
      run(`Logging.Log('legacy'); console.log('modern');`);
      expect(levels.map((l) => l.message)).toEqual(['legacy', 'modern']);
    });
  });
});

describe('6.5 Date — native, sane wall-clock', () => {
  it('Date.now() returns a large positive wall-clock ms and new Date() a recent year', () => {
    withSandbox(({ sandbox }) => {
      const now = sandbox.evaluate('Date.now()');
      expect(now.ok).toBe(true);
      if (now.ok) expect(typeof now.value === 'number' && now.value > 1_700_000_000_000).toBe(true);
      const yr = sandbox.evaluate('new Date().getFullYear()');
      expect(yr.ok).toBe(true);
      if (yr.ok) expect(typeof yr.value === 'number' && yr.value >= 2026).toBe(true);
      const rnd = sandbox.evaluate('typeof Math.random()');
      expect(rnd.ok && rnd.value).toBe('number');
    });
  });
});

describe('6.5 modern timers — ms-based, closures + name-strings, pumped by tick', () => {
  it('setTimeout(fn, ms) fires once after the delay elapses across ticks', () => {
    withSandbox(({ run, sandbox, log }) => {
      run(`setTimeout(function () { Logging.Log('fired'); }, 30);`);
      sandbox.tick(10);
      expect(log.includes('fired')).toBe(false); // not yet (10 < 30)
      sandbox.tick(30); // total 40 >= 30
      expect(log.includes('fired')).toBe(true);
    });
  });

  it('setInterval repeats; clearInterval(id) stops it (numeric opaque id)', () => {
    withSandbox(({ run, sandbox }) => {
      run(`
        globalThis.n = 0;
        globalThis.tid = setInterval(function () { globalThis.n++; }, 10);
      `);
      sandbox.tick(10);
      sandbox.tick(10);
      const after2 = sandbox.evaluate('globalThis.n');
      expect(after2.ok && after2.value).toBe(2);
      run(`clearInterval(globalThis.tid);`);
      sandbox.tick(10);
      sandbox.tick(10);
      const afterClear = sandbox.evaluate('globalThis.n');
      expect(afterClear.ok && afterClear.value).toBe(2); // no further increments
    });
  });

  it('a name-string callback works alongside a closure (AC2)', () => {
    withSandbox(({ run, sandbox, log }) => {
      run(`
        globalThis.named = function () { Logging.Log('named-fired'); };
        setTimeout('named', 10);
      `);
      sandbox.tick(20);
      expect(log.includes('named-fired')).toBe(true);
    });
  });
});

describe('6.5 the job-queue pump — await resolves across ticks (the centerpiece)', () => {
  it('an await over a setTimeout RESOLVES after the pumped tick', () => {
    withSandbox(({ run, sandbox, log }) => {
      run(`(async () => { await new Promise(function (r) { setTimeout(r, 20); }); Logging.Log('awaited'); })();`);
      expect(log.includes('awaited')).toBe(false); // suspended at the await
      sandbox.tick(25); // timer fires → resolve queued → pump runs the continuation
      expect(log.includes('awaited')).toBe(true);
    });
  });

  it('an infinite self-requeue is BOUNDED per tick — no hang, progress capped', () => {
    withSandbox(({ run, sandbox }) => {
      run(`globalThis.n = 0; (function loop(){ globalThis.n++; Promise.resolve().then(loop); })();`);
      sandbox.tick(16);
      const n1 = sandbox.evaluate('globalThis.n');
      // bounded to at most MAX_JOBS_PER_TICK per tick (never unbounded/hung)
      expect(n1.ok && typeof n1.value === 'number' && n1.value <= MAX_JOBS_PER_TICK + 2).toBe(true);
      expect(n1.ok && (n1.value as number) > 0).toBe(true);
      const before = (n1.ok ? (n1.value as number) : 0);
      sandbox.tick(16);
      const n2 = sandbox.evaluate('globalThis.n');
      // it made forward progress on the second tick (still bounded), not frozen
      expect(n2.ok && (n2.value as number) > before).toBe(true);
    });
  });

  it('the cooperative deadline binds ACROSS an await boundary; the world survives', () => {
    withSandbox(
      ({ run, sandbox, log }) => {
        run(`(async () => { await Promise.resolve(); Logging.Log('before-loop'); while (true) {} })();`);
        const t0 = Date.now();
        sandbox.tick(16); // the post-await while(true) is interrupted at the tick budget
        const elapsed = Date.now() - t0;
        expect(log.includes('before-loop')).toBe(true);
        expect(elapsed).toBeLessThan(1500); // bounded, not a hang
        // the world is still alive after the interrupt
        const alive = sandbox.evaluate('1 + 1');
        expect(alive.ok && alive.value).toBe(2);
      },
      { tickCallbackBudgetMs: 100 },
    );
  });
});

describe('6.5 promise-returning async factories (AC3)', () => {
  it('await MeshEntity.CreateCubeAsync resolves to a live, registry-identical handle', () => {
    withSandbox(({ run, sandbox, log, entities }) => {
      run(`
        (async () => {
          var c = await MeshEntity.CreateCubeAsync(null, Color.red, new Vector3(0, 1, 0), Quaternion.identity);
          c.SetVisibility(true);
          Logging.Log('cube=' + c.id.ToString());
        })();
      `);
      // onLoaded fires on tick → resolve → pump runs the continuation
      sandbox.tick(16);
      const line = log.find((m) => m.startsWith('cube='));
      expect(line).toBeTruthy();
      const id = line!.slice('cube='.length);
      expect(entities.has(id)).toBe(true);
      expect(entities.get(id)!.visible).toBe(true); // SetVisibility ran on the resolved handle
    });
  });

  it('an async factory that fails synchronously REJECTS (catchable, no host crash)', () => {
    // No entityApi → __entityCreate returns null → doCreate returns null → reject.
    const testModule = new TestQuickJSWASMModule(baseModule);
    const log: string[] = [];
    const sandbox = createSandboxFromModule(testModule, { onLog: (m) => log.push(m) });
    try {
      const e = sandbox.runScript(
        `(async () => { try { await MeshEntity.CreateCubeAsync(null, Color.red, new Vector3(0,1,0), Quaternion.identity); Logging.Log('NOREJECT'); } catch (err) { Logging.Log('rejected=' + err.message); } })();`,
        '(unit)',
      );
      expect(e).toBeNull();
      sandbox.tick(16);
      sandbox.tick(16);
      expect(log.some((m) => m.startsWith('rejected='))).toBe(true);
      expect(log.includes('NOREJECT')).toBe(false);
    } finally {
      sandbox.dispose();
    }
    testModule.disposeAll();
    testModule.assertNoMemoryAllocated();
  });
});

describe('6.5 additive: legacy + modern coexist unchanged', () => {
  it('Time.SetInterval("name", seconds) and setInterval(fn, ms) both tick', () => {
    withSandbox(({ run, sandbox }) => {
      run(`
        globalThis.lc = 0; globalThis.mc = 0;
        globalThis.legacyTick = function () { globalThis.lc++; };
        Time.SetInterval('legacyTick', 0.01);   // legacy: name-string + seconds
        setInterval(function () { globalThis.mc++; }, 10); // modern: closure + ms
      `);
      sandbox.tick(20);
      sandbox.tick(20);
      const lc = sandbox.evaluate('globalThis.lc');
      const mc = sandbox.evaluate('globalThis.mc');
      expect(lc.ok && (lc.value as number) >= 1).toBe(true);
      expect(mc.ok && (mc.value as number) >= 1).toBe(true);
    });
  });
});

describe('6.5 no leak: an async world with pending promises/timers disposes clean', () => {
  it('a world that created async entities + has a pending interval frees every handle', () => {
    withSandbox(({ run, sandbox }) => {
      run(`
        (async () => { await MeshEntity.CreateCubeAsync(null, Color.blue, new Vector3(0,1,0), Quaternion.identity); })();
        setInterval(function () { Logging.Log('tick'); }, 100);
        (async () => { await new Promise(function () {}); })(); // never resolves — must not leak
      `);
      sandbox.tick(16);
      sandbox.tick(16);
      // dispose (in withSandbox finally) + assertNoMemoryAllocated is the teeth:
      // a leaked runtime/handle from a pending promise/timer reddens the sanitizer.
    });
  });
});
