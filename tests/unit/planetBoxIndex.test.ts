// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The index of the walkable meshes' world boxes: a line cast at a list of
 * meshes is handed the same meshes, in the same order, that testing each
 * mesh's own box would leave; a mesh moved, replaced, added or taken away is
 * seen by the next line; and a line reads no mesh's box from Babylon unless
 * the line crosses it.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Ray } from '@babylonjs/core/Culling/ray.core';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import { CreateLines } from '@babylonjs/core/Meshes/Builders/linesBuilder';
import {
  PROBE_TOP_Y,
  MAX_HEIGHT_Y,
  probeWalkableSurface,
  probeWalkableSurfaceOver,
  rayMayMeet,
} from '../../src/controller/groundProbe';
import { createBoxIndex } from '../../src/scene/planet/boxIndex';
import { holdPlaces } from '../../src/scene/planet/holdPlaces';
import { StandardMaterial } from '../../src/engine/shaderImports';

const makeScene = () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
};

/** A small seeded generator, so a failing scene can be found again. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const freshen = (m: AbstractMesh) => void m.computeWorldMatrix(true);

/** Whether the index may keep a mesh's box: its place held, its box kept in step, and not a line. */
const kept = (m: AbstractMesh) => m.isWorldMatrixFrozen && !m.doNotSyncBoundingInfo && !m.getClassName().includes('Line');

/**
 * Meshes of every kind a planet's lists can hold, scattered over a few hundred
 * metres: boxes and grounds held in place under turned, scaled and mirrored
 * nodes; boxes that move freely; boxes whose box Babylon does not keep in step;
 * and lines.
 */
const scatter = (scene: Scene, rnd: () => number, n: number): AbstractMesh[] => {
  const out: AbstractMesh[] = [];
  const at = () => (rnd() - 0.5) * 400;
  for (let i = 0; i < n; i++) {
    const kind = rnd();
    let m: AbstractMesh;
    if (kind < 0.05) {
      m = CreateLines(`line${i}`, { points: [new Vector3(at(), at() / 4, at()), new Vector3(at(), at() / 4, at())] }, scene);
    } else {
      m = rnd() < 0.3 ? CreateGround(`g${i}`, { width: 1 + rnd() * 60, height: 1 + rnd() * 60 }, scene) : CreateBox(`b${i}`, { width: 1 + rnd() * 40, height: 1 + rnd() * 30, depth: 1 + rnd() * 40 }, scene);
      m.material = new StandardMaterial(`m${i}`, scene);
    }
    const node = new TransformNode(`n${i}`, scene);
    node.rotationQuaternion = Quaternion.RotationAxis(new Vector3(rnd() - 0.5, 1, rnd() - 0.5).normalize(), rnd() * Math.PI * 2);
    node.scaling.set(0.5 + rnd(), 0.5 + rnd(), rnd() < 0.5 ? -1 : 1);
    node.position.set(at(), at() / 4, at());
    m.parent = node;
    m.position.set((rnd() - 0.5) * 20, (rnd() - 0.5) * 20, (rnd() - 0.5) * 20);
    if (kind >= 0.05 && kind < 0.75) holdPlaces([node, m]);
    else if (kind < 0.85) m.doNotSyncBoundingInfo = true;
    out.push(m);
  }
  for (const m of out) m.computeWorldMatrix(true);
  return out;
};

const randomRay = (rnd: () => number): Ray => {
  const o = new Vector3((rnd() - 0.5) * 500, (rnd() - 0.5) * 150, (rnd() - 0.5) * 500);
  const d = new Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5);
  // A share of them along an axis, where a direction's zero parts are the edge cases.
  const axis = rnd();
  if (axis < 0.15) d.set(0, -1, 0);
  else if (axis < 0.3) d.set(0, 1, 0);
  else if (axis < 0.35) d.set(1, 0, 0);
  return new Ray(o, d.normalize(), 1 + rnd() * 300);
};

const names = (ms: readonly AbstractMesh[]) => ms.map((m) => m.name);

describe('the walkable boxes’ index', () => {
  it('hands a line the same meshes, in order, that testing each box would, and of the boxes it keeps only those it crosses', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const w = makeScene();
      const rnd = random(seed);
      const meshes = scatter(w.scene, rnd, 300);
      const index = createBoxIndex(freshen);
      for (let r = 0; r < 200; r++) {
        const ray = randomRay(rnd);
        const handed = index.meeting(meshes, ray);
        const want = meshes.filter((m) => rayMayMeet(ray, m));
        expect(names(handed.filter((m) => rayMayMeet(ray, m))), `seed ${seed} ray ${r}`).toEqual(names(want));
        // Nothing handed on that its kept box rules out: the index is the test, not a step before it.
        expect(names(handed.filter((m) => kept(m) && !rayMayMeet(ray, m))), `seed ${seed} ray ${r}`).toEqual([]);
        // And every mesh it keeps no box for is handed on, for the caller's own test.
        for (const m of meshes) if (!kept(m)) expect(handed).toContain(m);
      }
      w.dispose();
    }
  });

  it('hands a column the same meshes, in order, that a line straight down or up it would meet', () => {
    for (let seed = 11; seed <= 14; seed++) {
      const w = makeScene();
      const rnd = random(seed);
      const meshes = scatter(w.scene, rnd, 300);
      const index = createBoxIndex(freshen);
      for (let r = 0; r < 200; r++) {
        const x = (rnd() - 0.5) * 450, z = (rnd() - 0.5) * 450, y = (rnd() - 0.5) * 150;
        const handed = index.column(meshes, x, z);
        const down = new Ray(new Vector3(x, PROBE_TOP_Y, z), new Vector3(0, -1, 0), 1);
        const up = new Ray(new Vector3(x, y, z), new Vector3(0, 1, 0), MAX_HEIGHT_Y - y);
        for (const ray of [down, up]) {
          expect(names(handed.filter((m) => rayMayMeet(ray, m))), `seed ${seed} column ${r}`).toEqual(names(meshes.filter((m) => rayMayMeet(ray, m))));
        }
        expect(names(handed.filter((m) => kept(m) && !rayMayMeet(down, m)))).toEqual([]);
      }
      w.dispose();
    }
  });

  it('gives the probes the same ground, through a column of the index, as through every mesh', () => {
    const w = makeScene();
    const rnd = random(21);
    const meshes = scatter(w.scene, rnd, 300);
    const index = createBoxIndex(freshen);
    for (let r = 0; r < 300; r++) {
      const x = (rnd() - 0.5) * 450, z = (rnd() - 0.5) * 450, y = (rnd() - 0.5) * 120;
      const all = () => meshes;
      const column = (cx?: number, cz?: number) => index.column(meshes, cx!, cz!);
      expect(probeWalkableSurface(column, x, z, y)).toEqual(probeWalkableSurface(all, x, z, y));
      expect(probeWalkableSurface(column, x, z)).toEqual(probeWalkableSurface(all, x, z));
      expect(probeWalkableSurfaceOver(column, x, y, z)).toEqual(probeWalkableSurfaceOver(all, x, y, z));
    }
    w.dispose();
  });

  describe('sees, at the next line, a mesh that', () => {
    const setUp = () => {
      const w = makeScene();
      const node = new TransformNode('area', w.scene);
      const boxes = [0, 1, 2].map((i) => {
        const b = CreateBox(`b${i}`, { size: 2 }, w.scene);
        b.parent = node;
        b.position.set(i * 10, 0, 0);
        return b;
      });
      holdPlaces([node, ...boxes]);
      const index = createBoxIndex(freshen);
      const down = (x: number) => new Ray(new Vector3(x, 100, 0), new Vector3(0, -1, 0), 200);
      return { w, node, boxes, index, down };
    };

    it('moved, as its place is held again', () => {
      const { w, node, boxes, index, down } = setUp();
      expect(names(index.meeting(boxes, down(10)))).toEqual(['b1']);
      // On the very edge of a box, as testing the box itself says.
      expect(names(index.meeting(boxes, down(11)))).toEqual(['b1']);
      expect(names(index.column(boxes, 11, 1))).toEqual(['b1']);
      expect(names(index.column(boxes, 11.01, 0))).toEqual([]);
      node.position.x = 5;
      holdPlaces([node, ...boxes]);
      expect(names(index.meeting(boxes, down(10)))).toEqual([]);
      expect(names(index.meeting(boxes, down(15)))).toEqual(['b1']);
      expect(names(index.column(boxes, 15, 0))).toEqual(['b1']);
      w.dispose();
    });

    it('takes another’s place in the list, or joins it, or leaves it', () => {
      const { w, boxes, index, down } = setUp();
      // Held before the list is first looked at, as a chunk that arrived earlier and joins the list later.
      const other = CreateBox('other', { size: 2 }, w.scene);
      other.position.set(20, 5, 0);
      holdPlaces([other]);
      const list = [...boxes];
      expect(names(index.meeting(list, down(20)))).toEqual(['b2']);
      list[2] = other;
      expect(names(index.meeting(list, down(20)))).toEqual(['other']);
      const late = CreateBox('late', { size: 2 }, w.scene);
      late.position.set(20, -5, 0);
      late.freezeWorldMatrix();
      list.push(late);
      expect(names(index.meeting(list, down(20)))).toEqual(['other', 'late']);
      list.splice(2, 1);
      expect(names(index.meeting(list, down(20)))).toEqual(['late']);
      expect(names(index.column(list, 20, 0))).toEqual(['late']);
      w.dispose();
    });

    it('moves freely, without its place being held', () => {
      const { w, boxes, index, down } = setUp();
      const free = CreateBox('free', { size: 2 }, w.scene);
      const list = [...boxes, free];
      const met = () => index.meeting(list, down(40)).filter((m) => (freshen(m), rayMayMeet(down(40), m)));
      expect(names(met())).toEqual([]);
      free.position.x = 40;
      expect(names(met())).toEqual(['free']);
      w.dispose();
    });

    it('is a line, or has a box Babylon does not keep in step: always handed on', () => {
      const { w, boxes, index, down } = setUp();
      const line = CreateLines('line', { points: [new Vector3(-50, 0, 30), new Vector3(-40, 0, 30)] }, w.scene);
      const loose = CreateBox('loose', { size: 2 }, w.scene);
      loose.doNotSyncBoundingInfo = true;
      loose.position.x = -100;
      holdPlaces([line, loose]);
      expect(names(index.meeting([...boxes, line, loose], down(0)))).toEqual(['b0', 'line', 'loose']);
      expect(names(index.column([...boxes, line, loose], 0, 0))).toEqual(['b0', 'line', 'loose']);
      w.dispose();
    });
  });

  it('reads no box from Babylon for a line or a probe over many far boxes, once the boxes are kept', () => {
    const w = makeScene();
    const node = new TransformNode('area', w.scene);
    const ground = CreateGround('ground', { width: 4, height: 4 }, w.scene);
    ground.parent = node;
    const far: AbstractMesh[] = [];
    for (let i = 0; i < 500; i++) {
      const b = CreateBox(`far${i}`, { size: 3 }, w.scene);
      b.parent = node;
      const a = (i / 500) * Math.PI * 2;
      b.position.set((50 + i) * Math.cos(a), (i % 7) - 3, (50 + i) * Math.sin(a));
      far.push(b);
    }
    holdPlaces([node, ground, ...far]);
    const list = [...far, ground];
    const index = createBoxIndex(freshen);
    const column = (x?: number, z?: number) => index.column(list, x!, z!);
    const sideways = new Ray(new Vector3(0, 0.5, 0), new Vector3(0, 0.2, 1).normalize(), 40);
    // The first look reads every box once, to keep it.
    expect(probeWalkableSurface(column, 0, 0, 1)?.y).toBeCloseTo(0, 4);
    let reads = 0;
    for (const m of far) {
      const own = m.getBoundingInfo.bind(m);
      m.getBoundingInfo = () => (reads++, own());
    }
    for (let i = 0; i < 10; i++) {
      expect(probeWalkableSurface(column, 0.5, -0.5, 1)?.y).toBeCloseTo(0, 4);
      expect(probeWalkableSurfaceOver(column, 0, -1, 0)?.y).toBeCloseTo(0, 4);
      for (const m of index.meeting(list, sideways)) rayMayMeet(sideways, m);
    }
    expect(reads).toBe(0);
    w.dispose();
  });

  it('reads again only the boxes of meshes new to the list or whose places were held since, and finds each where it is', () => {
    const w = makeScene();
    const area = new TransformNode('area', w.scene);
    const blocks = [0, 1, 2, 3].map((i) => {
      const b = CreateBox(`block${i}`, { size: 2 }, w.scene);
      b.parent = area;
      b.position.set(i * 10, 0, 0);
      return b;
    });
    const tile = CreateBox('tile', { width: 100, height: 1, depth: 100 }, w.scene);
    tile.position.y = -20;
    holdPlaces([tile]);
    holdPlaces([area, ...blocks]);
    const list: AbstractMesh[] = [tile, ...blocks];
    const index = createBoxIndex(freshen);
    const down = (x: number) => new Ray(new Vector3(x, 100, 0), new Vector3(0, -1, 0), 200);
    expect(names(index.meeting(list, down(10)))).toEqual(['tile', 'block1']);
    const read = new Map<string, number>();
    for (const m of [...list]) {
      const own = m.getBoundingInfo.bind(m);
      m.getBoundingInfo = () => (read.set(m.name, (read.get(m.name) ?? 0) + 1), own());
    }
    // A block arrives, held as it comes, and one leaves from the middle: only the newcomer is read.
    const late = CreateBox('late', { size: 2 }, w.scene);
    late.position.set(50, 0, 0);
    holdPlaces([late]);
    const own = late.getBoundingInfo.bind(late);
    late.getBoundingInfo = () => (read.set('late', (read.get('late') ?? 0) + 1), own());
    list.splice(2, 1);
    list.push(late);
    expect(names(index.meeting(list, down(50)))).toEqual(['tile', 'late']);
    expect(names(index.meeting(list, down(20)))).toEqual(['tile', 'block2']);
    expect(names(index.meeting(list, down(10)))).toEqual(['tile']);
    expect([...read]).toEqual([['late', 1]]);
    // The blocks' area moves and their places are held again: they are read again, the tile is not.
    read.clear();
    area.position.x = 3;
    holdPlaces([area, ...blocks]);
    expect(names(index.meeting(list, down(23)))).toEqual(['tile', 'block2']);
    expect(names(index.meeting(list, down(20)))).toEqual(['tile']);
    expect(names(index.column(list, 50, 0))).toEqual(['tile', 'late']);
    expect([...read.keys()].sort()).toEqual(['block0', 'block2', 'block3']);
    w.dispose();
  });
});
