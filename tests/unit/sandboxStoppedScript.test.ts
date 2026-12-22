// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A world's script that the sandbox stops says so where its author looks.
 *
 * A frame callback that cannot finish even when it goes first in its frame
 * is stopped for good, and the world goes on being drawn with its script
 * dead. The sandbox hands its host one warning for it, once. Its other
 * errors (a callback cut off or one that threw) are handed over too, held to
 * a number a world cannot flood a console with. What the script itself logs
 * (`onLog`) is as it was.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { newQuickJSWASMModuleFromVariant, TestQuickJSWASMModule, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule, SCRIPT_WARNING_LIMITS } from '../../src/sandbox/sandboxCore';
import type { Sandbox, SandboxOptions } from '../../src/sandbox/sandboxTypes';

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

const STOPPED = /^\[webverse\] a world script's frame callback \(Time\.OnFrame\) was stopped for running past its time and will not run again/;
const FAILED = /^\[webverse\] a world script's callback failed: /;
const HELD = /^\[webverse\] more errors from this world's scripts are not shown/;

describe('a frame callback stopped for good', () => {
  it('is said once, with the time it had and the time it took, and never again on later frames', () => {
    const warned: string[] = [];
    const log: string[] = [];
    withSandbox({ warn: (m) => warned.push(m), onLog: (m) => log.push(m), tickCallbackBudgetMs: 30 }, (sandbox) => {
      sandbox.runScript('Time.OnFrame(function () { while (true) {} });', 's.js');
      expect(warned).toEqual([]);
      sandbox.tick(16);
      expect(warned).toHaveLength(1);
      expect(warned[0]).toMatch(STOPPED);
      const [, had, took] = /it had (\d+) ms and ran for (\d+) ms/.exec(warned[0]!) ?? [];
      // All of the frame's time but what the frame had already used getting to it.
      expect(Number(had)).toBeGreaterThanOrEqual(28);
      expect(Number(had)).toBeLessThanOrEqual(30);
      expect(Number(took)).toBeGreaterThanOrEqual(Number(had) - 1);
      for (let i = 0; i < 20; i += 1) sandbox.tick(16);
      expect(warned).toHaveLength(1);
      // What the script's own log is told is unchanged: the one error line, once.
      expect(log.filter((m) => /execution interrupted/.test(m))).toHaveLength(1);
    });
  });

  it('is said for each callback stopped, and not as a failed callback as well', () => {
    const warned: string[] = [];
    withSandbox({ warn: (m) => warned.push(m), tickCallbackBudgetMs: 20 }, (sandbox) => {
      sandbox.runScript('Time.OnFrame(function () { while (true) {} }); Time.OnFrame(function () { while (true) {} });', 's.js');
      for (let i = 0; i < 6; i += 1) sandbox.tick(16);
      expect(warned.filter((m) => STOPPED.test(m))).toHaveLength(2);
      expect(warned.filter((m) => FAILED.test(m))).toEqual([]);
    });
  });

  it('is not said of a callback that finishes, or of one only cut short for time another used', () => {
    const warned: string[] = [];
    withSandbox({ warn: (m) => warned.push(m), tickCallbackBudgetMs: 60 }, (sandbox) => {
      sandbox.runScript(
        `var spin = function (ms) { var end = Date.now() + ms; while (Date.now() < end) {} };
         Time.OnFrame(function () { spin(50); }); Time.OnFrame(function () { spin(45); });`,
        's.js',
      );
      for (let i = 0; i < 4; i += 1) sandbox.tick(16);
      expect(warned).toEqual([]);
    });
  });

  it('is still said when the world’s other errors have used up what is shown of them', () => {
    const warned: string[] = [];
    withSandbox({ warn: (m) => warned.push(m), tickCallbackBudgetMs: 30 }, (sandbox) => {
      sandbox.runScript('Time.OnFrame(function () { throw new Error("no"); });', 's.js');
      for (let i = 0; i < 40; i += 1) sandbox.tick(16);
      sandbox.runScript('Time.OnFrame(function () { while (true) {} });', 's.js');
      for (let i = 0; i < 4; i += 1) sandbox.tick(16);
      expect(warned.filter((m) => STOPPED.test(m))).toHaveLength(1);
    });
  });

  it('is said at most a fixed number of times in a visit, however many callbacks a world has stopped', () => {
    const warned: string[] = [];
    withSandbox({ warn: (m) => warned.push(m), tickCallbackBudgetMs: 4 }, (sandbox) => {
      const more = SCRIPT_WARNING_LIMITS.stopped + 6;
      for (let i = 0; i < more; i += 1) {
        sandbox.runScript('Time.OnFrame(function () { while (true) {} });', 's.js');
        sandbox.tick(16);
      }
      expect(warned.filter((m) => STOPPED.test(m))).toHaveLength(SCRIPT_WARNING_LIMITS.stopped);
    });
  });
});

describe('the sandbox’s other errors', () => {
  it('a one-shot callback cut off for time is said once, with which callback', () => {
    const warned: string[] = [];
    withSandbox({ warn: (m) => warned.push(m), tickCallbackBudgetMs: 20 }, (sandbox) => {
      sandbox.runScript('setTimeout(function () { while (true) {} }, 0);', 's.js');
      for (let i = 0; i < 5; i += 1) sandbox.tick(16);
      expect(warned).toHaveLength(1);
      expect(warned[0]).toMatch(FAILED);
      expect(warned[0]).toMatch(/callback#\d+: execution interrupted \(deadline exceeded\)/);
    });
  });

  it('a callback that throws every frame is shown a few times, then held back, and shown again later', () => {
    const warned: string[] = [];
    let t = 1_000_000;
    withSandbox({ warn: (m) => warned.push(m), now: () => t }, (sandbox) => {
      sandbox.runScript('Time.OnFrame(function () { throw new Error("every frame"); });', 's.js');
      for (let i = 0; i < 300; i += 1) {
        t += 16;
        sandbox.tick(16);
      }
      // 4.8 seconds of frames: the window's share of lines, and one line saying the rest are held back.
      expect(warned.filter((m) => FAILED.test(m))).toHaveLength(SCRIPT_WARNING_LIMITS.errors);
      expect(warned.filter((m) => HELD.test(m))).toHaveLength(1);
      expect(warned).toHaveLength(SCRIPT_WARNING_LIMITS.errors + 1);
      expect(warned[0]).toMatch(/every frame/);
      // Past the window they are shown again, to the same number.
      t += SCRIPT_WARNING_LIMITS.windowMs;
      for (let i = 0; i < 100; i += 1) {
        t += 16;
        sandbox.tick(16);
      }
      expect(warned.filter((m) => FAILED.test(m))).toHaveLength(2 * SCRIPT_WARNING_LIMITS.errors);
      expect(warned.filter((m) => HELD.test(m))).toHaveLength(2);
    });
  });

  it('are not said at all by a world whose scripts run clean, and a host that gives no place for them hears nothing', () => {
    const warned: string[] = [];
    withSandbox({ warn: (m) => warned.push(m) }, (sandbox) => {
      sandbox.runScript('var n = 0; Time.OnFrame(function () { n += 1; }); setTimeout(function () { n += 10; }, 0);', 's.js');
      for (let i = 0; i < 30; i += 1) sandbox.tick(16);
      expect(sandbox.evaluate('n')).toEqual({ ok: true, value: 40 });
      expect(warned).toEqual([]);
    });
    withSandbox({ tickCallbackBudgetMs: 20 }, (sandbox) => {
      sandbox.runScript('Time.OnFrame(function () { while (true) {} });', 's.js');
      expect(() => sandbox.tick(16)).not.toThrow();
    });
  });
});
