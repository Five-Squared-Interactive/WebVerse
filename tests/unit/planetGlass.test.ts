// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A chunk's glass: a part of its own (material `glass`, alpha MASK), so it
 * is seen through. It is a block like the ground in every other way: lit as
 * its neighbours are, walked on, and dug. It does not sway as leaves and
 * plants do.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { BLOCK_LIGHT_DEFAULTS } from '../../src/scene/planet/blockLight';
import type { SwayState } from '../../src/scene/planet/sway';

const sway: SwayState = { origin: [0, 0, 0], wind: [1, 0, 0], side: [0, 0, 1], strength: 1, phase: [0.1, 0.2, 0.3, 0.4], gust: [0.5, 0.6] };
const pluginOn = (m: StandardMaterial, name: string) => m.pluginManager?.getPlugin<{ isEnabled: boolean }>(name) ?? null;

describe("a chunk's glass", () => {
  it('is lit as the blocks beside it are', async () => {
    const { createBlockLightOn } = await import('../../src/scene/planet/blockLightChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const glass = new StandardMaterial('glass', scene);
    const ground = new StandardMaterial('ground', scene);
    const light = createBlockLightOn(scene, {});
    light.update({ ...BLOCK_LIGHT_DEFAULTS, day: 1 });
    expect(pluginOn(ground, 'BlockLight')?.isEnabled).toBe(true);
    expect(pluginOn(glass, 'BlockLight')?.isEnabled).toBe(true);
    engine.dispose();
  });

  it('does not sway, where the leaves beside it do', async () => {
    const { createSwayOn } = await import('../../src/scene/planet/swayChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const glass = new StandardMaterial('glass', scene);
    const leaves = new StandardMaterial('leaves', scene);
    const swaying = createSwayOn(scene, {});
    swaying.update(sway);
    expect(pluginOn(leaves, 'Sway')?.isEnabled).toBe(true);
    expect(pluginOn(glass, 'Sway')).toBeNull();
    engine.dispose();
  });

  it('is walked on, as the ground and leaves are', async () => {
    const { WALK_PARTS } = await import('../../src/scene/planet/areaChunks');
    expect([...WALK_PARTS].sort()).toEqual(['glass', 'ground', 'leaves']);
  });

  it('can be dug, as the ground, leaves and plants can', async () => {
    const { CUT_NAMES } = await import('../../src/scene/planet/editChunk');
    expect([...CUT_NAMES].sort()).toEqual(['glass', 'ground', 'leaves', 'plants']);
  });
});
