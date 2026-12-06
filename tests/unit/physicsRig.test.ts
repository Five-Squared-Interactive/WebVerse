// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The physics rig: the client's rigid bodies, on demand. A world with no
 * physical entity never loads the engine; the first `Physical` (or
 * `Placing`) request loads the code-split chunk, and bodies follow. Here the
 * real engine runs headless under NullEngine (its wasm read from disk), so
 * what is asserted is what a visitor would see: a dropped crate comes to
 * rest on the floor, a static one stays put, a kinematic one holds, and the
 * visitor's capsule shoves a crate it walks into.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { createPhysicsRig, type PhysicsChunkLoader, type PhysicsRig } from '../../src/scene/physics/physics';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

const wasmPath = createRequire(import.meta.url).resolve('@babylonjs/havok/lib/esm/HavokPhysics.wasm');
/** The real engine, its wasm from disk (Node has no fetch for a file URL). */
const instantiate = async (): Promise<unknown> => {
  const havok = (await import('@babylonjs/havok')).default;
  return havok({ wasmBinary: readFileSync(wasmPath) as unknown as ArrayBuffer });
};
const realChunk: PhysicsChunkLoader = () => import('../../src/scene/physics/physicsChunk');

const DT = 1 / 60;

function makeScene(): { scene: Scene; walkables: AbstractMesh[]; floor: AbstractMesh; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.collisionsEnabled = true;
  const floor = CreateGround('floor', { width: 60, height: 60 }, scene);
  floor.checkCollisions = true;
  floor.computeWorldMatrix(true);
  return { scene, walkables: [floor], floor, dispose: () => engine.dispose() };
}

function crate(scene: Scene, name: string, y: number, x = 0): AbstractMesh {
  const m = CreateBox(name, { size: 1 }, scene);
  m.position.set(x, y, 0);
  m.checkCollisions = true;
  m.computeWorldMatrix(true);
  return m;
}

function rigFor(scene: Scene, walkables: AbstractMesh[], loader: PhysicsChunkLoader = realChunk): PhysicsRig {
  return createPhysicsRig(scene, { loader, instantiate, walkables: () => walkables });
}

function run(rig: PhysicsRig, steps: number, feet?: Vector3): void {
  for (let i = 0; i < steps; i += 1) {
    if (feet) rig.tick(DT, feet);
    rig.step(DT);
  }
}

describe('the physics rig', () => {
  it('1 — a Physical cube at y=5 over a static floor comes to rest on the floor', async () => {
    const w = makeScene();
    const rig = rigFor(w.scene, w.walkables);
    const box = crate(w.scene, 'crate', 5);
    rig.setInteraction('crate', box, [box], 'physical');
    await rig.ready();
    expect(rig.report()).toMatchObject({ engine: 'ready', dynamic: 1 });
    expect(rig.report().static).toBeGreaterThanOrEqual(1); // the floor became a static body
    run(rig, 240);
    expect(box.position.y).toBeCloseTo(0.5, 1); // half its size above the floor
    expect(rig.isSimulated('crate')).toBe(true);
    rig.dispose();
    w.dispose();
  }, 30_000);

  it('2 — a Static cube does not fall, and 3 — gravitational=false holds a Physical cube in place', async () => {
    const w = makeScene();
    const rig = rigFor(w.scene, w.walkables);
    const stat = crate(w.scene, 'shelf', 5, 3);
    const held = crate(w.scene, 'held', 5, -3);
    rig.setInteraction('shelf', stat, [stat], 'static');
    rig.setInteraction('held', held, [held], 'physical');
    rig.setProperties('held', { gravitational: false });
    await rig.ready();
    run(rig, 240);
    expect(stat.position.y).toBeCloseTo(5, 3);
    expect(held.position.y).toBeCloseTo(5, 2);
    expect(rig.isSimulated('held')).toBe(false); // kinematic now
    // Any body a script gave holds its meshes, moving or not; an entity with none is not held.
    expect(rig.hasBody('shelf')).toBe(true);
    expect(rig.hasBody('held')).toBe(true);
    expect(rig.hasBody('nobody')).toBe(false);
    // Gravity back on: it falls.
    rig.setProperties('held', { gravitational: true });
    run(rig, 240);
    expect(held.position.y).toBeCloseTo(0.5, 1);
    expect(rig.isSimulated('held')).toBe(true);
    rig.dispose();
    w.dispose();
  }, 30_000);

  it('4 — the visitor walking into a Physical cube displaces it; into a Static one does not', async () => {
    const w = makeScene();
    const rig = rigFor(w.scene, w.walkables);
    const pushable = crate(w.scene, 'pushable', 0.5, 2);
    const fixed = crate(w.scene, 'fixed', 0.5, -2);
    rig.setInteraction('pushable', pushable, [pushable], 'physical');
    rig.setInteraction('fixed', fixed, [fixed], 'static');
    await rig.ready();
    run(rig, 30, new Vector3(0, 0, 0)); // settle, visitor standing at the origin
    // Walk toward +x at 2 m/s for two seconds: the capsule reaches the crate at x=2 and shoves it.
    for (let i = 0; i < 120; i += 1) run(rig, 1, new Vector3((i / 60) * 2, 0, 0));
    expect(pushable.position.x).toBeGreaterThan(2.5);
    // Walk toward -x into the static crate: it stays where it was.
    for (let i = 0; i < 120; i += 1) run(rig, 1, new Vector3(-(i / 60) * 2, 0, 0));
    expect(fixed.position.x).toBeCloseTo(-2, 3);
    rig.dispose();
    w.dispose();
  }, 30_000);

  it('4b — through the real controller: a Physical crate no longer stops the visitor at its face, so they walk into it and push it', async () => {
    const w = makeScene();
    const rig = rigFor(w.scene, w.walkables);
    const box = crate(w.scene, 'pushable', 0.5, 2);
    expect(box.checkCollisions).toBe(true); // a crate blocks the capsule until it is a body
    rig.setInteraction('pushable', box, [box], 'physical');
    await rig.ready();
    const camera = new FreeCamera('cam', new Vector3(0, EYE_HEIGHT_M, 0), w.scene);
    const input: LocomotionInputSource = {
      moveAxes: () => ({ forward: 0, strafe: 1 }), // +x, toward the crate
      consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }),
    };
    const controller = createFirstPersonController(w.scene, camera, input, new Vector3(0, 0, 0), () => w.walkables);
    for (let i = 0; i < 90; i += 1) {
      controller.tick(DT);
      rig.tick(DT, controller.feetPosition());
      rig.step(DT);
    }
    // Blocked at the face, the feet would stop near x = 2 − 0.5 − 0.3 = 1.2.
    expect(controller.feetPosition().x).toBeGreaterThan(1.7);
    expect(box.position.x).toBeGreaterThan(2.3);
    controller.dispose();
    rig.dispose();
    w.dispose();
  }, 30_000);

  it('5 — a world with no physical entity never requests the chunk; a hidden entity loses its body', async () => {
    const w = makeScene();
    const loader = vi.fn(realChunk);
    const rig = rigFor(w.scene, w.walkables, loader);
    const shelf = crate(w.scene, 'shelf', 1);
    rig.setInteraction('shelf', shelf, [shelf], 'static');
    rig.setInteraction('shelf', shelf, [shelf], 'hidden');
    rig.setProperties('shelf', { mass: 3 });
    await rig.ready();
    expect(loader).not.toHaveBeenCalled();
    expect(rig.report()).toEqual({ engine: 'none', dynamic: 0, static: 0, animated: 0 });
    // The first Physical request loads it; hiding the entity removes its body.
    const box = crate(w.scene, 'crate', 2);
    rig.setInteraction('crate', box, [box], 'physical');
    await rig.ready();
    expect(loader).toHaveBeenCalledTimes(1);
    expect(rig.report().dynamic).toBe(1);
    rig.setInteraction('crate', box, [box], 'hidden');
    expect(rig.report().dynamic).toBe(0);
    rig.dispose();
    w.dispose();
  }, 30_000);

  it('a Physical character: its body follows a displacement written to its node, and launches by a vertical speed', async () => {
    const w = makeScene();
    const rig = rigFor(w.scene, w.walkables);
    const body = crate(w.scene, 'char', 0.5);
    rig.setInteraction('char', body, [body], 'physical');
    await rig.ready();
    run(rig, 60);
    expect(rig.resting('char')).toBe(true);
    // The host moves characters kinematically (collision-resolved on the
    // node); the body follows the node, so the simulation continues from there.
    body.position.x += 1;
    body.computeWorldMatrix(true);
    run(rig, 10);
    expect(body.position.x).toBeCloseTo(1, 1);
    expect(body.position.y).toBeCloseTo(0.5, 1);
    expect(rig.launch('char', 4)).toBe(true);
    expect(rig.resting('char')).toBe(false);
    run(rig, 20);
    expect(body.position.y).toBeGreaterThan(1); // on its way up
    run(rig, 120);
    expect(body.position.y).toBeCloseTo(0.5, 1); // back on the floor
    expect(rig.launch('nobody', 4)).toBe(false);
    rig.dispose();
    w.dispose();
  }, 30_000);

  it('mass, drag and angular drag drive the body: a heavier, undamped crate falls the same, a damped one falls slower', async () => {
    const w = makeScene();
    const rig = rigFor(w.scene, w.walkables);
    const free = crate(w.scene, 'free', 10, 4);
    const damped = crate(w.scene, 'damped', 10, -4);
    rig.setInteraction('free', free, [free], 'physical');
    rig.setInteraction('damped', damped, [damped], 'physical');
    rig.setProperties('free', { mass: 50 });
    rig.setProperties('damped', { mass: 1, drag: 5, angularDrag: 2 });
    await rig.ready();
    run(rig, 45);
    expect(free.position.y).toBeLessThan(damped.position.y - 0.5);
    rig.dispose();
    w.dispose();
  }, 30_000);

  it('a failed engine load leaves the world kinematic: no bodies, engine failed, nothing thrown', async () => {
    const w = makeScene();
    const loader: PhysicsChunkLoader = async () => {
      throw new Error('no wasm here');
    };
    const rig = rigFor(w.scene, w.walkables, loader);
    const box = crate(w.scene, 'crate', 2);
    rig.setInteraction('crate', box, [box], 'physical');
    await rig.ready();
    expect(rig.report()).toMatchObject({ engine: 'failed', dynamic: 0 });
    run(rig, 10, new Vector3(0, 0, 0));
    expect(rig.isSimulated('crate')).toBe(false);
    rig.dispose();
    w.dispose();
  });
});
