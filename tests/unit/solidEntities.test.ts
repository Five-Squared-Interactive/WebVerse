// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// An entity that is not solid (VEML §4.1 `solid`): drawn, but the visitor
// passes through it and never stands on it, bodies never meet it, and a
// press passes through it unless it has something to press. Real Babylon
// nodes on a NullEngine scene; the registry, builder, controller and script
// host are the client's own.
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Ray } from '@babylonjs/core/Culling/ray.core';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { createEntityRegistry, type EntityRegistry } from '../../src/scene/entityRegistry';
import { buildWorld } from '../../src/scene/buildWorld';
import { parseWorld40Xml } from '../../src/veml/parse40';
import { pickEntity } from '../../src/interaction/portalPicker';
import { createFirstPersonController } from '../../src/controller/firstPersonController';
import { createScriptEntityApi } from '../../src/scene/scriptEntityApi';
import type { FirstPersonController } from '../../src/controller/firstPersonController';
import type { PhysicsRig } from '../../src/scene/physics/physics';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

function makeScene(): Scene {
  return new Scene(new NullEngine());
}

/** A box entity: `size` wide and deep, 1 m tall, its top at `top`, centred on (x, z). */
function box(
  scene: Scene,
  reg: EntityRegistry,
  id: string,
  at: { x: number; z: number; top: number; w?: number; d?: number; h?: number },
  extra: { solid?: boolean; parent?: TransformNode } = {},
) {
  const h = at.h ?? 1;
  const m = CreateBox(id, { width: at.w ?? 4, height: h, depth: at.d ?? 4 }, scene);
  m.position.set(at.x, at.top - h / 2, at.z);
  if (extra.parent) m.parent = extra.parent;
  m.checkCollisions = true;
  m.computeWorldMatrix(true);
  reg.register({ id, tag: id, type: 'cubemesh', rootNode: m, meshes: [m], ...(extra.solid !== undefined ? { solid: extra.solid } : {}) });
  return m;
}

const ids = (meshes: readonly AbstractMesh[]) => meshes.map((m) => m.name).sort();

describe('the registry keeps what is not solid out of the way', () => {
  it('a stated not-solid entity is neither walkable nor collided with; the rest are', () => {
    const scene = makeScene();
    const reg = createEntityRegistry();
    const floor = box(scene, reg, 'floor', { x: 0, z: 0, top: 0 });
    const haze = box(scene, reg, 'haze', { x: 0, z: 0, top: 2 }, { solid: false });
    expect(ids(reg.walkableMeshes())).toEqual(['floor']);
    expect(floor.checkCollisions).toBe(true);
    expect(haze.checkCollisions).toBe(false);
    expect(reg.isSolid('floor')).toBe(true);
    expect(reg.isSolid('haze')).toBe(false);
  });

  it('an entity that states nothing takes the nearest stated value above it', () => {
    const scene = makeScene();
    const reg = createEntityRegistry();
    const lamp = new TransformNode('lamp', scene);
    reg.register({ id: 'lamp', tag: 'lamp', type: 'container', rootNode: lamp, solid: false });
    const cone = box(scene, reg, 'cone', { x: 0, z: 0, top: 3 }, { parent: lamp });
    const post = box(scene, reg, 'post', { x: 0, z: 0, top: 2 }, { parent: lamp, solid: true });
    const base = box(scene, reg, 'base', { x: 0, z: 0, top: 0.5 }, { parent: post });
    expect(ids(reg.walkableMeshes())).toEqual(['base', 'post']);
    expect([cone.checkCollisions, post.checkCollisions, base.checkCollisions]).toEqual([false, true, true]);
    expect(reg.isSolid('cone')).toBe(false);
  });

  it('changing it takes effect on the next read, for the entity and what inherits from it', () => {
    const scene = makeScene();
    const reg = createEntityRegistry();
    const deck = box(scene, reg, 'deck', { x: 0, z: 0, top: 0 });
    const rail = box(scene, reg, 'rail', { x: 0, z: 0, top: 1 }, { parent: deck });
    expect(ids(reg.walkableMeshes())).toEqual(['deck', 'rail']);
    expect(reg.setSolid('deck', false)).toBe(true);
    expect(ids(reg.walkableMeshes())).toEqual([]);
    expect([deck.checkCollisions, rail.checkCollisions]).toEqual([false, false]);
    expect(reg.setSolid('deck', true)).toBe(true);
    expect(ids(reg.walkableMeshes())).toEqual(['deck', 'rail']);
    expect(deck.checkCollisions).toBe(true);
    expect(reg.setSolid('nobody', false)).toBe(false);
  });

  it('a press passes through what is not solid, unless it has something to press', () => {
    const scene = makeScene();
    const reg = createEntityRegistry();
    box(scene, reg, 'door', { x: 0, z: 10, top: 2 });
    box(scene, reg, 'haze', { x: 0, z: 5, top: 2 }, { solid: false });
    const ray = new Ray(new Vector3(0, 1, 0), new Vector3(0, 0, 1), 50);
    expect(pickEntity(ray, reg.pickCandidates(() => false))?.id).toBe('door');
    // The same sheet, when the world responds to pressing it, is what a press meets.
    expect(pickEntity(ray, reg.pickCandidates((id) => id === 'haze'))?.id).toBe('haze');
  });

  it('a link-bearing entity that is not solid can still be pressed', () => {
    const scene = makeScene();
    const reg = createEntityRegistry();
    box(scene, reg, 'wall', { x: 0, z: 10, top: 2 });
    const sign = CreateBox('sign', { size: 1 }, scene);
    sign.position.set(0, 1, 5);
    sign.computeWorldMatrix(true);
    reg.register({
      id: 'sign',
      tag: 'sign',
      type: 'cubemesh',
      rootNode: sign,
      meshes: [sign],
      solid: false,
      link: { href: 'https://example.org/', resolvedHref: 'https://example.org/', label: 'Example' },
    });
    const ray = new Ray(new Vector3(0, 1, 0), new Vector3(0, 0, 1), 50);
    expect(pickEntity(ray, reg.pickCandidates(() => false))?.id).toBe('sign');
    expect(ids(reg.walkableMeshes())).toEqual(['wall']);
  });
});

describe('the document says it, and the builder keeps it', () => {
  it('solid="false" in a world file, inherited by a group, reaches the registry', async () => {
    const parsed = parseWorld40Xml(`<?xml version="1.0" encoding="UTF-8"?>
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata><title>t</title></metadata>
  <environment>
    <primitive tag="floor" shape="cube"/>
    <container tag="lamp" solid="false">
      <primitive tag="cone" shape="cone"/>
      <primitive tag="post" shape="cylinder" solid="true"/>
    </container>
  </environment>
</veml>`, 'https://host/world.veml');
    if (!parsed.ok) throw new Error('fixture parse failed');
    const doc = parsed.document;
    const scene = makeScene();
    const reg = createEntityRegistry();
    await buildWorld(doc, scene, reg, {});
    const solidOf = (tag: string) => reg.isSolid(reg.findByTag(tag)!.id);
    expect(['floor', 'lamp', 'cone', 'post'].map(solidOf)).toEqual([true, false, false, true]);
    expect(reg.findByTag('cone')!.ownedMeshes()[0]!.checkCollisions).toBe(false);
  });
});

function makeInput(): LocomotionInputSource & { forward: number } {
  return {
    forward: 0,
    moveAxes() {
      return { forward: this.forward, strafe: 0 };
    },
    consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }),
    consumeJump: () => false,
    jumpHeld: () => false,
  };
}

describe('the visitor passes through what is not solid', () => {
  it('walks through a wall that is not solid', () => {
    const scene = makeScene();
    const reg = createEntityRegistry();
    box(scene, reg, 'floor', { x: 0, z: 0, top: 0, w: 40, d: 40 });
    box(scene, reg, 'curtain', { x: 0, z: 3, top: 3, w: 10, d: 0.2, h: 3 }, { solid: false });
    const input = makeInput();
    const c = createFirstPersonController(scene, new FreeCamera('cam', new Vector3(0, 2, 0), scene), input, new Vector3(0, 0, 0), () =>
      reg.walkableMeshes(),
    );
    for (let i = 0; i < 20; i++) c.tick(1 / 60);
    input.forward = 1;
    for (let i = 0; i < 120; i++) c.tick(1 / 60);
    expect(c.feetPosition().z).toBeGreaterThan(5);
  });

  it('stands on the solid floor below a sheet that is not solid, never on the sheet', () => {
    const scene = makeScene();
    const reg = createEntityRegistry();
    box(scene, reg, 'floor', { x: 0, z: 0, top: 0, w: 40, d: 40 });
    box(scene, reg, 'decal', { x: 0, z: 0, top: 0.3, w: 10, d: 10, h: 0.05 }, { solid: false });
    const c = createFirstPersonController(scene, new FreeCamera('cam', new Vector3(0, 2, 0), scene), makeInput(), new Vector3(0, 0.35, 0), () =>
      reg.walkableMeshes(),
    );
    for (let i = 0; i < 120; i++) c.tick(1 / 60);
    expect(c.feetPosition().y).toBeCloseTo(0, 2);
  });
});

function fakePhysics(): PhysicsRig & { calls: Array<[string, string, string]> } {
  const calls: Array<[string, string, string]> = [];
  return {
    calls,
    setInteraction(id, _node, _meshes, state) {
      calls.push(['setInteraction', id, state]);
    },
    setProperties() {},
    hasBody: () => false,
    prepare: () => {},
    followRemote: () => {},
    isSimulated: () => false,
    launch: () => false,
    resting: () => true,
    remove() {},
    tick() {},
    step() {},
    ready: () => Promise.resolve(),
    report: () => ({ engine: 'none' as const, dynamic: 0, static: 0, animated: 0 }),
    dispose() {},
  };
}

function scriptHost() {
  const scene = makeScene();
  const reg = createEntityRegistry();
  const physics = fakePhysics();
  const api = createScriptEntityApi({
    scene,
    registry: reg,
    camera: { position: new Vector3(), rotation: new Vector3() } as unknown as FreeCamera,
    controller: { feetPosition: () => new Vector3() } as unknown as FirstPersonController,
    worldUrl: 'https://host/world.veml',
    physics,
  });
  return { scene, reg, physics, api };
}

describe('a script reads and changes it', () => {
  it('GetSolid reads the document value; SetSolid changes it at once', () => {
    const t = scriptHost();
    box(t.scene, t.reg, 'deck', { x: 0, z: 0, top: 0 });
    box(t.scene, t.reg, 'haze', { x: 0, z: 0, top: 2 }, { solid: false });
    expect(t.api.entityGetSolid('deck')).toBe(true);
    expect(t.api.entityGetSolid('haze')).toBe(false);
    expect(t.api.entitySetSolid('deck', false)).toBe(true);
    expect(t.api.entityGetSolid('deck')).toBe(false);
    expect(ids(t.reg.walkableMeshes())).toEqual([]);
    expect(t.api.entitySetSolid('nobody', false)).toBe(false);
    expect(t.api.entityGetSolid('nobody')).toBe(null);
  });

  it('a body is refused while not solid, and not solid is refused while a body', () => {
    const t = scriptHost();
    box(t.scene, t.reg, 'crate', { x: 0, z: 0, top: 1 }, { solid: false });
    expect(t.api.entitySetInteractionState('crate', 'physical')).toBe(false);
    expect(t.api.entitySetInteractionState('crate', 'placing')).toBe(false);
    expect(t.physics.calls).toEqual([]);
    expect(t.api.entitySetSolid('crate', true)).toBe(true);
    expect(t.api.entitySetInteractionState('crate', 'physical')).toBe(true);
    expect(t.api.entitySetSolid('crate', false)).toBe(false);
    expect(t.api.entityGetSolid('crate')).toBe(true);
  });

  it('a static body goes when its entity stops being solid, and comes back when it is solid again', () => {
    const t = scriptHost();
    box(t.scene, t.reg, 'wall', { x: 0, z: 0, top: 2 });
    expect(t.api.entitySetInteractionState('wall', 'static')).toBe(true);
    expect(t.physics.calls.at(-1)).toEqual(['setInteraction', 'wall', 'static']);
    expect(t.api.entitySetSolid('wall', false)).toBe(true);
    expect(t.physics.calls.at(-1)).toEqual(['setInteraction', 'wall', 'hidden']);
    expect(t.api.entitySetSolid('wall', true)).toBe(true);
    expect(t.physics.calls.at(-1)).toEqual(['setInteraction', 'wall', 'static']);
    expect(t.api.entityGetInteractionState('wall')).toBe('static');
  });
});
