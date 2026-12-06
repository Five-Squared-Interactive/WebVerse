// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The physics world moves in fixed steps, however long a frame takes.
 *
 *  1  A frame's time is cut into steps of 1/60 s; what is left over is carried
 *     to the next frame. A frame never runs more than four steps: a slower
 *     frame's extra time is let go, so the world runs slower for a moment
 *     rather than taking one large step.
 *  2  The rig steps the engine itself, each frame, in those steps, and the
 *     scene no longer steps it on its own.
 *  3  With the real engine, a stack of six crates stands the same after slow
 *     frames as after smooth ones. (Stepped once a frame instead, as the scene
 *     did, frames of a tenth of a second lean a stack of six by half a metre and
 *     bring down a stack of ten.)
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { createPhysicsRig, fixedSteps, PHYSICS_STEP_S, MAX_STEPS_PER_FRAME, type PhysicsChunkLoader } from '../../src/scene/physics/physics';

describe('fixed steps (test 1)', () => {
  it('cut a frame into 1/60 s steps, carry the rest, and never run more than four', () => {
    expect(PHYSICS_STEP_S).toBeCloseTo(1 / 60, 12);
    expect(MAX_STEPS_PER_FRAME).toBe(4);
    expect(fixedSteps(0, 1 / 60).steps).toBe(1);
    const half = fixedSteps(0, 1 / 120);
    expect(half.steps).toBe(0);
    expect(fixedSteps(half.carried, 1 / 120).steps).toBe(1);
    expect(fixedSteps(0, 1 / 30).steps).toBe(2);
    const slow = fixedSteps(0, 0.5);
    expect(slow.steps).toBe(4);
    expect(slow.carried).toBeLessThan(PHYSICS_STEP_S);
    for (const bad of [NaN, -1, Infinity]) expect(fixedSteps(0, bad).steps).toBe(bad === Infinity ? 4 : 0);
  });
});

/** An engine that counts its steps, for the rig to drive. */
function countingChunk(steps: number[]): PhysicsChunkLoader {
  const handle = new Proxy({}, { get: () => () => undefined });
  return async () => ({
    createPhysicsWorld: async () => ({
      body: () => handle as never,
      step: (dt: number) => void steps.push(dt),
      dispose: () => {},
    }),
  });
}

describe('the rig steps the engine (test 2)', () => {
  it('in fixed steps each frame', async () => {
    const steps: number[] = [];
    const scene = new Scene(new NullEngine());
    const rig = createPhysicsRig(scene, { loader: countingChunk(steps), walkables: () => [] });
    const node = CreateBox('crate', { size: 1 }, scene);
    rig.setInteraction('crate', node, [node], 'physical');
    await rig.ready();
    const feet = new Vector3(0, 0, 0);
    rig.tick(1 / 30, feet);
    expect(steps).toHaveLength(2);
    rig.tick(0.5, feet);
    expect(steps).toHaveLength(6);
    for (const dt of steps) expect(dt).toBeCloseTo(1 / 60, 12);
  });
});

const wasmPath = createRequire(import.meta.url).resolve('@babylonjs/havok/lib/esm/HavokPhysics.wasm');
const instantiate = async (): Promise<unknown> => {
  const havok = (await import('@babylonjs/havok')).default;
  return havok({ wasmBinary: readFileSync(wasmPath) as unknown as ArrayBuffer });
};
const realChunk: PhysicsChunkLoader = () => import('../../src/scene/physics/physicsChunk');

/** A stack of six crates on a floor, run for four seconds of frames of `frameS`; the top crate's place after. */
async function stackAfter(frameS: number): Promise<{ top: Vector3; sceneSteps: boolean }> {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const floor = CreateGround('floor', { width: 40, height: 40 }, scene);
  floor.computeWorldMatrix(true);
  const walkables: AbstractMesh[] = [floor];
  const rig = createPhysicsRig(scene, { loader: realChunk, instantiate, walkables: () => walkables });
  const crates = [0, 1, 2, 3, 4, 5].map((i) => {
    const m = CreateBox(`crate${i}`, { size: 1 }, scene);
    // A hair apart, so the stack has to settle under the engine.
    m.position.set(0, 0.5 + i * 1.02, 0);
    m.computeWorldMatrix(true);
    rig.setInteraction(`crate${i}`, m, [m], 'physical');
    return m;
  });
  await rig.ready();
  const feet = new Vector3(10, 0, 10);
  for (let t = 0; t < 4; t += frameS) rig.tick(frameS, feet);
  const top = crates[5]!.position.clone();
  const sceneSteps = scene.physicsEnabled;
  rig.dispose();
  engine.dispose();
  return { top, sceneSteps };
}

describe('a stack under slow frames (test 3)', () => {
  it('stands as it does under smooth ones, and the scene does not step it as well', async () => {
    const smooth = await stackAfter(1 / 60);
    const slow = await stackAfter(0.25);
    expect(smooth.sceneSteps).toBe(false);
    // Smooth frames: the stack has settled, six crates high.
    expect(smooth.top.y).toBeGreaterThan(5.3);
    expect(smooth.top.y).toBeLessThan(5.7);
    // Slow frames: the same stack, not flattened or thrown.
    expect(Math.abs(slow.top.y - smooth.top.y)).toBeLessThan(0.1);
    expect(Math.hypot(slow.top.x, slow.top.z)).toBeLessThan(0.1);
  });
});
