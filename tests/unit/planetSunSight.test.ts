// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Whether ground stands between the eye and the sun, over the far tiles drawn.
 * A tile far from the visitor keeps no copy of its vertices in the page, so
 * its triangles cannot be asked; it hides the sun where its bounds meet the
 * ray. That hides the sun a little early behind a far ridge, never late.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Ray } from '@babylonjs/core/Culling/ray';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import '@babylonjs/core/Culling/ray';
import { groundMeetsRay } from '../../src/scene/planet/sunSight';

function aRidge() {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const ridge = CreateBox('ridge', { size: 2 }, scene);
  ridge.position.set(0, 0, 10);
  ridge.computeWorldMatrix(true);
  return { engine, ridge };
}

describe('ground between the eye and the sun', () => {
  it('is found by the triangles of a tile the page holds a copy of', () => {
    const { engine, ridge } = aRidge();
    expect(groundMeetsRay([ridge], new Ray(Vector3.Zero(), new Vector3(0, 0, 1), 100), () => false)).toBe(true);
    expect(groundMeetsRay([ridge], new Ray(Vector3.Zero(), new Vector3(0, 0, -1), 100), () => false)).toBe(false);
    engine.dispose();
  });

  it('is found where the bounds of a tile with no copy meet the ray, and not where they do not', () => {
    const { engine, ridge } = aRidge();
    ridge.geometry!.clearCachedData();
    // Its triangles cannot be asked now.
    expect(new Ray(Vector3.Zero(), new Vector3(0, 0, 1), 100).intersectsMesh(ridge, true).hit).toBe(false);
    expect(groundMeetsRay([ridge], new Ray(Vector3.Zero(), new Vector3(0, 0, 1), 100), () => true)).toBe(true);
    expect(groundMeetsRay([ridge], new Ray(Vector3.Zero(), new Vector3(0, 0, -1), 100), () => true)).toBe(false);
    expect(groundMeetsRay([ridge], new Ray(Vector3.Zero(), new Vector3(0, 0, 1), 5), () => true)).toBe(false);
    engine.dispose();
  });
});
