// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * How much of the sun's light reaches an entity (script interface §2.2,
 * `SetSunlight`): the script host keeps each entity's share, and the
 * code-split dimmer takes the entity's meshes off the sun and lights them
 * by a copy of it at that share. Nothing else about the entity's light
 * changes, and a world that sets no share loads nothing and changes nothing.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Light } from '@babylonjs/core/Lights/light';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { createScriptEntityApi } from '../../src/scene/scriptEntityApi';
import type { FirstPersonController } from '../../src/controller/firstPersonController';

function world(o: { sun?: boolean } = {}) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('c', new Vector3(0, 2, -10), scene);
  const sun = o.sun === false ? null : new DirectionalLight('sun', new Vector3(-0.5, -1, -0.6), scene);
  if (sun) {
    sun.intensity = 0.8;
    sun.diffuse = new Color3(1, 0.9, 0.8);
  }
  const fill = new HemisphericLight('fill', new Vector3(0, 1, 0), scene);
  const lamp = new PointLight('lamp', new Vector3(0, 3, 0), scene);
  const reg = createEntityRegistry();
  const box = (id: string, parent?: AbstractMesh) => {
    const m = CreateBox(id, { size: 1 }, scene);
    if (parent) m.parent = parent;
    reg.register({ id, tag: id, type: 'cubemesh', rootNode: m, meshes: [m] });
    return m;
  };
  let loads = 0;
  let loading: Promise<unknown> = Promise.resolve();
  const api = createScriptEntityApi({
    scene,
    registry: reg,
    camera,
    controller: { feetPosition: () => new Vector3() } as unknown as FirstPersonController,
    worldUrl: 'https://host/world.veml',
    sunlightLoader: () => {
      loads++;
      const chunk = import('../../src/scene/sunlightChunk');
      loading = chunk;
      return chunk;
    },
  });
  /** A frame, once the dimmer has loaded. */
  const frame = async () => {
    await loading;
    await new Promise((r) => setTimeout(r, 0));
    scene.render();
  };
  /** The lights that reach a mesh, by name. */
  const lightsOn = (m: AbstractMesh): string[] => scene.lights.filter((l) => l.isEnabled() && l.canAffectMesh(m)).map((l) => l.name).sort();
  /** The directional lights that reach a mesh, other than the sun itself. */
  const copiesOn = (m: AbstractMesh): DirectionalLight[] =>
    scene.lights.filter((l): l is DirectionalLight => l !== sun && l.getClassName() === 'DirectionalLight' && l.isEnabled() && l.canAffectMesh(m));
  return { engine, scene, sun, fill, lamp, reg, box, api, frame, lightsOn, copiesOn, loads: () => loads };
}

const others = (lights: string[]) => lights.filter((n) => n === 'fill' || n === 'lamp');

describe('the share of the sun’s light an entity is given', () => {
  it('is 1 for every entity until a script says otherwise, and null for no entity', () => {
    const w = world();
    w.box('craft');
    expect(w.api.entityGetSunlight!('craft')).toBe(1);
    expect(w.api.entityGetSunlight!('nobody')).toBeNull();
    expect(w.api.entitySetSunlight!('nobody', 0.5)).toBe(false);
    w.engine.dispose();
  });

  it('is kept as set, held to 0 to 1, and refused when it is not a finite number', () => {
    const w = world();
    w.box('craft');
    expect(w.api.entitySetSunlight!('craft', 0.25)).toBe(true);
    expect(w.api.entityGetSunlight!('craft')).toBe(0.25);
    expect(w.api.entitySetSunlight!('craft', 4)).toBe(true);
    expect(w.api.entityGetSunlight!('craft')).toBe(1);
    expect(w.api.entitySetSunlight!('craft', -1)).toBe(true);
    expect(w.api.entityGetSunlight!('craft')).toBe(0);
    for (const bad of [Number.NaN, Infinity, '0.5', null, undefined]) expect(w.api.entitySetSunlight!('craft', bad as never)).toBe(false);
    expect(w.api.entityGetSunlight!('craft')).toBe(0);
    w.engine.dispose();
  });
});

describe('a world that sets no share', () => {
  it('loads nothing, adds no light and leaves the sun reaching everything', async () => {
    const w = world();
    const craft = w.box('craft');
    const lightsBefore = w.scene.lights.length;
    // Reading a share, and setting the share every entity already has, are not dimming.
    w.api.entityGetSunlight!('craft');
    expect(w.api.entitySetSunlight!('craft', 1)).toBe(true);
    await w.frame();
    await w.frame();
    expect(w.loads()).toBe(0);
    expect(w.scene.lights.length).toBe(lightsBefore);
    expect(w.sun!.excludedMeshes).toHaveLength(0);
    expect(w.lightsOn(craft)).toEqual(['fill', 'lamp', 'sun']);
    w.engine.dispose();
  });
});

describe('an entity in part of the sun’s light', () => {
  it('is lit by a copy of the sun at its share, and by the sun itself no longer; the rest of the world is untouched', async () => {
    const w = world();
    const craft = w.box('craft');
    const station = w.box('station');
    w.api.entitySetSunlight!('craft', 0.25);
    await w.frame();
    expect(w.loads()).toBe(1);
    expect(w.sun!.canAffectMesh(craft)).toBe(false);
    const copies = w.copiesOn(craft);
    expect(copies).toHaveLength(1);
    expect(copies[0]!.intensity).toBeCloseTo(0.8 * 0.25, 12);
    expect(copies[0]!.direction.asArray()).toEqual(w.sun!.direction.asArray());
    expect(copies[0]!.diffuse.asArray()).toEqual([1, 0.9, 0.8]);
    // Its other lights are as they were.
    expect(others(w.lightsOn(craft))).toEqual(['fill', 'lamp']);
    // What was given no share is lit exactly as before.
    expect(w.lightsOn(station)).toEqual(['fill', 'lamp', 'sun']);
    w.engine.dispose();
  });

  it('follows the sun as it turns, dims and changes colour', async () => {
    const w = world();
    const craft = w.box('craft');
    w.api.entitySetSunlight!('craft', 0.5);
    await w.frame();
    w.sun!.direction = new Vector3(0, -1, 0);
    w.sun!.intensity = 0.3;
    w.sun!.diffuse = new Color3(1, 0.4, 0.2);
    w.sun!.specular = new Color3(0.5, 0.5, 0.5);
    await w.frame();
    const copy = w.copiesOn(craft)[0]!;
    expect(copy.direction.asArray()).toEqual([0, -1, 0]);
    expect(copy.intensity).toBeCloseTo(0.15, 12);
    expect(copy.diffuse.asArray()).toEqual([1, 0.4, 0.2]);
    expect(copy.specular.asArray()).toEqual([0.5, 0.5, 0.5]);
    w.engine.dispose();
  });

  it('shines the way the sun does when the sun rides a turned entity, as a script’s light does, and turns with it', async () => {
    const w = world();
    const carrier = new TransformNode('carrier', w.scene);
    carrier.rotationQuaternion = Quaternion.RotationAxis(new Vector3(1, 0, 0), Math.PI / 3);
    w.sun!.parent = carrier;
    w.sun!.direction = new Vector3(0, 0, 1);
    const craft = w.box('craft');
    w.api.entitySetSunlight!('craft', 0.2);
    await w.frame();
    const copy = w.copiesOn(craft)[0]!;
    // The way each light shines in the world, as the engine draws it: through its parent, where it has one.
    const travel = (l: DirectionalLight): number[] => (l.computeTransformedInformation() ? l.transformedDirection : l.direction).asArray();
    const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6));
    expect(travel(w.sun!)[1]).toBeLessThan(-0.5);
    close(travel(copy), travel(w.sun!));
    expect(copy.intensity).toBeCloseTo(0.8 * 0.2, 12);
    expect(copy.includedOnlyMeshes).toContain(craft);
    expect(w.sun!.excludedMeshes).toContain(craft);
    carrier.rotationQuaternion = Quaternion.RotationAxis(new Vector3(0, 0, 1), Math.PI / 2);
    await w.frame();
    close(travel(copy), travel(w.sun!));
    w.engine.dispose();
  });

  it('changes share without a new light, frame after frame', async () => {
    const w = world();
    const craft = w.box('craft');
    w.api.entitySetSunlight!('craft', 0.9);
    await w.frame();
    const copy = w.copiesOn(craft)[0]!;
    const count = w.scene.lights.length;
    for (const share of [0.7, 0.5, 0.3, 0.1]) {
      w.api.entitySetSunlight!('craft', share);
      await w.frame();
      expect(w.copiesOn(craft)).toEqual([copy]);
      expect(copy.intensity).toBeCloseTo(0.8 * share, 12);
    }
    expect(w.scene.lights.length).toBe(count);
    w.engine.dispose();
  });

  it('is dark to the sun at 0, with no copy of it, and keeps its other lights', async () => {
    const w = world();
    const craft = w.box('craft');
    const count = w.scene.lights.length;
    w.api.entitySetSunlight!('craft', 0);
    await w.frame();
    expect(w.lightsOn(craft)).toEqual(['fill', 'lamp']);
    expect(w.scene.lights.length).toBe(count);
    w.engine.dispose();
  });

  it('is in the sun’s own light again at 1, the copy gone', async () => {
    const w = world();
    const craft = w.box('craft');
    const count = w.scene.lights.length;
    w.api.entitySetSunlight!('craft', 0.25);
    await w.frame();
    w.api.entitySetSunlight!('craft', 1);
    await w.frame();
    expect(w.lightsOn(craft)).toEqual(['fill', 'lamp', 'sun']);
    expect(w.scene.lights.length).toBe(count);
    expect(w.sun!.excludedMeshes).toHaveLength(0);
    w.engine.dispose();
  });
});

describe('the entities under one given a share', () => {
  it('have its share, except one given a share of its own, and those under that one with it', async () => {
    const w = world();
    const craft = w.box('craft');
    const panel = w.box('panel', craft);
    const lamp = w.box('beacon', craft);
    const lens = w.box('lens', lamp);
    w.api.entitySetSunlight!('craft', 0.25);
    w.api.entitySetSunlight!('beacon', 1);
    await w.frame();
    expect(w.copiesOn(panel)).toEqual(w.copiesOn(craft));
    expect(w.copiesOn(panel)[0]!.intensity).toBeCloseTo(0.2, 12);
    // Given all of the sun's light itself, under an entity given a quarter.
    expect(w.lightsOn(lamp)).toEqual(['fill', 'lamp', 'sun']);
    expect(w.lightsOn(lens)).toEqual(['fill', 'lamp', 'sun']);
    expect(w.api.entityGetSunlight!('panel')).toBe(1);
    w.engine.dispose();
  });

  it('takes in a mesh that arrives under the entity later, as a model does', async () => {
    const w = world();
    const craft = w.box('craft');
    w.api.entitySetSunlight!('craft', 0.5);
    await w.frame();
    const late = CreateBox('late', { size: 1 }, w.scene);
    late.parent = craft;
    for (let i = 0; i < 40; i++) w.scene.render();
    expect(w.sun!.canAffectMesh(late)).toBe(false);
    expect(w.copiesOn(late)).toEqual(w.copiesOn(craft));
    w.engine.dispose();
  });
});

describe('the dimmer’s housekeeping', () => {
  it('lets go of an entity that is deleted: its copy of the sun goes with it', async () => {
    const w = world();
    w.box('craft');
    const count = w.scene.lights.length;
    w.api.entitySetSunlight!('craft', 0.25);
    await w.frame();
    expect(w.scene.lights.length).toBe(count + 1);
    expect(w.api.delete('craft')).toBe(true);
    await w.frame();
    expect(w.scene.lights.length).toBe(count);
    expect(w.sun!.excludedMeshes).toHaveLength(0);
    w.engine.dispose();
  });

  it('never takes one of its own copies for the sun', async () => {
    const w = world();
    const a = w.box('a');
    const b = w.box('b');
    w.api.entitySetSunlight!('a', 0.5);
    w.api.entitySetSunlight!('b', 0.25);
    for (let i = 0; i < 5; i++) await w.frame();
    expect(w.copiesOn(a)[0]!.intensity).toBeCloseTo(0.4, 12);
    expect(w.copiesOn(b)[0]!.intensity).toBeCloseTo(0.2, 12);
    const first = w.scene.lights.find((l: Light) => l.getClassName() === 'DirectionalLight');
    expect(first).toBe(w.sun);
    w.engine.dispose();
  });

  it('keeps the share and dims nothing in a world with no sun, and dims once one arrives', async () => {
    const w = world({ sun: false });
    const craft = w.box('craft');
    const count = w.scene.lights.length;
    expect(w.api.entitySetSunlight!('craft', 0.25)).toBe(true);
    await w.frame();
    expect(w.scene.lights.length).toBe(count);
    expect(w.api.entityGetSunlight!('craft')).toBe(0.25);
    const sun = new DirectionalLight('late-sun', new Vector3(0, -1, 0), w.scene);
    await w.frame();
    expect(sun.canAffectMesh(craft)).toBe(false);
    expect(w.scene.lights.filter((l) => l !== sun && l.getClassName() === 'DirectionalLight' && l.canAffectMesh(craft))).toHaveLength(1);
    w.engine.dispose();
  });
});
