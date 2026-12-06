// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A Physical character under the real engine stands as a character does:
 * dropped on a floor, its capsule lands upright and stays so, comes to rest,
 * and then takes a jump. A body free to turn would tip over on its round
 * foot and rock, and a script's Jump, which waits for the body to be at rest,
 * would be refused.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { createPhysicsRig, type PhysicsChunkLoader } from '../../src/scene/physics/physics';
import { createPrimitiveMesh } from '../../src/scene/primitives';

const wasmPath = createRequire(import.meta.url).resolve('@babylonjs/havok/lib/esm/HavokPhysics.wasm');
const instantiate = async (): Promise<unknown> => {
  const havok = (await import('@babylonjs/havok')).default;
  return havok({ wasmBinary: readFileSync(wasmPath) as unknown as ArrayBuffer });
};
const realChunk: PhysicsChunkLoader = () => import('../../src/scene/physics/physicsChunk');

/** How far the node's up axis leans from the world's, in degrees. */
function lean(q: Quaternion | null): number {
  if (!q) return 0;
  const up = Vector3.Up().applyRotationQuaternion(q);
  return (Math.acos(Math.min(1, Math.max(-1, up.y))) * 180) / Math.PI;
}

describe('a Physical character on the floor', () => {
  it.each([1 / 60, 0.1])('lands upright, comes to rest and then jumps (frames of %s s)', async (dt) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    scene.collisionsEnabled = true;
    // The e2e world's floor: a thin slab whose top is at 0.
    const floor = CreateBox('floor', { width: 200, height: 0.2, depth: 200 }, scene);
    floor.position.y = -0.1;
    floor.checkCollisions = true;
    floor.computeWorldMatrix(true);
    // A no-mesh CharacterEntity's body, as the script API makes it, set down a little off true.
    const body = createPrimitiveMesh('capsulemesh', 'char', scene);
    body.position.set(0, 5, 0);
    body.rotationQuaternion = Quaternion.RotationAxis(Vector3.Forward(), 0.02);
    body.checkCollisions = true;
    body.computeWorldMatrix(true);
    const rig = createPhysicsRig(scene, { loader: realChunk, instantiate, walkables: () => [floor] });
    rig.setInteraction('char', body, [body], 'physical', { upright: true });
    await rig.ready();
    let maxLean = 0;
    for (let t = 0; t < 4; t += dt) {
      rig.step(dt);
      maxLean = Math.max(maxLean, lean(body.rotationQuaternion));
    }
    const restY = body.position.y;
    expect(maxLean).toBeLessThan(2);
    expect(rig.resting('char')).toBe(true);
    expect(rig.launch('char', 6)).toBe(true);
    let apex = restY;
    for (let t = 0; t < 2; t += dt) {
      rig.step(dt);
      apex = Math.max(apex, body.position.y);
    }
    expect(apex).toBeGreaterThan(restY + 0.5);
    rig.dispose();
    engine.dispose();
  }, 30_000);
});
