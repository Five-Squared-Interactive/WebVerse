// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * How many inputs the planet's material plugins add to a lit material's
 * fragments. WebGPU draws a material only while its fragments take sixteen
 * inputs or fewer, the face's side among them. Babylon's own lighting,
 * texture coordinates, colours and the sun's cascaded shadows already take
 * fourteen on a planet's ground, so the plugins together may add two: one
 * more, and the ground is not drawn at all. That is what the scene's fog did
 * under the water, adding its distance.
 */
import { describe, expect, it } from 'vitest';

/** The most inputs the planet's plugins together may add to a lit material's fragments. */
const PLUGIN_INPUTS = 2;

/** The names of the inputs the code hands from the vertices to the fragments. */
const varyings = (code: string): Set<string> => new Set([...code.matchAll(/varying\s+(?:\w+\s+)?(\w+)\s*[:;]/g)].map((m) => m[1]!));

describe('the planet’s material plugins', () => {
  it('add no more inputs to a lit material’s fragments than WebGPU leaves room for', async () => {
    // The chunks load as the shell loads them, by dynamic import, so this test pulls none into the main bundle.
    const { selectAirVeilCode } = await import('../../src/scene/planet/atmosphereChunk');
    const { selectBlockLightCode } = await import('../../src/scene/planet/blockLightChunk');
    const { selectCloudShadowCode } = await import('../../src/scene/planet/cloudChunk');
    const { selectSwayCode } = await import('../../src/scene/planet/swayChunk');
    const { selectGroundCausticCode, selectUnderwaterFogCode, selectWaterReflectCode } = await import('../../src/scene/planet/waterReflectChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const all = [
        Object.values(selectAirVeilCode(kind)),
        Object.values(selectBlockLightCode(kind)),
        Object.values(selectCloudShadowCode(kind)),
        Object.values(selectSwayCode(kind)),
        Object.values(selectWaterReflectCode(kind)),
        Object.values(selectGroundCausticCode(kind)),
        Object.values(selectUnderwaterFogCode(kind)),
      ]
        .flat()
        .join('\n');
      const names = varyings(all);
      expect([...names].sort(), kind).toEqual(['vAirVeilWet', 'vBlockLight']);
      expect(names.size, kind).toBeLessThanOrEqual(PLUGIN_INPUTS);
    }
  });
});
