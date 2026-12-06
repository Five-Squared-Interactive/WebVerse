// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Requirements tier — FR7 (desktop first-person locomotion subset):
// WASD + pointer-lock mouse-look, default walk speed 3 m/s (configurable),
// eye height 1.75 m, capsule moveWithCollisions, gravity — NO physics engine
// on the default path.
//
// Clause-id note (NFR7): no conformance clauses are cited in THIS file. The
// grounding semantics (fixHeight, minHeight/maxHeight ±8192,
// hold-until-first-grounded) are clauses C.1–C.5, tested in
// c-grounding-fixheight.test.ts. Walk speed 3 m/s and eye height 1.75 m are
// v4 BROWSER POLICY, not reference behavior — keyed to FR7, deliberately not
// dressed up as conformance clauses.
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
  EYE_HEIGHT_M,
} from '../../src/controller/firstPersonController';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

const DT = 1 / 60;

// Resolved from THIS file, not process.cwd() — the test must not depend on
// where the runner was launched from (1.2 review finding).
const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// Physics engines the no-physics claims guard against (1.2 review widened
// this beyond havok/ammo/cannon to rapier/jolt — kept in ONE regex, mirrored
// by the e2e request audit in tests/e2e/walk.spec.ts).
const PHYSICS_RE = /havok|physics|ammo|cannon|rapier|jolt/i;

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

function makeInput(forward: number): LocomotionInputSource {
  return {
    moveAxes: () => ({ forward, strafe: 0 }),
    consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }),
  };
}

function makeScene(): {
  scene: Scene;
  camera: FreeCamera;
  walkables: () => readonly AbstractMesh[];
  dispose(): void;
} {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.collisionsEnabled = true;
  const camera = new FreeCamera('camera', new Vector3(0, 0, 0), scene);
  const ground = CreateGround('ground', { width: 40, height: 40 }, scene);
  ground.checkCollisions = true;
  ground.computeWorldMatrix(true);
  return { scene, camera, walkables: () => [ground], dispose: () => engine.dispose() };
}

describe('FR7 — desktop first-person locomotion (Story 1.2 subset)', () => {
  it('FR7: default walk speed is 3 m/s', () => {
    expect(DEFAULT_WALK_SPEED_MPS).toBe(3);
    const w = makeScene();
    const c = createFirstPersonController(w.scene, w.camera, makeInput(1), new Vector3(0, 0.02, 0), w.walkables);
    for (let i = 0; i < 30; i++) c.tick(DT); // settle
    const start = c.feetPosition();
    for (let i = 0; i < 60; i++) c.tick(DT); // 1 s of walking
    const end = c.feetPosition();
    expect(Math.hypot(end.x - start.x, end.z - start.z)).toBeCloseTo(3, 1);
    w.dispose();
  });

  it('FR7: walk speed is configurable', () => {
    const w = makeScene();
    const c = createFirstPersonController(w.scene, w.camera, makeInput(1), new Vector3(0, 0.02, 0), w.walkables, {
      walkSpeedMps: 4.5,
    });
    for (let i = 0; i < 30; i++) c.tick(DT);
    const start = c.feetPosition();
    for (let i = 0; i < 60; i++) c.tick(DT);
    const end = c.feetPosition();
    expect(Math.hypot(end.x - start.x, end.z - start.z)).toBeCloseTo(4.5, 1);
    w.dispose();
  });

  it('FR7: eye height is 1.75 m above the feet', () => {
    expect(EYE_HEIGHT_M).toBe(1.75);
    const w = makeScene();
    const c = createFirstPersonController(w.scene, w.camera, makeInput(0), new Vector3(0, 0.02, 0), w.walkables);
    for (let i = 0; i < 60; i++) c.tick(DT);
    expect(w.camera.position.y - c.feetPosition().y).toBeCloseTo(1.75, 6);
    w.dispose();
  });

  it('FR7: no physics module in the production import graph', () => {
    // 1.2 review finding: the previous form of this test built ITS OWN
    // NullEngine scene (which trivially has no physics) and asserted
    // getPhysicsEngine() === null on it — illusory coverage that would still
    // pass if the app enabled Havok. This scans what the APP actually
    // imports: every import/export specifier in src/ production code.
    // The engine lives in ONE code-split chunk (src/scene/physics/
    // physicsChunk.ts), reached only by a dynamic import from the rig beside
    // it. Everything else in src/ must stay free of it: the player's
    // locomotion never depends on the engine, and a world that asks for no
    // body never fetches it (the e2e request audits hold that side).
    const CHUNK = join('src', 'scene', 'physics', 'physicsChunk.ts');
    const RIG = join('src', 'scene', 'physics', 'physics.ts');
    const specifiers: Array<{ file: string; spec: string; dynamic: boolean }> = [];
    for (const file of listSourceFiles(join(PROJECT_ROOT, 'src'))) {
      if (file.endsWith(CHUNK)) continue;
      const text = readFileSync(file, 'utf8');
      const re = /(?:from|import)\s*(\()?\s*['"]([^'"]+)['"]/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null) specifiers.push({ file, spec: m[2]!, dynamic: m[1] === '(' });
    }
    expect(specifiers.length).toBeGreaterThan(10); // the scan actually scanned
    // The chunk is reached once, dynamically, from the rig; never statically, from anywhere.
    const chunkImports = specifiers.filter((s) => /physicsChunk$/.test(s.spec) && !(s.file.endsWith(RIG) && !s.dynamic));
    expect(chunkImports.map((s) => s.dynamic)).toEqual([true]);
    // Apart from the rig (the policy, in the main bundle) nothing names an engine.
    const offenders = specifiers.filter((s) => PHYSICS_RE.test(s.spec) && !/^\.\/physics\/physics$|^\.\/physicsChunk$/.test(s.spec));
    expect(offenders.map((s) => `${s.file}: ${s.spec}`)).toEqual([]);
  });

  it('FR7/NFR2: no physics-engine package is even a dependency', () => {
    // The runtime half of this claim ("no Havok chunk fetched") is asserted
    // by the e2e request audit (tests/e2e/walk.spec.ts) — this pins the
    // dependency graph so a physics package cannot sneak into the bundle.
    const pkg = JSON.parse(
      readFileSync(join(PROJECT_ROOT, 'package.json'), 'utf8'),
    ) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    const allDeps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(allDeps.length).toBeGreaterThan(0);
    // The one engine the client ships, in its code-split chunk; nothing else.
    expect(allDeps.filter((d) => PHYSICS_RE.test(d))).toEqual(['@babylonjs/havok']);
  });
});
