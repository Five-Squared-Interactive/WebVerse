// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests: the sandbox `dispatch` primitive (the inputevent /
// on-load-event invocation path) over the singlefile CJS-DEBUG-sync QuickJS
// variant. Proves: a substituted call expression runs (side effect visible via
// a host log bridge); a throwing handler returns a ScriptError (dropped-not-
// fatal — the sandbox stays usable); a runaway handler is interrupted by the
// per-callback deadline; NO handle leak through the cycle.
import { beforeAll, describe, expect, it } from 'vitest';
import {
  newQuickJSWASMModuleFromVariant,
  TestQuickJSWASMModule,
  type QuickJSWASMModule,
} from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { Sandbox } from '../../src/sandbox/sandboxTypes';

let baseModule: QuickJSWASMModule;
beforeAll(async () => {
  baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
});

function withSandbox(
  body: (sandbox: Sandbox, log: string[]) => void,
  options: { tickCallbackBudgetMs?: number } = {},
): void {
  const testModule = new TestQuickJSWASMModule(baseModule);
  const log: string[] = [];
  const sandbox = createSandboxFromModule(testModule, {
    onLog: (m) => log.push(m),
    tickCallbackBudgetMs: options.tickCallbackBudgetMs,
  });
  try {
    body(sandbox, log);
  } finally {
    sandbox.dispose();
  }
  testModule.disposeAll();
  testModule.assertNoMemoryAllocated();
}

describe('sandbox.dispatch (Story 6.4)', () => {
  it('evaluates a substituted call expression (the inputevent path)', () => {
    withSandbox((sandbox, log) => {
      sandbox.runScript('function OnKeyPress(k){ Logging.Log("down=" + k); }', 'setup.js');
      const err = sandbox.dispatch('OnKeyPress("a")', '(inputevent)');
      expect(err).toBeNull();
      expect(log).toContain('down=a');
    });
  });

  it('a throwing handler returns a ScriptError but leaves the sandbox usable (dropped-not-fatal)', () => {
    withSandbox((sandbox, log) => {
      sandbox.runScript(
        'function Bad(){ throw new Error("boom"); } function Good(){ Logging.Log("ok"); }',
        'setup.js',
      );
      const err = sandbox.dispatch('Bad()', '(inputevent)');
      expect(err).not.toBeNull();
      expect(err?.message).toMatch(/boom/);
      // The sandbox survives — a subsequent handler still fires.
      expect(sandbox.dispatch('Good()', '(inputevent)')).toBeNull();
      expect(log).toContain('ok');
    });
  });

  it('a forged handler name (undefined function) is a caught ScriptError, not a crash', () => {
    withSandbox((sandbox) => {
      const err = sandbox.dispatch('NoSuchFn("a")', '(inputevent)');
      expect(err).not.toBeNull();
      expect(err?.message).toMatch(/NoSuchFn|not a function|not defined/i);
    });
  });

  it('a runaway handler is interrupted by the per-callback deadline (NFR5)', () => {
    withSandbox(
      (sandbox) => {
        sandbox.runScript('function Spin(){ while(true){} }', 'setup.js');
        const err = sandbox.dispatch('Spin()', '(inputevent)');
        expect(err).not.toBeNull();
        expect(err?.interrupted).toBe(true);
      },
      { tickCallbackBudgetMs: 50 },
    );
  });

  it('dispatch after dispose is a safe no-op (returns null)', () => {
    const testModule = new TestQuickJSWASMModule(baseModule);
    const sandbox = createSandboxFromModule(testModule, {});
    sandbox.dispose();
    expect(sandbox.dispatch('whatever()', '(inputevent)')).toBeNull();
    testModule.disposeAll();
    testModule.assertNoMemoryAllocated();
  });
});
