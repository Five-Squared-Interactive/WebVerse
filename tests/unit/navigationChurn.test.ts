// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Navigation-churn harness, UNIT tier. The deterministic
// discriminator (the navigation analogue of tests/unit/memoryChurn.test.ts,
// and a REPETITION extension of tests/unit/worldSessionSwap.test.ts which
// proves a SINGLE A->B swap disposes the outgoing scene): drive N A->B->A
// swaps through the REAL load-then-swap path and assert, per
// transition, that the DEPARTED world is fully torn down and NOTHING
// accumulates:
//   - the outgoing scene.isDisposed === true (teardownWorld ran),
//   - engine.scenes.length is STABLE (a leaked old Scene would grow it — the
//     single-active-world invariant: noWorld + exactly one active world),
//   - the active world's registryCount + scene resource counts return to an
//     IDENTICAL per-world baseline every cycle (no monotonic growth — the
//     deterministic analogue of the e2e heap plateau).
//
// Counts are EXACT (=== not a tolerance), so a skipped dispose in the swap is
// an unambiguous RED here even when the coarse e2e heap bucket can't see it
// (the division of labour: e2e heap = gross leaks, unit counts =
// subtle leaks). Copyright (c) 2019-2026 Five Squared Interactive.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView } from '../../src/scene/worldSession';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

// A/B are structurally IDENTICAL (a single planemesh floor differing only by
// tag/title) so every post-swap active snapshot has the same resource
// footprint — an accumulation shows as growth against the shared baseline.
function world(title: string, floorTag: string): string {
  return `<veml>
    <metadata><title>${title}</title></metadata>
    <environment>
      <entity xsi:type="planemesh" tag="${floorTag}">
        <transform xsi:type="scaletransform">
          <position x="0" y="0" z="0"></position>
          <rotation x="0" y="0" z="0" w="1"></rotation>
          <scale x="20" y="1" z="20"></scale>
        </transform>
        <color>#3a5f3aff</color>
      </entity>
    </environment>
  </veml>`;
}
const WORLD_A = world('World A', 'floor-a');
const WORLD_B = world('World B', 'floor-b');

function makeInput(): LocomotionInputSource {
  return { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
}
function makeNoWorld(scene: Scene): ActiveView {
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), scene);
  const controller = createFirstPersonController(scene, camera, makeInput(), Vector3.Zero(), () => []);
  return { scene, camera, controller };
}

// A/B are valid worlds; anything else is a 404 (unused here — every swap succeeds).
function routeFetch(): void {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/a.veml')) return new Response(WORLD_A, { status: 200 });
    if (url.includes('/b.veml')) return new Response(WORLD_B, { status: 200 });
    return new Response('not found', { status: 404 });
  });
}

interface ResourceSnapshot {
  meshes: number;
  materials: number;
  textures: number;
  lights: number;
  transformNodes: number;
}
function snapshot(scene: Scene): ResourceSnapshot {
  return {
    meshes: scene.meshes.length,
    materials: scene.materials.length,
    textures: scene.textures.length,
    lights: scene.lights.length,
    transformNodes: scene.transformNodes.length,
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('navigation-churn harness — unit tier (Story 4.5)', () => {
  it('sustained A<->B swaps fully dispose the departed world and never accumulate', async () => {
    routeFetch();
    const engine = new NullEngine();
    const session = createWorldSession({
      engine,
      input: makeInput(),
      noWorld: makeNoWorld(new Scene(engine)),
    });

    // Warmup: enter A once so the lazy Scene.defaultMaterial singleton (and any
    // one-time per-build state) is primed BEFORE the baseline — mirrors the
    // memoryChurn.test.ts / e2e cycle-1 warmup. A real per-transition leak still
    // accumulates ON TOP of this baseline every cycle, so warmup hides nothing.
    expect((await session.loadWorld('/a.veml')).ok).toBe(true);

    // The single-active-world invariant: the no-world scene + exactly one active
    // world scene. A leaked (undisposed) old scene would grow this every swap.
    const stableSceneCount = engine.scenes.length;

    // The per-world baseline (A and B are structurally identical → one baseline).
    const baseline = snapshot(session.active().scene);
    const baselineRegistryCount = session.state().registryCount;

    // Anti-tautology: the world ACTUALLY built resources, so the return-to-
    // baseline assertions below are not vacuous.
    expect(baselineRegistryCount).toBeGreaterThan(0);
    expect(baseline.meshes).toBeGreaterThan(0);
    expect(baseline.materials).toBeGreaterThan(0);

    // N alternating swaps: from A → B → A → B ... Each iteration departs the
    // current world and lands in the other; both are the same footprint.
    const N = 6;
    for (let cycle = 1; cycle <= N; cycle++) {
      const departingScene = session.active().scene;
      // The OUTGOING active count, read before the swap — it must be the fixed
      // per-world constant (no accumulation onto the live index BEFORE teardown).
      const departingRegistryCount = session.state().registryCount;
      expect(departingRegistryCount).toBe(baselineRegistryCount);
      expect(departingScene.isDisposed).toBe(false);

      const dest = cycle % 2 === 1 ? '/b.veml' : '/a.veml';
      const result = await session.loadWorld(dest);
      expect(result.ok, `swap ${cycle} to ${dest} must succeed`).toBe(true);

      // The departed world was fully torn down (teardownWorld: controller ->
      // registry.disposeAll -> environment -> scene.dispose).
      expect(departingScene.isDisposed, `cycle ${cycle}: departed scene disposed`).toBe(true);
      // No Scene accumulation — a leaked old scene would push this up.
      expect(engine.scenes.length, `cycle ${cycle}: no scene accumulation`).toBe(stableSceneCount);
      // The new active world returns to the identical per-world baseline.
      expect(session.state().registryCount, `cycle ${cycle}: registry count stable`).toBe(
        baselineRegistryCount,
      );
      expect(snapshot(session.active().scene), `cycle ${cycle}: scene resources stable`).toEqual(
        baseline,
      );
    }

    session.dispose();
    engine.dispose();
  });
});
