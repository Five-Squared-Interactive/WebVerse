// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Moving the parts of an entity's model from a script (script interface
 * §2.3): `GetNodeNames`, `GetNodeTransform` and `SetNodeTransform`.
 *
 * A model's file names its nodes, and a script moves one by that name. The
 * host holds this to the entity's own model: never the entity's own node,
 * the node the loader wraps a model in, or anything belonging to another
 * entity carried under it. What crosses from the sandbox is a name and plain
 * numbers.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { newQuickJSWASMModuleFromVariant, TestQuickJSWASMModule, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { createScriptEntityApi } from '../../src/scene/scriptEntityApi';
import { createModelNodes, MODEL_NODE_LIMITS } from '../../src/scene/modelNodes';
import type { FirstPersonController } from '../../src/controller/firstPersonController';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { EntityApiHost, Sandbox } from '../../src/sandbox/sandboxTypes';

/**
 * An arm as a loader builds one: the entity's node, the loader's wrapper under it, then base, shoulder, elbow and
 * a forearm mesh, two nodes that share a name, and a tool that is an entity of its own carried on the elbow.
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
  const arm = new TransformNode('arm', scene);
  const wrapper = node('__root__', arm);
  const base = node('base', wrapper);
  const shoulder = node('shoulder', base);
  shoulder.position.set(0, 1, 0);
  shoulder.rotationQuaternion = Quaternion.Identity();
  const elbow = node('elbow', shoulder);
  elbow.position.set(0, 2, 0);
  const forearm = CreateBox('forearm', { size: 1 }, scene);
  forearm.parent = elbow;
  node('dup', base).position.set(1, 0, 0);
  node('dup', base).position.set(2, 0, 0);
  node('', base);
  reg.register({ id: 'arm', tag: 'arm', type: 'mesh', rootNode: arm, meshes: [forearm] });
  const tool = new TransformNode('tool', scene);
  tool.parent = elbow;
  const grip = node('grip', tool);
  reg.register({ id: 'tool', tag: 'tool', type: 'mesh', rootNode: tool, meshes: [] });
  const box = CreateBox('box', { size: 1 }, scene);
  reg.register({ id: 'box', tag: 'box', type: 'cubemesh', rootNode: box, meshes: [box] });
  const api = createScriptEntityApi({
    scene,
    registry: reg,
    camera,
    controller: { feetPosition: () => new Vector3() } as unknown as FirstPersonController,
    worldUrl: 'https://host/world.veml',
  });
  /** What the script engine builds over the scene: the scene only says which node is whose. */
  const nodes = createModelNodes((id) => api.entityModel!(id));
  return { scene, reg, api, nodes, arm, wrapper, base, shoulder, elbow, forearm, tool, grip, node };
}

describe('the names of a model’s nodes', () => {
  it('are those of the entity’s own model, each once, in the order the model holds them', () => {
    const w = world();
    expect(w.nodes.names('arm')).toEqual(['base', 'shoulder', 'elbow', 'forearm', 'dup']);
  });

  it('leave out the entity’s own node, the loader’s wrapper, a node with no name, and another entity carried under it', () => {
    const w = world();
    const names = w.nodes.names('arm');
    for (const never of ['arm', '__root__', '', 'tool', 'grip']) expect(names).not.toContain(never);
    expect(w.nodes.names('tool')).toEqual(['grip']);
  });

  it('are none for an entity with no model, and for no entity', () => {
    const w = world();
    expect(w.nodes.names('box')).toEqual([]);
    expect(w.nodes.names('nobody')).toEqual([]);
  });

  it('are at most the bound, however many nodes a model holds', () => {
    const w = world();
    for (let i = 0; i < MODEL_NODE_LIMITS.nodes + 50; i++) w.node(`n${i}`, w.base);
    expect(w.nodes.names('arm')).toHaveLength(MODEL_NODE_LIMITS.nodes);
  });
});

describe('moving a node of a model', () => {
  it('sets its place and its turn, in its parent’s terms as the model’s file gives them, and reads them back', () => {
    const w = world();
    const turn = Quaternion.RotationAxis(new Vector3(0, 0, 1), 0.5);
    expect(w.nodes.set('arm', 'shoulder', { x: 0.1, y: 1.5, z: -0.2 }, { x: turn.x, y: turn.y, z: turn.z, w: turn.w })).toBe(true);
    expect(w.shoulder.position.asArray()).toEqual([0.1, 1.5, -0.2]);
    expect(w.shoulder.rotationQuaternion!.asArray().map((v) => +v.toFixed(12))).toEqual(turn.asArray().map((v) => +v.toFixed(12)));
    const read = w.nodes.get('arm', 'shoulder')!;
    expect(read.position).toEqual({ x: 0.1, y: 1.5, z: -0.2 });
    expect(read.rotation.w).toBeCloseTo(turn.w, 12);
    expect(read.rotation.z).toBeCloseTo(turn.z, 12);
  });

  it('carries what hangs from the node: the next joint, its meshes, and an entity carried on it', () => {
    const w = world();
    const quarter = Quaternion.RotationAxis(new Vector3(0, 0, 1), Math.PI / 2);
    w.nodes.set('arm', 'shoulder', null, { x: quarter.x, y: quarter.y, z: quarter.z, w: quarter.w });
    // The elbow is 2 up the shoulder's own axis, which now points along -x.
    const elbowAt = w.elbow.getAbsolutePosition();
    expect(elbowAt.x).toBeCloseTo(-2, 9);
    expect(elbowAt.y).toBeCloseTo(1, 9);
    expect(w.forearm.getAbsolutePosition().x).toBeCloseTo(-2, 9);
    expect(w.tool.getAbsolutePosition().x).toBeCloseTo(-2, 9);
  });

  it('leaves what it is given null for as it was', () => {
    const w = world();
    expect(w.nodes.set('arm', 'elbow', null, { x: 0, y: 0, z: 1, w: 0 })).toBe(true);
    expect(w.elbow.position.asArray()).toEqual([0, 2, 0]);
    expect(w.nodes.set('arm', 'elbow', { x: 5, y: 5, z: 5 }, null)).toBe(true);
    expect(w.elbow.rotationQuaternion!.asArray()).toEqual([0, 0, 1, 0]);
    expect(w.elbow.position.asArray()).toEqual([5, 5, 5]);
  });

  it('keeps a turn at length 1 whatever length it was given', () => {
    const w = world();
    expect(w.nodes.set('arm', 'elbow', null, { x: 0, y: 0, z: 3, w: 4 })).toBe(true);
    expect(w.elbow.rotationQuaternion!.asArray().map((v) => +v.toFixed(12))).toEqual([0, 0, 0.6, 0.8]);
  });

  it('reads a node that was never turned as not turned, and one given as angles as the same turn', () => {
    const w = world();
    expect(w.nodes.get('arm', 'base')).toEqual({ position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } });
    w.elbow.rotation.set(0, 0, Math.PI / 2);
    const r = w.nodes.get('arm', 'elbow')!.rotation;
    expect(r.z).toBeCloseTo(Math.SQRT1_2, 9);
    expect(r.w).toBeCloseTo(Math.SQRT1_2, 9);
  });

  it('moves the first of two nodes that share a name', () => {
    const w = world();
    expect(w.nodes.get('arm', 'dup')!.position.x).toBe(1);
  });

  it('refuses the entity’s own node, the loader’s wrapper, and anything of another entity, and moves nothing', () => {
    const w = world();
    const at = { x: 9, y: 9, z: 9 };
    for (const name of ['arm', '__root__', 'tool', 'grip', 'nothing', '']) {
      expect(w.nodes.set('arm', name, at, null), name).toBe(false);
      expect(w.nodes.get('arm', name), name).toBeNull();
    }
    expect(w.nodes.set('nobody', 'base', at, null)).toBe(false);
    expect(w.nodes.set('box', 'box', at, null)).toBe(false);
    for (const n of [w.arm, w.wrapper, w.tool, w.grip]) expect(n.position.asArray()).toEqual([0, 0, 0]);
    // The tool's own script-side entity reaches the tool's own node.
    expect(w.nodes.set('tool', 'grip', at, null)).toBe(true);
  });

  it('refuses numbers that are not finite, a turn of no length, a place past the bound, and nothing to set at all', () => {
    const w = world();
    const one = { x: 0, y: 0, z: 0, w: 1 };
    const bad: Array<[unknown, unknown]> = [
      [{ x: Number.NaN, y: 0, z: 0 }, null],
      [{ x: 0, y: Infinity, z: 0 }, null],
      [{ x: 0, y: 0 }, null],
      ['0 0 0', null],
      [{ x: MODEL_NODE_LIMITS.reach * 2, y: 0, z: 0 }, null],
      [null, { x: 0, y: 0, z: 0, w: 0 }],
      [null, { x: Number.NaN, y: 0, z: 0, w: 1 }],
      [null, { x: 0, y: 0, z: 0 }],
      [{ x: 1, y: 1, z: 1 }, { x: 0, y: 0, z: 0, w: 0 }],
      [null, null],
      [undefined, undefined],
    ];
    for (const [p, r] of bad) expect(w.nodes.set('arm', 'elbow', p as never, r as never), JSON.stringify([p, r])).toBe(false);
    expect(w.elbow.position.asArray()).toEqual([0, 2, 0]);
    expect(w.elbow.rotationQuaternion).toBeNull();
    expect(w.nodes.set('arm', 'elbow', { x: MODEL_NODE_LIMITS.reach, y: 0, z: 0 }, one)).toBe(true);
    for (const name of [7, null, undefined, {}]) expect(w.nodes.set('arm', name as never, { x: 0, y: 0, z: 0 }, null)).toBe(false);
  });

  it('finds the nodes of a model that took the place of the one it first read', () => {
    const w = world();
    expect(w.nodes.names('arm')).toContain('elbow');
    w.wrapper.dispose();
    const next = w.node('__root__', w.arm);
    const wrist = w.node('wrist', next);
    expect(w.nodes.set('arm', 'elbow', { x: 1, y: 1, z: 1 }, null)).toBe(false);
    expect(w.nodes.set('arm', 'wrist', { x: 1, y: 1, z: 1 }, null)).toBe(true);
    expect(wrist.position.asArray()).toEqual([1, 1, 1]);
    expect(w.nodes.names('arm')).toEqual(['wrist']);
  });

  it('does not walk a model again every time it is asked for a node that is not there', () => {
    const w = world();
    let t = 0;
    let walks = 0;
    const nodes = createModelNodes(
      (id) => {
        const model = w.api.entityModel!(id);
        return model && { root: model.root, entityRoots: () => (walks++, model.entityRoots()) };
      },
      () => t,
    );
    expect(nodes.get('arm', 'elbow')).not.toBeNull();
    expect(walks).toBe(1);
    for (let frame = 0; frame < 60; frame++) {
      t += 1;
      expect(nodes.set('arm', 'nothing', { x: 1, y: 1, z: 1 }, null)).toBe(false);
    }
    expect(walks).toBe(1);
    // A node added since is found once the model is looked over again.
    w.node('late', w.base);
    t += 300;
    expect(nodes.get('arm', 'late')).not.toBeNull();
    expect(walks).toBe(2);
  });

  it('asks the scene only which node is the entity’s and which are other entities’', () => {
    const w = world();
    const model = w.api.entityModel!('arm')!;
    expect(model.root).toBe(w.arm);
    expect([...model.entityRoots()]).toEqual(expect.arrayContaining([w.arm, w.tool]));
    expect(w.api.entityModel!('nobody')).toBeNull();
  });
});

describe('GetNodeNames, GetNodeTransform and SetNodeTransform from a script', () => {
  let baseModule: QuickJSWASMModule;
  beforeAll(async () => {
    baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
  });
  /** A real sandbox over the arm: the entity host answers only whose node is whose. */
  function scripted(body: (sandbox: Sandbox, w: ReturnType<typeof world>) => void): void {
    const w = world();
    const host = { get: (id: string) => (id === 'arm' ? id : null), entityModel: (id: string) => w.api.entityModel!(id) } as unknown as EntityApiHost;
    const sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), { entityApi: host });
    try {
      sandbox.runScript('var arm = Entity.Get("arm");', 's.js');
      body(sandbox, w);
    } finally {
      sandbox.dispose();
    }
  }
  const value = (sandbox: Sandbox, code: string): unknown => {
    const r = sandbox.evaluate(code);
    expect(r.ok, `${code}: ${JSON.stringify(r)}`).toBe(true);
    return (r as { value: unknown }).value;
  };

  it('answers the names as a list of strings', () => {
    scripted((sandbox) => {
      expect(value(sandbox, 'arm.GetNodeNames()')).toEqual(['base', 'shoulder', 'elbow', 'forearm', 'dup']);
    });
  });

  it('answers a node’s place as a Vector3 and its turn as a Quaternion, or null', () => {
    scripted((sandbox) => {
      expect(value(sandbox, 'var t = arm.GetNodeTransform("elbow"); (t.position instanceof Vector3) + ":" + (t.rotation instanceof Quaternion) + ":" + t.position.y + ":" + t.rotation.w')).toBe('true:true:2:1');
      expect(value(sandbox, 'arm.GetNodeTransform("nothing") === null')).toBe(true);
      expect(value(sandbox, 'arm.GetNodeTransform("grip") === null')).toBe(true);
      expect(value(sandbox, 'arm.GetNodeTransform(7) === null')).toBe(true);
    });
  });

  it('moves the node by name with plain numbers, and leaves what is left out as it was', () => {
    scripted((sandbox, w) => {
      expect(value(sandbox, 'arm.SetNodeTransform("elbow", new Vector3(1, 2, 3), new Quaternion(0, 0, 0, 1))')).toBe(true);
      expect(w.elbow.position.asArray()).toEqual([1, 2, 3]);
      expect(value(sandbox, 'arm.SetNodeTransform("elbow", null, new Quaternion(0, 0, 1, 0))')).toBe(true);
      expect(w.elbow.rotationQuaternion!.asArray()).toEqual([0, 0, 1, 0]);
      expect(w.elbow.position.asArray()).toEqual([1, 2, 3]);
      expect(value(sandbox, 'arm.SetNodeTransform("elbow", new Vector3(4, 5, 6))')).toBe(true);
      expect(w.elbow.position.asArray()).toEqual([4, 5, 6]);
      expect(w.elbow.rotationQuaternion!.asArray()).toEqual([0, 0, 1, 0]);
      expect(value(sandbox, 'arm.SetNodeTransform("grip", new Vector3(4, 5, 6))')).toBe(false);
      expect(w.grip.position.asArray()).toEqual([0, 0, 0]);
    });
  });

  it('refuses a name that is not a string, or numbers that are not finite, and moves nothing', () => {
    scripted((sandbox, w) => {
      for (const bad of ['7, new Vector3(0, 0, 0)', 'null, new Vector3(0, 0, 0)', '"elbow", { x: NaN, y: 0, z: 0 }', '"elbow", "up"', '"elbow", null, { x: 0, y: 0, z: 0, w: Infinity }', '"elbow"', '"elbow", null, null']) {
        expect(value(sandbox, `arm.SetNodeTransform(${bad})`), bad).toBe(false);
      }
      expect(w.elbow.position.asArray()).toEqual([0, 2, 0]);
      expect(w.elbow.rotationQuaternion).toBeNull();
    });
  });

  it('answers nothing where the shell has no way to a model', () => {
    const sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), { entityApi: { get: (id: string) => id } as unknown as EntityApiHost });
    try {
      sandbox.runScript('var arm = Entity.Get("arm");', 's.js');
      expect(value(sandbox, 'arm.GetNodeNames()')).toEqual([]);
      expect(value(sandbox, 'arm.GetNodeTransform("elbow") === null')).toBe(true);
      expect(value(sandbox, 'arm.SetNodeTransform("elbow", new Vector3(1, 2, 3))')).toBe(false);
    } finally {
      sandbox.dispose();
    }
  });
});

