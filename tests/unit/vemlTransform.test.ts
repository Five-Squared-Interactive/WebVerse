// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests for the single documented RH->LH conversion + transform
// application. NullEngine + real nodes.
//
// The property test (handedness is never improvised): a parent/child transform chain built as Babylon nodes must
// produce world positions equal to the INDEPENDENT analytic quaternion
// composition of the document values. If anyone reintroduces an axis flip in
// the conversion, the analytic reference and the node graph diverge and this
// goes red.
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3, Quaternion } from '@babylonjs/core/Maths/math.vector';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import type { VemlScaleTransform, VemlSizeTransform } from '../../src/veml/documentModel';
import {
  applyVemlTransform,
  computeSizeScale,
  vemlPositionToBabylon,
  vemlRotationToBabylon,
} from '../../src/scene/vemlTransform';

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

/** Deterministic PRNG (mulberry32) — no new dependency, reproducible cases. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randQuat(rnd: () => number): { x: number; y: number; z: number; w: number } {
  // Uniform-ish random unit quaternion.
  const u1 = rnd();
  const u2 = rnd() * 2 * Math.PI;
  const u3 = rnd() * 2 * Math.PI;
  const s1 = Math.sqrt(1 - u1);
  const s2 = Math.sqrt(u1);
  return {
    x: s1 * Math.sin(u2),
    y: s1 * Math.cos(u2),
    z: s2 * Math.sin(u3),
    w: s2 * Math.cos(u3),
  };
}

describe('RH->LH conversion property', () => {
  it('verbatim mapping: 100 random parent/child chains match analytic composition', () => {
    const w = makeScene();
    const rnd = mulberry32(0x2c0de);
    for (let caseIdx = 0; caseIdx < 100; caseIdx++) {
      const pPos = { x: (rnd() - 0.5) * 20, y: (rnd() - 0.5) * 20, z: (rnd() - 0.5) * 20 };
      const pRot = randQuat(rnd);
      const pScl = { x: 0.5 + rnd() * 2, y: 0.5 + rnd() * 2, z: 0.5 + rnd() * 2 };
      const cPos = { x: (rnd() - 0.5) * 4, y: (rnd() - 0.5) * 4, z: (rnd() - 0.5) * 4 };
      const cRot = randQuat(rnd);
      const cScl = { x: 0.5 + rnd() * 2, y: 0.5 + rnd() * 2, z: 0.5 + rnd() * 2 };

      const parent = new TransformNode(`p${caseIdx}`, w.scene);
      applyVemlTransform(
        parent,
        { kind: 'scaletransform', position: pPos, rotation: pRot, scale: pScl } as VemlScaleTransform,
        { allowScale: true, allowSize: false },
      );
      const child = new TransformNode(`c${caseIdx}`, w.scene);
      applyVemlTransform(
        child,
        { kind: 'scaletransform', position: cPos, rotation: cRot, scale: cScl } as VemlScaleTransform,
        { allowScale: true, allowSize: false },
      );
      child.parent = parent;
      child.computeWorldMatrix(true);
      const nodeWorld = child.getAbsolutePosition();

      // INDEPENDENT analytic reference: worldChild = pPos + R(pRot) * (pScl ⊙ cPos).
      const q = new Quaternion(pRot.x, pRot.y, pRot.z, pRot.w);
      const scaledChild = new Vector3(pScl.x * cPos.x, pScl.y * cPos.y, pScl.z * cPos.z);
      const rotated = scaledChild.applyRotationQuaternion(q);
      const analytic = new Vector3(pPos.x, pPos.y, pPos.z).add(rotated);

      expect(nodeWorld.x).toBeCloseTo(analytic.x, 3);
      expect(nodeWorld.y).toBeCloseTo(analytic.y, 3);
      expect(nodeWorld.z).toBeCloseTo(analytic.z, 3);
    }
    w.dispose();
  });

  it('the conversion helpers are the identity mapping (verbatim into Babylon LH Y-up)', () => {
    const p = vemlPositionToBabylon({ x: 1, y: -2, z: 3 });
    expect([p.x, p.y, p.z]).toEqual([1, -2, 3]);
    const q = vemlRotationToBabylon({ x: 0.1, y: 0.2, z: 0.3, w: 0.9 });
    expect([q.x, q.y, q.z, q.w]).toEqual([0.1, 0.2, 0.3, 0.9]);
  });
});

describe('applyVemlTransform (Story 2.3 AC1; conformance C.8/C.9)', () => {
  it('scaletransform applies position/rotation/scale verbatim', () => {
    const w = makeScene();
    const node = new TransformNode('n', w.scene);
    const res = applyVemlTransform(
      node,
      {
        kind: 'scaletransform',
        position: { x: 5, y: 6, z: 7 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 2, y: 3, z: 4 },
      } as VemlScaleTransform,
      { allowScale: true, allowSize: false },
    );
    expect(res.ok).toBe(true);
    expect([node.position.x, node.position.y, node.position.z]).toEqual([5, 6, 7]);
    expect([node.scaling.x, node.scaling.y, node.scaling.z]).toEqual([2, 3, 4]);
    w.dispose();
  });

  it('sizetransform computes per-axis scale = size / originalMeshSize (MeshEntity.cs:276-286)', () => {
    const w = makeScene();
    const mesh = CreateBox('b', { size: 1 }, w.scene); // unit bounds ~1x1x1
    mesh.computeWorldMatrix(true);
    const box = mesh.getBoundingInfo().boundingBox;
    const original = box.maximum.subtract(box.minimum);
    const res = applyVemlTransform(
      mesh,
      {
        kind: 'sizetransform',
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        size: { x: 40, y: 0.2, z: 40 },
      } as VemlSizeTransform,
      { allowScale: true, allowSize: true, originalSize: () => original },
    );
    expect(res.ok).toBe(true);
    expect(mesh.scaling.x).toBeCloseTo(40 / original.x, 3);
    expect(mesh.scaling.y).toBeCloseTo(0.2 / original.y, 3);
    expect(mesh.scaling.z).toBeCloseTo(40 / original.z, 3);
    w.dispose();
  });

  it('computeSizeScale guards a degenerate (~zero) original axis with factor 1', () => {
    const scale = computeSizeScale({ x: 10, y: 5, z: 10 }, new Vector3(2, 0, 2));
    expect(scale.x).toBeCloseTo(5, 3);
    expect(scale.y).toBe(1); // no Infinity
    expect(scale.z).toBeCloseTo(5, 3);
  });

  it('rejects a sizetransform where size is not allowed (container semantics)', () => {
    const w = makeScene();
    const node = new TransformNode('c', w.scene);
    const res = applyVemlTransform(
      node,
      {
        kind: 'sizetransform',
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        size: { x: 1, y: 1, z: 1 },
      } as VemlSizeTransform,
      { allowScale: true, allowSize: false },
    );
    expect(res.ok).toBe(false);
    w.dispose();
  });

  it('rejects a canvastransform (never valid for this story tier)', () => {
    const w = makeScene();
    const node = new TransformNode('c', w.scene);
    const res = applyVemlTransform(
      node,
      { kind: 'canvastransform', positionPercent: { x: 0, y: 0 }, sizePercent: { x: 1, y: 1 } },
      { allowScale: true, allowSize: true, originalSize: () => new Vector3(1, 1, 1) },
    );
    expect(res.ok).toBe(false);
    w.dispose();
  });

  it('undefined transform applies identity defaults (v4-lenient, deviation)', () => {
    const w = makeScene();
    const node = new TransformNode('n', w.scene);
    node.position.set(9, 9, 9);
    const res = applyVemlTransform(node, undefined, { allowScale: true, allowSize: false });
    expect(res.ok).toBe(true);
    expect([node.position.x, node.position.y, node.position.z]).toEqual([0, 0, 0]);
    expect([node.scaling.x, node.scaling.y, node.scaling.z]).toEqual([1, 1, 1]);
    w.dispose();
  });
});
