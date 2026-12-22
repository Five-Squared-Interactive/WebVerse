// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A light a script limits to chosen entities: `SetLitEntities` and
 * `GetLitEntities`.
 *
 * A light lights everything in its reach until a script names the entities
 * it is for. From then on it lights those entities and the entities under
 * them, and nothing else; `SetLitEntities(null)` takes the limit off. What
 * "lights" means here is asked of the engine: whether the light can affect a
 * mesh.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { newQuickJSWASMModuleFromVariant, TestQuickJSWASMModule, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Light } from '@babylonjs/core/Lights/light';
import type { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createEntityRegistry, type EntityRegistry } from '../../src/scene/entityRegistry';
import { createScriptEntityApi } from '../../src/scene/scriptEntityApi';
import { createLightReach, LIGHT_REACH_LIMITS, type LightReach } from '../../src/scene/lightReach';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { EntityApiHost } from '../../src/sandbox/sandboxTypes';
import type { FirstPersonController } from '../../src/controller/firstPersonController';

let engine: NullEngine;
let scene: Scene;
let registry: EntityRegistry;
let api: EntityApiHost;
let reach: LightReach;
let t = 0;

/** A craft of two meshes with a dish that is an entity of its own on it, an Earth, a Moon, and two lamps a script made. */
let craftHull: Mesh;
let craftPanel: Mesh;
let dish: Mesh;
let earth: Mesh;
let moon: Mesh;

beforeEach(() => {
  t = 0;
  engine = new NullEngine();
  scene = new Scene(engine);
  registry = createEntityRegistry();
  const camera = { position: new Vector3(0, 1.75, 0), rotation: new Vector3(0, 0, 0) } as unknown as FreeCamera;
  api = createScriptEntityApi({ scene, registry, camera, controller: { feetPosition: () => new Vector3() } as unknown as FirstPersonController, worldUrl: 'https://host/w.veml' });
  const craft = new TransformNode('craft', scene);
  craftHull = CreateBox('hull', { size: 1 }, scene);
  craftHull.parent = craft;
  craftPanel = CreateBox('panel', { size: 1 }, scene);
  craftPanel.parent = craftHull;
  registry.register({ id: 'craft', tag: 'craft', type: 'mesh', rootNode: craft, meshes: [craftHull, craftPanel] });
  dish = CreateBox('dish', { size: 1 }, scene);
  dish.parent = craftHull;
  registry.register({ id: 'dish', tag: 'dish', type: 'cubemesh', rootNode: dish, meshes: [dish] });
  earth = CreateBox('earth', { size: 1 }, scene);
  registry.register({ id: 'earth', tag: 'earth', type: 'cubemesh', rootNode: earth, meshes: [earth] });
  moon = CreateBox('moon', { size: 1 }, scene);
  registry.register({ id: 'moon', tag: 'moon', type: 'cubemesh', rootNode: moon, meshes: [moon] });
  for (const id of ['lamp', 'other']) {
    api.createEntity({ kind: 'light', id, tag: id });
    api.setVisibility(id, true);
  }
  reach = createLightReach((id) => api.entityModel!(id), () => t);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});

const light = (tag = 'lamp'): Light => scene.getLightByName(`light:${tag}`)!;
const lit = (mesh: Mesh, tag = 'lamp'): boolean => light(tag).isEnabled() && light(tag).canAffectMesh(mesh);

describe('a light a script made', () => {
  it('lights everything until it is limited, and answers that it has no limit', () => {
    for (const mesh of [craftHull, craftPanel, dish, earth, moon]) expect(lit(mesh), mesh.name).toBe(true);
    expect(reach.get('lamp')).toBeNull();
    reach.refresh();
    for (const mesh of [craftHull, earth]) expect(lit(mesh), mesh.name).toBe(true);
  });

  it('limited to an entity, lights it and the entities under it, and nothing else', () => {
    expect(reach.set('lamp', ['craft'])).toBe(true);
    for (const mesh of [craftHull, craftPanel, dish]) expect(lit(mesh), mesh.name).toBe(true);
    for (const mesh of [earth, moon]) expect(lit(mesh), mesh.name).toBe(false);
    expect(reach.get('lamp')).toEqual(['craft']);
  });

  it('is limited alone: another light still lights everything', () => {
    reach.set('lamp', ['craft']);
    for (const mesh of [craftHull, earth, moon]) expect(lit(mesh, 'other'), mesh.name).toBe(true);
    expect(reach.get('other')).toBeNull();
  });

  it('takes several entities, each once', () => {
    expect(reach.set('lamp', ['moon', 'dish', 'moon'])).toBe(true);
    expect(reach.get('lamp')).toEqual(['moon', 'dish']);
    for (const mesh of [moon, dish]) expect(lit(mesh), mesh.name).toBe(true);
    for (const mesh of [craftHull, craftPanel, earth]) expect(lit(mesh), mesh.name).toBe(false);
  });

  it('lights everything again when the limit is taken off', () => {
    reach.set('lamp', ['craft']);
    expect(reach.set('lamp', null)).toBe(true);
    expect(reach.get('lamp')).toBeNull();
    for (const mesh of [craftHull, dish, earth, moon]) expect(lit(mesh), mesh.name).toBe(true);
    t += 1000;
    reach.refresh();
    expect(lit(earth)).toBe(true);
  });

  it('limited to no entity, or to entities with nothing to draw yet, lights nothing at all', () => {
    expect(reach.set('lamp', [])).toBe(true);
    expect(reach.get('lamp')).toEqual([]);
    for (const mesh of [craftHull, earth, moon]) expect(lit(mesh), mesh.name).toBe(false);
    // An entity whose model is still on its way: the lamp waits for it, and does not light the rest meanwhile.
    expect(reach.set('lamp', ['late'])).toBe(true);
    for (const mesh of [craftHull, earth, moon]) expect(lit(mesh), mesh.name).toBe(false);
    const late = CreateBox('late', { size: 1 }, scene);
    registry.register({ id: 'late', tag: 'late', type: 'mesh', rootNode: late, meshes: [late] });
    t += 300;
    reach.refresh();
    expect(lit(late)).toBe(true);
    expect(lit(earth)).toBe(false);
  });

  it('follows what joins and leaves a listed entity, looked over no more than four times a second', () => {
    reach.set('lamp', ['craft']);
    const antenna = CreateBox('antenna', { size: 1 }, scene);
    antenna.parent = craftHull;
    t += 100;
    reach.refresh();
    expect(lit(antenna)).toBe(false);
    t += 200;
    reach.refresh();
    expect(lit(antenna)).toBe(true);
    // The dish is taken off the craft: it is no longer lit.
    dish.parent = null;
    t += 300;
    reach.refresh();
    expect(lit(dish)).toBe(false);
    expect(lit(craftHull)).toBe(true);
  });

  it('keeps its limit when a script changes its kind', () => {
    reach.set('lamp', ['craft']);
    const before = light();
    expect(api.lightSetType('lamp', 'point')).toBe(true);
    expect(light()).not.toBe(before);
    t += 300;
    reach.refresh();
    expect(lit(craftHull)).toBe(true);
    expect(lit(earth)).toBe(false);
  });

  it('stays hidden while its entity is hidden, limited or not', () => {
    reach.set('lamp', ['craft']);
    api.setVisibility('lamp', false);
    t += 300;
    reach.refresh();
    expect(light().isEnabled()).toBe(false);
    reach.set('lamp', null);
    expect(light().isEnabled()).toBe(false);
    api.setVisibility('lamp', true);
    expect(lit(earth)).toBe(true);
  });

  it('forgets a light that was deleted', () => {
    reach.set('lamp', ['craft']);
    api.delete('lamp');
    t += 300;
    reach.refresh();
    expect(reach.get('lamp')).toBeNull();
  });

  it('answers false, and changes nothing, for an entity that is not a light a script made, or a list it cannot read', () => {
    expect(reach.set('earth', ['craft'])).toBe(false);
    expect(reach.set('nobody', ['craft'])).toBe(false);
    for (const bad of ['craft', 7, {}, [7], ['craft', null], [''], Array.from({ length: LIGHT_REACH_LIMITS.entities + 1 }, (_, i) => `e${i}`)]) {
      expect(reach.set('lamp', bad), JSON.stringify(bad)?.slice(0, 40)).toBe(false);
    }
    expect(reach.get('lamp')).toBeNull();
    expect(reach.get('earth')).toBeNull();
    for (const mesh of [craftHull, earth, moon]) expect(lit(mesh), mesh.name).toBe(true);
    expect(reach.set('lamp', Array.from({ length: LIGHT_REACH_LIMITS.entities }, (_, i) => `e${i}`))).toBe(true);
  });
});

describe('from a script', () => {
  let baseModule: QuickJSWASMModule;
  beforeAll(async () => {
    baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
  });

  it('SetLitEntities takes entities, GetLitEntities answers them, and null takes the limit off', () => {
    const sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), { entityApi: api });
    const value = (code: string): unknown => {
      const r = sandbox.evaluate(code);
      expect(r.ok, `${code}: ${JSON.stringify(r)}`).toBe(true);
      return (r as { value: unknown }).value;
    };
    try {
      sandbox.runScript('var lamp = Entity.Get("lamp"), craft = Entity.Get("craft"), earth = Entity.Get("earth");', 's.js');
      expect(value('lamp.GetLitEntities() === null')).toBe(true);
      expect(value('lamp.SetLitEntities([craft])')).toBe(true);
      expect(lit(craftHull)).toBe(true);
      expect(lit(earth)).toBe(false);
      expect(value('var l = lamp.GetLitEntities(); [l.length, l[0].Compare(craft)]')).toEqual([1, true]);
      expect(value('lamp.SetLitEntities(craft)')).toBe(false);
      expect(value('lamp.SetLitEntities(["craft"])')).toBe(false);
      expect(value('earth.SetLitEntities([craft])')).toBe(false);
      expect(lit(earth)).toBe(false);
      // A new part of the craft is picked up as the frames go by.
      const antenna = CreateBox('antenna', { size: 1 }, scene);
      antenna.parent = craftHull;
      expect(lit(antenna)).toBe(false);
      for (let i = 0; i < 30; i += 1) sandbox.tick(16);
      expect(lit(antenna)).toBe(true);
      expect(value('lamp.SetLitEntities(null)')).toBe(true);
      expect(lit(earth)).toBe(true);
      expect(value('lamp.GetLitEntities() === null')).toBe(true);
    } finally {
      sandbox.dispose();
    }
  });
});
