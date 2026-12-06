// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tests: auto-frame. The off-origin rescue fires ONLY when
// the chain fell through to origin AND entity meshes exist AND origin lies
// OUTSIDE the entity-mesh extents. It relocates the player so the content is
// framed (the resolved camera contains the content — camera.isInFrustum). It
// NEVER overrides an authored spawn, and never fires when there is nothing to
// frame. Real Babylon meshes under NullEngine (computeWorldMatrix(true) before
// any extents assert — no render loop does it).
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { EntityRegistry } from '../../src/scene/entityRegistry';
import { resolveSpawn } from '../../src/scene/spawnResolve';
import { EYE_HEIGHT_M } from '../../src/controller/firstPersonController';

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

function meshRegistry(meshes: AbstractMesh[]): EntityRegistry {
  return { walkableMeshes: () => meshes, findByTag: () => undefined } as unknown as EntityRegistry;
}

describe('resolveSpawn — auto-frame (AC2)', () => {
  it('a floor spanning origin -> origin (no auto-frame; origin sees the content)', () => {
    const w = makeScene();
    const floor = CreateGround('floor', { width: 20, height: 20 }, w.scene);
    const r = resolveSpawn({
      registry: meshRegistry([floor]),
      scene: w.scene,
    });
    expect(r.source).toBe('origin');
    expect(r.feet.equals(Vector3.Zero())).toBe(true);
    expect(r.contentBounds).not.toBeNull();
    w.dispose();
  });

  it('content far off-origin, no spawn -> auto-frame that FRAMES the content', () => {
    const w = makeScene();
    const box = CreateBox('landmark', { size: 1 }, w.scene);
    box.position.set(0, -1500, -1500);
    box.computeWorldMatrix(true);
    const fov = 0.8;
    const r = resolveSpawn({
      registry: meshRegistry([box]),
      scene: w.scene,
      cameraFovRad: fov,
    });

    expect(r.source).toBe('auto-frame');
    expect(r.contentCenter).not.toBeNull();
    expect(r.contentCenter!.y).toBeCloseTo(-1500, 3);
    // Camera (feet + eye height) sits AT content-center height, backed off along
    // +Z, facing the center (yaw pi). Pitch stays level (content is dead-ahead).
    expect(r.feet.y + EYE_HEIGHT_M).toBeCloseTo(r.contentCenter!.y, 3);
    expect(r.feet.z).toBeGreaterThan(r.contentCenter!.z); // backed off +Z
    expect(r.yawRad).toBeCloseTo(Math.PI, 5);

    // The strong assertion: a camera built at the resolved pose CONTAINS the
    // content extents (never blank). Render once so NullEngine fills the
    // camera's frustum planes.
    const cam = new FreeCamera('probe', r.feet.add(new Vector3(0, EYE_HEIGHT_M, 0)), w.scene);
    cam.fov = fov;
    cam.rotation.set(0, r.yawRad, 0);
    w.scene.render();
    expect(cam.isInFrustum(r.contentBounds!)).toBe(true);
    w.dispose();
  });

  it('an empty entity-mesh world -> origin (nothing to frame; no auto-frame)', () => {
    const w = makeScene();
    const r = resolveSpawn({
      registry: meshRegistry([]),
      scene: w.scene,
    });
    expect(r.source).toBe('origin');
    expect(r.contentBounds).toBeNull();
    w.dispose();
  });

  it('an authored spawn is NEVER overridden by auto-frame (source stays spawn)', () => {
    const w = makeScene();
    const box = CreateBox('landmark', { size: 1 }, w.scene);
    box.position.set(0, -1500, -1500);
    box.computeWorldMatrix(true);
    const r = resolveSpawn({
      spawn: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      registry: meshRegistry([box]),
      scene: w.scene,
    });
    expect(r.source).toBe('spawn');
    expect(r.feet.equals(Vector3.Zero())).toBe(true);
    w.dispose();
  });
});

describe('resolveSpawn — the implicit model world frames anyway (#161)', () => {
  it('frames content that CONTAINS the origin when alwaysFrame is set', () => {
    // The defect: a bare `.glb` opens to a black screen. The synthesizer
    // puts the model AT the origin, so the origin is inside its bounding
    // box every time, the "does origin already see it?" guard says yes,
    // and the camera is left standing INSIDE the mesh looking at its
    // interior. Every existing test here passes on the broken build,
    // because they all use content that is off-origin or a floor.
    const w = makeScene();
    const bench = CreateBox('bench', { size: 1.5 }, w.scene);
    bench.computeWorldMatrix(true);

    const asAuthored = resolveSpawn({ registry: meshRegistry([bench]), scene: w.scene });
    expect(asAuthored.source).toBe('origin');

    const asImplicit = resolveSpawn({
      registry: meshRegistry([bench]),
      scene: w.scene,
      alwaysFrame: true,
    });
    expect(asImplicit.source).toBe('auto-frame');
    // Standing OUTSIDE the model, looking at it.
    expect(asImplicit.feet.z).toBeGreaterThan(0.75);
    w.dispose();
  });

  it('leaves an authored world alone — the flag is the only difference', () => {
    // The guard exists for a reason and must survive: a floor spanning
    // the origin is content you are standing ON, and framing it would be
    // spurious. Only the synthesized case opts out.
    const w = makeScene();
    const floor = CreateGround('floor', { width: 20, height: 20 }, w.scene);
    const r = resolveSpawn({ registry: meshRegistry([floor]), scene: w.scene });
    expect(r.source).toBe('origin');
    w.dispose();
  });

  it('never overrides an authored spawn, even for an implicit world', () => {
    const w = makeScene();
    const box = CreateBox('m', { size: 1 }, w.scene);
    box.computeWorldMatrix(true);
    const r = resolveSpawn({
      registry: meshRegistry([box]),
      scene: w.scene,
      alwaysFrame: true,
      spawnOverride: new Vector3(9, 0, 9),
    });
    expect(r.source).toBe('spawn-param');
    w.dispose();
  });
});
