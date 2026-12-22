// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * A script that creates an entity under an id already in use.
 *
 * The new entity takes the id and the one that had it is replaced, with a
 * warning in the console. That holds when the first entity's model is still
 * on its way too, and there the first create is told: its model will never
 * appear, so it hears what a create whose model failed to load hears (the
 * error callback, or `onLoaded` where there is none), and the console names
 * the id. Nothing is replaced in silence.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { newQuickJSWASMModuleFromVariant, TestQuickJSWASMModule, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createEntityRegistry, type EntityRegistry } from '../../src/scene/entityRegistry';
import { createScriptEntityApi } from '../../src/scene/scriptEntityApi';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { EntityApiHost } from '../../src/sandbox/sandboxTypes';
import type { FirstPersonController } from '../../src/controller/firstPersonController';

const MODEL_URL = 'http://viewer.test/avatars/default.glb';
const modelBytes = readFileSync('public/avatars/default.glb');

let engine: NullEngine;
let scene: Scene;
let registry: EntityRegistry;
let api: EntityApiHost;
/** Each fetch waits on the next gate here, so a test can hold a model on its way. */
let gates: Promise<void>[] = [];
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  gates = [];
  engine = new NullEngine();
  scene = new Scene(engine);
  registry = createEntityRegistry();
  const camera = { position: new Vector3(0, 1.75, 0), rotation: new Vector3(0, 0, 0) } as unknown as FreeCamera;
  const controller = { feetPosition: () => new Vector3(0, 0, 0) } as unknown as FirstPersonController;
  api = createScriptEntityApi({
    scene,
    registry,
    camera,
    controller,
    worldUrl: 'https://host/w.veml',
    fetchImpl: async (input) => {
      await (gates.shift() ?? Promise.resolve());
      if (String(input) !== MODEL_URL) return new Response(null, { status: 404 });
      return new Response(new Uint8Array(modelBytes), { status: 200, headers: { 'content-length': String(modelBytes.byteLength) } });
    },
  });
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  warn.mockRestore();
  scene.dispose();
  engine.dispose();
});

const warned = (): string[] => warn.mock.calls.map((call: unknown[]) => String(call[0]));
/** The warnings that say a create still loading lost its id. */
const superseded = (): string[] => warned().filter((line) => /still loading/.test(line));
async function until(predicate: () => boolean, ms = 10_000): Promise<void> {
  const t0 = Date.now();
  while (!predicate()) {
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('creating an entity under an id a loaded entity has', () => {
  it('replaces it, as it always has, and says so', () => {
    expect(api.createEntity({ kind: 'cubemesh', id: 'lamp', tag: 'first' })).toBe('lamp');
    const first = registry.get('lamp')!.rootNode!;
    const loaded = vi.fn();
    expect(api.createEntity({ kind: 'spheremesh', id: 'lamp', tag: 'second' }, loaded)).toBe('lamp');
    expect(first.isDisposed()).toBe(true);
    expect(api.getTag('lamp')).toBe('second');
    expect(api.getType('lamp')).toBe('spheremesh');
    expect(loaded).toHaveBeenCalledTimes(1);
    expect(warned().filter((line) => line.includes('lamp') && /overwriting/.test(line))).toHaveLength(1);
    // Nothing was on its way: that warning is the only one.
    expect(superseded()).toEqual([]);
  });
});

describe('creating an entity under an id whose model is still on its way', () => {
  it('replaces it, tells the first create through its error callback, and names the id in the console', async () => {
    let release = (): void => {};
    gates = [new Promise<void>((r) => (release = r))];
    const firstLoaded = vi.fn();
    const firstFailed = vi.fn();
    expect(api.createEntity({ kind: 'mesh', id: 'earth', tag: 'earth', meshResources: [MODEL_URL] }, firstLoaded, firstFailed)).toBe('earth');
    const secondLoaded = vi.fn();
    const secondFailed = vi.fn();
    expect(api.createEntity({ kind: 'mesh', id: 'earth', tag: 'moon', meshResources: [MODEL_URL] }, secondLoaded, secondFailed)).toBe('earth');
    // Told at once, not when a model lands.
    expect(firstFailed).toHaveBeenCalledTimes(1);
    expect(String(firstFailed.mock.calls[0]![0])).toMatch(/'earth'.*replaced/);
    expect(firstLoaded).not.toHaveBeenCalled();
    expect(superseded()).toHaveLength(1);
    expect(superseded()[0]).toContain("'earth'");
    expect(superseded()[0]).toMatch(/replaced/);
    expect(superseded()[0]).not.toMatch(/refused|nothing was created/);
    release();
    await until(() => registry.get('earth')?.status === 'loaded');
    await new Promise((r) => setTimeout(r, 200));
    // The second model is the entity; the first lands on nothing and is told nothing more.
    expect(registry.get('earth')!.tag).toBe('moon');
    expect(secondLoaded).toHaveBeenCalledTimes(1);
    expect(secondFailed).not.toHaveBeenCalled();
    expect(firstFailed).toHaveBeenCalledTimes(1);
    expect(firstLoaded).not.toHaveBeenCalled();
    expect(superseded()).toHaveLength(1);
  });

  it('with no error callback tells the first create through onLoaded, as a model that failed to load does', () => {
    gates = [new Promise<void>(() => {})];
    const firstLoaded = vi.fn();
    api.createEntity({ kind: 'mesh', id: 'earth', meshResources: [MODEL_URL] }, firstLoaded);
    expect(api.createEntity({ kind: 'cubemesh', id: 'earth' })).toBe('earth');
    expect(firstLoaded).toHaveBeenCalledTimes(1);
    expect(superseded()).toHaveLength(1);
    expect(api.getType('earth')).toBe('cubemesh');
  });

  it('says it once for each create that lost its id', () => {
    gates = [new Promise<void>(() => {}), new Promise<void>(() => {})];
    const failed = [vi.fn(), vi.fn()];
    api.createEntity({ kind: 'mesh', id: 'earth', meshResources: [MODEL_URL] }, undefined, failed[0]);
    api.createEntity({ kind: 'mesh', id: 'earth', meshResources: [MODEL_URL] }, undefined, failed[1]);
    api.createEntity({ kind: 'container', id: 'earth' });
    expect(failed[0]).toHaveBeenCalledTimes(1);
    expect(failed[1]).toHaveBeenCalledTimes(1);
    expect(superseded()).toHaveLength(2);
  });

  it('says nothing when the entity was deleted while its model was on its way: that is not a replacement', async () => {
    gates = [new Promise<void>(() => {})];
    const loaded = vi.fn();
    const failed = vi.fn();
    expect(api.createEntity({ kind: 'mesh', id: 'b', meshResources: [MODEL_URL] }, loaded, failed)).toBe('b');
    expect(api.delete('b')).toBe(true);
    expect(api.createEntity({ kind: 'mesh', id: 'b', meshResources: [MODEL_URL] })).toBe('b');
    await until(() => registry.get('b')?.status === 'loaded');
    expect(loaded).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
    expect(superseded()).toEqual([]);
  });

  it('says nothing of a model that arrived or failed before the second create', async () => {
    const failed = vi.fn();
    api.createEntity({ kind: 'mesh', id: 'ship', meshResources: ['http://viewer.test/missing.glb'] }, undefined, failed);
    await until(() => registry.get('ship')?.status === 'errored');
    expect(failed).toHaveBeenCalledTimes(1);
    expect(api.createEntity({ kind: 'mesh', id: 'ship', meshResources: [MODEL_URL] })).toBe('ship');
    await until(() => registry.get('ship')?.status === 'loaded');
    expect(failed).toHaveBeenCalledTimes(1);
    expect(superseded()).toEqual([]);
  });

  it('takes a mirror’s id as before, and tells the script nothing about a peer’s avatar', () => {
    gates = [new Promise<void>(() => {})];
    expect(api.createMirror({ type: 'character', id: 'peer', tag: 'theirs', url: MODEL_URL, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } })).toBe(true);
    expect(api.createEntity({ kind: 'container', id: 'peer', tag: 'mine' })).toBe('peer');
    expect(api.getTag('peer')).toBe('mine');
    expect(api.isMirror('peer')).toBe(false);
    expect(superseded()).toEqual([]);
  });
});

describe('what the script is told', () => {
  let baseModule: QuickJSWASMModule;
  beforeAll(async () => {
    baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
  });

  it('Create under an id in use answers the new entity, and the CreateAsync that lost its id rejects with the id', () => {
    gates = [new Promise<void>(() => {})];
    const sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), { entityApi: api });
    try {
      sandbox.runScript(
        `var rejected = null, resolved = false;
         MeshEntity.CreateAsync(null, null, ['${MODEL_URL}'], Vector3.zero, Quaternion.identity, 'dup')
           .then(function () { resolved = true; }, function (e) { rejected = String(e && e.message); });
         var second = MeshEntity.CreateCube(null, null, Vector3.zero, Quaternion.identity, 'dup');
         var third = ContainerEntity.Create(null, Vector3.zero, Quaternion.identity, Vector3.one, false, 't', 'dup');`,
        's.js',
      );
      for (let i = 0; i < 3; i += 1) sandbox.tick(16);
      const value = (code: string): unknown => {
        const r = sandbox.evaluate(code);
        expect(r.ok, `${code}: ${JSON.stringify(r)}`).toBe(true);
        return (r as { value: unknown }).value;
      };
      expect(value('second !== null && third !== null')).toBe(true);
      expect(value('resolved')).toBe(false);
      expect(String(value('rejected'))).toMatch(/'dup'.*replaced/);
      expect(api.getType('dup')).toBe('container');
    } finally {
      sandbox.dispose();
    }
  });

  // The sync form has one callback and no way to say "failed": it is handed the entity's handle whether the
  // model loaded, failed, or lost its id. A handle is an id, so after a replacement it is the new entity's.
  it('the sync Create’s onLoaded is handed a handle when its model failed, and the same when it lost its id', async () => {
    const sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), { entityApi: api });
    const value = (code: string): unknown => {
      const r = sandbox.evaluate(code);
      expect(r.ok, `${code}: ${JSON.stringify(r)}`).toBe(true);
      return (r as { value: unknown }).value;
    };
    try {
      sandbox.runScript(
        `var failed = 'not called';
         MeshEntity.Create(null, null, ['http://viewer.test/missing.glb'], Vector3.zero, Quaternion.identity, 'gone', function (e) { failed = e; });`,
        's.js',
      );
      await until(() => registry.get('gone')?.status === 'errored');
      for (let i = 0; i < 3; i += 1) sandbox.tick(16);
      expect(value('failed !== null && typeof failed === "object" && typeof failed.SetVisibility === "function"')).toBe(true);

      gates = [new Promise<void>(() => {})];
      sandbox.runScript(
        `var lost = 'not called';
         MeshEntity.Create(null, null, ['${MODEL_URL}'], Vector3.zero, Quaternion.identity, 'dup', function (e) { lost = e; });
         var winner = MeshEntity.CreateCube(null, null, Vector3.zero, Quaternion.identity, 'dup');`,
        's.js',
      );
      for (let i = 0; i < 3; i += 1) sandbox.tick(16);
      expect(value('lost !== null && typeof lost === "object" && typeof lost.SetVisibility === "function"')).toBe(true);
      // The handle it was handed names the entity that took the id.
      expect(value('lost.Compare(winner)')).toBe(true);
    } finally {
      sandbox.dispose();
    }
  });
});
