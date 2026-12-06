// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tests: the spawn resolution chain + its math.
// The FIRST-match-wins order (3.1 spawn -> tag="spawn" -> the `spawn` override
// -> origin), the quaternion->yaw extraction (yaw-only, pitch/roll dropped), and
// the `spawn` value parse (a raw "x,y,z" string read from the APP url,
// never throws). Auto-frame geometry lives in spawnAutoFrame.test.ts. Test
// doubles are PLAIN objects (spreading a class instance drops its prototype methods);
// real Babylon nodes run under NullEngine.
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { EntityRegistry, RegisteredEntity } from '../../src/scene/entityRegistry';
import {
  parseSpawnVector,
  resolveSpawn,
  spawnYawFromQuaternion,
} from '../../src/scene/spawnResolve';
import { DEFAULT_ROTATION } from '../../src/veml/documentModel';

const HALF_PI = Math.PI / 2;

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

/** Plain-object registry double exposing only what resolveSpawn reads. */
function fakeRegistry(opts: {
  meshes?: AbstractMesh[];
  tagged?: RegisteredEntity;
}): EntityRegistry {
  return {
    walkableMeshes: () => opts.meshes ?? [],
    findByTag: (tag: string) => (tag === 'spawn' ? opts.tagged : undefined),
  } as unknown as EntityRegistry;
}

describe('spawnYawFromQuaternion (rotation-as-yaw, yaw-only)', () => {
  it('identity quaternion -> yaw 0', () => {
    expect(spawnYawFromQuaternion({ x: 0, y: 0, z: 0, w: 1 })).toBeCloseTo(0, 5);
  });

  it('90-degree yaw about Y -> pi/2 (the veml31-example spawn rotation)', () => {
    expect(spawnYawFromQuaternion({ x: 0, y: 0.7071068, z: 0, w: 0.7071068 })).toBeCloseTo(
      HALF_PI,
      4,
    );
  });

  it('180-degree yaw about Y -> |pi|', () => {
    expect(Math.abs(spawnYawFromQuaternion({ x: 0, y: 1, z: 0, w: 0 }))).toBeCloseTo(Math.PI, 4);
  });

  it('a pitch-only quaternion does NOT leak into yaw (yaw-only)', () => {
    // 90-degree rotation about X (pitch): yaw component must stay 0.
    expect(spawnYawFromQuaternion({ x: 0.7071068, y: 0, z: 0, w: 0.7071068 })).toBeCloseTo(0, 5);
  });
});

describe('parseSpawnVector (raw "x,y,z" app-url value, never throws)', () => {
  it('parses "x,y,z" into a Vector3', () => {
    const v = parseSpawnVector('3,0,-4');
    expect(v).not.toBeNull();
    expect(v!.x).toBe(3);
    expect(v!.y).toBe(0);
    expect(v!.z).toBe(-4);
  });

  it('null value -> null', () => {
    expect(parseSpawnVector(null)).toBeNull();
  });

  it('empty string -> null', () => {
    expect(parseSpawnVector('')).toBeNull();
  });

  it('wrong arity (two components) -> null', () => {
    expect(parseSpawnVector('1,2')).toBeNull();
  });

  it('non-numeric components -> null', () => {
    expect(parseSpawnVector('a,b,c')).toBeNull();
  });

  it('tolerates surrounding whitespace', () => {
    const v = parseSpawnVector(' 1 , 2 , 3 ');
    expect(v).not.toBeNull();
    expect(v!.y).toBe(2);
  });
});

describe('resolveSpawn — FIRST-match-wins chain (FR8)', () => {
  it('1) a 3.1 environment/spawn wins over a tag="spawn" AND a spawn override', () => {
    const w = makeScene();
    const node = new TransformNode('tagged', w.scene);
    node.position.set(6, 0, -4);
    const tagged = { rootNode: node } as unknown as RegisteredEntity;
    const r = resolveSpawn({
      spawn: { position: { x: 5, y: 0, z: -5 }, rotation: { x: 0, y: 0.7071068, z: 0, w: 0.7071068 } },
      registry: fakeRegistry({ tagged }),
      spawnOverride: new Vector3(1, 1, 1),
      scene: w.scene,
    });
    expect(r.source).toBe('spawn');
    expect(r.feet.x).toBe(5);
    expect(r.feet.z).toBe(-5);
    expect(r.yawRad).toBeCloseTo(HALF_PI, 4);
    w.dispose();
  });

  it('2) with no spawn, a tag="spawn" entity wins over the override (feet = world pos, yaw 0)', () => {
    const w = makeScene();
    const node = new TransformNode('tagged', w.scene);
    node.position.set(6, 0, -4);
    const tagged = { rootNode: node } as unknown as RegisteredEntity;
    const r = resolveSpawn({
      registry: fakeRegistry({ tagged }),
      spawnOverride: new Vector3(1, 1, 1),
      scene: w.scene,
    });
    expect(r.source).toBe('tag');
    expect(r.feet.x).toBeCloseTo(6);
    expect(r.feet.y).toBeCloseTo(0);
    expect(r.feet.z).toBeCloseTo(-4);
    expect(r.yawRad).toBe(0);
    w.dispose();
  });

  it('3) with no spawn and no tag, the spawn override wins (feet from the override, yaw 0)', () => {
    const w = makeScene();
    const r = resolveSpawn({
      registry: fakeRegistry({}),
      spawnOverride: new Vector3(3, 0, 3),
      scene: w.scene,
    });
    expect(r.source).toBe('spawn-param');
    expect(r.feet.x).toBe(3);
    expect(r.feet.z).toBe(3);
    expect(r.yawRad).toBe(0);
    w.dispose();
  });

  it('4) nothing matches (and no entity meshes) -> origin', () => {
    const w = makeScene();
    const r = resolveSpawn({
      registry: fakeRegistry({}),
      scene: w.scene,
    });
    expect(r.source).toBe('origin');
    expect(r.feet.equals(Vector3.Zero())).toBe(true);
    expect(r.yawRad).toBe(0);
    expect(r.contentBounds).toBeNull();
    w.dispose();
  });

  it('a spawn with the default identity rotation yields yaw 0 (feet = position at eye height)', () => {
    const w = makeScene();
    const r = resolveSpawn({
      spawn: { position: { x: 2, y: 0, z: 8 }, rotation: { ...DEFAULT_ROTATION } },
      registry: fakeRegistry({}),
      scene: w.scene,
    });
    expect(r.source).toBe('spawn');
    expect(r.feet.x).toBe(2);
    expect(r.feet.z).toBe(8);
    expect(r.yawRad).toBeCloseTo(0, 5);
    w.dispose();
  });
});
