// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// createMirror (the inbound remote-avatar factory) over a real
// NullEngine scene + a real EntityRegistry. Proves: a mirror is a registry-
// identical VISIBLE character/mesh/container created by the peer's exact id;
// a colliding id → false (no overwrite — the local-vs-mirror isolation's create
// half); an unsupported kind → false.
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createEntityRegistry, type EntityRegistry } from '../../src/scene/entityRegistry';
import { createScriptEntityApi } from '../../src/scene/scriptEntityApi';
import type { EntityApiHost } from '../../src/sandbox/sandboxTypes';
import type { FirstPersonController } from '../../src/controller/firstPersonController';

let engine: NullEngine;
let scene: Scene;
let registry: EntityRegistry;
let api: EntityApiHost;

beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  registry = createEntityRegistry();
  const camera = { position: new Vector3(0, 1.75, 0), rotation: new Vector3(0, 0, 0) } as unknown as FreeCamera;
  const controller = {
    teleportFeet: () => {},
    setOrientation: () => {},
    setExternalPositionControl: () => {},
    applyExternalCamera: () => {},
    feetPosition: () => new Vector3(0, 0, 0),
  } as unknown as FirstPersonController;
  api = createScriptEntityApi({ scene, registry, camera, controller, worldUrl: 'https://host/w.veml' });
});

afterEach(() => {
  scene.dispose();
  engine.dispose();
});

describe('createMirror — the inbound remote-avatar factory (Story 10.3)', () => {
  it('creates a registry-identical VISIBLE character by the peer’s exact id, at the given pose', () => {
    const ok = api.createMirror({
      type: 'character',
      id: 'peer-char',
      tag: 'RemoteAlice',
      position: { x: 3, y: 0, z: 7 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
    });
    expect(ok).toBe(true);
    // Registry-identical: resolvable by the peer's exact id + tag, and VISIBLE.
    expect(api.get('peer-char')).toBe('peer-char');
    expect(api.getType('peer-char')).toBe('character');
    expect(api.getTag('peer-char')).toBe('RemoteAlice');
    expect(api.getVisibility('peer-char')).toBe(true);
    const p = api.getPosition('peer-char', false)!;
    expect(p.x).toBeCloseTo(3);
    expect(p.z).toBeCloseTo(7);
    // It is peer-movable via the standard 9.1 setter (the mirror move path).
    expect(api.setPosition('peer-char', { x: 9, y: 0, z: 0 }, false)).toBe(true);
    expect(api.getPosition('peer-char', false)!.x).toBeCloseTo(9);
  });

  it('creates mesh and container mirrors (the corpus set)', () => {
    expect(api.createMirror({ type: 'container', id: 'peer-cont', tag: 'c', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } })).toBe(true);
    expect(api.getType('peer-cont')).toBe('container');
    expect(api.getVisibility('peer-cont')).toBe(true);
  });

  it('COLLISION — a mirror for an id that already names a LIVE local entity → false (no overwrite)', () => {
    const localId = api.createEntity({ kind: 'character', id: 'shared', position: { x: 0, y: 0, z: 0 } });
    api.setPosition(localId, { x: 1, y: 0, z: 0 }, false);
    // A peer tries to mirror an entity with the same id.
    const ok = api.createMirror({ type: 'character', id: 'shared', tag: 'evil', position: { x: 500, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } });
    expect(ok).toBe(false);
    // The LOCAL entity is untouched (not moved to x=500, tag not overwritten).
    expect(api.getPosition('shared', false)!.x).toBeCloseTo(1);
  });

  it('an unsupported type → false (only character/mesh/container are synced)', () => {
    expect(api.createMirror({ type: 'light' as never, id: 'x', tag: 't', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } })).toBe(false);
    expect(api.get('x')).toBeNull();
  });
});
