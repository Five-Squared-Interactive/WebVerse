// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The World API's `Environment`: the members the VEML 4.0 profiles define a
 * look with — the `sky` profile's procedural sky and the `environment`
 * profile's image-based environment — reach the host as plain data, beside
 * the two the API already had. Nothing the profiles do not define is added.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { newQuickJSWASMModuleFromVariant, TestQuickJSWASMModule, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { EntityApiHost, Sandbox } from '../../src/sandbox/sandboxTypes';

let baseModule: QuickJSWASMModule;
beforeAll(async () => {
  baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
});

/** A host that records the environment calls and answers false to everything else. */
function recordingHost(): { host: EntityApiHost; calls: Array<[string, unknown[]]> } {
  const calls: Array<[string, unknown[]]> = [];
  const host = new Proxy({} as EntityApiHost, {
    get: (_target, key: string) => {
      if (key === 'then') return undefined;
      return (...args: unknown[]): unknown => {
        calls.push([key, args]);
        if (key.startsWith('environmentSet')) return true;
        return false;
      };
    },
  });
  return { host, calls };
}

async function withSandbox(body: (sandbox: Sandbox, calls: Array<[string, unknown[]]>) => void): Promise<void> {
  const testModule = new TestQuickJSWASMModule(baseModule);
  const { host, calls } = recordingHost();
  const sandbox = createSandboxFromModule(testModule, { entityApi: host });
  try {
    body(sandbox, calls);
  } finally {
    sandbox.dispose();
  }
  testModule.disposeAll();
  testModule.assertNoMemoryAllocated();
}

describe('Environment — what the 4.0 profiles let a script set', () => {
  it('SetSky carries the sky profile’s attributes to the host as plain data, colours as {r,g,b,a}', async () => {
    await withSandbox((s, calls) => {
      const r = s.evaluate(
        'Environment.SetSky({ zenith: new Color(0.1, 0.2, 0.3, 1), horizon: Color.white, blend: 0.8, groundEnabled: false, groundColor: Color.black, groundHeight: -0.1, groundFade: 0.3, sunEnabled: true, sunDiameter: 3, sunColor: Color.red, sunElevation: 20, sunAzimuth: 90 })',
      );
      expect(r).toEqual({ ok: true, value: true });
      const call = calls.find(([k]) => k === 'environmentSetSky');
      expect(call).toBeDefined();
      const [options] = call![1] as [Record<string, unknown>];
      expect(options.zenith).toEqual({ r: 0.1, g: 0.2, b: 0.3, a: 1 });
      expect(options.horizon).toEqual({ r: 1, g: 1, b: 1, a: 1 });
      expect(options.blend).toBe(0.8);
      expect(options.groundEnabled).toBe(false);
      expect(options.sunElevation).toBe(20);
      expect(options.sunAzimuth).toBe(90);
    });
  });

  it('SetSky with no argument asks for the profile’s defaults; a non-object is treated the same', async () => {
    await withSandbox((s, calls) => {
      expect(s.evaluate('Environment.SetSky()')).toEqual({ ok: true, value: true });
      expect(s.evaluate('Environment.SetSky(42)')).toEqual({ ok: true, value: true });
      const skyCalls = calls.filter(([k]) => k === 'environmentSetSky');
      expect(skyCalls).toHaveLength(2);
      for (const [, args] of skyCalls) expect(args[0]).toEqual({});
    });
  });

  it('SetEnvironmentMap carries the source and the environment profile’s tuning attributes', async () => {
    await withSandbox((s, calls) => {
      const r = s.evaluate(
        "Environment.SetEnvironmentMap('env/studio.hdr', { intensity: 2, diffuse: 0.5, specular: 1.5, glazingBoost: 3, glazingF0: 0.04, punctualLights: 'exclude' })",
      );
      expect(r).toEqual({ ok: true, value: true });
      const call = calls.find(([k]) => k === 'environmentSetEnvironmentMap');
      expect(call).toBeDefined();
      const [src, options] = call![1] as [string, Record<string, unknown>];
      expect(src).toBe('env/studio.hdr');
      expect(options).toEqual({ intensity: 2, diffuse: 0.5, specular: 1.5, glazingBoost: 3, glazingF0: 0.04, punctualLights: 'exclude' });
      expect(s.evaluate("Environment.SetEnvironmentMap('env/studio.hdr')")).toEqual({ ok: true, value: true });
    });
  });

  it('keeps the two members it had and adds nothing the profiles and the script interface do not define', async () => {
    await withSandbox((s) => {
      expect(s.evaluate('Object.keys(Environment).sort()')).toEqual({
        ok: true,
        value: ['GetSun', 'SetEnvironmentMap', 'SetSky', 'SetSkyTexture', 'SetSolidColorSky', 'SetSun'],
      });
    });
  });
});
