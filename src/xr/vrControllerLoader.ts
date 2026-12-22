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
import { mixPose, type PartPose, type PartState } from './vrControllerParts';

/** A node of the model, as much of it as moving a part needs. */
interface NodeLike {
  name: string;
  position: { x: number; y: number; z: number; set(x: number, y: number, z: number): unknown };
  rotationQuaternion: { x: number; y: number; z: number; w: number; set(x: number, y: number, z: number, w: number): unknown } | null;
  getChildMeshes?(): MeshLike[];
}
interface MaterialLike {
  clone(name: string): MaterialLike | null;
  emissiveColor?: { set(r: number, g: number, b: number): unknown };
  dispose(): void;
}
interface MeshLike {
  material: MaterialLike | null;
}

/** A moving part: the node that is shown, where it is at rest and at full travel, and what it carries. */
interface Part {
  shown: NodeLike;
  rest: PartPose;
  full: PartPose;
  meshes: MeshLike[];
}

/** The tint of a part a finger rests on: the bar's accent, soft. */
const TOUCH_TINT = [0.2, 0.18, 0.56] as const;

const poseOf = (n: NodeLike): PartPose | null =>
  n.rotationQuaternion
    ? { position: { x: n.position.x, y: n.position.y, z: n.position.z }, rotation: { x: n.rotationQuaternion.x, y: n.rotationQuaternion.y, z: n.rotationQuaternion.z, w: n.rotationQuaternion.w } }
    : null;

/**
 * The model's moving parts, by the name their three nodes share: `<name>_value` is shown, `<name>_min` is it at
 * rest, `<name>_max` at full travel. A part missing either end is left alone.
 */
function partsOf(nodes: readonly NodeLike[]): Map<string, Part> {
  const byName = new Map(nodes.map((n) => [n.name, n]));
  const parts = new Map<string, Part>();
  for (const shown of nodes) {
    if (!shown.name.endsWith('_value') || !shown.rotationQuaternion) continue;
    const name = shown.name.slice(0, -'_value'.length);
    const min = byName.get(`${name}_min`);
    const max = byName.get(`${name}_max`);
    const rest = min ? poseOf(min) : null;
    const full = max ? poseOf(max) : null;
    if (!rest || !full) continue;
    parts.set(name, { shown, rest, full, meshes: shown.getChildMeshes?.() ?? [] });
  }
  return parts;
}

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
  const parts = partsOf([...container.transformNodes, ...container.meshes] as unknown as NodeLike[]);
  // A mesh a finger rests on wears a tinted copy of its material, made the first time it is needed; the model's
  // parts share one material, so tinting that would light the whole controller.
  const plain = new Map<MeshLike, MaterialLike | null>();
  const tinted = new Map<MaterialLike, MaterialLike>();
  const light = (mesh: MeshLike, on: boolean): void => {
    if (!plain.has(mesh)) plain.set(mesh, mesh.material);
    const own = plain.get(mesh) ?? null;
    if (!on || !own) {
      mesh.material = own;
      return;
    }
    let tint = tinted.get(own);
    if (!tint) {
      const made = own.clone(`vr-controller-touch:${hand}`);
      if (!made?.emissiveColor) {
        made?.dispose();
        return;
      }
      made.emissiveColor.set(TOUCH_TINT[0], TOUCH_TINT[1], TOUCH_TINT[2]);
      tinted.set(own, (tint = made));
    }
    mesh.material = tint;
  };
  return {
    parts: () => [...parts.keys()],
    setInput(states: Record<string, PartState>): void {
      // A mesh is lit if any part it hangs under has a finger on it (the stick hangs under three).
      const touched = new Map<MeshLike, boolean>();
      for (const [name, part] of parts) {
        const state = states[name];
        const pose = mixPose(part.rest, part.full, state?.value ?? 0);
        part.shown.position.set(pose.position.x, pose.position.y, pose.position.z);
        part.shown.rotationQuaternion!.set(pose.rotation.x, pose.rotation.y, pose.rotation.z, pose.rotation.w);
        for (const mesh of part.meshes) touched.set(mesh, (touched.get(mesh) ?? false) || state?.touched === true);
      }
      for (const [mesh, on] of touched) light(mesh, on);
    },
    place(origin, rotation): void {
      root.position.set(origin.x, origin.y, origin.z);
      root.rotationQuaternion!.set(rotation.x, rotation.y, rotation.z, rotation.w);
    },
    setEnabled: (on) => root.setEnabled(on),
    dispose: (): void => {
      for (const tint of tinted.values()) tint.dispose();
      container.dispose();
    },
  };
}
