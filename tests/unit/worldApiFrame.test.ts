// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The script interface's frame callback (`Time.OnFrame`, `Time.StopOnFrame`)
 * and gamepad read (`Input.GetGamepad`), through the prelude and the sandbox
 * host, on the debug-sync QuickJS variant so a leaked handle fails the run.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import {
  newQuickJSWASMModuleFromVariant,
  TestQuickJSWASMModule,
  type QuickJSWASMModule,
} from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { EntityApiHost, Sandbox, SandboxOptions } from '../../src/sandbox/sandboxTypes';

let baseModule: QuickJSWASMModule;

beforeAll(async () => {
  baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
});

function withSandbox(options: SandboxOptions, body: (sandbox: Sandbox) => void): void {
  const sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), options);
  try {
    body(sandbox);
  } finally {
    sandbox.dispose();
  }
}

describe('Time.OnFrame', () => {
  it('is called once a frame with that frame\'s seconds', () => {
    const log: string[] = [];
    withSandbox({ onLog: (m) => log.push(m) }, (sandbox) => {
      sandbox.runScript('Time.OnFrame(function (s) { Logging.Log("f:" + s); });', 's.js');
      expect(log).toEqual([]);
      sandbox.tick(16);
      sandbox.tick(20);
      expect(log).toEqual(['f:0.016', 'f:0.02']);
    });
  });

  it('never gives a step above 1 second or below 0', () => {
    const log: string[] = [];
    withSandbox({ onLog: (m) => log.push(m) }, (sandbox) => {
      sandbox.runScript('Time.OnFrame(function (s) { Logging.Log(String(s)); });', 's.js');
      sandbox.tick(5000);
      sandbox.tick(-3);
      sandbox.tick(Number.NaN);
      expect(log).toEqual(['1', '0', '0']);
    });
  });

  it('runs callbacks in the order they were added', () => {
    const log: string[] = [];
    withSandbox({ onLog: (m) => log.push(m) }, (sandbox) => {
      sandbox.runScript(
        'Time.OnFrame(function () { Logging.Log("a"); }); Time.OnFrame(function () { Logging.Log("b"); });',
        's.js',
      );
      sandbox.tick(16);
      expect(log).toEqual(['a', 'b']);
    });
  });

  it('StopOnFrame stops one, and answers false for an id that is not running', () => {
    const log: string[] = [];
    withSandbox({ onLog: (m) => log.push(m), uuid: () => 'frame-id' }, (sandbox) => {
      sandbox.runScript('globalThis.id = Time.OnFrame(function () { Logging.Log("f"); });', 's.js');
      sandbox.tick(16);
      expect(sandbox.evaluate('Time.StopOnFrame(globalThis.id)')).toEqual({ ok: true, value: true });
      sandbox.tick(16);
      expect(log).toEqual(['f']);
      expect(sandbox.evaluate('Time.StopOnFrame(globalThis.id)')).toEqual({ ok: true, value: false });
      expect(sandbox.evaluate('Time.StopOnFrame("nothing")')).toEqual({ ok: true, value: false });
    });
  });

  it('a callback that throws is called again; a runaway gets one more frame, first in turn, and is then stopped', () => {
    const log: string[] = [];
    // A budget far above what the thrower takes, so the runaway is the only thing that can reach it.
    withSandbox({ onLog: (m) => log.push(m), tickCallbackBudgetMs: 250 }, (sandbox) => {
      sandbox.runScript(
        'Time.OnFrame(function () { Logging.Log("t"); throw new Error("boom"); });' +
          'Time.OnFrame(function () { Logging.Log("r"); while (true) {} });',
        's.js',
      );
      sandbox.tick(16);
      sandbox.tick(16);
      sandbox.tick(16);
      // Frame 1: r is cut off at the end of the frame's budget, after t ran, so it is not yet judged a runaway.
      // Frame 2: r goes first, has the whole budget, is cut off again and dropped; it spent the frame, so t waits.
      // Frame 3: t, first in turn.
      expect(log.filter((m) => !m.startsWith('[error]'))).toEqual(['t', 'r', 'r', 't']);
      expect(log.filter((m) => m.startsWith('[error]')).length).toBe(3);
      sandbox.tick(16);
      expect(log.filter((m) => m === 'r')).toHaveLength(2);
    });
  });

  it('the frame callbacks never take a frame past the budget, and one cut short for time another used is not dropped', () => {
    // On a clock the callbacks advance in small steps (a hundredth of a millisecond a turn), so the cut-off lands
    // within a few milliseconds of the budget, whatever else the machine is doing.
    const log: string[] = [];
    let t = 0;
    const sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), {
      onLog: (m) => log.push(m),
      now: () => t,
      tickCallbackBudgetMs: 60,
    });
    sandbox.expose('__spend', (ms) => {
      t += Number(ms);
    });
    try {
      const work = (ms: number, name: string) =>
        `Time.OnFrame(function () { for (var i = 0; i < ${ms * 100}; i++) __spend(0.01); Logging.Log("${name}"); });`;
      sandbox.runScript(work(50, 'A') + work(45, 'B'), 's.js');
      sandbox.tick(16);
      // Frame 1 stops at the 60 ms budget: A (50 ms) and the 10 ms left for B, where B finishing would take it to 95.
      expect(t).toBeLessThan(75);
      expect(log).toEqual(['A']);
      const second = t;
      sandbox.tick(16);
      // B goes first on frame 2 and finishes; A, cut short in its turn, waits.
      expect(log[1]).toBe('B');
      expect(t - second).toBeLessThan(75);
      sandbox.tick(16);
      expect(log.slice(0, 3)).toEqual(['A', 'B', 'A']);
      expect(log.some((m) => m.startsWith('[error]'))).toBe(false);
    } finally {
      sandbox.dispose();
    }
  });

  it('a function name works, as it does for SetInterval, and a non-function is refused', () => {
    const log: string[] = [];
    withSandbox({ onLog: (m) => log.push(m) }, (sandbox) => {
      sandbox.runScript('globalThis.step = function () { Logging.Log("named"); }; Time.OnFrame("step");', 's.js');
      sandbox.tick(16);
      expect(log).toEqual(['named']);
      expect(sandbox.evaluate('Time.OnFrame(42)')).toEqual({ ok: true, value: null });
    });
  });
});

describe('Time.OnFrame shares one time budget per frame', () => {
  // A clock the callbacks advance themselves, so the budget is tested without timing real work.
  function clocked(body: (sandbox: Sandbox, log: string[]) => void): void {
    const log: string[] = [];
    let t = 0;
    const sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), {
      onLog: (m) => log.push(m),
      now: () => t,
      tickCallbackBudgetMs: 50,
    });
    sandbox.expose('__spend', (ms) => {
      t += Number(ms);
    });
    try {
      body(sandbox, log);
    } finally {
      sandbox.dispose();
    }
  }

  it('stops starting callbacks once the frame budget is spent, and the rest go first next frame', () => {
    clocked((sandbox, log) => {
      sandbox.runScript(
        ['A', 'B', 'C']
          .map((n) => `Time.OnFrame(function () { Logging.Log("${n}"); __spend(30); });`)
          .join(''),
        's.js',
      );
      sandbox.tick(16);
      expect(log).toEqual(['A', 'B']);
      sandbox.tick(16);
      expect(log).toEqual(['A', 'B', 'C', 'A']);
      sandbox.tick(16);
      expect(log).toEqual(['A', 'B', 'C', 'A', 'B', 'C']);
    });
  });

  it('a callback that waited is given the time of every frame it missed', () => {
    clocked((sandbox, log) => {
      sandbox.runScript(
        'Time.OnFrame(function () { __spend(60); });' +
          'Time.OnFrame(function (s) { Logging.Log("late:" + s); });',
        's.js',
      );
      sandbox.tick(16);
      expect(log).toEqual([]);
      sandbox.tick(20);
      expect(log).toEqual(['late:0.036']);
    });
  });

  it('none is dropped for time another callback used', () => {
    clocked((sandbox, log) => {
      sandbox.runScript(
        'Time.OnFrame(function () { __spend(45); });' +
          'Time.OnFrame(function () { Logging.Log("b"); __spend(10); });',
        's.js',
      );
      sandbox.tick(16);
      sandbox.tick(16);
      sandbox.tick(16);
      expect(log.filter((m) => m === 'b')).toHaveLength(3);
      expect(log.some((m) => m.startsWith('[error]'))).toBe(false);
    });
  });

  it("counts from the start of the frame's script work, timers included, and still starts one callback a frame", () => {
    clocked((sandbox, log) => {
      sandbox.runScript(
        'Time.SetInterval(function () { __spend(30); }, 0);' +
          'Time.SetInterval(function () { __spend(30); }, 0);' +
          'Time.OnFrame(function () { Logging.Log("A"); });' +
          'Time.OnFrame(function () { Logging.Log("B"); });',
        's.js',
      );
      sandbox.tick(16);
      sandbox.tick(16);
      sandbox.tick(16);
      expect(log).toEqual(['A', 'B', 'A']);
    });
  });
});

describe('Time.OnFrame runs only on frames the shell draws', () => {
  it('a frame not drawn calls no frame callback, and the next drawn one is given its time', () => {
    const log: string[] = [];
    withSandbox({ onLog: (m) => log.push(m) }, (sandbox) => {
      sandbox.runScript('Time.OnFrame(function (s) { Logging.Log(String(s)); });', 's.js');
      sandbox.tick(16, false);
      expect(log).toEqual([]);
      sandbox.tick(16);
      expect(log).toEqual(['0.032']);
    });
  });
});

describe('the time limit holds when a callback calls back into the shell', () => {
  // On a clock each turn of the loop advances by 1 ms, so the test does not depend on how busy the machine is. The
  // loop is bounded: a broken watchdog lets it finish and log "done" rather than hang the test; a working one cuts it
  // off once the clock passes the 50 ms limit, long before it could finish.
  const LOOP = 'for (var i = 0; i < 2000; i++) { __spend(1); ';
  const END = ' } Logging.Log("done");';

  function cutShort(script: string): { errors: number; done: boolean } {
    const log: string[] = [];
    let t = 0;
    const sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), {
      onLog: (m) => log.push(m),
      now: () => t,
      tickCallbackBudgetMs: 50,
    });
    sandbox.expose('__spend', (ms) => {
      t += Number(ms);
    });
    try {
      sandbox.runScript(script, 's.js');
      sandbox.tick(16);
    } finally {
      sandbox.dispose();
    }
    return { errors: log.filter((m) => m.startsWith('[error]')).length, done: log.includes('done') };
  }

  it('a frame callback that keeps stopping and adding frame callbacks is still cut off', () => {
    const r = cutShort(`Time.OnFrame(function f() { ${LOOP} Time.StopOnFrame(Time.OnFrame(f));${END} });`);
    expect(r).toEqual({ errors: 1, done: false });
  });

  it('an interval that keeps stopping and adding intervals is still cut off', () => {
    const r = cutShort(`Time.SetInterval(function g() { ${LOOP} Time.StopInterval(Time.SetInterval(g, 1));${END} }, 0);`);
    expect(r).toEqual({ errors: 1, done: false });
  });

  it('so is one using the native setInterval and clearInterval', () => {
    const r = cutShort(`setInterval(function h() { ${LOOP} clearInterval(setInterval(h, 1));${END} }, 0);`);
    expect(r).toEqual({ errors: 1, done: false });
  });
});

describe('a world that rewrites built-ins cannot slow the shell down', () => {
  // A world may replace Object.prototype.hasOwnProperty. The replacement here spends 2000 ms on the clock, in small
  // steps (the engine looks at the deadline only every so many operations, so the loop has to run long enough for it
  // to look); if the shell ran it with no deadline, the clock would end at 2000.
  const SLOW =
    'Object.prototype.hasOwnProperty = function () { for (var i = 0; i < 20000; i++) __spend(0.1); return true; };';

  function clockAfter(script: string, ticks = 1): number {
    let t = 0;
    const sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), {
      now: () => t,
      tickCallbackBudgetMs: 50,
      scriptBudgetMs: 50,
    });
    sandbox.expose('__spend', (ms) => {
      t += Number(ms);
    });
    try {
      sandbox.runScript(SLOW + script, 's.js');
      for (let i = 0; i < ticks; i++) sandbox.tick(16);
    } finally {
      sandbox.dispose();
    }
    return t;
  }

  // Two guarantees, each checked: the shell's own code calls nothing the world replaced (the clock does not move at
  // all), and in any case nothing runs past a deadline (the clock stays far short of the replacement's 2000).
  const cases: Array<[string, string, number]> = [
    ['stopping a frame callback', 'Time.OnFrame(function () { Time.StopOnFrame(Time.OnFrame(function () {})); });', 2],
    ['stopping an interval', 'Time.StopInterval(Time.SetInterval(function () {}, 1));', 1],
    ['a timeout that fired and that the shell then lets go of', 'Time.SetTimeout(function () {}, 0); setTimeout(function () {}, 0);', 2],
  ];
  for (const [name, script, ticks] of cases) {
    it(name, () => {
      const t = clockAfter(script, ticks);
      expect(t).toBeLessThan(1000);
      expect(t).toBe(0);
    });
  }
});

describe('a release always runs under a deadline', () => {
  // The registry's own release is a bare delete, so to see the deadline at all the test swaps in a slow one (worth
  // 2000 ms on the clock). If a release ran with no deadline, the clock would end at 2000 or more.
  const SLOW_RELEASE = 'function () { for (var i = 0; i < 20000; i++) __spend(0.1); }';

  function clockAfter(script: string): number {
    let t = 0;
    const sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), {
      now: () => t,
      tickCallbackBudgetMs: 50,
      scriptBudgetMs: 50,
      releaseForTests: SLOW_RELEASE,
    });
    sandbox.expose('__spend', (ms) => {
      t += Number(ms);
    });
    try {
      sandbox.runScript(script, 's.js');
      sandbox.tick(16);
    } finally {
      sandbox.dispose();
    }
    return t;
  }

  it("one the host makes after the callback's deadline ran out gets a short deadline of its own", () => {
    // The timeout's callback spends 60 ms, past its 50 ms deadline, and returns; then the host lets it go.
    const t = clockAfter('Time.SetTimeout(function () { __spend(60); }, 0);');
    expect(t).toBeGreaterThanOrEqual(60);
    expect(t).toBeLessThan(1000);
  });

  it("one reached from a running script runs under that script's deadline", () => {
    expect(clockAfter('Time.StopInterval(Time.SetInterval(function () {}, 1));')).toBeLessThan(1000);
  });
});

describe('Input.GetGamepad', () => {
  const host = (pads: Record<number, { buttons: number[]; axes: number[] } | null>) =>
    ({
      inputGetGamepad: (index: number) => pads[index] ?? null,
    }) as unknown as EntityApiHost;

  it('gives a pad\'s buttons and axes as fresh lists, and null where there is none', () => {
    withSandbox({ entityApi: host({ 0: { buttons: [1, 0.5], axes: [0.25, -1] } }) }, (sandbox) => {
      expect(sandbox.evaluate('JSON.stringify(Input.GetGamepad(0))')).toEqual({
        ok: true,
        value: '{"buttons":[1,0.5],"axes":[0.25,-1]}',
      });
      expect(sandbox.evaluate('Input.GetGamepad(1)')).toEqual({ ok: true, value: null });
      expect(sandbox.evaluate('Input.GetGamepad("x")')).toEqual({ ok: true, value: null });
      expect(
        sandbox.evaluate('var g = Input.GetGamepad(0); g.buttons[0] = 9; Input.GetGamepad(0).buttons[0]'),
      ).toEqual({ ok: true, value: 1 });
    });
  });

  it('answers null with no host behind it', () => {
    withSandbox({}, (sandbox) => {
      expect(sandbox.evaluate('Input.GetGamepad(0)')).toEqual({ ok: true, value: null });
    });
  });
});
