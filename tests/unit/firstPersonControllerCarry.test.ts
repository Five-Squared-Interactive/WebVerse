// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// A floor that moves carries whoever stands on it. Runs the real controller on
// a Babylon scene under NullEngine; each frame the test moves the floor first,
// as a world's script or physics does, and then ticks the controller.
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import {
  createFirstPersonController,
  DEFAULT_WALK_SPEED_MPS,
  type FirstPersonController,
} from '../../src/controller/firstPersonController';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import { turnAboutUp } from '../../src/xr/vrLocomotion';

const RATES = [60, 30, 10] as const;

function makeInput(): LocomotionInputSource & { forward: number; strafe: number; jump: boolean } {
  return {
    forward: 0,
    strafe: 0,
    jump: false,
    moveAxes() {
      return { forward: this.forward, strafe: this.strafe };
    },
    consumeLookDelta() {
      return { yawPx: 0, pitchPx: 0 };
    },
    consumeJump() {
      const j = this.jump;
      this.jump = false;
      return j;
    },
    jumpHeld() {
      return false;
    },
  };
}

interface World {
  scene: Scene;
  walk: Set<AbstractMesh>;
  /** A walkable, collidable box whose top face is at `top`, centred on (x, z). */
  slab(x: number, z: number, width: number, depth: number, top: number, name?: string): Mesh;
  /** The rider, settled on the ground. */
  rider(feet: Vector3): { controller: FirstPersonController; input: ReturnType<typeof makeInput> };
}

function makeWorld(): World {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const walk = new Set<AbstractMesh>();
  return {
    scene,
    walk,
    slab(x, z, width, depth, top, name = 'slab') {
      const m = CreateBox(name, { width, height: 1, depth }, scene);
      m.position.set(x, top - 0.5, z);
      m.checkCollisions = true;
      m.computeWorldMatrix(true);
      walk.add(m);
      return m;
    },
    rider(feet) {
      const camera = new FreeCamera('cam', new Vector3(0, 2, 0), scene);
      const input = makeInput();
      const controller = createFirstPersonController(scene, camera, input, feet, () => [...walk]);
      // Settle onto the ground before anything moves.
      for (let i = 0; i < 20; i++) controller.tick(1 / 60);
      return { controller, input };
    },
  };
}

/** Run `seconds` of frames at `hz`: each frame `move` changes the world, then the rider ticks. */
function run(
  controller: FirstPersonController,
  hz: number,
  seconds: number,
  move: (dt: number) => void,
  each?: () => void,
): void {
  const dt = 1 / hz;
  const frames = Math.round(seconds * hz);
  for (let i = 0; i < frames; i++) {
    move(dt);
    controller.tick(dt);
    each?.();
  }
}

const shift = (m: Mesh, dx: number, dy: number, dz: number): void => {
  m.position.addInPlaceFromFloats(dx, dy, dz);
  m.computeWorldMatrix(true);
};

describe('a floor that moves carries whoever stands on it', () => {
  for (const hz of RATES) {
    describe(`at ${hz} frames a second`, () => {
      it('standing still on a floor moving in a straight line stays at the same spot on it', () => {
        const w = makeWorld();
        const tram = w.slab(0, 0, 4, 8, 0, 'tram');
        const { controller } = w.rider(new Vector3(1, 0, 1));
        run(controller, hz, 2, (dt) => shift(tram, 5 * dt, 0, 0));
        const f = controller.feetPosition();
        expect(f.x - tram.position.x).toBeCloseTo(1, 2);
        expect(f.z - tram.position.z).toBeCloseTo(1, 2);
        expect(f.y).toBeCloseTo(0, 2);
        expect(controller.isGrounded()).toBe(true);
      });

      it('walking along a moving floor keeps its motion and adds the walk', () => {
        const w = makeWorld();
        const tram = w.slab(0, 0, 40, 40, 0, 'tram');
        const { controller, input } = w.rider(new Vector3(0, 0, 0));
        input.forward = 1; // yaw 0 walks toward +z
        run(controller, hz, 1, (dt) => shift(tram, 5 * dt, 0, 0));
        const f = controller.feetPosition();
        expect(f.x).toBeCloseTo(5, 1);
        expect(f.z).toBeCloseTo(DEFAULT_WALK_SPEED_MPS, 1);
      });

      it('a floor that turns turns the heading with it and carries the feet round its pivot', () => {
        const w = makeWorld();
        const turntable = w.slab(0, 0, 6, 6, 0, 'turntable');
        const { controller } = w.rider(new Vector3(2, 0, 0));
        const yaw0 = controller.yaw;
        const rate = Math.PI / 2; // a quarter turn a second
        run(controller, hz, 1, (dt) => {
          turntable.rotation.y += rate * dt;
          turntable.computeWorldMatrix(true);
        });
        const expected = Vector3.TransformCoordinates(new Vector3(2, 0, 0), Matrix.RotationY(turntable.rotation.y));
        const f = controller.feetPosition();
        expect(f.x).toBeCloseTo(expected.x, 2);
        expect(f.z).toBeCloseTo(expected.z, 2);
        expect(controller.yaw - yaw0).toBeCloseTo(turntable.rotation.y, 3);
      });

      it('a floor that moves and turns in the same frame carries the feet and the heading by both', () => {
        const w = makeWorld();
        const boat = w.slab(0, 0, 8, 8, 0, 'boat');
        const { controller } = w.rider(new Vector3(2, 0, 1));
        const yaw0 = controller.yaw;
        run(controller, hz, 1, (dt) => {
          boat.position.addInPlaceFromFloats(3 * dt, 0, 2 * dt);
          boat.rotation.y += (Math.PI / 3) * dt;
          boat.computeWorldMatrix(true);
        });
        // Where the spot the rider stood on is now, by the boat's own matrix.
        const expected = Vector3.TransformCoordinates(new Vector3(2, 0, 1), boat.getWorldMatrix());
        const f = controller.feetPosition();
        expect(f.x).toBeCloseTo(expected.x, 2);
        expect(f.z).toBeCloseTo(expected.z, 2);
        expect(controller.yaw - yaw0).toBeCloseTo(boat.rotation.y, 3);
      });

      it('a lift carries up and down with the feet on its floor every frame, never through it or bouncing', () => {
        const w = makeWorld();
        const lift = w.slab(0, 0, 3, 3, 0, 'lift');
        const { controller } = w.rider(new Vector3(0, 0, 0));
        const top = () => lift.position.y + 0.5;
        const onFloor = () => expect(Math.abs(controller.feetPosition().y - top())).toBeLessThan(0.01);
        // Fast enough that holding to the floor cannot be gravity's or the snap's doing.
        run(controller, hz, 1, (dt) => shift(lift, 0, 6 * dt, 0), onFloor);
        expect(top()).toBeCloseTo(6, 3);
        run(controller, hz, 1, (dt) => shift(lift, 0, -6 * dt, 0), onFloor);
        expect(controller.isGrounded()).toBe(true);
      });
    });
  }

  it("a floor moved after the rider's tick, as the app's frame does it, still has the rider at the same spot when the frame is drawn", () => {
    // The app's frame: the controller ticks, then scripts and shared things move the floors, then it draws. The
    // rider follows the floor once more after they have, so what is drawn never has them a frame's travel behind.
    const w = makeWorld();
    const tram = w.slab(0, 0, 4, 8, 0, 'tram');
    const { controller } = w.rider(new Vector3(1, 0, 1));
    let seed = 3;
    const rnd = (): number => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const offsets: number[] = [];
    let t = 0;
    for (let i = 0; i < 200; i++) {
      // Frames from 16 to 100 ms, a tram from standing to 3.3 m/s and back: a busy page, a tram on its route.
      const dt = 0.016 + rnd() * 0.084;
      controller.tick(dt);
      t += dt;
      const x = 10 * Math.sin(t / 3);
      shift(tram, x - tram.position.x, 0, 0);
      controller.followFloor(dt);
      offsets.push(controller.feetPosition().x - tram.position.x);
    }
    expect(Math.max(...offsets) - Math.min(...offsets), 'how far the rider shifted on the floor').toBeLessThan(0.005);
    expect(offsets[offsets.length - 1]!).toBeCloseTo(1, 2);
    expect(controller.isGrounded()).toBe(true);
  });

  it('stepping off onto still ground stops the carry on that tick', () => {
    const w = makeWorld();
    const tram = w.slab(0, 0, 4, 200, 0, 'tram'); // x from -2 to 2, running along z
    w.slab(6, 0, 8, 400, 0, 'platform'); // x from 2 to 10, still
    const { controller, input } = w.rider(new Vector3(1.5, 0, 0));
    input.strafe = 1; // toward +x, onto the platform
    run(controller, 60, 0.5, (dt) => shift(tram, 0, 0, 5 * dt));
    input.strafe = 0;
    expect(controller.feetPosition().x).toBeGreaterThan(2.4);
    const z = controller.feetPosition().z;
    run(controller, 60, 1, (dt) => shift(tram, 0, 0, 5 * dt));
    expect(controller.feetPosition().z).toBeCloseTo(z, 3);
  });

  it('walking off the edge of a moving floor stops the carry on that tick', () => {
    const w = makeWorld();
    const tram = w.slab(0, 0, 4, 200, 1, 'tram'); // a raised floor
    w.slab(0, 0, 400, 400, 0, 'ground');
    const { controller, input } = w.rider(new Vector3(1.5, 1, 0));
    input.strafe = 1;
    let z = Number.NaN;
    run(
      controller,
      60,
      1,
      (dt) => shift(tram, 0, 0, 5 * dt),
      () => {
        const f = controller.feetPosition();
        // Once out past the edge, the floor's motion no longer reaches the feet.
        if (f.x > 2 + 0.31 && Number.isNaN(z)) z = f.z;
      },
    );
    expect(Number.isNaN(z)).toBe(false);
    expect(controller.feetPosition().z).toBeCloseTo(z, 3);
  });

  it('a floor that jumps a long way in one frame does not fling the rider', () => {
    const w = makeWorld();
    const tram = w.slab(0, 0, 4, 4, 0, 'tram');
    w.slab(0, 0, 400, 400, -5, 'ground');
    const { controller } = w.rider(new Vector3(0, 0, 0));
    run(controller, 60, 0.5, (dt) => shift(tram, 2 * dt, 0, 0));
    const before = controller.feetPosition();
    shift(tram, 100, 0, 0);
    controller.tick(1 / 60);
    const after = controller.feetPosition();
    expect(after.x).toBeCloseTo(before.x, 2);
    expect(after.z).toBeCloseTo(before.z, 2);
    // Nothing under it now: it falls where it stood, and is not pulled after the floor.
    run(controller, 60, 2, () => undefined);
    expect(controller.feetPosition().x).toBeCloseTo(before.x, 2);
    expect(controller.feetPosition().y).toBeCloseTo(-5, 1);
  });

  it('a slow frame is not a teleport: the floor still carries the rider', () => {
    const w = makeWorld();
    const tram = w.slab(0, 0, 40, 4, 0, 'tram');
    const { controller } = w.rider(new Vector3(0, 0, 0));
    // A tram at 15 m/s over a half-second stall: 7.5 m in one frame.
    shift(tram, 7.5, 0, 0);
    controller.tick(0.5);
    expect(controller.feetPosition().x).toBeCloseTo(7.5, 2);
  });

  it('a jump on a moving floor lands back on it', () => {
    const w = makeWorld();
    const tram = w.slab(0, 0, 4, 4, 0, 'tram');
    w.slab(0, 0, 400, 400, -5, 'ground');
    const { controller, input } = w.rider(new Vector3(0, 0, 0));
    input.jump = true;
    run(controller, 60, 2, (dt) => shift(tram, 4 * dt, 0, 0));
    const f = controller.feetPosition();
    expect(f.y).toBeCloseTo(0, 2);
    expect(f.x - tram.position.x).toBeCloseTo(0, 1);
  });

  it('a floor that stops stops the rider with it: no carried velocity is kept', () => {
    const w = makeWorld();
    const tram = w.slab(0, 0, 40, 4, 0, 'tram');
    const { controller } = w.rider(new Vector3(0, 0, 0));
    run(controller, 60, 1, (dt) => shift(tram, 5 * dt, 0, 0));
    const x = controller.feetPosition().x;
    run(controller, 60, 1, () => undefined);
    expect(controller.feetPosition().x).toBeCloseTo(x, 4);
  });

  it('a floor replaced under the rider by another at the same place neither lifts nor sinks them', () => {
    const w = makeWorld();
    // The old block is placed by its node; the new one, as a rebuild might be, by its geometry.
    const old = w.slab(5, 5, 4, 4, 0, 'block');
    const { controller } = w.rider(new Vector3(5, 0, 5));
    const before = controller.feetPosition();
    old.dispose();
    w.walk.delete(old);
    const rebuilt = CreateBox('block', { width: 4, height: 1, depth: 4 }, w.scene);
    rebuilt.bakeTransformIntoVertices(Matrix.Translation(5, -0.5, 5));
    rebuilt.checkCollisions = true;
    rebuilt.computeWorldMatrix(true);
    w.walk.add(rebuilt);
    run(controller, 60, 1, () => undefined, () => {
      const f = controller.feetPosition();
      expect(Math.abs(f.y - before.y)).toBeLessThan(0.01);
      expect(Math.abs(f.x - before.x)).toBeLessThan(0.001);
      expect(Math.abs(f.z - before.z)).toBeLessThan(0.001);
    });
  });

  it('on still ground nothing is carried', () => {
    const w = makeWorld();
    w.slab(0, 0, 10, 10, 0, 'ground');
    const { controller } = w.rider(new Vector3(1, 0, 1));
    const before = controller.feetPosition();
    run(controller, 60, 1, () => undefined);
    expect(controller.feetPosition().equalsWithEpsilon(before, 1e-6)).toBe(true);
    expect(controller.carriedTurnRad()).toBe(0);
  });
});

describe('in VR, the same step carries the feet and reports the turn for the rig', () => {
  it('the VR step carries the feet on a moving floor', () => {
    const w = makeWorld();
    const tram = w.slab(0, 0, 40, 4, 0, 'tram');
    const { controller } = w.rider(new Vector3(0, 0, 0));
    for (let i = 0; i < 60; i++) {
      shift(tram, 5 / 60, 0, 0);
      controller.moveFeetWithCollisions(0, 0, 1 / 60);
    }
    expect(controller.feetPosition().x).toBeCloseTo(5, 2);
  });

  it('the VR step reports how far the floor turned, and the rig turns by it', () => {
    const w = makeWorld();
    const turntable = w.slab(0, 0, 6, 6, 0, 'turntable');
    const { controller } = w.rider(new Vector3(2, 0, 0));
    let turned = 0;
    for (let i = 0; i < 60; i++) {
      turntable.rotation.y += Math.PI / 2 / 60;
      turntable.computeWorldMatrix(true);
      controller.moveFeetWithCollisions(0, 0, 1 / 60);
      turned += controller.carriedTurnRad();
    }
    expect(turned).toBeCloseTo(Math.PI / 2, 3);
    // The rig's rotation turns about up by the same angle as a world-space yaw.
    const q = turnAboutUp({ x: 0, y: 0, z: 0, w: 1 }, turned);
    const rig = new Matrix();
    Matrix.FromQuaternionToRef(new Quaternion(q.x, q.y, q.z, q.w), rig);
    const forward = Vector3.TransformCoordinates(new Vector3(0, 0, 1), rig);
    const viaYaw = Vector3.TransformCoordinates(new Vector3(0, 0, 1), Matrix.RotationY(turned));
    expect(forward.x).toBeCloseTo(viaYaw.x, 4);
    expect(forward.z).toBeCloseTo(viaYaw.z, 4);
  });

  it('a rig already turned and tilted turns about world up, as the stick turn does', () => {
    const rig = Quaternion.RotationYawPitchRoll(0.7, -0.3, 0.1);
    const viaStickTurn = Quaternion.RotationAxis(Vector3.Up(), 0.4).multiply(rig);
    const t = turnAboutUp(rig, 0.4);
    expect(t.x).toBeCloseTo(viaStickTurn.x, 6);
    expect(t.y).toBeCloseTo(viaStickTurn.y, 6);
    expect(t.z).toBeCloseTo(viaStickTurn.z, 6);
    expect(t.w).toBeCloseTo(viaStickTurn.w, 6);
  });
});
