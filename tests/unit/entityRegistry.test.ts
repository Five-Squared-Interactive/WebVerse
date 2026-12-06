// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests for the EntityRegistry.
// NullEngine scenes: real Babylon nodes so disposal is asserted for real.
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { createEntityRegistry } from '../../src/scene/entityRegistry';

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

describe('EntityRegistry (Story 2.3)', () => {
  it('generates a UUID when the document omits an id (Unity Guid.NewGuid parity)', () => {
    const reg = createEntityRegistry();
    const e = reg.register({ tag: 't', type: 'container' });
    expect(e.id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(reg.get(e.id)).toBe(e);
  });

  it('uses the document id verbatim when present', () => {
    const reg = createEntityRegistry();
    const e = reg.register({ id: 'fixed-id', tag: 't', type: 'container' });
    expect(e.id).toBe('fixed-id');
  });

  it('findByTag returns the FIRST registered entity with the tag (EntityManager.cs:1424)', () => {
    const reg = createEntityRegistry();
    const first = reg.register({ id: 'a', tag: 'dup', type: 'cubemesh' });
    reg.register({ id: 'b', tag: 'dup', type: 'spheremesh' });
    expect(reg.findByTag('dup')).toBe(first);
    expect(reg.findByTag('missing')).toBeUndefined();
  });

  it('duplicate id warns, disposes the displaced entry, and overwrites (EntityManager.cs:394-397)', () => {
    const w = makeScene();
    const reg = createEntityRegistry();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const mesh1 = CreateBox('m1', { size: 1 }, w.scene);
    reg.register({ id: 'same', tag: 't1', type: 'cubemesh', rootNode: mesh1, meshes: [mesh1] });
    const mesh2 = CreateBox('m2', { size: 1 }, w.scene);
    reg.register({ id: 'same', tag: 't2', type: 'cubemesh', rootNode: mesh2, meshes: [mesh2] });
    expect(reg.count).toBe(1);
    expect(reg.get('same')!.tag).toBe('t2');
    expect(mesh1.isDisposed()).toBe(true); // displaced entry released
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    w.dispose();
  });

  it('dispose() releases meshes, materials, textures, observers deterministically (AC2)', () => {
    const w = makeScene();
    const reg = createEntityRegistry();
    const mesh = CreateBox('m', { size: 1 }, w.scene);
    const material = new StandardMaterial('mat', w.scene);
    const disposeOrder: string[] = [];
    const matDispose = vi.spyOn(material, 'dispose');
    const observerRemoved = vi.fn(() => disposeOrder.push('observer'));

    const e = reg.register({
      tag: 't',
      type: 'cubemesh',
      rootNode: mesh,
      meshes: [mesh],
      materials: [material],
      disposers: [observerRemoved],
    });
    e.dispose();

    expect(observerRemoved).toHaveBeenCalledOnce();
    expect(matDispose).toHaveBeenCalled();
    expect(mesh.isDisposed()).toBe(true);
    expect(reg.count).toBe(0);
    expect(e.isDisposed()).toBe(true);
    expect(e.ownedMeshes()).toEqual([]);
    w.dispose();
  });

  it('dispose() is idempotent — a second call is a no-op (AC2)', () => {
    const w = makeScene();
    const reg = createEntityRegistry();
    const mesh = CreateBox('m', { size: 1 }, w.scene);
    const material = new StandardMaterial('mat', w.scene);
    const matDispose = vi.spyOn(material, 'dispose');
    const e = reg.register({ tag: 't', type: 'cubemesh', rootNode: mesh, meshes: [mesh], materials: [material] });
    e.dispose();
    e.dispose();
    expect(matDispose).toHaveBeenCalledTimes(1);
    w.dispose();
  });

  it('registerErrored keeps the entity with status/assetUrl and no meshes (AC3)', () => {
    const reg = createEntityRegistry();
    const e = reg.registerErrored({
      tag: 'broken',
      type: 'mesh',
      assetUrl: 'https://x/missing.glb',
      message: 'HTTP 404 Not Found',
    });
    expect(e.status).toBe('errored');
    expect(e.assetUrl).toBe('https://x/missing.glb');
    expect(e.errorMessage).toContain('404');
    expect(reg.count).toBe(1);
    expect(reg.walkableMeshes()).toEqual([]); // errored entities never walkable
  });

  it('disposeAll returns count to zero and disposes every entity (EntityManager.Unload)', () => {
    const w = makeScene();
    const reg = createEntityRegistry();
    const meshes = [];
    for (let i = 0; i < 5; i++) {
      const m = CreateBox(`m${i}`, { size: 1 }, w.scene);
      meshes.push(m);
      reg.register({ tag: `t${i}`, type: 'cubemesh', rootNode: m, meshes: [m] });
    }
    expect(reg.count).toBe(5);
    reg.disposeAll();
    expect(reg.count).toBe(0);
    expect(meshes.every((m) => m.isDisposed())).toBe(true);
    w.dispose();
  });

  it('walkableMeshes returns loaded entities meshes only, and invalidates on change (AC4)', () => {
    const w = makeScene();
    const reg = createEntityRegistry();
    const floor = CreateBox('floor', { size: 1 }, w.scene);
    floor.checkCollisions = true;
    const e = reg.register({ tag: 'floor', type: 'cubemesh', rootNode: floor, meshes: [floor] });
    // a container (no meshes) contributes nothing
    reg.register({ tag: 'grp', type: 'container', rootNode: new TransformNode('grp', w.scene) });
    expect(reg.walkableMeshes()).toEqual([floor]);
    e.dispose();
    expect(reg.walkableMeshes()).toEqual([]); // cache invalidated on dispose
    w.dispose();
  });
});
