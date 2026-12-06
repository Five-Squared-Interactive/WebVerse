// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The vehicles profile's car (profiles/vehicles.md), on a NullEngine scene
 * with the real controller and ground probe.
 *
 *  1  A press on the car from within reach gets the visitor in, seated where
 *     the car says, and the Get out control shows; from further, nothing.
 *  2  Forward drives it the way it faces, up to its top speed; back brakes,
 *     then reverses, slower.
 *  3  Left and right steer it.
 *  4  It keeps to the walkable ground under it: up a step, and never through
 *     a wall, where it stops.
 *  5  The rider is carried in the seat, and looks about freely.
 *  6  A press gets them out, on the exit side, on the ground; a blocked side
 *     gives way to another; the Get out control goes.
 *  7  One driver: a car someone else is driving (a shared car whose lease is
 *     held) refuses the press; a claim refused refuses it too.
 *  8  Wheels named by the car spin with its speed, and the front pair turns
 *     with the steering; a car without them still drives.
 *  9  Its attributes are read with defaults and held to their ranges.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { readCar, startVehicles, CAR_REACH_M, type VehicleCar, type Vehicles } from '../../src/scene/vehicles/vehicles';

const DT = 1 / 60;

function world(opts: { claim?: (id: string) => Promise<boolean>; mayMove?: (id: string) => boolean; wheels?: boolean; spec?: Record<string, string> } = {}) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const walk = new Set<AbstractMesh>();
  const ground = CreateGround('ground', { width: 400, height: 400 }, scene);
  ground.checkCollisions = true;
  walk.add(ground);
  const car = new TransformNode('car', scene);
  const body = CreateBox('car-body', { width: 2, height: 1.2, depth: 4 }, scene);
  body.parent = car;
  body.position.y = 0.6;
  body.checkCollisions = true;
  walk.add(body);
  if (opts.wheels) {
    for (const [name, x, z] of [
      ['wheel_fl', -0.9, 1.3],
      ['wheel_fr', 0.9, 1.3],
      ['wheel_rl', -0.9, -1.3],
      ['wheel_rr', 0.9, -1.3],
    ] as const) {
      const w = CreateBox(name, { width: 0.3, height: 0.7, depth: 0.7 }, scene);
      w.parent = car;
      w.position.set(x, 0.35, z);
    }
  }
  const spec = readCar({ tag: 'car', attributes: { ...(opts.wheels ? { wheels: 'wheel_*' } : {}), ...(opts.spec ?? {}) }, children: [] }, () => {});
  const cars: VehicleCar[] = [{ id: 'car', tag: 'car', node: car, spec, meshes: () => [body] }];
  const input = { forward: 0, strafe: 0, moveAxes() { return { forward: this.forward, strafe: this.strafe }; }, look: 0, consumeLookDelta() { const l = this.look; this.look = 0; return { yawPx: l, pitchPx: 0 }; } };
  const camera = new FreeCamera('cam', new Vector3(0, 2, 0), scene);
  const controller = createFirstPersonController(scene, camera, input, new Vector3(0, 0, -5), () => [...walk]);
  for (let i = 0; i < 30; i++) controller.tick(DT);
  const shown: boolean[] = [];
  const held: Array<[string, boolean]> = [];
  const vehicles: Vehicles = startVehicles({
    scene,
    controller,
    input,
    walkables: () => [...walk],
    cars,
    ...(opts.claim ? { claim: opts.claim } : {}),
    ...(opts.mayMove ? { mayMove: opts.mayMove } : {}),
    hold: (id, on) => void held.push([id, on]),
    onDriving: (c) => void shown.push(c !== null),
  });
  const run = (seconds: number): void => {
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      controller.tick(DT);
      vehicles.tick(DT);
    }
  };
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return { scene, walk, car, body, controller, camera, input, vehicles, shown, held, run, settle };
}

describe('getting in (test 1)', () => {
  it('a press from within reach seats the visitor; from further, nothing', async () => {
    const w = world();
    w.controller.teleportFeet(new Vector3(0, 0, -2 - CAR_REACH_M - 1));
    w.run(0.2);
    expect(w.vehicles.press('car')).toBe(false);
    await w.settle();
    expect(w.vehicles.driving()).toBeUndefined();

    w.controller.teleportFeet(new Vector3(0, 0, -4));
    w.run(0.2);
    expect(w.vehicles.press('car')).toBe(true);
    await w.settle();
    expect(w.vehicles.driving()).toBe('car');
    w.run(0.1);
    const seat = new Vector3(0, 1.2, 0);
    expect(Vector3.Distance(w.controller.feetPosition().add(new Vector3(0, EYE_HEIGHT_M, 0)), seat)).toBeLessThan(0.05);
    expect(w.shown).toEqual([true]);
    expect(w.held).toEqual([['car', true]]);
  });
});

async function seated(w: ReturnType<typeof world>): Promise<void> {
  w.controller.teleportFeet(new Vector3(0, 0, -3));
  w.run(0.2);
  w.vehicles.press('car');
  await w.settle();
  expect(w.vehicles.driving()).toBe('car');
}

describe('driving (tests 2 and 3)', () => {
  it('forward reaches the top speed the way it faces; back brakes and reverses slower; left and right steer', async () => {
    const w = world({ spec: { speed: '10' } });
    await seated(w);
    w.input.forward = 1;
    w.run(5);
    const z0 = w.car.position.z;
    w.run(1);
    expect(w.car.position.z - z0).toBeCloseTo(10, 0);
    expect(Math.abs(w.car.position.x)).toBeLessThan(0.01);

    w.input.forward = -1;
    w.run(6);
    const z1 = w.car.position.z;
    w.run(1);
    expect(z1 - w.car.position.z).toBeGreaterThan(1);
    expect(z1 - w.car.position.z).toBeLessThan(10 / 3 + 0.1);

    w.input.forward = 1;
    w.run(3);
    w.input.strafe = 1;
    const before = w.car.position.x;
    w.run(1);
    expect(w.car.position.x).toBeGreaterThan(before + 0.5); // turned right (+x from +z)
  });
});

describe('the ground under it (test 4)', () => {
  it('climbs a step and stops at a wall', async () => {
    const w = world();
    const step = CreateBox('step', { width: 10, height: 0.2, depth: 10 }, w.scene);
    step.position.set(0, 0.1, 12);
    step.checkCollisions = true;
    w.walk.add(step);
    const wall = CreateBox('wall', { width: 20, height: 4, depth: 1 }, w.scene);
    wall.position.set(0, 2, 30);
    wall.checkCollisions = true;
    w.walk.add(wall);
    await seated(w);
    w.input.forward = 1;
    for (let i = 0; i < 600 && w.car.position.z < 12; i++) w.run(DT);
    w.run(0.2);
    expect(w.car.position.y).toBeCloseTo(0.2, 1);
    w.run(10);
    // Stopped short of the wall, its nose (2 m ahead of its middle) not in it.
    expect(w.car.position.z + 2).toBeLessThanOrEqual(29.5 + 0.05);
    expect(w.car.position.z).toBeGreaterThan(20);
  });
});

describe('the rider (test 5)', () => {
  it('is carried in the seat and looks about freely', async () => {
    const w = world();
    await seated(w);
    w.input.forward = 1;
    w.input.strafe = 0.5;
    w.run(3);
    const seatWorld = Vector3.TransformCoordinates(new Vector3(0, 1.2, 0), w.car.computeWorldMatrix(true));
    expect(Vector3.Distance(w.controller.feetPosition().add(new Vector3(0, EYE_HEIGHT_M, 0)), seatWorld)).toBeLessThan(0.05);
    const yaw = w.camera.rotation.y;
    w.input.look = 200;
    w.run(DT);
    expect(Math.abs(w.camera.rotation.y - yaw)).toBeGreaterThan(0.05);
  });
});

describe('getting out (test 6)', () => {
  it('on the exit side, on the ground; a blocked side gives way; the control goes', async () => {
    const w = world();
    await seated(w);
    expect(w.vehicles.press(null)).toBe(true);
    await w.settle();
    w.run(0.5);
    expect(w.vehicles.driving()).toBeUndefined();
    const feet = w.controller.feetPosition();
    expect(feet.x).toBeLessThan(-1); // left of a car facing +z
    expect(feet.y).toBeCloseTo(0, 1);
    expect(w.shown).toEqual([true, false]);
    expect(w.held).toEqual([
      ['car', true],
      ['car', false],
    ]);

    // Left blocked by a wall: out on another side, not in the wall.
    const wall = CreateBox('blocker', { width: 1, height: 3, depth: 8 }, w.scene);
    wall.position.set(-1.8, 1.5, 0);
    wall.checkCollisions = true;
    w.walk.add(wall);
    await seated(w);
    expect(w.vehicles.getOut()).toBe(true);
    w.run(0.5);
    const out = w.controller.feetPosition();
    // Not in the wall (x −2.3 to −1.3, z −4 to 4), the capsule's 0.3 m radius included.
    expect(out.x > -2.6 && out.x < -1.0 && Math.abs(out.z) < 4.3).toBe(false);
    expect(Math.abs(out.x) > 1 || Math.abs(out.z) > 2).toBe(true);
    expect(out.y).toBeCloseTo(0, 1);
  });
});

describe('one driver (test 7)', () => {
  it('a car someone else is driving refuses the press, and so does a refused claim', async () => {
    const taken = world({ mayMove: () => false });
    taken.controller.teleportFeet(new Vector3(0, 0, -3));
    taken.run(0.2);
    expect(taken.vehicles.press('car')).toBe(false);
    await taken.settle();
    expect(taken.vehicles.driving()).toBeUndefined();

    const refused = world({ claim: async () => false });
    refused.controller.teleportFeet(new Vector3(0, 0, -3));
    refused.run(0.2);
    refused.vehicles.press('car');
    await refused.settle();
    expect(refused.vehicles.driving()).toBeUndefined();
    expect(refused.shown).toEqual([]);
  });
});

describe('wheels (test 8)', () => {
  it('spin with speed, and the front pair turns with the steering', async () => {
    const w = world({ wheels: true });
    await seated(w);
    const wheel = (n: string) => w.scene.getMeshByName(n)!;
    const up = (n: string) => Vector3.TransformNormal(Vector3.Up(), wheel(n).computeWorldMatrix(true)).normalize();
    // The axle: turned by steering, untouched by the wheel spinning about it.
    const axle = (n: string) => {
      const m = wheel(n).rotationQuaternion ?? Quaternion.Identity();
      return Vector3.Right().rotateByQuaternionToRef(m, new Vector3());
    };
    const upBefore = up('wheel_rl');
    w.input.forward = 1;
    w.run(0.5);
    expect(Vector3.Dot(up('wheel_rl'), upBefore)).toBeLessThan(0.99); // it turned over
    w.input.strafe = 1;
    w.run(0.2);
    expect(axle('wheel_fl').z).toBeLessThan(-0.1); // front turned right
    expect(Math.abs(axle('wheel_rl').z)).toBeLessThan(1e-6); // the back does not steer
  });
});

describe('attributes (test 9)', () => {
  it('have defaults, and are held to their ranges with a warning', () => {
    const warned: string[] = [];
    const d = readCar({ tag: 'car', attributes: {}, children: [] }, (m) => warned.push(m));
    expect(d).toEqual({ seat: { x: 0, y: 1.2, z: 0 }, speed: 12, exit: 'left' });
    const c = readCar({ tag: 'car', attributes: { seat: '0.4 1 -0.5', speed: '500', exit: 'up', wheels: 'w*' }, children: [] }, (m) => warned.push(m));
    expect(c).toEqual({ seat: { x: 0.4, y: 1, z: -0.5 }, speed: 60, exit: 'left', wheels: 'w*' });
    expect(warned).toHaveLength(2);
  });
});
