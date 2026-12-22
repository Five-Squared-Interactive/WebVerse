// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Physics far from the world's origin, with the real engine. The engine
 * works in single precision, so in a world's scene it keeps bodies about a
 * region's own origin near them, not about the world's: a box dropped on a
 * ground 7,000 km or 384,400 km out comes to rest half a metre over it, as
 * it does at the origin, and a body flying out of its region keeps its
 * velocity as it is handed to the next. In a scene made the old way the same
 * box at the Moon ends up inside the ground.
 */
import '../helpers/doublePrecision';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';
import { NullEngine, NullEngineOptions } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { TargetCamera } from '@babylonjs/core/Cameras/targetCamera';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { ENGINE_PRECISION_OPTIONS, WORLD_SCENE_OPTIONS } from '../../src/engine/engineChoice';

const wasmPath = createRequire(import.meta.url).resolve('@babylonjs/havok/lib/esm/HavokPhysics.wasm');
/** The real engine, its wasm from disk (Node has no fetch for a file URL). */
const instantiate = async (): Promise<unknown> => {
  const havok = (await import('@babylonjs/havok')).default;
  return havok({ wasmBinary: readFileSync(wasmPath) as unknown as ArrayBuffer });
};

const LEO_M = 7_000_000;
const MOON_M = 384_400_000;
const STEP_S = 1 / 60;

const engines: NullEngine[] = [];
afterEach(() => {
  for (const e of engines.splice(0)) e.dispose();
});

async function physicsAt(distM: number, about: 'eye' | 'origin') {
  const { createPhysicsWorld } = await import('../../src/scene/physics/physicsChunk');
  const engine = new NullEngine(Object.assign(new NullEngineOptions(), ENGINE_PRECISION_OPTIONS));
  engines.push(engine);
  const scene = new Scene(engine, about === 'eye' ? { ...WORLD_SCENE_OPTIONS } : {});
  // Gravity is along -y; the place is far out in x and z as well, so every part that can lose its digits is large.
  const base = new Vector3(distM * 0.6 + 0.37, distM * 0.5 + 0.21, distM * 0.62 + 0.53);
  const camera = new TargetCamera('main', base.add(new Vector3(0, 3, -10)), scene);
  scene.activeCamera = camera;
  const world = await createPhysicsWorld(scene, { gravity: new Vector3(0, -9.81, 0), instantiate });
  return { engine, scene, base, world };
}

/** A 1 m box dropped from 2 m onto a ground whose top is at `base`: where it rests over the ground, and how far it slid. */
async function dropped(
  distM: number,
  about: 'eye' | 'origin',
  beforeEachStep?: (scene: Scene) => void,
  beforeBodies?: (scene: Scene) => void,
): Promise<{ restsAt: number; slid: number }> {
  const { scene, base, world } = await physicsAt(distM, about);
  beforeBodies?.(scene);
  const ground = CreateBox('ground', { width: 40, height: 1, depth: 40 }, scene);
  ground.position.copyFrom(base.add(new Vector3(0, -0.5, 0)));
  world.body(ground, { motion: 'static', shape: 'box', mass: 0, extents: new Vector3(40, 1, 40) });
  const box = CreateBox('box', { size: 1 }, scene);
  box.position.copyFrom(base.add(new Vector3(0.25, 2, -0.4)));
  world.body(box, { motion: 'dynamic', shape: 'box', mass: 1, extents: new Vector3(1, 1, 1), restitution: 0 });
  let slid = 0;
  for (let i = 0; i < 240; i++) {
    beforeEachStep?.(scene);
    world.step(STEP_S);
    slid = Math.max(slid, Math.hypot(box.position.x - (base.x + 0.25), box.position.z - (base.z - 0.4)));
  }
  return { restsAt: box.position.y - base.y, slid };
}

describe('a box dropped on a ground far from the origin', () => {
  it('rests half a metre over it at 7,000 km and at 384,400 km, to a millimetre, and slides no further than at the origin', async () => {
    const atOrigin = await dropped(0, 'eye');
    expect(Math.abs(atOrigin.restsAt - 0.5)).toBeLessThan(0.02);
    for (const distM of [LEO_M, MOON_M]) {
      const far = await dropped(distM, 'eye');
      expect(Math.abs(far.restsAt - atOrigin.restsAt), `rest height at ${distM} m`).toBeLessThan(1e-3);
      expect(Math.abs(far.restsAt - 0.5), `over the ground at ${distM} m`).toBeLessThan(0.02);
      expect(far.slid, `slide at ${distM} m`).toBeLessThan(atOrigin.slid + 1e-3);
    }
  });

  it('in a scene not drawn about the eye, the same box at the Moon ends up far from half a metre over the ground', async () => {
    const before = await dropped(MOON_M, 'origin');
    expect(Math.abs(before.restsAt - 0.5)).toBeGreaterThan(0.3);
  });

  /** Another scene of the page, not a world's, drawn: the page's own for when no world is open. */
  const drawOther = (): ((scene: Scene) => void) => {
    let other: Scene | undefined;
    return (scene) => {
      if (!other) {
        other = new Scene(scene.getEngine());
        new TargetCamera('other', Vector3.Zero(), other);
      }
      other.render();
    };
  };

  it('holds when another scene is drawn between this world’s steps', async () => {
    const far = await dropped(MOON_M, 'eye', drawOther());
    expect(Math.abs(far.restsAt - 0.5)).toBeLessThan(0.02);
    expect(far.slid).toBeLessThan(0.1);
  });

  it('holds when its bodies are made while another scene is the one being drawn, as a world’s are while it loads', async () => {
    const far = await dropped(MOON_M, 'eye', undefined, drawOther());
    expect(Math.abs(far.restsAt - 0.5)).toBeLessThan(0.02);
    expect(far.slid).toBeLessThan(0.1);
  });
});

describe('a body that leaves its region', () => {
  it('keeps its velocity as it is handed to the next', async () => {
    const { scene, base, world } = await physicsAt(LEO_M, 'eye');
    const craft = CreateBox('craft', { size: 1 }, scene);
    craft.position.copyFrom(base);
    const body = world.body(craft, { motion: 'dynamic', shape: 'box', mass: 1, extents: new Vector3(1, 1, 1) });
    body.setDamping(0, 0);
    // No gravity on it: a craft coasting at 190 m/s, under the 200 m/s the engine lets a body move at, for long
    // enough to leave its 100 km region and pass the margin it is handed on at (120 km).
    const speed = new Vector3(190, 0, 0);
    scene.getPhysicsEngine()!.setGravity(Vector3.Zero());
    body.setLinearVelocity(speed);
    const seconds = 700;
    for (let i = 0; i < seconds * 60; i++) world.step(STEP_S);
    const travelled = craft.position.x - base.x;
    expect(travelled).toBeGreaterThan(125_000);
    // The engine adds each step's few metres in single precision: over 133 km that is tens of metres, not a lost speed.
    expect(Math.abs(travelled - speed.x * seconds) / (speed.x * seconds)).toBeLessThan(1e-3);
    const v = body.linearVelocity();
    expect(Math.abs(v.x - speed.x)).toBeLessThan(1e-3);
    expect(Math.hypot(v.y, v.z)).toBeLessThan(1e-3);
    expect(Math.hypot(craft.position.y - base.y, craft.position.z - base.z)).toBeLessThan(1e-2);
  });
});
