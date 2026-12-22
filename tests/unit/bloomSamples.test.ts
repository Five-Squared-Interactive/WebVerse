// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The bloom's anti-aliasing. The bloom draws the scene into its own picture, which the canvas's anti-aliasing does
 * not reach, so the pipeline keeps samples of its own: as many as asked, never more than the device has. A planet's
 * view asks for none, since its temporal anti-aliasing smooths the edges over frames.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';

// The chunk is loaded as the app loads it, by dynamic import: a static import would pull it into the bundle.
const chunk = () => import('../../src/scene/planet/sunEffectsChunk');

describe("the bloom's samples", () => {
  it('are as many as asked, never more than the device has, and one when not asked', async () => {
    const { bloomSamples } = await chunk();
    expect(bloomSamples(4, 8)).toBe(4);
    expect(bloomSamples(4, 2)).toBe(2);
    expect(bloomSamples(4, undefined)).toBe(1);
    expect(bloomSamples(undefined, 8)).toBe(1);
    expect(bloomSamples(Number.NaN, 8)).toBe(1);
  });

  it("are set on the pipeline the effects make, for a world's view and not for a planet's", async () => {
    const { createSunEffects } = await chunk();
    const made = (samples?: number) => {
      const engine = new NullEngine();
      engine.getCaps().maxMSAASamples = 4;
      const scene = new Scene(engine);
      const camera = new FreeCamera('eye', Vector3.Zero(), scene);
      const effects = createSunEffects(scene, camera, { bloom: true, hdr: true, ...(samples === undefined ? {} : { samples }) });
      const pipeline = scene.postProcessRenderPipelineManager.supportedPipelines[0] as unknown as { samples: number };
      const got = pipeline.samples;
      effects.dispose();
      return got;
    };
    expect(made(4)).toBe(4);
    expect(made()).toBe(1);
  });
});
