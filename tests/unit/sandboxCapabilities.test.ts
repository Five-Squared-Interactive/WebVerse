// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Capabilities through the real sandbox (VEML 4.0 §9).
 *
 *  1  A script that calls a group its world did not list gets the call, and
 *     the client says so once for the group.
 *  2  Where the client lacks a group, its calls answer nothing and never
 *     reach the host.
 *  3  A world given no rule (a 3.x world) is never warned.
 *  4  `world.supports(name)` answers for a capability or a profile;
 *     `world.system` gives four coarse facts, read when asked.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { newQuickJSWASMModuleFromVariant, TestQuickJSWASMModule, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { SandboxOptions, SystemFacts } from '../../src/sandbox/sandboxTypes';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { createScriptEntityApi, type ScriptSoundHost } from '../../src/scene/scriptEntityApi';
import type { FirstPersonController } from '../../src/controller/firstPersonController';
import { CAPABILITY_GROUPS } from '../../src/capabilities/capabilityGroups';

let base: QuickJSWASMModule;
beforeAll(async () => {
  base = await newQuickJSWASMModuleFromVariant(debugVariant);
});

function world(extra: Partial<SandboxOptions>) {
  const scene = new Scene(new NullEngine());
  const registry = createEntityRegistry();
  const played: string[] = [];
  const sound: ScriptSoundHost = {
    names: () => ['bell'],
    play: () => (played.push('play'), true),
    stop: () => true,
    setVolume: () => true,
    playFile: (url) => (played.push(url), 'h1'),
    stopFile: () => true,
    setFileVolume: () => true,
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
  const said: string[] = [];
  const test = new TestQuickJSWASMModule(base);
  const sandbox = createSandboxFromModule(test, { entityApi: host, capabilityWarn: (m) => said.push(m), ...extra });
  const run = (code: string) => sandbox.evaluate(code);
  return { played, said, tram, run, done: () => (sandbox.dispose(), test.disposeAll()) };
}

const ALL = new Set<string>(CAPABILITY_GROUPS);

describe('an unlisted group (test 1)', () => {
  it('works, and is said once for the group', () => {
    const w = world({ capabilities: { listed: new Set(), supported: ALL } });
    w.run(`Sound.PlayFile('a.mp3'); Sound.PlayFile('b.mp3'); Entity.Get('${w.tram}').PlaySound('bell');`);
    expect(w.played).toEqual(['https://worlds.example/street/a.mp3', 'https://worlds.example/street/b.mp3', 'play']);
    expect(w.said).toHaveLength(1);
    expect(w.said[0]).toMatch(/'sound'/);
    w.done();
  });

  it('a listed group says nothing', () => {
    const w = world({ capabilities: { listed: new Set(['sound']), supported: ALL } });
    w.run(`Sound.PlayFile('a.mp3');`);
    expect(w.played).toHaveLength(1);
    expect(w.said).toEqual([]);
    w.done();
  });
});

describe('a group the client lacks (test 2)', () => {
  it('answers nothing and never reaches the host', () => {
    const w = world({ capabilities: { listed: new Set(['sound']), supported: new Set(['physics']) } });
    expect(w.run(`Sound.PlayFile('a.mp3') === null`)).toEqual({ ok: true, value: true });
    expect(w.run(`Entity.Get('${w.tram}').PlaySound('bell')`)).toEqual({ ok: true, value: false });
    expect(w.run(`Entity.Get('${w.tram}').GetSoundNames().length`)).toEqual({ ok: true, value: 0 });
    expect(w.played).toEqual([]);
    w.done();
  });
});

describe('a world given no rule (test 3)', () => {
  it('is never warned', () => {
    const w = world({});
    w.run(`Sound.PlayFile('a.mp3'); Entity.Get('${w.tram}').PlaySound('bell');`);
    expect(w.played).toHaveLength(2);
    expect(w.said).toEqual([]);
    w.done();
  });
});

describe('what the system supports (test 4)', () => {
  it('world.supports answers for capabilities and profiles; world.system gives four facts, read when asked', () => {
    const facts: SystemFacts = { presentation: 'flat', touch: false, quality: 'medium', soundReady: false };
    const w = world({ systemHost: { supports: (n) => n === 'vehicles' || n === 'physics', system: () => ({ ...facts }) } });
    expect(w.run(`world.supports('vehicles')`)).toEqual({ ok: true, value: true });
    expect(w.run(`world.supports('physics')`)).toEqual({ ok: true, value: true });
    expect(w.run(`world.supports('terrain')`)).toEqual({ ok: true, value: false });
    expect(w.run(`world.supports(42)`)).toEqual({ ok: true, value: false });
    expect(w.run(`JSON.stringify(world.system)`)).toEqual({ ok: true, value: JSON.stringify(facts) });
    facts.soundReady = true;
    facts.quality = 'low';
    expect(w.run(`world.system.soundReady + ',' + world.system.quality`)).toEqual({ ok: true, value: 'true,low' });
    // Read-only to the world: a script cannot change what it is told.
    w.run(`try { world.system.quality = 'ultra'; } catch (e) {}`);
    expect(w.run(`world.system.quality`)).toEqual({ ok: true, value: 'low' });
    w.done();
  });

  it('without a host, nothing is supported and there are no facts', () => {
    const w = world({});
    expect(w.run(`world.supports('physics')`)).toEqual({ ok: true, value: false });
    expect(w.run(`world.system`)).toEqual({ ok: true, value: null });
    w.done();
  });
});
