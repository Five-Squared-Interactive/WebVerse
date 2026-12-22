// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What a world's camera needs of an entity: where it stands, and which of its
 * meshes a picture can be shown on.
 */
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { EntityRegistry } from '../entityRegistry';
import type { Quat, Vec3 } from './worldCameras';
import { positionInWorld, rotationInWorld } from '../worldFrame';

/**
 * An entity's pose in world coordinates, or null when it has no node. `frame` is the node whose own axes are the
 * world's, where the scene's are not (worldFrame.ts).
 */
export function entityPoseOf(registry: Pick<EntityRegistry, 'get'>, id: string, frame: TransformNode | null = null): { position: Vec3; rotation: Quat } | null {
  const entity = registry.get(id);
  const node = entity?.rootNode;
  if (!entity || entity.isDisposed() || !node || node.isDisposed()) return null;
  node.computeWorldMatrix(true);
  const p = positionInWorld(frame, node);
  const q = rotationInWorld(frame, node);
  return { position: { x: p.x, y: p.y, z: p.z }, rotation: { x: q.x, y: q.y, z: q.z, w: q.w } };
}

/**
 * The meshes of an entity a picture can be shown on: every mesh it owns (or its root, when that is a mesh and it owns
 * none), or only those wearing the material named `material`.
 */
export function surfaceMeshesOf(registry: Pick<EntityRegistry, 'get'>, id: string, material?: string): AbstractMesh[] {
  const entity = registry.get(id);
  if (!entity || entity.isDisposed() || entity.status !== 'loaded') return [];
  let meshes: AbstractMesh[] = [...entity.ownedMeshes()];
  const root = entity.rootNode as AbstractMesh | undefined;
  if (meshes.length === 0 && root && typeof (root as { getTotalVertices?: unknown }).getTotalVertices === 'function') meshes = [root];
  meshes = meshes.filter((m) => !m.isDisposed() && m.getTotalVertices() > 0);
  return material === undefined ? meshes : meshes.filter((m) => m.material?.name === material);
}
