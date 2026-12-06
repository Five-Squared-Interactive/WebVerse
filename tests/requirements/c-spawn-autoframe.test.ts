// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Requirements tier — spawn resolution + auto-frame, keyed to conformance
// clauses C.19 (spawn resolution — v4-native, VEML 3.1) and C.20 (the
// unbranded reserved-param registry). See also §F.10/F.11.
//
// v4-native behaviour and registered deviations (EXPECTED behavior, asserted
// as such, never failures):
//   C.19: VEML 3.1 environment/spawn + the resolution order (spawn -> tag ->
//         the `spawn` override -> origin) + rotation-as-yaw is v4 SPEC (VEML
//         3.0 has no spawn element). Step 3 is the `spawn` reserved param
//         read from the APP/loader URL, not the world URL. The world URL's
//         own query (inside world-url) still reaches the world.
//   C.20: the unbranded reserved-param registry {world-url, spawn, log, debug,
//         limits} is read from the app/loader URL; a world's own params (inside
//         world-url) pass through untouched. The wv- prefix is retired.
//   Auto-frame: a v4 UX affordance — the off-origin no-spawn rescue.
//
// (Header uses // comments: Vite 8/rolldown terminates /** */ blocks on
// clause-id patterns like C.*.)
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { EntityRegistry, RegisteredEntity } from '../../src/scene/entityRegistry';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { parseSpawnVector, resolveSpawn, spawnYawFromQuaternion } from '../../src/scene/spawnResolve';
import {
  isReservedParamName,
  readReservedParam,
  worldQueryParams,
} from '../../src/navigation/reservedParams';
import { formatWorldUrlHash, parseWorldUrlHash } from '../../src/navigation/worldUrlHash';
import { EYE_HEIGHT_M } from '../../src/controller/firstPersonController';

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

function reg(opts: { meshes?: AbstractMesh[]; tagged?: RegisteredEntity }): EntityRegistry {
  return {
    walkableMeshes: () => opts.meshes ?? [],
    findByTag: (t: string) => (t === 'spawn' ? opts.tagged : undefined),
  } as unknown as EntityRegistry;
}

describe('C.19 — spawn resolution (v4-native; VEML 3.1)', () => {
  it('resolution order is FIRST-match-wins: spawn > tag > spawn override > origin', () => {
    const w = makeScene();
    const node = new TransformNode('tag', w.scene);
    node.position.set(6, 0, -4);
    const tagged = { rootNode: node } as unknown as RegisteredEntity;
    const override = new Vector3(9, 9, 9);

    // spawn present -> spawn.
    expect(
      resolveSpawn({
        spawn: { position: { x: 1, y: 0, z: 1 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        registry: reg({ tagged }),
        spawnOverride: override,
        scene: w.scene,
      }).source,
    ).toBe('spawn');

    // no spawn -> tag.
    expect(
      resolveSpawn({ registry: reg({ tagged }), spawnOverride: override, scene: w.scene }).source,
    ).toBe('tag');

    // no spawn, no tag -> the spawn override.
    expect(
      resolveSpawn({ registry: reg({}), spawnOverride: override, scene: w.scene }).source,
    ).toBe('spawn-param');

    // nothing -> origin.
    expect(resolveSpawn({ registry: reg({}), scene: w.scene }).source).toBe('origin');
    w.dispose();
  });

  it('the 3.1 spawn applies rotation as camera YAW (pitch/roll dropped)', () => {
    // 90-degree yaw quaternion -> pi/2; a pitch quaternion contributes no yaw.
    expect(spawnYawFromQuaternion({ x: 0, y: 0.7071068, z: 0, w: 0.7071068 })).toBeCloseTo(
      Math.PI / 2,
      4,
    );
    expect(spawnYawFromQuaternion({ x: 0.7071068, y: 0, z: 0, w: 0.7071068 })).toBeCloseTo(0, 5);
  });

  it('spawn feet = position; the camera sits EYE_HEIGHT_M above (not pre-raised)', () => {
    const w = makeScene();
    const r = resolveSpawn({
      spawn: { position: { x: 2, y: 0, z: -5 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      registry: reg({}),
      scene: w.scene,
    });
    // feet are the position verbatim; eye height is the CAMERA offset, applied
    // by the controller (feet + EYE_HEIGHT_M), not baked into the position.
    expect(r.feet.y).toBe(0);
    expect(EYE_HEIGHT_M).toBeGreaterThan(0);
    w.dispose();
  });
});

describe('C.20 / F.11 — the unbranded reserved-param registry + placement boundary', () => {
  it('the reserved set is unbranded (no wv-*); the old wv-pos name is not reserved', () => {
    for (const n of ['world-url', 'spawn', 'log', 'debug', 'limits']) {
      expect(isReservedParamName(n)).toBe(true);
      expect(n.startsWith('wv-')).toBe(false);
    }
    expect(isReservedParamName('wv-pos')).toBe(false);
  });

  it('a `spawn` on the APP url is a LOADER param; a world OWN param passes through', () => {
    // `spawn` on the app hash (outside world-url) → a loader param.
    const appHash = formatWorldUrlHash('/w.veml') + '&spawn=0,2,0';
    expect(readReservedParam('spawn', '', appHash)).toBe('0,2,0');
    expect(parseSpawnVector(readReservedParam('spawn', '', appHash))).not.toBeNull();
    // A world OWN param (inside world-url) is preserved for World.GetQueryParam.
    const worldHash = formatWorldUrlHash('/w.veml?foo=bar');
    const world = parseWorldUrlHash(worldHash)!;
    expect(worldQueryParams(world).get('foo')).toBe('bar');
  });

  it('placement boundary: `spawn` INSIDE world-url is the WORLD own param, not the loader override', () => {
    const hash = formatWorldUrlHash('/w.veml?spawn=9,9,9');
    // Not consumed as a loader param...
    expect(readReservedParam('spawn', '?', hash)).toBeNull();
    // ...it is the world's own param.
    expect(worldQueryParams(parseWorldUrlHash(hash)!).get('spawn')).toBe('9,9,9');
  });
});

describe('auto-frame — v4 UX affordance (off-origin no-spawn rescue)', () => {
  it('origin sees a floor spanning it -> origin (no reframe)', () => {
    const w = makeScene();
    const floor = CreateGround('floor', { width: 20, height: 20 }, w.scene);
    expect(resolveSpawn({ registry: reg({ meshes: [floor] }), scene: w.scene }).source).toBe(
      'origin',
    );
    w.dispose();
  });

  it('content far off-origin, no spawn -> auto-frame (content is framed, not blank)', () => {
    const w = makeScene();
    const box = CreateBox('landmark', { size: 1 }, w.scene);
    box.position.set(0, -1500, -1500);
    box.computeWorldMatrix(true);
    const r = resolveSpawn({
      registry: reg({ meshes: [box] }),
      scene: w.scene,
      cameraFovRad: 0.8,
    });
    expect(r.source).toBe('auto-frame');
    expect(r.contentBounds).not.toBeNull();
    // The resolved camera height matches the content center (dead-ahead, level).
    expect(r.feet.y + EYE_HEIGHT_M).toBeCloseTo(r.contentCenter!.y, 3);
    w.dispose();
  });
});
