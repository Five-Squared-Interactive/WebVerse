// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * While another visitor moves a shared entity, this tab's script cannot move
 * it: every call that would is refused before it touches the node, so the
 * entity never shows a local place and snaps back. Any other entity moves as
 * before.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { createScriptEntityApi } from '../../src/scene/scriptEntityApi';
import type { FirstPersonController } from '../../src/controller/firstPersonController';

function api(moving: Set<string>) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const registry = createEntityRegistry();
  const camera = { position: new Vector3(0, 1.75, 0), rotation: new Vector3(0, 0, 0) } as unknown as FreeCamera;
  const controller = {} as unknown as FirstPersonController;
  const host = createScriptEntityApi({
    scene,
    registry,
    camera,
    controller,
    worldUrl: 'https://host/w.veml',
    mayMove: (id) => !moving.has(id),
  });
  return { host, registry };
}

describe('a shared entity another visitor is moving', () => {
  it('refuses every move this tab’s script makes, leaving the node as it was', () => {
    const moving = new Set<string>();
    const { host, registry } = api(moving);
    const tram = host.createEntity({ kind: 'cubemesh', position: { x: 1, y: 2, z: 3 } })!;
    const other = host.createEntity({ kind: 'cubemesh', position: { x: 0, y: 0, z: 0 } })!;
    const node = registry.get(tram)!.rootNode!;
    moving.add(tram);
    const before = { p: node.position.clone(), s: node.scaling.clone(), r: node.rotationQuaternion?.clone() ?? null, parent: node.parent };

    expect(host.setPosition(tram, { x: 9, y: 9, z: 9 }, false)).toBe(false);
    expect(host.setRotation(tram, { x: 0, y: 0.7071068, z: 0, w: 0.7071068 }, false)).toBe(false);
    expect(host.setEulerRotation(tram, { x: 0, y: 90, z: 0 }, false)).toBe(false);
    expect(host.setScale(tram, { x: 2, y: 2, z: 2 })).toBe(false);
    expect(host.setSize(tram, { x: 5, y: 5, z: 5 })).toBe(false);
    expect(host.setParent(tram, other)).toBe(false);

    expect(node.position.equals(before.p)).toBe(true);
    expect(node.scaling.equals(before.s)).toBe(true);
    expect(node.rotationQuaternion?.clone() ?? null).toEqual(before.r);
    expect(node.parent).toBe(before.parent);

    // Any other entity moves as before, and so does this one once they stop.
    expect(host.setPosition(other, { x: 4, y: 0, z: 0 }, false)).toBe(true);
    moving.delete(tram);
    expect(host.setPosition(tram, { x: 9, y: 9, z: 9 }, false)).toBe(true);
    expect(node.position.x).toBe(9);
  });
});
