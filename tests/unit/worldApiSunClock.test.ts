// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The script interface's §2.2 commands through the prelude and the real
 * sandbox. `Environment.SetSun` and `GetSun`, `Time.SetWorldClock` and
 * `GetWorldClock` set the sun and clock the sandbox keeps and hands out as
 * it is made; an entity's `SetSunlight` and `GetSunlight` go to the entity
 * host. Only plain numbers cross.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { newQuickJSWASMModuleFromVariant, TestQuickJSWASMModule, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { EntityApiHost, Sandbox, SandboxOptions } from '../../src/sandbox/sandboxTypes';
import type { WorldSky } from '../../src/scene/worldSky';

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

/** A sandbox, with the sun and clock it handed out as it was made. */
function withSky(body: (sandbox: Sandbox, sky: WorldSky) => void): void {
  let sky: WorldSky | undefined;
  withSandbox({ onWorldSky: (s) => (sky = s) }, (sandbox) => {
    expect(sky, 'the sandbox hands out its sun and clock as it is made').toBeDefined();
    body(sandbox, sky!);
  });
}

const value = (sandbox: Sandbox, code: string): unknown => {
  const r = sandbox.evaluate(code);
  expect(r.ok, `${code}: ${JSON.stringify(r)}`).toBe(true);
  return (r as { value: unknown }).value;
};

describe('Environment.SetSun and GetSun', () => {
  it('sets the world’s sun, kept at length 1, and answers it back as a Vector3', () => {
    withSky((sandbox, sky) => {
      expect(sky.sun()).toBeNull();
      expect(value(sandbox, 'Environment.GetSun()')).toBeNull();
      expect(value(sandbox, 'Environment.SetSun(new Vector3(0, 0, 150e9))')).toBe(true);
      expect(sky.sun()).toEqual([0, 0, 1]);
      expect(value(sandbox, 'var s = Environment.GetSun(); (s instanceof Vector3) + ":" + s.x + "," + s.y + "," + s.z')).toBe('true:0,0,1');
      // A plain object with the three numbers is a direction too.
      expect(value(sandbox, 'Environment.SetSun({ x: 0, y: -2, z: 0 })')).toBe(true);
      expect(sky.sun()).toEqual([0, -1, 0]);
    });
  });

  it('takes null to give the sun back, and refuses what is not a direction, keeping the one in force', () => {
    withSky((sandbox, sky) => {
      value(sandbox, 'Environment.SetSun(new Vector3(1, 0, 0))');
      for (const bad of ['"up"', '7', 'undefined', '{ x: 1, y: 2 }', '{ x: 1, y: NaN, z: 0 }', '{ x: "1", y: 0, z: 0 }', 'new Vector3(0, 0, 0)', '[1, 0, 0]']) {
        expect(value(sandbox, `Environment.SetSun(${bad})`), bad).toBe(false);
        expect(sky.sun(), bad).toEqual([1, 0, 0]);
      }
      expect(value(sandbox, 'Environment.SetSun(null)')).toBe(true);
      expect(sky.sun()).toBeNull();
      expect(value(sandbox, 'Environment.GetSun()')).toBeNull();
    });
  });

  it('works with no entity host and nobody taking the sun: the sandbox keeps it', () => {
    withSandbox({}, (sandbox) => {
      expect(value(sandbox, 'Environment.SetSun(new Vector3(0, 3, 0))')).toBe(true);
      expect(value(sandbox, 'Environment.GetSun().y')).toBe(1);
    });
  });
});

describe('Time.SetWorldClock and GetWorldClock', () => {
  it('sets the world’s time and rate, the rate 1 where it is left out', () => {
    withSky((sandbox, sky) => {
      expect(sky.clock()).toBeNull();
      expect(value(sandbox, 'Time.GetWorldClock()')).toBeNull();
      expect(value(sandbox, 'Time.SetWorldClock(1800000000)')).toBe(true);
      expect(sky.clock()!.rate).toBe(1);
      expect(sky.clock()!.timeS).toBeGreaterThanOrEqual(1_800_000_000);
      expect(sky.clock()!.timeS).toBeLessThan(1_800_000_060);
      // Held still, it reads back exactly.
      expect(value(sandbox, 'Time.SetWorldClock(12.5, 0)')).toBe(true);
      expect(sky.clock()).toEqual({ timeS: 12.5, rate: 0 });
      expect(value(sandbox, 'JSON.stringify(Time.GetWorldClock())')).toBe('{"time":12.5,"rate":0}');
    });
  });

  it('runs a thousand times fast, and backward, as asked', () => {
    withSky((sandbox, sky) => {
      expect(value(sandbox, 'Time.SetWorldClock(0, 1000)')).toBe(true);
      expect(sky.clock()!.rate).toBe(1000);
      const a = sky.clock()!.timeS;
      const until = performance.now() + 20;
      while (performance.now() < until) {
        // Let the visitor's clock run a little.
      }
      // At least 20 ms of the visitor's time is at least 20 s of the world's.
      expect(sky.clock()!.timeS - a).toBeGreaterThanOrEqual(19);
      expect(value(sandbox, 'Time.SetWorldClock(9, -3)')).toBe(true);
      expect(sky.clock()!.rate).toBe(-3);
      expect(sky.clock()!.timeS).toBeLessThanOrEqual(9);
      expect(value(sandbox, 'Time.GetWorldClock().rate')).toBe(-3);
    });
  });

  it('takes null to give the clock back, and refuses a time or rate that is not a finite number, keeping the one in force', () => {
    withSky((sandbox, sky) => {
      value(sandbox, 'Time.SetWorldClock(42, 0)');
      for (const bad of ['NaN', 'Infinity', '"now"', 'undefined', '1, NaN', '1, "fast"', '1, Infinity', '1, null']) {
        expect(value(sandbox, `Time.SetWorldClock(${bad})`), bad).toBe(false);
        expect(sky.clock(), bad).toEqual({ timeS: 42, rate: 0 });
      }
      expect(value(sandbox, 'Time.SetWorldClock(null)')).toBe(true);
      expect(sky.clock()).toBeNull();
      expect(value(sandbox, 'Time.GetWorldClock()')).toBeNull();
    });
  });
});

describe('an entity’s SetSunlight and GetSunlight', () => {
  /** A host that records what crosses, and answers from what it was last given. */
  function fakeHost() {
    const calls: unknown[][] = [];
    const shares = new Map<string, number>();
    const host = {
      get: (id: string) => (id === 'craft' ? id : null),
      entitySetSunlight(id: string, share: number) {
        calls.push([id, share]);
        if (id !== 'craft') return false;
        shares.set(id, share);
        return true;
      },
      entityGetSunlight: (id: string) => (id === 'craft' ? (shares.get(id) ?? 1) : null),
    } as unknown as EntityApiHost;
    return { host, calls };
  }

  it('hands the host the entity and a share held to 0 to 1, and reads it back', () => {
    const { host, calls } = fakeHost();
    withSandbox({ entityApi: host }, (sandbox) => {
      sandbox.runScript('var craft = Entity.Get("craft");', 's.js');
      expect(value(sandbox, 'craft.GetSunlight()')).toBe(1);
      expect(value(sandbox, 'craft.SetSunlight(0.25)')).toBe(true);
      expect(value(sandbox, 'craft.GetSunlight()')).toBe(0.25);
      expect(value(sandbox, 'craft.SetSunlight(7)')).toBe(true);
      expect(value(sandbox, 'craft.SetSunlight(-2)')).toBe(true);
      expect(calls).toEqual([['craft', 0.25], ['craft', 1], ['craft', 0]]);
    });
  });

  it('refuses what is not a finite number without asking the host', () => {
    const { host, calls } = fakeHost();
    withSandbox({ entityApi: host }, (sandbox) => {
      sandbox.runScript('var craft = Entity.Get("craft");', 's.js');
      for (const bad of ['NaN', '"dark"', 'undefined', 'null', 'true', 'Infinity']) expect(value(sandbox, `craft.SetSunlight(${bad})`), bad).toBe(false);
      expect(calls).toEqual([]);
    });
  });
});
