// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The dock in the script API (the client-hints profile's Script surface):
// Dock.AddTool(name, picture, callback) puts a button in the shell's bar and
// Build menu and answers its id, or null where the shell refuses; a press
// calls back on the next tick; Dock.RemoveTool(id) and Dock.ClearTools()
// take tools away. The host is the seam: the sandbox hands it plain strings
// and a callback id, never a function.

import { beforeAll, describe, expect, it } from 'vitest';
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { PeopleScriptHost, Sandbox } from '../../src/sandbox/sandboxTypes';
import { createClientHints } from '../../src/hints/clientHints';

let baseModule: QuickJSWASMModule;
beforeAll(async () => {
  baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
});

function makeHost(o: { room?: number } = {}) {
  const hints = createClientHints();
  const tools = new Map<string, { name: string; picture: string | null; press: () => void }>();
  let n = 0;
  const host: PeopleScriptHost = {
    hintsGet: (name) => hints.get(name),
    hintsSet: (name, value) => hints.set(name, value),
    chatPost: () => true,
    onChat: () => () => {},
    dock: () => ({
      addTool: (name, picture, press) => {
        if (tools.size >= (o.room ?? 9)) return null;
        const id = `tool:${++n}`;
        tools.set(id, { name, picture, press });
        return id;
      },
      removeTool: (id) => tools.delete(id),
      clearTools: () => tools.clear(),
    }),
  };
  return { host, tools, press: (id: string) => tools.get(id)?.press() };
}

function makeSandbox(host?: PeopleScriptHost): Sandbox {
  return createSandboxFromModule(baseModule, { ...(host ? { peopleHost: host } : {}), onLog: () => undefined });
}

describe('Dock in the script API', () => {
  it('AddTool hands the host the name and the picture, answers the id, and a press calls back on the next tick', () => {
    const { host, tools, press } = makeHost();
    const sb = makeSandbox(host);
    sb.runScript("globalThis.pressed = 0; globalThis.id = Dock.AddTool('Lights', 'lights.png', function () { globalThis.pressed += 1; });", 'dock.js');
    expect(sb.evaluate('globalThis.id')).toEqual({ ok: true, value: 'tool:1' });
    expect([...tools.values()].map((t) => [t.name, t.picture])).toEqual([['Lights', 'lights.png']]);
    press('tool:1');
    press('tool:1');
    sb.tick(16);
    expect(sb.evaluate('globalThis.pressed')).toEqual({ ok: true, value: 2 });
    sb.dispose();
  });

  it("the callback may be a function's name; no picture crosses as null; RemoveTool and ClearTools take tools away", () => {
    const { host, tools, press } = makeHost();
    const sb = makeSandbox(host);
    sb.runScript("globalThis.hit = ''; function onLights() { globalThis.hit = 'lights'; } globalThis.a = Dock.AddTool('Lights', null, 'onLights'); globalThis.b = Dock.AddTool('Doors', undefined, function () {});", 'named.js');
    expect(tools.get('tool:1')?.picture).toBeNull();
    press('tool:1');
    sb.tick(16);
    expect(sb.evaluate('globalThis.hit')).toEqual({ ok: true, value: 'lights' });
    expect(sb.evaluate("Dock.RemoveTool(globalThis.a)")).toEqual({ ok: true, value: true });
    expect(sb.evaluate("Dock.RemoveTool(globalThis.a)")).toEqual({ ok: true, value: false });
    expect([...tools.keys()]).toEqual(['tool:2']);
    sb.evaluate('Dock.ClearTools()');
    expect(tools.size).toBe(0);
    sb.dispose();
  });

  it('a tool the shell refuses is null, as is one with no callback, and a shell without a dock refuses every tool', () => {
    const { host } = makeHost({ room: 0 });
    const sb = makeSandbox(host);
    expect(sb.evaluate("Dock.AddTool('Lights', null, function () {})")).toEqual({ ok: true, value: null });
    sb.dispose();
    const { host: roomy } = makeHost();
    const sb2 = makeSandbox(roomy);
    expect(sb2.evaluate("Dock.AddTool('Lights', null)")).toEqual({ ok: true, value: null });
    sb2.dispose();
    const bare = makeSandbox();
    expect(bare.evaluate("Dock.AddTool('Lights', null, function () {})")).toEqual({ ok: true, value: null });
    expect(bare.evaluate("Dock.RemoveTool('tool:1')")).toEqual({ ok: true, value: false });
    bare.dispose();
  });
});
