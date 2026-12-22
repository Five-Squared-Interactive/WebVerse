// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The vehicles profile through the session, against the real parser and
 * registry on a NullEngine scene.
 *
 *  1  A world that declares the profile and carries a car fetches the
 *     vehicles code, and its parse report says nothing of the car as unknown.
 *  2  A world without it, or that declares it but carries no car, never does.
 *  3  A press on any part of the car, through the session's input, gets the
 *     visitor in; another gets them out.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView } from '../../src/scene/worldSession';
import { createScriptInputDispatcher } from '../../src/input/scriptInputDispatcher';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import { parseWorld40Xml } from '../../src/veml/parse40';

const URL_ = 'https://worlds.example/street/index.veml';
const NS = 'http://www.fivesqd.com/schemas/veml/4.0';
const world = (profile: boolean, car: boolean): string => `<veml xmlns="${NS}" xmlns:vehicle="${NS}/profiles/vehicles" version="4.0">
  <metadata><title>t</title>${profile ? '<profile>vehicles</profile>' : ''}</metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="-3"/><rotation x="0" y="0" z="0" w="1"/></entry-point>
    <primitive tag="floor" shape="plane"><transform><scale x="200" y="1" z="200"/></transform></primitive>
    <container tag="car" id="car">
      <primitive tag="car-body" id="car-body" shape="cube"><transform><position x="0" y="0.6" z="0"/><scale x="2" y="1.2" z="4"/></transform></primitive>
      ${car ? '<vehicle:car speed="10"/>' : ''}
    </container>
  </environment>
</veml>`;

function makeInput(): LocomotionInputSource {
  return { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
}

function session(fetched: string[]) {
  const engine = new NullEngine();
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
  const noWorld: ActiveView = { scene: noScene, camera, controller };
  return createWorldSession({
    engine,
    input: makeInput(),
    noWorld,
    sandboxLoader: async () => {
      throw new Error('no sandbox in this test');
    },
    vehicleChunkLoader: () => {
      fetched.push('vehicles');
      return import('../../src/scene/vehicles/vehicleChunk');
    },
  });
}

const serve = (body: string): typeof fetch =>
  (async () => new Response(body, { status: 200, headers: { 'content-type': 'application/xml' } })) as unknown as typeof fetch;
/** Lets the dynamic import and the claim that follows a press finish. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the vehicles code is fetched only for a world with a car (tests 1 and 2)', () => {
  it('fetched for a world that declares the profile and carries a car, and the car is not called unknown', async () => {
    vi.stubGlobal('fetch', serve(world(true, true)));
    const fetched: string[] = [];
    const s = session(fetched);
    await s.loadWorld(URL_);
    await settle();
    expect(fetched).toEqual(['vehicles']);
    // The parse report says nothing of the car as unknown once the profile is declared; without it, it does.
    const said = (veml: string) => JSON.stringify((parseWorld40Xml(veml, URL_) as { report: unknown }).report);
    expect(said(world(true, true))).not.toContain('<car>');
    expect(said(world(false, true))).toContain('<car>');
  });

  it('never fetched without the profile, or with it and no car', async () => {
    for (const [profile, car] of [
      [false, true],
      [true, false],
    ] as const) {
      vi.stubGlobal('fetch', serve(world(profile, car)));
      const fetched: string[] = [];
      const s = session(fetched);
      await s.loadWorld(URL_);
      await settle();
      expect(fetched).toEqual([]);
    }
  });
});

describe('a press through the session (test 3)', () => {
  it('on any part of the car gets in, and another gets out', async () => {
    vi.stubGlobal('fetch', serve(world(true, true)));
    const s = session([]);
    await s.loadWorld(URL_);
    await settle();
    s.coreInput('interact', { entity: 'car-body' });
    await settle();
    const view = s.active();
    view.controller.tick(1 / 60);
    expect(view.controller.feetPosition().y + EYE_HEIGHT_M).toBeCloseTo(1.2, 2);
    s.coreInput('interact', { entity: null });
    await settle();
    view.controller.tick(1 / 60);
    expect(Math.abs(view.controller.feetPosition().x)).toBeGreaterThan(1);
  });

  it('the click that takes the pointer is not a press on the car', async () => {
    vi.stubGlobal('fetch', serve(world(true, true)));
    const s = session([]);
    await s.loadWorld(URL_);
    await settle();
    const view = s.active();
    // A press made while the pointer was free is the visitor taking the pointer to look around.
    s.coreInput('interact', { entity: 'car-body' }, { pointerFree: true });
    await settle();
    view.controller.tick(1 / 60);
    expect(view.controller.feetPosition().y + EYE_HEIGHT_M).toBeCloseTo(EYE_HEIGHT_M, 2);
    // The next press, the pointer held, gets in.
    s.coreInput('interact', { entity: 'car-body' }, { pointerFree: false });
    await settle();
    view.controller.tick(1 / 60);
    expect(view.controller.feetPosition().y + EYE_HEIGHT_M).toBeCloseTo(1.2, 2);
  });
});

describe('a trigger pulled in a headset at a car', () => {
  it('gets in, and another pulled at nothing gets out', async () => {
    vi.stubGlobal('fetch', serve(world(true, true)));
    const s = session([]);
    await s.loadWorld(URL_);
    await settle();
    const canvas = { clientWidth: 800, clientHeight: 600, addEventListener: () => undefined, removeEventListener: () => undefined };
    const d = createScriptInputDispatcher({
      getWorldInputEvents: () => [],
      getWorldToken: () => 'w',
      dispatch: () => undefined,
      isPointerLocked: () => false,
      pickEntityAt: () => null,
      canvas: canvas as never,
      log: () => undefined,
      onCoreInput: (input, data, meta) => s.coreInput(input, data, meta),
    });
    const still = { leftStick: { x: 0, y: 0 }, rightStick: { x: 0, y: 0 }, grip: false };
    d.onXrInput({ ...still, trigger: true, entity: 'car-body' });
    d.drain();
    await settle();
    const view = s.active();
    view.controller.tick(1 / 60);
    expect(view.controller.feetPosition().y + EYE_HEIGHT_M).toBeCloseTo(1.2, 2);
    d.onXrInput({ ...still, trigger: false });
    d.onXrInput({ ...still, trigger: true, entity: null });
    d.drain();
    await settle();
    view.controller.tick(1 / 60);
    expect(Math.abs(view.controller.feetPosition().x)).toBeGreaterThan(1);
    s.dispose();
  });
});

// In a headset the page's own first-person tick is stopped, and the headset's frame steps the visitor's feet
// instead. The seat that drives a car was only ever run by the stopped tick, and the car only ever read the
// keyboard: so a driver in a headset sat in a car that never moved, and could walk out through its door.
describe('driving in a headset', () => {
  const seated = async () => {
    vi.stubGlobal('fetch', serve(world(true, true)));
    const s = session([]);
    await s.loadWorld(URL_);
    await settle();
    s.coreInput('interact', { entity: 'car-body' });
    await settle();
    return s;
  };

  it('the headset’s step runs the seat: the stick pushed forward drives the car, and the driver goes with it', async () => {
    const s = await seated();
    const c = s.active().controller;
    const from = c.moveFeetWithCollisions(0, 0, 1 / 60, { forward: 0, strafe: 0 }).clone();
    let feet = from;
    for (let i = 0; i < 120; i++) feet = c.moveFeetWithCollisions(0, 0, 1 / 60, { forward: 1, strafe: 0 });
    const gone = Math.hypot(feet.x - from.x, feet.z - from.z);
    expect(gone).toBeGreaterThan(2);
    // What the step returns is where the feet are: the rig follows that.
    expect(feet.x).toBeCloseTo(c.feetPosition().x, 6);
    expect(feet.z).toBeCloseTo(c.feetPosition().z, 6);
    s.dispose();
  });

  it('the stick left alone, the car stands, and the walking move the headset passes does not walk the driver out of it', async () => {
    const s = await seated();
    const c = s.active().controller;
    // The first step sits the driver down; from then on they are where the seat is.
    const from = c.moveFeetWithCollisions(0, 0, 1 / 60, { forward: 0, strafe: 0 }).clone();
    let feet = from;
    for (let i = 0; i < 60; i++) feet = c.moveFeetWithCollisions(0.05, 0.05, 1 / 60, { forward: 0, strafe: 0 });
    expect(Math.hypot(feet.x - from.x, feet.z - from.z)).toBeLessThan(0.01);
    expect(Math.abs(feet.y - from.y)).toBeLessThan(0.01);
    s.dispose();
  });

  it('steering turns the car, and the step says how far it turned so the rig turns with it', async () => {
    const s = await seated();
    const c = s.active().controller;
    let turned = 0;
    for (let i = 0; i < 180; i++) {
      c.moveFeetWithCollisions(0, 0, 1 / 60, { forward: 1, strafe: 1 });
      turned += c.carriedTurnRad();
    }
    expect(Math.abs(turned)).toBeGreaterThan(0.3);
    // Straight on, nothing turns.
    const straight = await seated();
    const d = straight.active().controller;
    let none = 0;
    for (let i = 0; i < 60; i++) {
      d.moveFeetWithCollisions(0, 0, 1 / 60, { forward: 1, strafe: 0 });
      none += d.carriedTurnRad();
    }
    expect(Math.abs(none)).toBeLessThan(1e-6);
    s.dispose();
    straight.dispose();
  });

  it('on foot the headset’s step walks as it did, with or without the stick handed over', async () => {
    vi.stubGlobal('fetch', serve(world(true, true)));
    const s = session([]);
    await s.loadWorld(URL_);
    await settle();
    const c = s.active().controller;
    for (let i = 0; i < 30; i++) c.moveFeetWithCollisions(0, 0, 1 / 60);
    const from = c.feetPosition().clone();
    for (let i = 0; i < 30; i++) c.moveFeetWithCollisions(0.02, 0, 1 / 60, { forward: 0, strafe: 1 });
    expect(c.feetPosition().x - from.x).toBeGreaterThan(0.3);
    s.dispose();
  });

  it('the headset hands its stick to the step, pushed or not, whatever the world says of walking by stick', () => {
    const read = (p: string): string => readFileSync(join(__dirname, '../../src', p), 'utf8');
    const chunk = read('xr/xrChunk.ts');
    expect(chunk).toMatch(/options\.stepLocomotion\(move\.x, move\.z, dt, \{ forward: -driving\.y, strafe: driving\.x \}\)/);
    expect(chunk).toMatch(/const driving = applyMotionDeadzone\(frame\.leftStick\.x, frame\.leftStick\.y\);/);
    for (const file of ['main.ts', 'boot/selfBootCore.ts']) expect(read(file)).toMatch(/stepFeet: \(dx, dz, dt, stick\) => \{/);
  });
});
