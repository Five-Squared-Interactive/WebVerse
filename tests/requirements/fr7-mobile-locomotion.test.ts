// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Requirements tier — FR7 (mobile touch locomotion subset):
// touch-primary detection → dual virtual sticks driving the SAME controller
// core as desktop (shared grounding/collision code path).
//
// Clause-id note (NFR7): no conformance clauses are cited in THIS file.
// Virtual sticks have no earlier reference behavior — the detection rule
// (pointer: coarse AND maxTouchPoints > 0), the stick deadzone (0.15), and
// the look rate (1200 px-equivalents/s) are v4 BROWSER POLICY ("Mobile: dual
// virtual sticks, same controller core"), keyed to FR7 and deliberately not
// dressed up as conformance clauses (as with desktop walk speed / eye
// height).
//
// (Header uses // comments: Vite 8/rolldown terminates /** */ blocks on
// clause-id patterns like A.*/B.*.)
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import {
  createFirstPersonController,
  DEFAULT_WALK_SPEED_MPS,
  MAX_HEIGHT_Y,
} from '../../src/controller/firstPersonController';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import { isTouchPrimary } from '../../src/input/deviceDetection';
import {
  createTouchInput,
  stickAxes,
  TOUCH_LOOK_MAX_CONSUME_S,
  TOUCH_LOOK_RATE_PX_PER_S,
  TOUCH_STICK_DEADZONE,
  type StickElement,
} from '../../src/input/touchInput';

const DT = 1 / 60;

// Resolved from THIS file, not process.cwd() (1.2 review finding).
const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Recursively list .ts files under a directory (production src/ scan). */
function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listSourceFiles(p));
    else if (entry.isFile() && entry.name.endsWith('.ts')) out.push(p);
  }
  return out;
}

/** A stick-shaped input source: analog magnitudes, no keyboard involved. */
function makeStickInput(forward: number, strafe = 0): LocomotionInputSource {
  return {
    moveAxes: () => ({ forward, strafe }),
    consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }),
  };
}

function makeScene(withGround = true): {
  scene: Scene;
  camera: FreeCamera;
  walkables: () => readonly AbstractMesh[];
  dispose(): void;
} {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.collisionsEnabled = true;
  const camera = new FreeCamera('camera', new Vector3(0, 0, 0), scene);
  const meshes: AbstractMesh[] = [];
  if (withGround) {
    const ground = CreateGround('ground', { width: 40, height: 40 }, scene);
    ground.checkCollisions = true;
    ground.computeWorldMatrix(true);
    meshes.push(ground);
  }
  return { scene, camera, walkables: () => meshes, dispose: () => engine.dispose() };
}

describe('FR7 — mobile touch locomotion (Story 1.4 subset)', () => {
  it('FR7: the detection rule — coarse-and-touch is touch-primary; a desktop with a touchscreen is NOT', () => {
    // v4 browser policy, pinned so a silent rule change fails a keyed test.
    expect(isTouchPrimary(true, 1)).toBe(true); // phone/tablet
    expect(isTouchPrimary(false, 5)).toBe(false); // desktop with touchscreen: fine primary pointer wins
    expect(isTouchPrimary(true, 0)).toBe(false); // coarse but touchless (TV remote)
    expect(isTouchPrimary(false, 0)).toBe(false); // plain desktop
  });

  it('FR7: shared controller core — a stick-shaped source at full deflection walks at exactly the desktop speed', () => {
    const w = makeScene();
    const c = createFirstPersonController(
      w.scene,
      w.camera,
      makeStickInput(1),
      new Vector3(0, 0.02, 0),
      w.walkables,
    );
    for (let i = 0; i < 30; i++) c.tick(DT); // settle
    const start = c.feetPosition();
    for (let i = 0; i < 60; i++) c.tick(DT); // 1 s
    const end = c.feetPosition();
    expect(Math.hypot(end.x - start.x, end.z - start.z)).toBeCloseTo(
      DEFAULT_WALK_SPEED_MPS,
      1,
    );
    w.dispose();
  });

  it('FR7: shared controller core — half deflection walks at half speed (analog magnitude honored)', () => {
    const w = makeScene();
    const c = createFirstPersonController(
      w.scene,
      w.camera,
      makeStickInput(0.5),
      new Vector3(0, 0.02, 0),
      w.walkables,
    );
    for (let i = 0; i < 30; i++) c.tick(DT);
    const start = c.feetPosition();
    for (let i = 0; i < 60; i++) c.tick(DT);
    const end = c.feetPosition();
    expect(Math.hypot(end.x - start.x, end.z - start.z)).toBeCloseTo(
      DEFAULT_WALK_SPEED_MPS / 2,
      1,
    );
    w.dispose();
  });

  it('FR7: shared grounding code path — hold-until-first-grounded applies identically under a stick source', () => {
    // Same 1.3 machinery, driven by a touch-shaped source: no walkable ground
    // → feet hold EXACTLY (the controller cannot tell devices apart).
    const w = makeScene(false);
    const c = createFirstPersonController(
      w.scene,
      w.camera,
      makeStickInput(1),
      new Vector3(0, 6, 0),
      w.walkables,
    );
    for (let i = 0; i < 120; i++) c.tick(DT);
    expect(c.feetPosition().y).toBe(6); // zero drift, exact hold
    expect(c.isHolding()).toBe(true);
    expect(c.hasEverGrounded()).toBe(false);
    w.dispose();
  });

  it('FR7: shared grounding code path — the ±8192 bounds relocate applies identically under a stick source', () => {
    const w = makeScene(false);
    const c = createFirstPersonController(
      w.scene,
      w.camera,
      makeStickInput(0),
      new Vector3(0, 0.02, 0),
      w.walkables,
    );
    c.teleportFeet(new Vector3(3, -8200, 4)); // below minHeight, empty column
    c.tick(DT);
    const p = c.feetPosition();
    expect(p.y).toBe(MAX_HEIGHT_Y - 1); // the fixHeight target, exact
    expect(p.x).toBe(3);
    expect(p.z).toBe(4);
    w.dispose();
  });

  it('FR7: stick policy constants pinned through behavior — deadzone interior moves nothing; a held full deflection integrates to RATE px per second through consumeLookDelta', () => {
    // Deadzone: a deflection inside 0.15 normalized produces zero intent.
    expect(TOUCH_STICK_DEADZONE).toBe(0.15);
    expect(stickAxes(0.14 * 60, 0, 60)).toEqual({ x: 0, y: 0 });
    expect(TOUCH_LOOK_RATE_PX_PER_S).toBe(1200);
    expect(TOUCH_LOOK_MAX_CONSUME_S).toBe(0.1);

    // Look rate pinned through the REAL event path (review finding: the
    // previous pin re-implemented the formula in the test — illusory
    // coverage): a real createTouchInput instance with a fake clock, look
    // stick held at full right deflection, ten 0.1 s consumes = 1 s held →
    // exactly RATE pixel-equivalents of yaw.
    const created: Array<StickElement & { emit(type: string, ev: unknown): void; attr: Record<string, string> }> = [];
    const makeEl = () => {
      const listeners = new Map<string, Array<(ev: Event) => void>>();
      const attr: Record<string, string> = {};
      const el = {
        attr,
        style: { cssText: '' },
        addEventListener(type: string, listener: (ev: Event) => void) {
          const arr = listeners.get(type) ?? [];
          arr.push(listener);
          listeners.set(type, arr);
        },
        removeEventListener() {},
        remove() {},
        setAttribute(name: string, value: string) {
          attr[name] = value;
        },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 120, height: 120 }),
        emit(type: string, ev: unknown) {
          for (const l of listeners.get(type) ?? []) l(ev as Event);
        },
      };
      created.push(el);
      return el;
    };
    const host = {
      createElement: () => makeEl(),
      body: { appendChild: () => undefined },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    let nowMs = 0;
    const input = createTouchInput(host, { now: () => nowMs });
    const lookBase = created.find((el) => el.attr['data-webverse-stick'] === 'look')!;
    // Base rect center (60, 60), radius 60: pointer to (120, 60) = full right.
    lookBase.emit('pointerdown', { pointerId: 1, clientX: 60, clientY: 60 });
    lookBase.emit('pointermove', { pointerId: 1, clientX: 120, clientY: 60 });
    let total = 0;
    for (let i = 1; i <= 10; i++) {
      nowMs = i * 100;
      total += input.consumeLookDelta().yawPx;
    }
    expect(total).toBeCloseTo(TOUCH_LOOK_RATE_PX_PER_S, 6);
    // A single consume after a 5 s gap is clamped to 0.1 s — no camera whip.
    nowMs = 6_000;
    expect(input.consumeLookDelta().yawPx).toBeCloseTo(
      TOUCH_LOOK_RATE_PX_PER_S * TOUCH_LOOK_MAX_CONSUME_S,
      6,
    );
    input.dispose();
  });

  it('FR7/NFR2: touchInput imports nothing from @babylonjs and no src module forks the controller', () => {
    // Standing invariant for the story's guardrails: the touch source is
    // DOM-only (no new Babylon subsystems), consumes the contract type-only,
    // and there is exactly ONE controller core (moveWithCollisions appears in
    // exactly one production module).
    const files = listSourceFiles(join(PROJECT_ROOT, 'src'));
    expect(files.length).toBeGreaterThan(5); // the scan actually scanned

    const touchInputPath = files.find((f) => f.endsWith(join('input', 'touchInput.ts')));
    expect(touchInputPath).toBeDefined();
    const touchSource = readFileSync(touchInputPath!, 'utf8');
    const importRe = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g;
    const touchSpecifiers: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = importRe.exec(touchSource)) !== null) touchSpecifiers.push(m[1] ?? '');
    expect(touchSpecifiers.filter((s) => s.startsWith('@babylonjs'))).toEqual([]);
    // The contract crossing is type-only (erased — zero runtime coupling).
    expect(touchSource).toMatch(/import type \{[^}]*LocomotionInputSource[^}]*\} from '\.\/desktopInput'/);

    // The collision primitive `moveWithCollisions` has exactly THREE real CALL SITES
    // (matched by the trailing `(` — doc-comment mentions in scriptEntityApi/
    // sandboxTypes are excluded), BOTH in the controller tier: the player's
    // `firstPersonController` and the script `characterKinematics` (which REUSES
    // the SAME primitive + `groundProbe` for a KINEMATIC script character rather
    // than FORKING the player controller), and `clearAhead`'s sweeper, the same primitive asking whether a
    // mover (a car's nose) has a wall ahead. No other tier calls it.
    const callSites = files.filter((f) => readFileSync(f, 'utf8').includes('moveWithCollisions('));
    expect(callSites).toHaveLength(3);
    expect(callSites.some((f) => f.includes('clearAhead'))).toBe(true);
    expect(callSites.every((f) => f.includes(join('src', 'controller')))).toBe(true);
    expect(callSites.some((f) => f.includes('firstPersonController'))).toBe(true);
    expect(callSites.some((f) => f.includes('characterKinematics'))).toBe(true);
  });
});
