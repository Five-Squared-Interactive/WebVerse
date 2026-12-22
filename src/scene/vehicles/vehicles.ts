// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The vehicles profile's car (specs/veml/profiles/vehicles.md): an entity a
 * visitor gets into, drives on the walkable ground and gets out of.
 *
 * Arcade driving, no physics engine: the car accelerates to its top speed in
 * about three seconds, brakes harder than that, reverses at a third of it, and
 * steers less as it goes faster. Each step it keeps to the walkable ground
 * under its middle, climbing what a visitor could step up, and stops at
 * anything solid ahead. The driver is seated (the controller's seat), carried
 * with it and free to look about; the step runs inside the seat, so car and
 * driver move in the same frame. One driver: a car another visitor drives is
 * refused, and on a shared car getting in means taking its lease (`claim`) and
 * keeping it while seated (`hold`). Wheels the car names spin with its speed,
 * and the front pair turns with the steering.
 */
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { EYE_HEIGHT_M, type FirstPersonController } from '../../controller/firstPersonController';
import { probeWalkableSurfaceY } from '../../controller/groundProbe';
import { createSweeper, type Sweeper } from '../../controller/clearAhead';

/** How near a visitor must be to the car to get in: an arm's reach and a step, from its nearest side. */
export const CAR_REACH_M = 4;
/** What the car climbs, as a visitor's step does. */
const CAR_STEP_M = 0.5;
/** Seconds to reach top speed. */
const ACCEL_S = 3;
/** Braking is this much harder than accelerating. */
const BRAKE_FACTOR = 2.5;
/** Reverse is this fraction of top speed. */
const REVERSE_FRACTION = 1 / 3;
/** Turning rate at full lock, in radians a second, at low speed. */
const TURN_RAD_S = 1;
/** The front wheels' full lock, in radians. */
const STEER_RAD = 0.5;
/** A wheel's radius when the model's cannot be measured. */
const WHEEL_RADIUS_M = 0.35;
/** How far beside the car the driver gets out. */
const EXIT_GAP_M = 0.8;

export type ExitSide = 'left' | 'right' | 'back';

export interface CarSpec {
  /** Where the driver's eyes are, in the car's frame. */
  seat: { x: number; y: number; z: number };
  /** Top speed, metres a second. */
  speed: number;
  exit: ExitSide;
  /** The model's wheel nodes, a name with `*` for any run of characters. */
  wheels?: string;
}

/** The element as written: only its attributes are read. */
interface ProfileNode {
  tag?: string;
  attributes: Record<string, string>;
  children?: readonly unknown[];
}

const DEFAULT_SEAT = { x: 0, y: 1.2, z: 0 };
const DEFAULT_SPEED = 12;
const SPEED_MIN = 1;
const SPEED_MAX = 60;

/** A `vehicle:car`'s attributes, with the profile's defaults and ranges; anything out of them is said once. */
export function readCar(node: ProfileNode, warn: (message: string) => void): CarSpec {
  const a = node.attributes;
  let seat = DEFAULT_SEAT;
  if (a['seat'] !== undefined) {
    const n = a['seat'].trim().split(/[\s,]+/).map(Number);
    if (n.length === 3 && n.every(Number.isFinite)) seat = { x: n[0]!, y: n[1]!, z: n[2]! };
    else warn(`[webverse] vehicles: car seat '${a['seat']}' is not three numbers; the driver sits at 0 1.2 0`);
  }
  let speed = DEFAULT_SPEED;
  if (a['speed'] !== undefined) {
    const v = Number(a['speed']);
    if (!Number.isFinite(v)) warn(`[webverse] vehicles: car speed '${a['speed']}' is not a number; ${DEFAULT_SPEED} m/s`);
    else {
      speed = Math.min(SPEED_MAX, Math.max(SPEED_MIN, v));
      if (speed !== v) warn(`[webverse] vehicles: car speed ${v} is outside ${SPEED_MIN} to ${SPEED_MAX} m/s; ${speed}`);
    }
  }
  let exit: ExitSide = 'left';
  if (a['exit'] !== undefined) {
    if (a['exit'] === 'left' || a['exit'] === 'right' || a['exit'] === 'back') exit = a['exit'];
    else warn(`[webverse] vehicles: car exit '${a['exit']}' is not left, right or back; left`);
  }
  const wheels = a['wheels']?.trim();
  return { seat, speed, exit, ...(wheels ? { wheels } : {}) };
}

export interface VehicleCar {
  id: string;
  tag: string;
  node: TransformNode;
  spec: CarSpec;
  /** The meshes that make up the car, for its size and its reach. */
  meshes: () => readonly AbstractMesh[];
}

export interface VehiclesDeps {
  scene: Scene;
  controller: Pick<FirstPersonController, 'feetPosition' | 'setSeat' | 'teleportFeet'>;
  /** The visitor's move input: forward and back drive, left and right steer. */
  input: { moveAxes(): { forward: number; strafe: number } };
  walkables: (x?: number, z?: number) => readonly AbstractMesh[];
  cars: readonly VehicleCar[];
  /** Whether this tab may move the car now: false while another visitor drives it. Default: always. */
  mayMove?: (id: string) => boolean;
  /** Takes the car for this tab before getting in (a shared car's lease). Default: granted. */
  claim?: (id: string) => Promise<boolean>;
  /** Keeps (`on`) or lets go of this tab's hold on the car while the driver sits in it. */
  hold?: (id: string, on: boolean) => void;
  /** The car now driven, or null: the shell shows its Get out control while there is one. */
  onDriving?: (car: VehicleCar | null) => void;
}

export interface Vehicles {
  /** A press on an entity (null: on nothing). Gets in, or out when driving; true when it did, or is getting in. */
  press(entityId: string | null): boolean;
  /** Gets out of the car being driven; false when not driving. */
  getOut(): boolean;
  /** The car being driven, by id. */
  driving(): string | undefined;
  /** Once a frame; the driving itself happens in the seat, with the driver. */
  tick(dtS: number): void;
  dispose(): void;
}

interface Wheel {
  node: TransformNode;
  base: Quaternion;
  front: boolean;
  radius: number;
}

interface CarState {
  car: VehicleCar;
  /** Half its width and length, and its height, in its own frame. */
  half: { x: number; z: number };
  top: number;
  wheels: Wheel[];
  spin: number;
  /** An invisible collider at its nose, above what it climbs: what it runs into stops it. */
  bumper?: Sweeper;
}

const yawOf = (node: TransformNode): number => {
  const q = node.rotationQuaternion ?? Quaternion.FromEulerVector(node.rotation);
  return q.toEulerAngles().y;
};

/** The car's size in its own frame: every mesh's box, brought into the car node's frame. */
function sizeOf(car: VehicleCar): { half: { x: number; z: number }; top: number } {
  const toCar = Matrix.Invert(car.node.computeWorldMatrix(true));
  let min = new Vector3(Infinity, Infinity, Infinity);
  let max = new Vector3(-Infinity, -Infinity, -Infinity);
  for (const mesh of car.meshes()) {
    const box = mesh.getBoundingInfo().boundingBox;
    const rel = mesh.computeWorldMatrix(true).multiply(toCar);
    for (const corner of box.vectors) {
      const p = Vector3.TransformCoordinates(corner, rel);
      min = Vector3.Minimize(min, p);
      max = Vector3.Maximize(max, p);
    }
  }
  if (!Number.isFinite(min.x)) return { half: { x: 1, z: 2 }, top: 1.5 };
  return { half: { x: Math.max(Math.abs(min.x), Math.abs(max.x)), z: Math.max(Math.abs(min.z), Math.abs(max.z)) }, top: max.y };
}

/** The car's wheel nodes, by its pattern; the front pair is the half nearer its nose. */
function wheelsOf(car: VehicleCar): Wheel[] {
  const pattern = car.spec.wheels;
  if (!pattern) return [];
  const re = new RegExp(`^${pattern.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
  const nodes = car.node.getDescendants(false).filter((n): n is TransformNode => 'rotation' in n && re.test(n.name));
  if (nodes.length === 0) return [];
  const toCar = Matrix.Invert(car.node.computeWorldMatrix(true));
  const zs = nodes.map((n) => Vector3.TransformCoordinates(n.getAbsolutePosition(), toCar).z);
  const mid = zs.reduce((a, b) => a + b, 0) / zs.length;
  return nodes.map((node, i) => {
    let radius = WHEEL_RADIUS_M;
    const mesh = node as unknown as Partial<AbstractMesh>;
    if (typeof mesh.getBoundingInfo === 'function') {
      const e = mesh.getBoundingInfo().boundingBox.extendSize;
      const r = Math.max(e.y * node.scaling.y, e.z * node.scaling.z);
      if (r > 0.01) radius = r;
    }
    return { node, base: (node.rotationQuaternion ?? Quaternion.FromEulerVector(node.rotation)).clone(), front: zs[i]! > mid + 1e-3, radius };
  });
}

/** Distance from a point to the nearest point of the car's meshes' box. */
function reachTo(car: VehicleCar, p: Vector3): number {
  let min = new Vector3(Infinity, Infinity, Infinity);
  let max = new Vector3(-Infinity, -Infinity, -Infinity);
  for (const mesh of car.meshes()) {
    mesh.computeWorldMatrix(true);
    const b = mesh.getBoundingInfo().boundingBox;
    min = Vector3.Minimize(min, b.minimumWorld);
    max = Vector3.Maximize(max, b.maximumWorld);
  }
  if (!Number.isFinite(min.x)) return Vector3.Distance(car.node.getAbsolutePosition(), p);
  const dx = Math.max(min.x - p.x, 0, p.x - max.x);
  const dy = Math.max(min.y - p.y, 0, p.y - max.y);
  const dz = Math.max(min.z - p.z, 0, p.z - max.z);
  return Math.hypot(dx, dy, dz);
}

export function startVehicles(deps: VehiclesDeps): Vehicles {
  const states = new Map<string, CarState>();
  for (const car of deps.cars) {
    const { half, top } = sizeOf(car);
    states.set(car.id, { car, half, top, wheels: wheelsOf(car), spin: 0 });
  }
  let driven: CarState | undefined;
  let claiming: string | undefined;
  let speed = 0;
  let yaw = 0;
  let disposed = false;

  /** What the car stands on and runs into is the world's walkable set, without the car itself. */
  const others = (s: CarState): ((x?: number, z?: number) => readonly AbstractMesh[]) => {
    const own = new Set<AbstractMesh>(s.car.node.getChildMeshes(false));
    return (x, z) => deps.walkables(x, z).filter((m) => !own.has(m));
  };

  /**
   * Whether the car can go `distance` along `ahead`: its bumper, as wide as the car at its nose and standing above
   * what it climbs, swept there through the collision system the visitor walks by. The car's own meshes are out of it.
   */
  const clearAhead = (s: CarState, pos: Vector3, ahead: Vector3, distance: number): boolean => {
    const r = Math.max(0.2, s.half.x * 0.9);
    s.bumper ??= createSweeper(deps.scene, `car-bumper:${s.car.id}`, r, Math.max(0.2, (s.top - CAR_STEP_M) / 2), CAR_STEP_M);
    return s.bumper.clear(pos.add(ahead.scale(Math.max(0, s.half.z - r))), ahead, distance, s.car.node.getChildMeshes(false));
  };

  const place = (s: CarState, p: Vector3): void => {
    s.car.node.setAbsolutePosition(p);
    s.car.node.rotationQuaternion = Quaternion.RotationYawPitchRoll(yaw, 0, 0);
    s.car.node.computeWorldMatrix(true);
  };

  const turnWheels = (s: CarState, dt: number, steer: number): void => {
    if (s.wheels.length === 0) return;
    s.spin += (speed * dt) / (s.wheels[0]!.radius || WHEEL_RADIUS_M);
    const spin = Quaternion.RotationAxis(Vector3.Right(), s.spin);
    const lock = Quaternion.RotationAxis(Vector3.Up(), steer * STEER_RAD);
    for (const w of s.wheels) {
      // Spin about the axle first, then the steering turns the axle.
      w.node.rotationQuaternion = w.front ? w.base.multiply(lock).multiply(spin) : w.base.multiply(spin);
    }
  };

  /** One step of driving, inside the driver's seat: the car moves, and the seat goes with it. */
  const drive = (s: CarState, dt: number, stick?: { forward: number; strafe: number }): { feet: Vector3; turnRad: number } => {
    // In a headset the driver's stick is handed in; on a screen it is the visitor's move input.
    const axes = stick ?? deps.input.moveAxes();
    const f = Math.max(-1, Math.min(1, axes.forward || 0));
    const st = Math.max(-1, Math.min(1, axes.strafe || 0));
    const top = s.car.spec.speed;
    const accel = top / ACCEL_S;
    const brake = accel * BRAKE_FACTOR;
    const reverse = top * REVERSE_FRACTION;
    if (f > 0) speed = speed < 0 ? Math.min(0, speed + brake * f * dt) : Math.min(top, speed + accel * f * dt);
    else if (f < 0) speed = speed > 0 ? Math.max(0, speed + brake * f * dt) : Math.max(-reverse, speed + accel * f * dt);
    else speed = speed > 0 ? Math.max(0, speed - accel * 0.5 * dt) : Math.min(0, speed + accel * 0.5 * dt);

    const pace = Math.abs(speed);
    const turn = st * TURN_RAD_S * Math.min(1, pace / 3) * (1 - (0.4 * pace) / top) * Math.sign(speed) * dt;
    yaw += turn;
    const pos = s.car.node.getAbsolutePosition().clone();
    const dir = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const step = speed * dt;
    if (Math.abs(step) > 1e-6) {
      const walk = others(s);
      const blocked = !clearAhead(s, pos, dir.scale(Math.sign(step)), Math.abs(step));
      const next = pos.add(dir.scale(step));
      const ground = blocked ? null : probeWalkableSurfaceY(walk, next.x, next.z, pos.y);
      if (blocked || (ground !== null && ground > pos.y + CAR_STEP_M)) {
        speed = 0;
      } else {
        if (ground !== null) next.y = ground;
        pos.copyFrom(next);
      }
    }
    place(s, pos);
    turnWheels(s, dt, st);
    const seat = Vector3.TransformCoordinates(new Vector3(s.car.spec.seat.x, s.car.spec.seat.y, s.car.spec.seat.z), s.car.node.getWorldMatrix());
    return { feet: seat.subtract(new Vector3(0, EYE_HEIGHT_M, 0)), turnRad: turn };
  };

  const getIn = (s: CarState): void => {
    driven = s;
    speed = 0;
    yaw = yawOf(s.car.node);
    deps.controller.setSeat((dt, stick) => (driven === s && !disposed ? drive(s, dt, stick) : null));
    deps.hold?.(s.car.id, true);
    deps.onDriving?.(s.car);
  };

  /** Where the driver gets out: the exit side, then the others, then on top; never inside anything solid. */
  const exitPoint = (s: CarState): Vector3 => {
    const sides: Record<ExitSide, Vector3> = {
      left: new Vector3(-(s.half.x + EXIT_GAP_M), 0, 0),
      right: new Vector3(s.half.x + EXIT_GAP_M, 0, 0),
      back: new Vector3(0, 0, -(s.half.z + EXIT_GAP_M)),
    };
    const order: ExitSide[] = [s.car.spec.exit, ...(['left', 'right', 'back'] as ExitSide[]).filter((e) => e !== s.car.spec.exit)];
    const world = s.car.node.computeWorldMatrix(true);
    const base = s.car.node.getAbsolutePosition();
    const walk = others(s);
    for (const side of order) {
      const at = Vector3.TransformCoordinates(sides[side], world);
      // The highest surface there: a wall's top is far above the car's ground, and that side is taken.
      const top = probeWalkableSurfaceY(walk, at.x, at.z);
      if (top !== null && Math.abs(top - base.y) <= CAR_STEP_M) return new Vector3(at.x, top, at.z);
    }
    return Vector3.TransformCoordinates(new Vector3(0, s.top + 0.05, 0), world);
  };

  const getOut = (): boolean => {
    const s = driven;
    if (!s) return false;
    const out = exitPoint(s);
    driven = undefined;
    speed = 0;
    deps.controller.setSeat(null);
    deps.controller.teleportFeet(out);
    deps.hold?.(s.car.id, false);
    deps.onDriving?.(null);
    return true;
  };

  return {
    press(entityId) {
      if (disposed) return false;
      if (driven) return getOut();
      if (entityId === null) return false;
      const s = states.get(entityId);
      if (!s) return false;
      if (claiming !== undefined) return claiming === entityId;
      if (deps.mayMove?.(entityId) === false) return false;
      if (reachTo(s.car, deps.controller.feetPosition()) > CAR_REACH_M) return false;
      claiming = entityId;
      void (deps.claim ? deps.claim(entityId) : Promise.resolve(true)).then(
        (granted) => {
          claiming = undefined;
          if (granted && !driven && !disposed && !s.car.node.isDisposed()) getIn(s);
        },
        () => {
          claiming = undefined;
        },
      );
      return true;
    },
    getOut,
    driving: () => driven?.car.id,
    tick() {
      // A car whose entity has gone takes its driver out with it.
      if (driven && driven.car.node.isDisposed()) {
        const s = driven;
        driven = undefined;
        deps.controller.setSeat(null);
        deps.hold?.(s.car.id, false);
        deps.onDriving?.(null);
      }
    },
    dispose() {
      if (driven) getOut();
      disposed = true;
      for (const st of states.values()) st.bumper?.dispose();
    },
  };
}
