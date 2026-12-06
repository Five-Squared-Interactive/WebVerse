// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Whether ground stands between the eye and the sun, along `ray`, over the
 * far tiles' meshes. A mesh the page holds a copy of is asked by its
 * triangles. A tile far from the visitor keeps only what the GPU draws
 * (planetView's lightenTiles), so its triangles cannot be asked: it hides
 * the sun where its bounds meet the ray, which hides it a little early
 * behind a far ridge, never late.
 */
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Ray } from '@babylonjs/core/Culling/ray';

export function groundMeetsRay(meshes: readonly AbstractMesh[], ray: Ray, noCopy: (mesh: AbstractMesh) => boolean): boolean {
  return meshes.some((m) => (noCopy(m) ? boxWithin(ray, m) : ray.intersectsMesh(m as Mesh, true).hit));
}

/** Whether `ray` enters the mesh's world bounds within its length (Babylon's own box test ignores the length). */
function boxWithin(ray: Ray, mesh: AbstractMesh): boolean {
  const { minimumWorld: lo, maximumWorld: hi } = mesh.getBoundingInfo().boundingBox;
  let near = 0;
  let far = ray.length;
  for (const axis of ['x', 'y', 'z'] as const) {
    const o = ray.origin[axis];
    const d = ray.direction[axis];
    if (Math.abs(d) < 1e-12) {
      if (o < lo[axis] || o > hi[axis]) return false;
      continue;
    }
    let t0 = (lo[axis] - o) / d;
    let t1 = (hi[axis] - o) / d;
    if (t0 > t1) [t0, t1] = [t1, t0];
    near = Math.max(near, t0);
    far = Math.min(far, t1);
    if (near > far) return false;
  }
  return true;
}
