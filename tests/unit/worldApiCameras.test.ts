// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The script surface of the view and a world's own cameras (script-interface
 * §6 and §7), in real QuickJS:
 *
 *  - Camera.GetFieldOfView reads the host's;
 *  - Camera.Create hands back a handle holding only an id, whose calls cross
 *    as plain data, and Camera.GetAll lists them;
 *  - a handle has exactly the calls the spec names: none hands back a
 *    picture, a texture or an address;
 *  - without the view-control group the cameras answer nothing;
 *  - PostMessage sends plain data to an html entity's page.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { EntityApiHost, SandboxOptions, SerializableValue } from '../../src/sandbox/sandboxTypes';

let baseModule: QuickJSWASMModule;
beforeAll(async () => {
  baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
});

function makeHost() {
  const calls: Array<{ id: string; method: string; args: readonly SerializableValue[] }> = [];
  const created: SerializableValue[] = [];
  const posted: Array<{ id: string; data: SerializableValue }> = [];
  let n = 0;
  const host = {
    get: (id: string) => id,
    getByTag: (tag: string) => tag,
    cameraGetFieldOfView: () => 46,
    worldCameraCreate: (options: SerializableValue) => {
      created.push(options);
      return `camera-${++n}`;
    },
    worldCameraAll: () => Array.from({ length: n }, (_, i) => `camera-${i + 1}`),
    worldCameraCall: (id: string, method: string, args: readonly SerializableValue[]) => {
      calls.push({ id, method, args });
      if (method === 'getPosition') return { x: 1, y: 2, z: 3 };
      if (method === 'getFieldOfView') return 2;
      return true;
    },
    htmlPostMessage: (id: string, data: SerializableValue) => {
      posted.push({ id, data });
      return true;
    },
  } as unknown as EntityApiHost;
  return { host, calls, created, posted };
}

const sandbox = (host: EntityApiHost, extra: Partial<SandboxOptions> = {}) =>
  createSandboxFromModule(baseModule, { entityApi: host, onLog: () => undefined, ...extra });

describe("the view and a world's own cameras, from a script", () => {
  it('reads the main view field of view', () => {
    const { host } = makeHost();
    const sb = sandbox(host);
    expect(sb.evaluate('Camera.GetFieldOfView()')).toEqual({ ok: true, value: 46 });
    sb.dispose();
  });

  it('makes a camera from plain options, and every call on it crosses as plain data', () => {
    const { host, calls, created } = makeHost();
    const sb = sandbox(host);
    sb.runScript(
      [
        "var c = Camera.Create({ fov: 2, near: 0.00001, far: 10000, position: new Vector3(0, 1, 2) });",
        "c.AttachToEntity(Entity.Get('ship'), new Vector3(0, 0, 0.00006));",
        'c.LookAt(new Vector3(0, 0, 3844));',
        "c.ShowOnEntity(Entity.Get('screen'), { material: 'Screen', width: 1024, height: 1024 });",
        'c.SetRate(15);',
        'c.ShowInViewport(0.72, 0.04, 0.25, 0.25);',
        'globalThis.where = c.GetPosition();',
        'globalThis.lens = c.GetFieldOfView();',
        'globalThis.count = Camera.GetAll().length;',
      ].join('\n'),
      'cams.js',
    );
    expect(created).toEqual([{ position: { x: 0, y: 1, z: 2 }, fov: 2, near: 0.00001, far: 10000 }]);
    expect(calls.map((c) => c.method)).toEqual(['attachToEntity', 'lookAt', 'showOnEntity', 'setRate', 'showInViewport', 'getPosition', 'getFieldOfView']);
    expect(calls[0]!.args).toEqual(['ship', { x: 0, y: 0, z: 0.00006 }, null]);
    expect(calls[2]!.args).toEqual(['screen', { material: 'Screen', width: 1024, height: 1024 }]);
    expect(sb.evaluate('where.x + where.y + where.z')).toEqual({ ok: true, value: 6 });
    expect(sb.evaluate('lens')).toEqual({ ok: true, value: 2 });
    expect(sb.evaluate('count')).toEqual({ ok: true, value: 1 });
    sb.dispose();
  });

  it('gives a camera exactly the calls the spec names, and none that hands a picture’s contents back', () => {
    const { host } = makeHost();
    const sb = sandbox(host);
    const r = sb.evaluate(
      'var c = Camera.Create({}); var k = []; for (var p in Object.getPrototypeOf(c)) k.push(p); k.concat(Object.keys(c)).sort().join(",")',
    );
    expect(r).toEqual({
      ok: true,
      value: [
        '_id',
        'AttachToEntity',
        // Answers a picture to save, which holds an id and a size (worldApiFiles.test.ts).
        'Capture',
        'GetFieldOfView',
        'GetPosition',
        'GetRotation',
        'Hide',
        'LookAt',
        'Remove',
        'SetClipPlanes',
        'SetFieldOfView',
        'SetPosition',
        'SetRate',
        'SetRotation',
        'ShowInViewport',
        'ShowOnEntity',
      ]
        .sort()
        .join(','),
    });
    sb.dispose();
  });

  it('answers nothing without the view-control group', () => {
    const { host, created } = makeHost();
    const sb = sandbox(host, { capabilities: { listed: new Set(['view-control']), supported: new Set(['physics']) }, capabilityWarn: () => undefined });
    expect(sb.evaluate('Camera.Create({})')).toEqual({ ok: true, value: null });
    expect(sb.evaluate('Camera.GetAll().length')).toEqual({ ok: true, value: 0 });
    expect(created).toHaveLength(0);
    sb.dispose();
  });

  it("sends plain data to an html entity's page", () => {
    const { host, posted } = makeHost();
    const sb = sandbox(host);
    expect(sb.evaluate("Entity.Get('panel').PostMessage({ picked: 'moon', budget: [1.5, 2] })")).toEqual({ ok: true, value: true });
    expect(posted).toEqual([{ id: 'panel', data: { picked: 'moon', budget: [1.5, 2] } }]);
    expect(sb.evaluate('typeof HTMLEntity')).toEqual({ ok: true, value: 'function' });
    sb.dispose();
  });
});
