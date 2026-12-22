// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The world's own coordinates, where the scene's are not them.
 *
 * In most worlds the scene's axes are the world's. A world with planets is
 * different: the scene is kept about the visitor, with the planet that holds
 * them standing still, so the root world's entities hang under one node that
 * is turned and shifted as the visitor goes (planetSystem.ts). That node's
 * own axes are the world's. A script is told, and tells, positions and
 * rotations in the world's coordinates, never the scene's, which change
 * under it: everything here goes between the two.
 *
 * A top-level entity not yet hung under the node is taken as already there:
 * it keeps its own position and rotation when it is, so those are the
 * world's from the start.
 */
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';

/** The node whose own axes are the world's, or null where the scene's are. */
export type WorldFrame = () => TransformNode | null;

const inverse = new Matrix();

/** Whether `node` hangs under `frame`, however deep. */
function under(node: TransformNode, frame: TransformNode): boolean {
  for (let n = node.parent; n; n = n.parent) if (n === frame) return true;
  return false;
}

/** A point of the scene, in the world's coordinates. */
export function worldPoint(frame: TransformNode | null, scenePoint: Vector3): Vector3 {
  if (!frame) return scenePoint.clone();
  frame.computeWorldMatrix(true).invertToRef(inverse);
  return Vector3.TransformCoordinates(scenePoint, inverse);
}

/** A direction in the scene, along the world's axes: turned, not shifted. */
export function worldDirection(frame: TransformNode | null, sceneDirection: Vector3): Vector3 {
  if (!frame) return sceneDirection.clone();
  frame.computeWorldMatrix(true).invertToRef(inverse);
  return Vector3.TransformNormal(sceneDirection, inverse);
}

/** A point given in the world's coordinates, in the scene. */
export function scenePoint(frame: TransformNode | null, world: Vector3): Vector3 {
  if (!frame) return world.clone();
  return Vector3.TransformCoordinates(world, frame.computeWorldMatrix(true));
}

/** A rotation in the scene, as the world has it. */
export function worldRotation(frame: TransformNode | null, sceneRotation: Quaternion): Quaternion {
  if (!frame) return sceneRotation.clone();
  frame.computeWorldMatrix(true);
  return Quaternion.Inverse(frame.absoluteRotationQuaternion).multiply(sceneRotation);
}

/** A rotation given as the world has it, in the scene. */
export function sceneRotation(frame: TransformNode | null, world: Quaternion): Quaternion {
  if (!frame) return world.clone();
  frame.computeWorldMatrix(true);
  return frame.absoluteRotationQuaternion.multiply(world);
}

/** Where a node is, in the world's coordinates. Its world matrix must be current. */
export function positionInWorld(frame: TransformNode | null, node: TransformNode): Vector3 {
  // A child of the frame, or one about to be: its own position is the world's, exactly.
  if (frame && (node.parent === frame || !node.parent)) return node.position.clone();
  const at = node.getAbsolutePosition();
  return frame && under(node, frame) ? worldPoint(frame, at) : at.clone();
}

/** How a node is turned, as the world has it. Its world matrix must be current. */
export function rotationInWorld(frame: TransformNode | null, node: TransformNode): Quaternion {
  const turned = node.absoluteRotationQuaternion;
  return frame && under(node, frame) ? worldRotation(frame, turned) : turned.clone();
}

/** Puts a node at a place given in the world's coordinates. */
export function placeInWorld(frame: TransformNode | null, node: TransformNode, world: Vector3): void {
  if (!node.parent || node.parent === frame) node.position.copyFrom(world);
  else node.setAbsolutePosition(frame && under(node, frame) ? scenePoint(frame, world) : world);
}

/** Turns a node to a rotation given as the world has it. */
export function turnInWorld(frame: TransformNode | null, node: TransformNode, world: Quaternion): void {
  if (!node.parent || node.parent === frame) {
    node.rotationQuaternion = world.clone();
    return;
  }
  const parent = node.parent as TransformNode;
  parent.computeWorldMatrix(true);
  const turned = frame && under(node, frame) ? sceneRotation(frame, world) : world;
  node.rotationQuaternion = Quaternion.Inverse(parent.absoluteRotationQuaternion).multiply(turned);
}
