// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A cut-out card for the depth maps' tests, and the defines a depth map's
 * renderer compiles for it. A planet's plants and leaves carry two UV sets:
 * the first places their picture, the second carries the sway's weight and
 * the block light.
 */
import type { Scene } from '@babylonjs/core/scene';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial, Texture } from '../../src/engine/shaderImports';

/** A cut-out card `z` metres ahead of the origin, carrying two UV sets, its picture read from the set `uvSet`. */
export function cutout(scene: Scene, name: string, uvSet: number, z = 10): AbstractMesh {
  const m = CreateBox(name, { size: 2 }, scene);
  m.position.set(0, 0, z);
  const uv = m.getVerticesData('uv')!;
  m.setVerticesData('uv2', Float32Array.from(uv, () => 0.5));
  const material = new StandardMaterial(name, scene);
  const picture = new Texture(null, scene);
  picture.hasAlpha = true;
  picture.coordinatesIndex = uvSet;
  material.diffuseTexture = picture;
  m.material = material;
  return m;
}

/** What of a depth map these tests use. */
interface DepthMap {
  customIsReadyFunction: (mesh: AbstractMesh, refreshRate: number, preWarm?: boolean) => boolean;
  renderPassId: number;
}

/** The defines a depth map's renderer compiles for a mesh, once its shaders have loaded. */
export async function depthDefines(map: DepthMap, mesh: AbstractMesh): Promise<string> {
  for (let i = 0; i < 100; i++) {
    map.customIsReadyFunction(mesh, 0, true);
    const defines = mesh.subMeshes[0]!._getDrawWrapper(map.renderPassId)?.defines;
    if (typeof defines === 'string') return defines;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('the depth renderer never compiled for the mesh');
}
