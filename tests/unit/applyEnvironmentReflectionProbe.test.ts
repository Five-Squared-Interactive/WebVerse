// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// applyEnvironment wires the room
// reflection probe ONLY when the lighting profile delivers punctual lights
// (assetLightCount > 0). A no-lights world must be left untouched:
// no probe attached, and — because the chunk is dynamically imported — the
// loader seam itself is never even invoked.
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Texture } from '../../src/engine/shaderImports';
import { applyEnvironment } from '../../src/scene/environment/applyEnvironment';
import type { NeutralEnvironmentHandle } from '../../src/scene/environment/neutralEnvironment';
import type { RoomReflectionProbeModule } from '../../src/scene/environment/reflectionProbeChunk';
import type { EntityRegistry } from '../../src/scene/entityRegistry';
import type { VemlBackground } from '../../src/veml/documentModel';

function fakeRegistry(types: string[]): EntityRegistry {
  return {
    all: () => types.map((type, i) => ({ id: `e${i}`, tag: `t${i}`, type, status: 'loaded' })),
  } as unknown as EntityRegistry;
}

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

function fakeNeutralFactory(scene: Scene): NeutralEnvironmentHandle {
  const texture = new Texture(null, scene);
  scene.environmentTexture = texture;
  return {
    texture: texture as unknown as NeutralEnvironmentHandle['texture'],
    dispose(): void {
      if (scene.environmentTexture === texture) scene.environmentTexture = null;
      texture.dispose();
    },
  };
}
const NEUTRAL = { neutralEnvironmentFactory: fakeNeutralFactory };
const COLOR_BG: VemlBackground = { kind: 'color', color: '#101010ff' };

describe('applyEnvironment — room reflection probe wiring (issue #85, item 6)', () => {
  it('a no-lights world never fetches the reflection-probe chunk (byte-identical to today)', async () => {
    const w = makeScene();
    const roomReflectionProbeLoader = vi.fn(
      async (): Promise<RoomReflectionProbeModule> => {
        throw new Error('the reflection-probe chunk must not be fetched for a no-lights world');
      },
    );
    const env = await applyEnvironment(COLOR_BG, w.scene, { ...NEUTRAL, roomReflectionProbeLoader });

    env.applyDefaultLightingAfterEntities!(fakeRegistry([]), w.scene, 0);
    // Idempotence: any microtask the (never-taken) load path might have
    // queued would have run by the time this resolves.
    await Promise.resolve();

    expect(roomReflectionProbeLoader).not.toHaveBeenCalled();
    expect(w.scene.reflectionProbes?.length ?? 0).toBe(0);

    env.dispose();
    w.dispose();
  });
});
