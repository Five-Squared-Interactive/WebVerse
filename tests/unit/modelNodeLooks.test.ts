// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Showing, hiding and lighting up the parts of an entity's model from a
 * script: `GetNodeVisible`, `SetNodeVisible`, `GetNodeEmissive` and
 * `SetNodeEmissive`.
 *
 * They reach what `SetNodeTransform` reaches and nothing more: a named node
 * of the entity's own model, never the entity's own node, the loader's
 * wrapper, or anything of another entity carried under it. A node's glow is
 * its own: a material the model shares between nodes is not changed for the
 * others.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { newQuickJSWASMModuleFromVariant, TestQuickJSWASMModule, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial } from '../../src/engine/shaderImports';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { createScriptEntityApi } from '../../src/scene/scriptEntityApi';
import { createModelNodes, MODEL_NODE_LIMITS } from '../../src/scene/modelNodes';
import type { FirstPersonController } from '../../src/controller/firstPersonController';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { EntityApiHost, Sandbox } from '../../src/sandbox/sandboxTypes';

/**
 * A material as a model's file gives one: an emissive colour and a strength of its own, kept by a copy. It stands
 * in for the material a loader makes, which a unit test does not import.
 */
class ModelMaterial extends StandardMaterial {
  emissiveIntensity = 1;
  override clone(name: string): ModelMaterial {
    const copy = new ModelMaterial(name, this.getScene());
    copy.emissiveColor = this.emissiveColor.clone();
    copy.emissiveIntensity = this.emissiveIntensity;
    return copy;
  }
}

/**
 * A ship as a loader builds one: the entity's node, the loader's wrapper, a hull, two indicator lamps that share
 * one material, a lamp of two primitives under a node of its own, an empty node, and a pod that is an entity of
 * its own carried on the hull, with a lamp of its own.
 */
function world() {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('c', new Vector3(0, 2, -10), scene);
  const reg = createEntityRegistry();
  const node = (name: string, parent: TransformNode): TransformNode => {
    const n = new TransformNode(name, scene);
    n.parent = parent;
    return n;
  };
  const box = (name: string, parent: TransformNode, material: StandardMaterial): Mesh => {
    const m = CreateBox(name, { size: 1 }, scene);
    m.parent = parent;
    m.material = material;
    return m;
  };
  const paint = new ModelMaterial('paint', scene);
  const lens = new ModelMaterial('lens', scene);
  lens.emissiveColor = new Color3(0, 0, 0);
  const ship = new TransformNode('ship', scene);
  const wrapper = node('__root__', ship);
  const hull = box('hull', wrapper, paint);
  const port = box('port-lamp', hull, lens);
  const starboard = box('starboard-lamp', hull, lens);
  const beacon = node('beacon', hull);
  const beacon0 = box('beacon_primitive0', beacon, lens);
  const beacon1 = box('beacon_primitive1', beacon, paint);
  const beaconChild = box('beacon-cover', beacon, paint);
  const mount = node('mount', hull);
  const plain = box('plain', hull, new StandardMaterial('plain', scene));
  reg.register({ id: 'ship', tag: 'ship', type: 'mesh', rootNode: ship, meshes: [hull, port, starboard, beacon0, beacon1, beaconChild, plain] });
  const pod = new TransformNode('pod', scene);
  pod.parent = hull;
  const podLamp = box('pod-lamp', pod, lens);
  reg.register({ id: 'pod', tag: 'pod', type: 'mesh', rootNode: pod, meshes: [podLamp] });
  // An entity whose own node is named as a primitive of the beacon would be: it is still another entity's.
  const stray = CreateBox('beacon_primitive7', { size: 1 }, scene);
  stray.parent = beacon;
  stray.material = lens;
  reg.register({ id: 'stray', tag: 'stray', type: 'cubemesh', rootNode: stray, meshes: [stray] });
  const api = createScriptEntityApi({
    scene,
    registry: reg,
    camera,
    controller: { feetPosition: () => new Vector3() } as unknown as FirstPersonController,
    worldUrl: 'https://host/world.veml',
  });
  const nodes = createModelNodes((id) => api.entityModel!(id));
  return { scene, api, nodes, ship, wrapper, hull, port, starboard, beacon, beacon0, beacon1, beaconChild, mount, plain, pod, podLamp, stray, paint, lens };
}

const glow = (mesh: Mesh): number[] => {
  const m = mesh.material as ModelMaterial;
  return [m.emissiveColor.r, m.emissiveColor.g, m.emissiveColor.b, m.emissiveIntensity];
};
const RED = { r: 1, g: 0.25, b: 0 };

describe('whether a part of a model is shown', () => {
  it('is true for every node until a script hides one', () => {
    const w = world();
    expect(w.nodes.visible('ship', 'port-lamp')).toBe(true);
    expect(w.nodes.visible('ship', 'mount')).toBe(true);
    expect(w.port.isEnabled()).toBe(true);
  });

  it('hides a node and what hangs from it, and shows them again', () => {
    const w = world();
    expect(w.nodes.show('ship', 'beacon', false)).toBe(true);
    expect(w.nodes.visible('ship', 'beacon')).toBe(false);
    expect(w.beacon0.isEnabled()).toBe(false);
    expect(w.beaconChild.isEnabled()).toBe(false);
    // The rest of the model is as it was, and so is the answer for a node under the hidden one.
    expect(w.port.isEnabled()).toBe(true);
    expect(w.nodes.visible('ship', 'beacon-cover')).toBe(true);
    expect(w.nodes.show('ship', 'beacon', true)).toBe(true);
    expect(w.beacon0.isEnabled()).toBe(true);
  });

  it('leaves the node where it is, and its name among the names', () => {
    const w = world();
    const before = w.nodes.names('ship');
    w.nodes.show('ship', 'port-lamp', false);
    expect(w.nodes.names('ship')).toEqual(before);
    expect(w.nodes.get('ship', 'port-lamp')).not.toBeNull();
  });

  it('never reaches the entity’s own node, the loader’s wrapper, another entity’s nodes or an entity that is not there', () => {
    const w = world();
    for (const [id, name] of [
      ['ship', 'ship'],
      ['ship', '__root__'],
      ['ship', 'pod'],
      ['ship', 'pod-lamp'],
      ['ship', 'beacon_primitive7'],
      ['pod', 'hull'],
      ['pod', 'port-lamp'],
      ['nobody', 'hull'],
    ] as const) {
      expect(w.nodes.show(id, name, false), `${id}/${name}`).toBe(false);
      expect(w.nodes.visible(id, name), `${id}/${name}`).toBeNull();
    }
    for (const n of [w.ship, w.wrapper, w.hull, w.port, w.pod, w.podLamp, w.stray]) expect(n.isEnabled(), n.name).toBe(true);
    // The pod's own lamp is the pod's to hide.
    expect(w.nodes.show('pod', 'pod-lamp', false)).toBe(true);
    expect(w.podLamp.isEnabled()).toBe(false);
  });

  it('answers false, and changes nothing, for a name that is not a string or a value that is not true or false', () => {
    const w = world();
    for (const bad of [1, 0, 'false', null, undefined, {}]) expect(w.nodes.show('ship', 'port-lamp', bad), String(bad)).toBe(false);
    expect(w.nodes.show('ship', 42, false)).toBe(false);
    expect(w.nodes.visible('ship', {})).toBeNull();
    expect(w.port.isEnabled()).toBe(true);
  });
});

describe('the glow of a part of a model', () => {
  it('reads the colour and strength the model gave the node’s material', () => {
    const w = world();
    w.lens.emissiveColor = new Color3(0.5, 0.25, 0);
    w.lens.emissiveIntensity = 2;
    expect(w.nodes.emissive('ship', 'port-lamp')).toEqual({ color: { r: 0.5, g: 0.25, b: 0 }, strength: 2 });
  });

  it('sets the colour and strength of the node’s own surface', () => {
    const w = world();
    expect(w.nodes.setEmissive('ship', 'port-lamp', RED, 4)).toBe(true);
    expect(glow(w.port)).toEqual([1, 0.25, 0, 4]);
    expect(w.nodes.emissive('ship', 'port-lamp')).toEqual({ color: RED, strength: 4 });
  });

  it('changes that node only: a node sharing its material, and the model’s material itself, stay as they were', () => {
    const w = world();
    w.nodes.setEmissive('ship', 'port-lamp', RED, 4);
    expect(glow(w.starboard)).toEqual([0, 0, 0, 1]);
    expect([w.lens.emissiveColor.r, w.lens.emissiveIntensity]).toEqual([0, 1]);
    expect(w.starboard.material).toBe(w.lens);
    expect(glow(w.podLamp)).toEqual([0, 0, 0, 1]);
  });

  it('copies a node’s material once, however often its glow is set, and lets the copy go with the mesh', () => {
    const w = world();
    const before = w.scene.materials.length;
    for (let i = 0; i < 20; i++) w.nodes.setEmissive('ship', 'port-lamp', RED, i);
    expect(w.scene.materials.length).toBe(before + 1);
    expect(glow(w.port)).toEqual([1, 0.25, 0, 19]);
    w.port.dispose();
    expect(w.scene.materials.length).toBe(before);
  });

  it('leaves the half it is given null for as it was, and answers false with neither', () => {
    const w = world();
    w.nodes.setEmissive('ship', 'port-lamp', RED, 4);
    expect(w.nodes.setEmissive('ship', 'port-lamp', null, 0)).toBe(true);
    expect(glow(w.port)).toEqual([1, 0.25, 0, 0]);
    expect(w.nodes.setEmissive('ship', 'port-lamp', { r: 0, g: 1, b: 0 }, null)).toBe(true);
    expect(glow(w.port)).toEqual([0, 1, 0, 0]);
    expect(w.nodes.setEmissive('ship', 'port-lamp', null, null)).toBe(false);
    expect(w.nodes.setEmissive('ship', 'port-lamp', undefined, undefined)).toBe(false);
  });

  it('on a node of several primitives sets each primitive’s surface, and nothing hung from the node', () => {
    const w = world();
    expect(w.nodes.setEmissive('ship', 'beacon', RED, 3)).toBe(true);
    expect(glow(w.beacon0)).toEqual([1, 0.25, 0, 3]);
    expect(glow(w.beacon1)).toEqual([1, 0.25, 0, 3]);
    expect(w.beaconChild.material).toBe(w.paint);
    expect(glow(w.beaconChild)).toEqual([0, 0, 0, 1]);
    // Another entity's own node is not a primitive of this one, whatever it is named.
    expect(w.stray.material).toBe(w.lens);
  });

  it('answers false and null for a node with no surface of its own', () => {
    const w = world();
    expect(w.nodes.setEmissive('ship', 'mount', RED, 1)).toBe(false);
    expect(w.nodes.emissive('ship', 'mount')).toBeNull();
  });

  it('never reaches the entity’s own node, the loader’s wrapper, another entity’s nodes or an entity that is not there', () => {
    const w = world();
    for (const [id, name] of [
      ['ship', 'ship'],
      ['ship', '__root__'],
      ['ship', 'pod'],
      ['ship', 'pod-lamp'],
      ['ship', 'beacon_primitive7'],
      ['pod', 'port-lamp'],
      ['nobody', 'port-lamp'],
    ] as const) {
      expect(w.nodes.setEmissive(id, name, RED, 5), `${id}/${name}`).toBe(false);
      expect(w.nodes.emissive(id, name), `${id}/${name}`).toBeNull();
    }
    for (const m of [w.port, w.starboard, w.podLamp, w.stray, w.beacon0]) expect(m.material, m.name).toBe(w.lens);
    expect([w.lens.emissiveColor.r, w.lens.emissiveIntensity]).toEqual([0, 1]);
    expect(w.nodes.setEmissive('pod', 'pod-lamp', RED, 5)).toBe(true);
    expect(glow(w.podLamp)).toEqual([1, 0.25, 0, 5]);
  });

  it('answers false, and changes nothing, for a colour or a strength out of bounds', () => {
    const w = world();
    const max = MODEL_NODE_LIMITS.glow;
    for (const [color, strength] of [
      [{ r: NaN, g: 0, b: 0 }, 1],
      [{ r: 1.5, g: 0, b: 0 }, 1],
      [{ r: -0.1, g: 0, b: 0 }, 1],
      [{ r: 1, g: 1 }, 1],
      ['red', 1],
      [RED, -1],
      [RED, Infinity],
      [RED, max + 1],
      [RED, '2'],
    ] as const) {
      expect(w.nodes.setEmissive('ship', 'port-lamp', color, strength), JSON.stringify([color, strength])).toBe(false);
    }
    expect(w.port.material).toBe(w.lens);
    expect(w.nodes.setEmissive('ship', 'port-lamp', RED, max)).toBe(true);
    expect(w.nodes.setEmissive('ship', 7, RED, 1)).toBe(false);
  });

  it('on a material with no strength of its own, keeps the colour times the strength', () => {
    const w = world();
    expect(w.nodes.setEmissive('ship', 'plain', { r: 0.5, g: 0.25, b: 0 }, 2)).toBe(true);
    const m = w.plain.material as StandardMaterial;
    expect([m.emissiveColor.r, m.emissiveColor.g, m.emissiveColor.b]).toEqual([1, 0.5, 0]);
    expect(w.nodes.emissive('ship', 'plain')).toEqual({ color: { r: 1, g: 0.5, b: 0 }, strength: 1 });
  });
});

describe('from a script', () => {
  let baseModule: QuickJSWASMModule;
  beforeAll(async () => {
    baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
  });
  function scripted(body: (value: (code: string) => unknown, w: ReturnType<typeof world>) => void): void {
    const w = world();
    const host = { get: (id: string) => (id === 'ship' ? id : null), entityModel: (id: string) => w.api.entityModel!(id) } as unknown as EntityApiHost;
    const sandbox: Sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), { entityApi: host });
    try {
      sandbox.runScript('var ship = Entity.Get("ship");', 's.js');
      body((code) => {
        const r = sandbox.evaluate(code);
        expect(r.ok, `${code}: ${JSON.stringify(r)}`).toBe(true);
        return (r as { value: unknown }).value;
      }, w);
    } finally {
      sandbox.dispose();
    }
  }

  it('SetNodeVisible hides and shows a part, and GetNodeVisible answers which', () => {
    scripted((value, w) => {
      expect(value('ship.GetNodeVisible("port-lamp")')).toBe(true);
      expect(value('ship.SetNodeVisible("port-lamp", false)')).toBe(true);
      expect(w.port.isEnabled()).toBe(false);
      expect(value('ship.GetNodeVisible("port-lamp")')).toBe(false);
      expect(value('ship.SetNodeVisible("port-lamp", 0)')).toBe(false);
      expect(value('ship.SetNodeVisible("pod-lamp", false)')).toBe(false);
      expect(value('ship.GetNodeVisible("nothing") === null')).toBe(true);
    });
  });

  it('SetNodeEmissive takes a Color and a strength, and GetNodeEmissive answers them', () => {
    scripted((value, w) => {
      expect(value('ship.SetNodeEmissive("port-lamp", new Color(1, 0.25, 0, 1), 4)')).toBe(true);
      expect(glow(w.port)).toEqual([1, 0.25, 0, 4]);
      expect(value('var e = ship.GetNodeEmissive("port-lamp"); [e.color instanceof Color, e.color.r, e.color.g, e.color.b, e.color.a, e.strength]')).toEqual([true, 1, 0.25, 0, 1, 4]);
      expect(value('ship.SetNodeEmissive("port-lamp", null, 0)')).toBe(true);
      expect(glow(w.port)).toEqual([1, 0.25, 0, 0]);
      expect(value('ship.SetNodeEmissive("port-lamp")')).toBe(false);
      expect(value('ship.SetNodeEmissive("pod-lamp", Color.white, 1)')).toBe(false);
      expect(value('ship.GetNodeEmissive("mount") === null')).toBe(true);
    });
  });
});
