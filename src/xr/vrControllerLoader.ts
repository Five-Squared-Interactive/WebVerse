// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Reads a controller's model into the scene.
 *
 * The model reader is the one every world's models are read with, fetched
 * here when a controller's model is first wanted, so a visitor who never
 * puts a headset on fetches none of this.
 *
 * A model is made in the headset's coordinates, about the point the hand
 * holds: right-handed, pointing along minus z. The scene is left-handed,
 * pointing along plus z; the two differ by a mirror in z (xrPose.ts). The
 * reader gives every model one root that carries its own change of
 * handedness. That root is used here as the grip itself: its scale mirrors
 * the model in z, and its place and turn are the grip's, already in the
 * scene's coordinates. Nothing walks on a controller, picks it or collides
 * with it.
 */
import type { Scene } from '@babylonjs/core/scene';
import type { ControllerHand, ControllerModelNode } from './vrControllerModels';

interface RootLike {
  position: { set(x: number, y: number, z: number): unknown };
  scaling: { set(x: number, y: number, z: number): unknown };
  rotationQuaternion: { set(x: number, y: number, z: number, w: number): unknown } | null;
  setEnabled(on: boolean): void;
}

export async function loadControllerModel(url: string, hand: ControllerHand, scene: Scene, fetchImpl: typeof fetch = fetch): Promise<ControllerModelNode> {
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bytes = await res.arrayBuffer();
  const { loadGlbContainer } = await import('../engine/gltfChunk');
  const container = await loadGlbContainer(bytes, scene, `vr-controller-${hand}.glb`, scene.getEngine().isWebGPU ? 'webgpu' : undefined);
  const root = container.meshes[0] as unknown as RootLike | undefined;
  if (!root || !root.rotationQuaternion) {
    container.dispose();
    throw new Error('a model with no root');
  }
  for (const group of container.animationGroups) group.stop();
  for (const mesh of container.meshes) {
    mesh.isPickable = false;
    mesh.checkCollisions = false;
  }
  root.scaling.set(1, 1, -1);
  root.setEnabled(false);
  container.addAllToScene();
  return {
    place(origin, rotation): void {
      root.position.set(origin.x, origin.y, origin.z);
      root.rotationQuaternion!.set(rotation.x, rotation.y, rotation.z, rotation.w);
    },
    setEnabled: (on) => root.setEnabled(on),
    dispose: () => container.dispose(),
  };
}
