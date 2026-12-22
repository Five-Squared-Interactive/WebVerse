// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Keeps a sky dome between the view's near and far planes, so the sky is drawn
 * behind everything whatever planes the world asks for.
 *
 * A dome is a sphere centered on the eye that writes no depth, so its size only
 * has to fall inside what the camera draws. Built at the size the camera had
 * then, it would vanish when a world later draws less far than that, or grow
 * into the near plane of a world that draws from far away. Before each camera
 * draws, a dome outside its range is scaled to sit just inside the far plane;
 * one already inside is left as it is, so a world that sets no planes draws
 * its sky exactly as before.
 */
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Scene } from '@babylonjs/core/scene';

/** How far inside the far plane a dome sits, as a share of it. */
const SHARE_OF_FAR = 0.9;
/** How far past the near plane a dome must reach, as a multiple of it. */
const PAST_NEAR = 1.05;

/**
 * The scale for a dome of radius `radius` (at scale 1) under these planes: `current` when the dome already fits, else
 * the scale that puts it just inside the far plane. `far` of 0 is an endless far plane, in which anything fits.
 */
export function skyScaleFor(radius: number, current: number, near: number, far: number): number {
  if (!(radius > 0)) return current;
  const r = radius * current;
  const fits = r > near * PAST_NEAR && (far === 0 || r < far * SHARE_OF_FAR * 1.0001);
  if (fits) return current;
  if (far === 0) return (near * PAST_NEAR * 2) / radius;
  const inside = far * SHARE_OF_FAR;
  // Planes too close together for a dome between them: halfway, which is the best there is.
  return inside > near * PAST_NEAR ? inside / radius : (near + far) / 2 / radius;
}

/** Each scene's domes, so a camera that draws into a picture rather than through the scene's cameras can fit them. */
const domes = new WeakMap<Scene, Set<(camera: Camera) => void>>();

/** Fit every dome of `scene` to `camera`'s planes: for a camera that draws into a picture, which the scene does not announce. */
export function fitSkiesFor(scene: Scene, camera: Camera): void {
  for (const fit of domes.get(scene) ?? []) fit(camera);
}

/** Keep `mesh` within each camera's planes as it draws. Returns the undo. */
export function keepSkyInRange(mesh: AbstractMesh, scene: Scene): () => void {
  // The dome's own radius: half its widest extent (the bounding sphere is the box's corner, too far out for a sphere).
  const e = mesh.getBoundingInfo().boundingBox.extendSize;
  const radius = Math.max(e.x, e.y, e.z);
  const fit = (camera: Camera): void => {
    if (mesh.isDisposed()) return;
    const s = skyScaleFor(radius, mesh.scaling.x, camera.minZ, camera.maxZ);
    if (s !== mesh.scaling.x) mesh.scaling.setAll(s);
  };
  const observer = scene.onBeforeCameraRenderObservable.add(fit);
  let set = domes.get(scene);
  if (!set) domes.set(scene, (set = new Set()));
  set.add(fit);
  return () => {
    scene.onBeforeCameraRenderObservable.remove(observer);
    domes.get(scene)?.delete(fit);
  };
}

/** What the engine sorts solid things by: one drawable part of a mesh. */
interface Drawn {
  getMesh(): AbstractMesh;
}

/** The engine's own order for solid things: oldest material first, which keeps like materials together. */
const byMaterialAge = (a: Drawn, b: Drawn): number => {
  const ma = a.getMesh(), mb = b.getMesh();
  return ma.material && mb.material ? ma.material.uniqueId - mb.material.uniqueId : ma.uniqueId - mb.uniqueId;
};

/** Each scene's skies that are drawn first, by the group they are drawn in. */
const firstDrawn = new WeakMap<Scene, Map<number, Set<AbstractMesh>>>();

/**
 * Draw `mesh` before every other solid thing in its rendering group, whenever it or its material was made. A dome
 * writes no depth and stands nearer than a far world, so it must be drawn first: drawn later, it is drawn over
 * whatever lies farther off than it stands. The mesh's material must be a solid one: things drawn with alpha
 * testing or blended come after all solid things, in the order they always had. Returns the undo.
 */
export function drawSkyFirst(mesh: AbstractMesh, scene: Scene): () => void {
  const group = mesh.renderingGroupId;
  let groups = firstDrawn.get(scene);
  if (!groups) firstDrawn.set(scene, (groups = new Map()));
  const all = groups;
  let skies = all.get(group);
  if (!skies) {
    const set = (skies = new Set<AbstractMesh>());
    all.set(group, set);
    scene.setRenderingOrder(group, (a: Drawn, b: Drawn) => {
      const sa = set.has(a.getMesh()), sb = set.has(b.getMesh());
      return sa === sb ? byMaterialAge(a, b) : sa ? -1 : 1;
    });
  }
  skies.add(mesh);
  return () => {
    const set = all.get(group);
    if (!set?.delete(mesh) || set.size > 0) return;
    all.delete(group);
    // No sky left: the engine's own order again.
    if (!scene.isDisposed) scene.setRenderingOrder(group, null);
  };
}
