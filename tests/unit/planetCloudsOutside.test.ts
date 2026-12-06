// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet's cloud sheet seen from outside its hold: only its near side, the
 * side facing the eye, and pulled in front of the planet's own ground in depth.
 * From far off the sheet lies closer to the ground than the depth can tell
 * apart, and both sides of it would show through each other and the ground.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { atmosphereOf } from '../../src/scene/planet/atmosphere';
import { cloudLayerOf } from '../../src/scene/planet/clouds';

describe('a cloud sheet seen from outside', () => {
  it('draws only its near side, in front of the ground, and both sides again as it was from within', async () => {
    const { createClouds } = await import('../../src/scene/planet/cloudChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const handle = createClouds(scene, cloudLayerOf(atmosphereOf(25000), { cover: 0.5 }), { octaves: 3 });
    const material = scene.getMeshByName('clouds')!.material!;
    // From within: a sheet seen from both sides, at its own depth.
    expect(material.backFaceCulling).toBe(false);
    expect(material.zOffsetUnits).toBe(0);
    handle.setOutside!(true);
    expect(material.backFaceCulling).toBe(true);
    expect(material.zOffsetUnits).toBeLessThan(0);
    handle.setOutside!(false);
    expect(material.backFaceCulling).toBe(false);
    expect(material.zOffsetUnits).toBe(0);
    handle.dispose();
    engine.dispose();
  });
});
