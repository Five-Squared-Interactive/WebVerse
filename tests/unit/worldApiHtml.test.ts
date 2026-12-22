// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The script surface of a page a script makes and a page on the screen
 * (script-interface §7.1), in real QuickJS: `HTMLEntity.Create` hands the
 * host plain options and gives back a handle holding only an id; `SetScreen`
 * and `GetScreen` cross as plain data; a host without pages answers nothing.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { EntityApiHost, SerializableValue } from '../../src/sandbox/sandboxTypes';

let baseModule: QuickJSWASMModule;
beforeAll(async () => {
  baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
});

function makeHost(refuse = false) {
  const created: SerializableValue[] = [];
  const moved: Array<{ id: string; rect: SerializableValue }> = [];
  const host = {
    get: (id: string) => id,
    getByTag: (tag: string) => tag,
    htmlCreate: (options: SerializableValue) => {
      created.push(options);
      return refuse ? null : `page-${created.length}`;
    },
    htmlSetScreen: (id: string, rect: SerializableValue) => {
      moved.push({ id, rect });
      return true;
    },
    htmlGetScreen: (id: string) => (id === 'page-1' ? [0, 0.5, 0.25, 0.25] : null),
  } as unknown as EntityApiHost;
  return { host, created, moved };
}

const sandbox = (host: EntityApiHost | undefined) => createSandboxFromModule(baseModule, { ...(host ? { entityApi: host } : {}), onLog: () => undefined });

describe('a page, from a script', () => {
  it('Create passes plain options and answers a handle with nothing in it but an id', () => {
    const { host, created } = makeHost();
    const sb = sandbox(host);
    sb.runScript(
      [
        "var parent = Entity.Get('cockpit');",
        "var p = HTMLEntity.Create({ url: 'panel.html', screen: [0, 0.5, 0.25, 0.25], tag: 'panel', id: 'panel-id', onMessage: 'panel.said',",
        '  position: new Vector3(1, 2, 3), rotation: new Quaternion(0, 0, 0, 1), size: new Vector3(2, 1, 1), parent: parent });',
      ].join('\n'),
      'a.js',
    );
    expect(created).toEqual([
      {
        url: 'panel.html',
        screen: [0, 0.5, 0.25, 0.25],
        tag: 'panel',
        id: 'panel-id',
        onMessage: 'panel.said',
        position: { x: 1, y: 2, z: 3 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        size: { x: 2, y: 1, z: 1 },
        parent: 'cockpit',
      },
    ]);
    expect(sb.evaluate('Object.keys(p).join()')).toEqual({ ok: true, value: '_id' });
    expect(sb.evaluate('p._id')).toEqual({ ok: true, value: 'page-1' });
    sb.dispose();
  });

  it('Create hands the host passThrough only when the script gave it', () => {
    const { host, created } = makeHost();
    const sb = sandbox(host);
    sb.runScript("HTMLEntity.Create({ url: 'glare.html', screen: [0, 0, 1, 1], passThrough: true }); HTMLEntity.Create({ url: 'card.html' });", 'a.js');
    expect(created).toEqual([{ url: 'glare.html', screen: [0, 0, 1, 1], passThrough: true }, { url: 'card.html' }]);
    sb.dispose();
  });

  it('Create answers null where the host makes none, and for options that are not an object', () => {
    const refusing = makeHost(true);
    const sb = sandbox(refusing.host);
    expect(sb.evaluate("HTMLEntity.Create({ url: 'panel.html' })")).toEqual({ ok: true, value: null });
    expect(sb.evaluate("HTMLEntity.Create('panel.html')")).toEqual({ ok: true, value: null });
    expect(sb.evaluate('HTMLEntity.Create()')).toEqual({ ok: true, value: null });
    expect(refusing.created).toHaveLength(1);
    sb.dispose();
  });

  it('SetScreen and GetScreen cross as plain data, and null returns a page to the world', () => {
    const { host, moved } = makeHost();
    const sb = sandbox(host);
    expect(sb.evaluate("var p = HTMLEntity.Create({ url: 'panel.html' }); p.SetScreen([0.5, 0, 0.5, 1])")).toEqual({ ok: true, value: true });
    expect(sb.evaluate('p.SetScreen(null)')).toEqual({ ok: true, value: true });
    expect(sb.evaluate('p.SetScreen()')).toEqual({ ok: true, value: true });
    expect(moved).toEqual([
      { id: 'page-1', rect: [0.5, 0, 0.5, 1] },
      { id: 'page-1', rect: null },
      { id: 'page-1', rect: null },
    ]);
    expect(sb.evaluate('p.GetScreen()')).toEqual({ ok: true, value: [0, 0.5, 0.25, 0.25] });
    expect(sb.evaluate("Entity.Get('floor').GetScreen()")).toEqual({ ok: true, value: null });
    sb.dispose();
  });

  it('a host without pages answers null and false, and nothing throws', () => {
    const sb = sandbox({ get: (id: string) => id } as unknown as EntityApiHost);
    expect(sb.evaluate("HTMLEntity.Create({ url: 'panel.html' })")).toEqual({ ok: true, value: null });
    expect(sb.evaluate("Entity.Get('x').SetScreen([0, 0, 1, 1])")).toEqual({ ok: true, value: false });
    expect(sb.evaluate("Entity.Get('x').GetScreen()")).toEqual({ ok: true, value: null });
    sb.dispose();
  });
});
