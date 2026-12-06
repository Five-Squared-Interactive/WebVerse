// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A world's script and sound, through the real sandbox and script host.
 *
 *  1  An entity's sounds (the ones its model carries) are named, played,
 *     stopped and given a volume, one by name or all at once.
 *  2  A sound from a file plays at an entity or everywhere, and its handle
 *     stops it and changes its volume.
 *  3  A file's address follows the world's asset rules: a path resolves
 *     against the world, http(s) is fetched as the world fetches its assets,
 *     and nothing else (data:, blob:, javascript:, file:) is played at all.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { newQuickJSWASMModuleFromVariant, TestQuickJSWASMModule, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { createScriptEntityApi, type ScriptSoundHost } from '../../src/scene/scriptEntityApi';
import type { FirstPersonController } from '../../src/controller/firstPersonController';

let base: QuickJSWASMModule;
beforeAll(async () => {
  base = await newQuickJSWASMModuleFromVariant(debugVariant);
});

function world() {
  const scene = new Scene(new NullEngine());
  const registry = createEntityRegistry();
  const calls: unknown[][] = [];
  const sound: ScriptSoundHost = {
    names: () => ['bell', 'hum'],
    play: (node, name) => (calls.push(['play', node.name, name]), true),
    stop: (node, name) => (calls.push(['stop', node.name, name]), true),
    setVolume: (node, volume, name) => (calls.push(['volume', node.name, volume, name]), true),
    playFile: (url, o) => (calls.push(['file', url, (o.follow as TransformNode | undefined)?.name ?? null, o.loop, o.volume]), 'h1'),
    stopFile: (id) => (calls.push(['stopFile', id]), true),
    setFileVolume: (id, v) => (calls.push(['fileVolume', id, v]), true),
  };
  const host = createScriptEntityApi({
    scene,
    registry,
    camera: { position: new Vector3(0, 1.75, 0), rotation: new Vector3(0, 0, 0) } as unknown as FreeCamera,
    controller: {} as unknown as FirstPersonController,
    worldUrl: 'https://worlds.example/street/index.veml',
    sound,
  });
  const tram = host.createEntity({ kind: 'cubemesh', tag: 'tram' })!;
  const name = registry.get(tram)!.rootNode!.name;
  const test = new TestQuickJSWASMModule(base);
  const sandbox = createSandboxFromModule(test, { entityApi: host });
  const run = (code: string) => sandbox.evaluate(code);
  return { calls, name, tram, run, done: () => (sandbox.dispose(), test.disposeAll()) };
}

describe('an entity’s sounds (test 1)', () => {
  it('are named, played, stopped and given a volume', () => {
    const w = world();
    expect(w.run(`Entity.Get('${w.tram}').GetSoundNames().join(',')`)).toEqual({ ok: true, value: 'bell,hum' });
    w.run(`var t = Entity.Get('${w.tram}'); t.PlaySound('bell'); t.StopSound(); t.SetSoundVolume(0.5, 'hum');`);
    expect(w.calls).toEqual([
      ['play', w.name, 'bell'],
      ['stop', w.name, undefined],
      ['volume', w.name, 0.5, 'hum'],
    ]);
    w.done();
  });
});

describe('a sound from a file (test 2)', () => {
  it('plays at an entity or everywhere, and its handle stops it and sets its volume', () => {
    const w = world();
    expect(
      w.run(`var h = Sound.PlayFile('sounds/ding.mp3', { at: Entity.Get('${w.tram}'), loop: true, volume: 0.5 }); h.SetVolume(0.2); h.Stop(); h !== null`),
    ).toEqual({ ok: true, value: true });
    w.run(`Sound.PlayFile('https://cdn.example/rain.ogg')`);
    expect(w.calls).toEqual([
      ['file', 'https://worlds.example/street/sounds/ding.mp3', w.name, true, 0.5],
      ['fileVolume', 'h1', 0.2],
      ['stopFile', 'h1'],
      ['file', 'https://cdn.example/rain.ogg', null, false, 1],
    ]);
    w.done();
  });
});

describe('a file’s address (test 3)', () => {
  it('only an address the world could load: data:, blob:, javascript: and file: play nothing', () => {
    const w = world();
    for (const url of ['data:audio/mpeg;base64,AAAA', 'blob:https://worlds.example/1234', 'javascript:alert(1)', 'file:///etc/passwd']) {
      expect(w.run(`Sound.PlayFile(${JSON.stringify(url)}) === null`)).toEqual({ ok: true, value: true });
    }
    expect(w.calls).toEqual([]);
    w.done();
  });
});
