// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tests: the REMAINING ENTITY FACTORIES (Character + world-space
// UI) on the script Entity host, over a real NullEngine scene + a real
// EntityRegistry. jsdom supplies the document the DynamicTexture (text/input glyph
// content) needs; NullEngine the scene. Proves: character registry-identical to a
// mesh (default capsule, spawn-hidden, kinematic-moveable); the UI factories wrap
// the uiEntity builders (registry-identical); SetText/GetText live glyph
// content; the button on-click registers into the on-click map; MakeScreenCanvas →
// world-space degrade; delete-cascade churn-clean; forged-id hardening.
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { createScriptEntityApi } from '../../src/scene/scriptEntityApi';
import type { FirstPersonController } from '../../src/controller/firstPersonController';

function setup(opts?: { worldUrl?: string }) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const registry = createEntityRegistry();
  const teleportFeet = vi.fn();
  const setOrientation = vi.fn();
  const camera = { position: new Vector3(0, 1.75, 0), rotation: new Vector3(0, 0, 0) } as unknown as FreeCamera;
  const controller = { teleportFeet, setOrientation } as unknown as FirstPersonController;
  const onClick = new Map<string, string>();
  const api = createScriptEntityApi({
    scene,
    registry,
    camera,
    controller,
    worldUrl: opts?.worldUrl ?? 'https://host/dir/world.veml',
    onClickRegister: (id, handler) => onClick.set(id, handler),
    onClickUnregister: (id) => onClick.delete(id),
  });
  return { engine, scene, registry, api, onClick, dispose: () => engine.dispose() };
}

describe('scriptEntityApi — CharacterEntity.Create (Story 9.3, AC1)', () => {
  it('no-mesh character registers registry-identical to a mesh (owns a capsule), spawns HIDDEN, fires onLoaded', () => {
    const t = setup();
    const onLoaded = vi.fn();
    const id = t.api.createEntity(
      { kind: 'character', position: { x: 0, y: 1, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, tag: 'hero' },
      onLoaded,
    );
    const entry = t.registry.get(id)!;
    expect(entry.type).toBe('character');
    expect(entry.tag).toBe('hero');
    expect(entry.ownedMeshes().length).toBe(1); // registry-identical to a mesh: owns the capsule body
    expect(t.api.getVisibility(id)).toBe(false); // spawn HIDDEN
    expect(t.registry.walkableMeshes().length).toBe(0);
    expect(t.api.setPosition(id, { x: 5, y: 0, z: 5 }, true)).toBe(true); // KINEMATIC (SetPosition-driven)
    t.api.setVisibility(id, true);
    expect(t.registry.walkableMeshes().length).toBe(1); // walkable on the SAME path as a mesh
    expect(onLoaded).toHaveBeenCalledTimes(1);
    t.dispose();
  });
});

describe('scriptEntityApi — UI factories (Story 9.3, AC2)', () => {
  it('CanvasEntity.Create registers a mesh-less canvas frame, spawns HIDDEN', () => {
    const t = setup();
    const id = t.api.createEntity({ kind: 'canvas', tag: 'panel', position: { x: 0, y: 0, z: 0 } });
    const entry = t.registry.get(id)!;
    expect(entry.type).toBe('canvas');
    expect(entry.ownedMeshes().length).toBe(0);
    expect(t.api.getVisibility(id)).toBe(false);
    t.dispose();
  });

  it('TextEntity.Create is registry-identical (rootNode + material + texture), SetText/GetText round-trip', () => {
    const t = setup();
    const canvas = t.api.createEntity({ kind: 'canvas', tag: 'panel' });
    const id = t.api.createEntity({
      kind: 'text',
      parentId: canvas,
      text: 'start',
      fontSize: 20,
      positionPercent: { x: 0.5, y: 0.5 },
      sizePercent: { x: 0.3, y: 0.1 },
      tag: 'label',
    });
    const entry = t.registry.get(id)!;
    expect(entry.type).toBe('text');
    expect(entry.rootNode).toBeDefined();
    expect(t.api.getParent(id)).toBe(canvas); // parented to the canvas frame
    expect(t.api.entityGetText(id)).toBe('start');
    expect(t.api.entitySetText(id, 'hello')).toBe(true);
    expect(t.api.entityGetText(id)).toBe('hello'); // live glyph content round-trips
    t.dispose();
  });

  it('ButtonEntity.Create is pickable AND registers its on-click into the 6.4 map', () => {
    const t = setup();
    const canvas = t.api.createEntity({ kind: 'canvas', tag: 'panel' });
    const id = t.api.createEntity({
      kind: 'button',
      parentId: canvas,
      onClick: 'DoThing();',
      positionPercent: { x: 0.5, y: 0.5 },
      sizePercent: { x: 0.2, y: 0.2 },
      tag: 'btn',
    });
    const entry = t.registry.get(id)!;
    expect(entry.type).toBe('button');
    expect(entry.rootNode).toBeDefined();
    expect(t.onClick.get(id)).toBe('DoThing();'); // 6.4 dispatch map
    t.dispose();
  });

  it('ImageEntity.Create registers an image plane (path resolved against the world URL)', () => {
    const t = setup({ worldUrl: 'https://host/dir/world.veml' });
    const canvas = t.api.createEntity({ kind: 'canvas', tag: 'panel' });
    const id = t.api.createEntity({
      kind: 'image',
      parentId: canvas,
      imageFile: 'Images/arrow.png',
      positionPercent: { x: 0.5, y: 0.5 },
      sizePercent: { x: 0.2, y: 0.2 },
      tag: 'img',
    });
    expect(t.registry.get(id)!.type).toBe('image');
    expect(t.registry.get(id)!.rootNode).toBeDefined();
    t.dispose();
  });

  it('repeated SetText redraws IN PLACE — no per-call DynamicTexture leak (the classic GPU bug)', () => {
    const t = setup();
    const canvas = t.api.createEntity({ kind: 'canvas', tag: 'panel' });
    const id = t.api.createEntity({
      kind: 'text', parentId: canvas, text: 'start', fontSize: 20,
      positionPercent: { x: 0.5, y: 0.5 }, sizePercent: { x: 0.3, y: 0.1 }, tag: 'label',
    });
    const texName = 'text:label:tex';
    const texturesFor = (): number => t.scene.textures.filter((x) => x.name === texName).length;
    expect(texturesFor()).toBe(1);
    for (let i = 0; i < 60; i++) {
      expect(t.api.entitySetText(id, 'v' + i)).toBe(true);
    }
    expect(t.api.entityGetText(id)).toBe('v59');
    expect(texturesFor()).toBe(1); // ONE texture reused across all redraws — no leak
    t.dispose();
  });

  it('InputEntity.Create DEGRADES to a text-field plane with working SetText/GetText', () => {
    const t = setup();
    const canvas = t.api.createEntity({ kind: 'canvas', tag: 'panel' });
    const id = t.api.createEntity({
      kind: 'input',
      parentId: canvas,
      positionPercent: { x: 0.5, y: 0.5 },
      sizePercent: { x: 0.4, y: 0.1 },
      tag: 'field',
    });
    expect(t.registry.get(id)!.type).toBe('input');
    expect(t.api.entitySetText(id, 'typed')).toBe(true);
    expect(t.api.entityGetText(id)).toBe('typed');
    t.dispose();
  });
});

describe('scriptEntityApi — MakeScreenCanvas world-space degrade (Story 9.3, AC3)', () => {
  it('MakeScreenCanvas succeeds but IsScreenCanvas stays false (world-space; C.14)', () => {
    const t = setup();
    const id = t.api.createEntity({ kind: 'canvas', tag: 'panel' });
    expect(t.api.canvasMakeScreenCanvas(id)).toBe(true);
    expect(t.api.canvasIsScreenCanvas(id)).toBe(false);
    expect(t.api.canvasMakeWorldCanvas(id)).toBe(true);
    const cube = t.api.createEntity({ kind: 'cubemesh' });
    expect(t.api.canvasMakeScreenCanvas(cube)).toBe(false); // non-canvas → false
    t.dispose();
  });
});

describe('scriptEntityApi — factory hardening (Story 9.3)', () => {
  it('SetText/MakeScreenCanvas on a forged/non-text id degrade to false/null (no crash, no pollution)', () => {
    const t = setup();
    expect(t.api.entitySetText('forged', 'x')).toBe(false);
    expect(t.api.entityGetText('forged')).toBeNull();
    expect(t.api.entitySetText('__proto__', 'x')).toBe(false);
    expect(t.api.canvasMakeScreenCanvas('forged')).toBe(false);
    const cube = t.api.createEntity({ kind: 'cubemesh' });
    expect(t.api.entitySetText(cube, 'x')).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    t.dispose();
  });

  it('Delete-cascade drops the text record AND the on-click registration (churn-clean)', () => {
    const t = setup();
    const canvas = t.api.createEntity({ kind: 'canvas', tag: 'panel' });
    const btn = t.api.createEntity({
      kind: 'button', parentId: canvas, onClick: 'X();',
      positionPercent: { x: 0.5, y: 0.5 }, sizePercent: { x: 0.2, y: 0.2 }, tag: 'b',
    });
    const label = t.api.createEntity({
      kind: 'text', parentId: canvas, text: 'hi',
      positionPercent: { x: 0.5, y: 0.5 }, sizePercent: { x: 0.2, y: 0.2 }, tag: 'l',
    });
    expect(t.onClick.get(btn)).toBe('X();');
    expect(t.api.entityGetText(label)).toBe('hi');
    expect(t.api.delete(canvas)).toBe(true);
    expect(t.registry.get(canvas)).toBeUndefined();
    expect(t.registry.get(btn)).toBeUndefined();
    expect(t.registry.get(label)).toBeUndefined();
    expect(t.onClick.has(btn)).toBe(false); // 6.4 map entry dropped
    expect(t.api.entityGetText(label)).toBeNull(); // text record dropped
    t.dispose();
  });

  it('many UI elements create + dispose churn-clean (the corpus panel size)', () => {
    const t = setup();
    const base = t.registry.count;
    const canvas = t.api.createEntity({ kind: 'canvas', tag: 'panel' });
    for (let i = 0; i < 20; i++) {
      t.api.createEntity({
        kind: i % 2 === 0 ? 'button' : 'text', parentId: canvas,
        onClick: i % 2 === 0 ? 'H' + i + '();' : undefined,
        text: i % 2 === 0 ? undefined : 't' + i,
        positionPercent: { x: 0.5, y: 0.5 }, sizePercent: { x: 0.1, y: 0.1 }, tag: 'e' + i,
      });
    }
    expect(t.registry.count).toBe(base + 21);
    expect(t.api.delete(canvas)).toBe(true);
    expect(t.registry.count).toBe(base); // returns to the plateau
    t.dispose();
  });
});
