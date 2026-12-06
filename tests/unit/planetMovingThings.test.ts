// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The things that move on a planet's area (cube-sphere/1, Things that move): told in the planet's room, drawn as
 * boxes under the area, turned as the format says, moving smoothly from one message to the next, gone when a
 * message leaves them out, and cleared when the area falls silent.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import '@babylonjs/core/Meshes/Builders/boxBuilder';
import '@babylonjs/core/Meshes/mesh';
import '../../src/engine/shaderImports';
import { createMovingThings, type ThingsLook } from '../../src/scene/planet/movingThings';
import type { StandardMaterial } from '../../src/engine/shaderImports';

const PATH = 'planet/area/py-0-0/objects';

function rig() {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  // An area turned and placed somewhere in the scene, as a planet's areas are.
  const node = new TransformNode('area', scene);
  node.position.set(100, -20, 7);
  node.rotation.set(0.2, 0.9, -0.1);
  let now = 0;
  let region: string | null = 'py-0-0';
  // How the world (and the visitor) ask the things drawn.
  const look: ThingsLook = { shown: true, colour: null, glide: true };
  const things = createMovingThings({ scene, area: () => (region ? { node, region } : null), now: () => now, look: () => look });
  /** A point of a thing's own frame, in the area's coordinates. */
  const inArea = (id: string, p: [number, number, number]) => {
    node.computeWorldMatrix(true);
    const t = things.drawn().get(id)!;
    t.computeWorldMatrix(true);
    const world = Vector3.TransformCoordinates(new Vector3(...p), t.getWorldMatrix());
    return Vector3.TransformCoordinates(world, Matrix.Invert(node.getWorldMatrix())).asArray();
  };
  return {
    engine,
    things,
    look,
    inArea,
    at: (ms: number) => void (now = ms),
    leave: () => void (region = null),
    tell: (at: number, objects: unknown[], path = PATH) => things.told(path, { area: 'py-0-0', at, objects }),
  };
}

const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v, `${a} vs ${b}`).toBeCloseTo(b[i]!, 4));

describe('things that move on a planet', () => {
  it('draws each told thing under the area, at its place, turned as the format says', () => {
    const r = rig();
    expect(r.tell(1000, [{ id: 'w1', kind: 'advtrains:wagon', pos: [12.5, 8, -3.25], yaw: Math.PI / 2, box: [-1, 0, -2, 1, 3, 2] }])).toBe(true);
    r.things.tick();
    close(r.inArea('w1', [0, 0, 0]), [12.5, 8, -3.25]);
    // A positive yaw turns +z toward −x.
    close(r.inArea('w1', [0, 0, 1]), [11.5, 8, -3.25]);
    // A positive pitch turns +z toward +y, before the yaw.
    r.tell(1100, [{ id: 'w1', kind: 'k', pos: [0, 0, 0], pitch: 0.3 }]);
    r.at(5000);
    r.things.tick();
    close(r.inArea('w1', [0, 0, 1]), [0, Math.sin(0.3), Math.cos(0.3)]);
    r.engine.dispose();
  });

  it('draws a thing as its box, about its place', () => {
    const r = rig();
    r.tell(1000, [{ id: 'w1', kind: 'k', pos: [0, 0, 0], box: [-1, 0, -2, 1, 3, 2] }]);
    r.things.tick();
    const box = r.things.drawn().get('w1')!.getChildMeshes()[0]!;
    // Its own size, before any turn, and its middle in the thing's frame.
    box.computeWorldMatrix(true);
    close(box.getBoundingInfo().boundingBox.extendSize.multiply(box.scaling).scale(2).asArray(), [2, 3, 4]);
    close(box.position.asArray(), [0, 1.5, 0]);
    // Its corners where the box says, about the thing's place.
    close(r.inArea('w1', [1, 3, 2]), [1, 3, 2]);
    r.engine.dispose();
  });

  it('moves a thing smoothly from one message to the next, over the time between them, not in a jump', () => {
    const r = rig();
    r.tell(1000, [{ id: 'w1', kind: 'k', pos: [0, 0, 0] }]);
    r.things.tick();
    r.at(250);
    r.tell(1250, [{ id: 'w1', kind: 'k', pos: [4, 0, 0] }]);
    r.things.tick();
    close(r.inArea('w1', [0, 0, 0]), [0, 0, 0]);
    r.at(375);
    r.things.tick();
    close(r.inArea('w1', [0, 0, 0]), [2, 0, 0]);
    r.at(500);
    r.things.tick();
    close(r.inArea('w1', [0, 0, 0]), [4, 0, 0]);
    r.engine.dispose();
  });

  it('removes a thing a message leaves out, and ignores a message older than the last', () => {
    const r = rig();
    r.tell(1000, [{ id: 'a', kind: 'k', pos: [0, 0, 0] }, { id: 'b', kind: 'k', pos: [1, 0, 0] }]);
    r.things.tick();
    expect([...r.things.drawn().keys()].sort()).toEqual(['a', 'b']);
    r.tell(1100, [{ id: 'b', kind: 'k', pos: [1, 0, 0] }]);
    r.things.tick();
    expect([...r.things.drawn().keys()]).toEqual(['b']);
    // Stale: no later than the last taken.
    r.tell(1100, [{ id: 'a', kind: 'k', pos: [0, 0, 0] }]);
    r.tell(900, []);
    r.things.tick();
    expect([...r.things.drawn().keys()]).toEqual(['b']);
    r.tell(1200, []);
    r.things.tick();
    expect(r.things.drawn().size).toBe(0);
    r.engine.dispose();
  });

  it('clears an area that has been silent for 5 seconds, and one the visitor has left', () => {
    const r = rig();
    r.tell(1000, [{ id: 'a', kind: 'k', pos: [0, 0, 0] }]);
    r.at(4900);
    r.things.tick();
    expect(r.things.drawn().size).toBe(1);
    r.at(5100);
    r.things.tick();
    expect(r.things.drawn().size).toBe(0);
    r.tell(2000, [{ id: 'a', kind: 'k', pos: [0, 0, 0] }]);
    r.things.tick();
    expect(r.things.drawn().size).toBe(1);
    r.leave();
    r.things.tick();
    expect(r.things.drawn().size).toBe(0);
    r.engine.dispose();
  });

  it('draws only the area about the visitor, skips what it cannot place, and leaves other messages to others', () => {
    const r = rig();
    expect(r.tell(1000, [{ id: 'a', kind: 'k', pos: [0, 0, 0] }], 'planet/area/nz-0-0/objects')).toBe(true);
    // Not a thing: no id, a place that is not three numbers.
    r.tell(1000, [{ kind: 'k', pos: [0, 0, 0] }, { id: 'b', kind: 'k', pos: [0, 'x', 0] }, { id: 'c', kind: 'k', pos: [1, 2, 3] }]);
    r.things.tick();
    expect([...r.things.drawn().keys()]).toEqual(['c']);
    // A chunk's change notice is not this module's.
    expect(r.things.told('planet/area/py-0-0/chunk/0/1/0', { area: 'py-0-0', chunk: [0, 1, 0], version: 3 })).toBe(false);
    r.things.dispose();
    expect(r.things.drawn().size).toBe(0);
    r.engine.dispose();
  });

  it('draws them as the world asks: in its colour, set at each place where it asks for no glide, and not at all where it asks for none', () => {
    const r = rig();
    r.look.colour = [1, 0, 0];
    r.tell(1000, [{ id: 'a', kind: 'k', pos: [0, 0, 0] }]);
    r.things.tick();
    const box = r.things.drawn().get('a')!.getChildMeshes()[0]!;
    expect((box.material as StandardMaterial).diffuseColor.asArray()).toEqual([1, 0, 0]);
    // No glide: at the new place as soon as it is told.
    r.look.glide = false;
    r.at(250);
    r.tell(1250, [{ id: 'a', kind: 'k', pos: [4, 0, 0] }]);
    r.things.tick();
    close(r.inArea('a', [0, 0, 0]), [4, 0, 0]);
    // None: what was drawn goes, and nothing told is drawn while it stays so.
    r.look.shown = false;
    r.things.tick();
    expect(r.things.drawn().size).toBe(0);
    r.tell(1500, [{ id: 'a', kind: 'k', pos: [5, 0, 0] }]);
    r.things.tick();
    expect(r.things.drawn().size).toBe(0);
    r.look.shown = true;
    r.tell(1750, [{ id: 'a', kind: 'k', pos: [6, 0, 0] }]);
    r.things.tick();
    expect(r.things.drawn().size).toBe(1);
    r.engine.dispose();
  });
});
