// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests for the ground probe. NullEngine scenes: computeWorldMatrix is
// the probe's own job (no render loop does it), so these tests deliberately do NOT pre-compute
// matrices — a probe that forgot to refresh them fails here.
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Ray } from '@babylonjs/core/Culling/ray.core';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import {
  MAX_HEIGHT_Y,
  MIN_HEIGHT_Y,
  PROBE_SPAN_M,
  PROBE_START_MARGIN_M,
  PROBE_TOP_Y,
  probeWalkableSurface,
  probeWalkableSurfaceY,
  probeWalkableSurfaceOver,
  rayMayMeet,
} from '../../src/controller/groundProbe';
// Material import ONLY via the shader manifest (a lint invariant).
import { StandardMaterial } from '../../src/engine/shaderImports';

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

function walkables(...meshes: AbstractMesh[]): () => readonly AbstractMesh[] {
  return () => meshes;
}

describe('probeWalkableSurfaceY (Story 1.3 AC 2)', () => {
  it('probe geometry: starts at maxHeight + 100 and spans down to minHeight', () => {
    // Load-bearing constants for the whole grounding contract.
    expect(PROBE_START_MARGIN_M).toBe(100);
    expect(PROBE_TOP_Y).toBe(MAX_HEIGHT_Y + 100);
    expect(PROBE_SPAN_M).toBe(PROBE_TOP_Y - MIN_HEIGHT_Y);
  });

  it('returns the surface y of a walkable mesh in the column', () => {
    const w = makeScene();
    const ground = CreateGround('g', { width: 20, height: 20 }, w.scene);
    ground.position.y = 2.5;
    expect(probeWalkableSurfaceY(walkables(ground), 0, 0)).toBeCloseTo(2.5, 4);
    w.dispose();
  });

  it('returns the TOPMOST surface when walkable meshes stack in the column', () => {
    const w = makeScene();
    const lower = CreateBox('lower', { size: 4 }, w.scene); // top at 2
    const upper = CreateBox('upper', { size: 2 }, w.scene);
    upper.position.y = 4; // top at 5
    expect(probeWalkableSurfaceY(walkables(lower, upper), 0, 0)).toBeCloseTo(5, 4);
    // Order independence: the highest wins regardless of iteration order.
    expect(probeWalkableSurfaceY(walkables(upper, lower), 0, 0)).toBeCloseTo(5, 4);
    w.dispose();
  });

  it('NEVER accepts a mesh that is not designated walkable — pickable/collidable or not (AC 2)', () => {
    const w = makeScene();
    // The backdrop/sky class of bug: a real mesh, pickable AND collidable,
    // sitting right in the column — designation is the ONLY filter.
    const backdrop = CreateGround('backdrop', { width: 60, height: 60 }, w.scene);
    backdrop.position.y = 5;
    backdrop.isPickable = true;
    backdrop.checkCollisions = true;
    expect(probeWalkableSurfaceY(walkables(), 0, 0)).toBeNull();
    const floor = CreateGround('floor', { width: 60, height: 60 }, w.scene);
    floor.position.y = 0;
    // With a real floor designated, the backdrop above it STILL never wins.
    expect(probeWalkableSurfaceY(walkables(floor), 0, 0)).toBeCloseTo(0, 4);
    w.dispose();
  });

  it('returns null for an empty column', () => {
    const w = makeScene();
    const offColumn = CreateBox('off', { size: 2 }, w.scene);
    offColumn.position.x = 10; // walkable, but not in THIS column
    expect(probeWalkableSurfaceY(walkables(offColumn), 0, 0)).toBeNull();
    w.dispose();
  });

  it('finds ground across the FULL vertical span — near +8192 and near −8192 (lessons-learned §5)', () => {
    const w = makeScene();
    const high = CreateBox('high', { size: 20 }, w.scene);
    high.position.y = 8000 - 10; // top at exactly 8000
    const low = CreateBox('low', { size: 20 }, w.scene);
    low.position = new Vector3(100, -8000 - 10, 0); // top at exactly -8000
    expect(probeWalkableSurfaceY(walkables(high), 0, 0)).toBeCloseTo(8000, 3);
    expect(probeWalkableSurfaceY(walkables(low), 100, 0)).toBeCloseTo(-8000, 3);
    w.dispose();
  });

  it('uses precise triangle picking on the production path — pinned where bbox-top would differ', () => {
    // A box rotated 45° about z: bbox-top is the raised CORNER (y = 4 + 2√2 ≈
    // 6.83) but the true surface at an off-apex column is lower — only the
    // precise triangle branch returns it. (A material-less mesh does NOT
    // degrade: subMesh.getMaterial() falls back to scene.defaultMaterial, so
    // it takes this same precise path — verified against Babylon 9.15.0
    // abstractMesh.pure.js during the 1.3 review.)
    const w = makeScene();
    const box = CreateBox('rot', { size: 4 }, w.scene);
    box.position.y = 4;
    box.rotation.z = Math.PI / 4;
    box.material = new StandardMaterial('m', w.scene);
    const apexY = 4 + 2 * Math.SQRT2;
    // At x=1 the tilted top face is exactly 1 below the apex; bbox-top would
    // report apexY and fail this assertion.
    expect(probeWalkableSurfaceY(walkables(box), 1, 0)).toBeCloseTo(apexY - 1, 2);
    w.dispose();
  });

  it('degraded bounding-info hit (subMeshId −1, non-triangle fillMode): grounds at bbox TOP, never mesh middle', () => {
    // The ONLY way onto Babylon's bounding-info-only path is a material whose
    // fillMode supports no intersection (e.g. PointListDrawMode = 3): there
    // `distance` targets the bounding-sphere CENTER (mesh middle, y = 4 here)
    // — the probe must use the world bbox ceiling (6) instead.
    const w = makeScene();
    const box = CreateBox('pointfill', { size: 4 }, w.scene); // spans [2, 6]
    box.position.y = 4;
    const mat = new StandardMaterial('pf', w.scene);
    mat.fillMode = 3; // PointListDrawMode — no triangle intersection support
    box.material = mat;
    expect(probeWalkableSurfaceY(walkables(box), 0, 0)).toBeCloseTo(6, 4);
    w.dispose();
  });

  it('a walkable surface ABOVE maxHeight is never ground (C.3: no resting above the world ceiling)', () => {
    const w = makeScene();
    const high = CreateBox('tooHigh', { size: 100 }, w.scene);
    high.position.y = 8200; // top at 8250 > MAX_HEIGHT_Y — reachable by the
    high.material = new StandardMaterial('mh', w.scene); // ray (starts 8292)
    expect(probeWalkableSurfaceY(walkables(high), 0, 0)).toBeNull();
    // A legal surface lower in the same column still wins normally.
    const legal = CreateBox('legal', { size: 20 }, w.scene);
    legal.position.y = 8000 - 10; // top at 8000
    legal.material = new StandardMaterial('ml', w.scene);
    expect(probeWalkableSurfaceY(walkables(high, legal), 0, 0)).toBeCloseTo(8000, 3);
    w.dispose();
  });

  it('skips disposed meshes still present in a stale walkable list', () => {
    const w = makeScene();
    const ground = CreateGround('g', { width: 20, height: 20 }, w.scene);
    const provider = walkables(ground);
    expect(probeWalkableSurfaceY(provider, 0, 0)).toBeCloseTo(0, 4);
    ground.dispose();
    expect(probeWalkableSurfaceY(provider, 0, 0)).toBeNull();
    w.dispose();
  });

  it('sees a mesh added with a never-computed world matrix (streamed-in floor)', () => {
    const w = makeScene();
    const floor = CreateGround('late', { width: 20, height: 20 }, w.scene);
    floor.position.y = 3;
    // No computeWorldMatrix call here — the probe must force it itself.
    expect(probeWalkableSurfaceY(walkables(floor), 0, 0)).toBeCloseTo(3, 4);
    w.dispose();
  });
});

describe('probeWalkableSurfaceOver', () => {
  it('finds the top of the ground a point is inside: the nearest surface over it, facing up', () => {
    const w = makeScene();
    const box = CreateBox('solid', { size: 4 }, w.scene); // spans [2, 6]
    box.position.y = 4;
    box.material = new StandardMaterial('m', w.scene);
    const over = probeWalkableSurfaceOver(walkables(box), 0, 3, 0);
    expect(over?.y).toBeCloseTo(6, 4);
    expect(over!.up).toBeGreaterThan(0.99);
    w.dispose();
  });

  it('finds the underside of a roof over a point in the air under it, facing down', () => {
    const w = makeScene();
    const roof = CreateBox('roof', { size: 4 }, w.scene); // spans [2, 6]
    roof.position.y = 4;
    roof.material = new StandardMaterial('m', w.scene);
    const over = probeWalkableSurfaceOver(walkables(roof), 0, 0, 0);
    expect(over?.y).toBeCloseTo(2, 4);
    expect(over!.up).toBeLessThan(-0.99);
    w.dispose();
  });

  it('finds the nearest of several, and nothing over a point above them all', () => {
    const w = makeScene();
    const lower = CreateBox('lower', { size: 4 }, w.scene); // spans [-2, 2]
    const upper = CreateBox('upper', { size: 4 }, w.scene); // spans [2, 6]: where they meet, a face inside the ground
    upper.position.y = 4;
    const over = probeWalkableSurfaceOver(walkables(upper, lower), 0, 1, 0);
    expect(over?.y).toBeCloseTo(2, 4);
    expect(over!.up).toBeGreaterThan(0.99);
    expect(probeWalkableSurfaceOver(walkables(upper, lower), 0, 7, 0)).toBeNull();
    w.dispose();
  });
});

describe('what a probe looks at', () => {
  /** Boxes about the scene, none of them over (0, 0): some turned, scaled and mirrored under nodes of their own. */
  const farAway = (scene: Scene): AbstractMesh[] => {
    const out: AbstractMesh[] = [];
    for (let i = 0; i < 40; i++) {
      const b = CreateBox(`far${i}`, { width: 4, height: 8, depth: 4 }, scene);
      b.material = new StandardMaterial(`m${i}`, scene);
      const a = (i / 40) * Math.PI * 2;
      if (i % 2) {
        const node = new TransformNode(`node${i}`, scene);
        node.rotationQuaternion = Quaternion.RotationAxis(new Vector3(0.3, 1, 0.2).normalize(), a);
        node.scaling.set(1, 1, -1);
        b.parent = node;
        b.position.set(30 * Math.cos(a), 0, 30 * Math.sin(a));
        b.position = Vector3.TransformCoordinates(b.position, Matrix.Invert(node.computeWorldMatrix(true)));
      } else b.position.set(30 * Math.cos(a), i - 20, 30 * Math.sin(a));
      out.push(b);
    }
    return out;
  };
  const castAt = () => {
    const spy = vi.spyOn(Ray.prototype, 'intersectsMesh');
    return { meshes: () => spy.mock.calls.map((c) => c[0].name), done: () => spy.mockRestore() };
  };

  it('casts at no mesh whose box the column misses, and finds the same ground', () => {
    const w = makeScene();
    const ground = CreateGround('g', { width: 2, height: 2 }, w.scene);
    ground.position.y = 2.5;
    const set = walkables(...farAway(w.scene), ground);
    const cast = castAt();
    expect(probeWalkableSurfaceY(set, 0, 0)).toBeCloseTo(2.5, 4);
    expect(probeWalkableSurface(set, 0, 0, 3)?.y).toBeCloseTo(2.5, 4);
    expect(probeWalkableSurfaceOver(set, 0, 2, 0)?.y).toBeCloseTo(2.5, 4);
    expect(new Set(cast.meshes())).toEqual(new Set(['g']));
    cast.done();
    w.dispose();
  });

  it('still finds ground a turned, mirrored node puts under the column, and each of the far boxes under its own', () => {
    const w = makeScene();
    const far = farAway(w.scene);
    for (const b of far) {
      b.computeWorldMatrix(true);
      const c = b.getBoundingInfo().boundingSphere.centerWorld.clone();
      const top = probeWalkableSurfaceY(walkables(...far), c.x, c.z);
      // The same answer as each box alone gives, cast at with nothing skipped.
      const cast = castAt();
      const alone = probeWalkableSurfaceY(walkables(b), c.x, c.z);
      expect(cast.meshes()).toContain(b.name);
      cast.done();
      expect(alone).not.toBeNull();
      expect(top).toBeGreaterThanOrEqual(alone! - 1e-9);
    }
    w.dispose();
  });

  it('says a ray may meet a mesh only when it crosses the mesh’s box in the world, ahead of it however far', () => {
    const w = makeScene();
    const box = CreateBox('b', { size: 2 }, w.scene);
    box.position.set(10, 0, 0);
    box.computeWorldMatrix(true);
    const right = new Vector3(1, 0, 0);
    expect(rayMayMeet(new Ray(new Vector3(0, 0, 0), right, 1), box), 'ahead, past the ray’s length').toBe(true);
    expect(rayMayMeet(new Ray(new Vector3(20, 0, 0), right, 100), box), 'behind').toBe(false);
    expect(rayMayMeet(new Ray(new Vector3(0, 1.5, 0), right, 100), box), 'over it').toBe(false);
    expect(rayMayMeet(new Ray(new Vector3(10, 0, 0), right, 100), box), 'from inside').toBe(true);
    expect(rayMayMeet(new Ray(new Vector3(0, 0, 0), new Vector3(10, 0.9, 0).normalize(), 100), box), 'slanting into it').toBe(true);
    expect(rayMayMeet(new Ray(new Vector3(0, 0, 0), new Vector3(10, 1.2, 0).normalize(), 100), box), 'slanting over it').toBe(false);
    w.dispose();
  });

  it('tells the walkable source which column it looks along, so the source may leave out what cannot reach it', () => {
    const w = makeScene();
    const ground = CreateGround('g', { width: 20, height: 20 }, w.scene);
    const asked: (number | undefined)[][] = [];
    const source = (x?: number, z?: number) => (asked.push([x, z]), [ground]);
    probeWalkableSurfaceY(source, 3, -4);
    probeWalkableSurface(source, 5, 6, 1);
    probeWalkableSurfaceOver(source, -7, -1, 8);
    expect(asked).toEqual([
      [3, -4],
      [5, 6],
      [-7, 8],
    ]);
    w.dispose();
  });
});
