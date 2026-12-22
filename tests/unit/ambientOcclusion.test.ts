// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Ambient occlusion: drawn on the high and ultra tiers only, at half the view's size, its code fetched only when a
 * world wants it.
 *
 *  1  The tiers: high and ultra draw it; medium and low never do.
 *  2  The switch fetches the chunk the first time it is turned on, and makes the pass once it arrives.
 *  3  Turned off before the chunk arrives, it makes nothing; turned off after, it gives the pass back; disposed,
 *     it makes nothing again.
 *  4  The occlusion is drawn at half the view's width and height (measured on a drawn frame, as the texture it
 *     lands in), the blur steps by that texture's texels, and the picture is read at full size with its own
 *     anti-aliasing.
 *  5  With another whole-view pass on the camera (bloom), the scene is drawn with samples once: these passes go
 *     after it, whichever came first, and the picture takes none of its own until it is the first pass again.
 */
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { QUALITY_TIERS, qualityProfile } from '../../src/settings/quality';
import { createAmbientOcclusionSwitch, type AmbientOcclusionModule } from '../../src/scene/view/ambientOcclusion';

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function fakeChunk(): { load: () => Promise<AmbientOcclusionModule>; loads: () => number; made: () => number; disposed: () => number } {
  let loads = 0;
  let made = 0;
  let disposed = 0;
  return {
    load: async () => {
      loads++;
      return { createAmbientOcclusion: () => (made++, { dispose: () => void disposed++ }) };
    },
    loads: () => loads,
    made: () => made,
    disposed: () => disposed,
  };
}

function view(): { scene: Scene; camera: FreeCamera } {
  const scene = new Scene(new NullEngine());
  return { scene, camera: new FreeCamera('eye', Vector3.Zero(), scene) };
}

describe('1 — which tiers draw ambient occlusion', () => {
  it('high and ultra do; medium and low never do', () => {
    const drawn = Object.fromEntries(QUALITY_TIERS.map((t) => [t, qualityProfile(t).effects.ambientOcclusion]));
    expect(drawn).toEqual({ low: false, medium: false, high: true, ultra: true });
  });
});

describe('2 and 3 — the switch', () => {
  it('fetches the chunk on first use and makes the pass once it arrives', async () => {
    const chunk = fakeChunk();
    const ao = createAmbientOcclusionSwitch({ ...view(), load: chunk.load, warn: vi.fn() });
    expect(chunk.loads()).toBe(0);
    ao.set(true);
    expect(chunk.loads()).toBe(1);
    await settle();
    expect(chunk.made()).toBe(1);
    expect(ao.isOn()).toBe(true);
    ao.set(true);
    await settle();
    expect(chunk.made()).toBe(1);
  });

  it('off before the chunk arrives makes nothing; off after gives the pass back; disposed makes nothing again', async () => {
    const early = fakeChunk();
    const a = createAmbientOcclusionSwitch({ ...view(), load: early.load, warn: vi.fn() });
    a.set(true);
    a.set(false);
    await settle();
    expect(early.made()).toBe(0);

    const late = fakeChunk();
    const b = createAmbientOcclusionSwitch({ ...view(), load: late.load, warn: vi.fn() });
    b.set(true);
    await settle();
    b.set(false);
    expect(late.disposed()).toBe(1);
    expect(b.isOn()).toBe(false);
    b.dispose();
    b.set(true);
    await settle();
    expect(late.made()).toBe(1);
  });

  it('never set on, it never fetches the chunk', async () => {
    const chunk = fakeChunk();
    const ao = createAmbientOcclusionSwitch({ ...view(), load: chunk.load, warn: vi.fn() });
    ao.set(false);
    await settle();
    expect(chunk.loads()).toBe(0);
  });
});

describe('4 — the pass', () => {
  it('draws the occlusion at half the view, steps the blur by its texels, reads the picture whole, and gives everything back', async () => {
    const { AMBIENT_OCCLUSION, createAmbientOcclusion } = await import('../../src/scene/view/ambientOcclusionChunk');
    expect(AMBIENT_OCCLUSION.ratio).toBe(0.5);
    const engine = new NullEngine({ renderWidth: 640, renderHeight: 360, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1 });
    engine.getCaps().maxMSAASamples = 8;
    const scene = new Scene(engine);
    const camera = new FreeCamera('eye', Vector3.Zero(), scene);
    scene.activeCamera = camera;
    const before = camera._postProcesses.filter(Boolean).length;
    const texels: number[][] = [];
    const ao = createAmbientOcclusion(scene, camera);
    const passes = camera._postProcesses.filter(Boolean) as unknown as Array<{
      name: string;
      samples: number;
      width: number;
      height: number;
      onApplyObservable: { add(fn: (effect: { setFloat2(name: string, x: number, y: number): unknown }) => void, mask?: number, first?: boolean): unknown };
    }>;
    expect(passes.map((p) => p.name)).toEqual(['viewAmbientOcclusionPicture', 'viewAmbientOcclusion', 'viewAmbientOcclusionCombine']);
    // Ahead of the pass's own setup, listen for the step the blur is given.
    passes[2]!.onApplyObservable.add(
      (effect) => {
        const set = effect.setFloat2.bind(effect);
        effect.setFloat2 = (name, x, y) => {
          if (name === 'aoTexel') texels.push([x, y]);
          return set(name, x, y);
        };
      },
      undefined,
      true,
    );
    await scene.whenReadyAsync();
    scene.render();
    scene.render();
    const [picture, occlusion, combine] = passes;
    // Each pass draws into the next pass's texture: the scene into the picture's, whole; the occlusion into the
    // combining pass's, at half the view's width and height.
    expect(picture!.width).toBe(engine.getRenderWidth());
    expect(picture!.height).toBe(engine.getRenderHeight());
    expect(combine!.width).toBe(engine.getRenderWidth() / 2);
    expect(combine!.height).toBe(engine.getRenderHeight() / 2);
    expect(occlusion!.width).toBeLessThanOrEqual(engine.getRenderWidth() / 2);
    expect(picture!.samples).toBe(4);
    expect(texels.length).toBeGreaterThan(0);
    expect(texels.at(-1)).toEqual([1 / combine!.width, 1 / combine!.height]);
    expect(scene.customRenderTargets.length).toBe(1);
    ao.dispose();
    expect(camera._postProcesses.filter(Boolean).length).toBe(before);
    expect(scene.customRenderTargets.length).toBe(0);
  });
});

describe('5 — one anti-aliased drawing of the scene', () => {
  it('goes after another whole-view pass, whichever came first, and takes samples only when it is first', async () => {
    const { createAmbientOcclusion } = await import('../../src/scene/view/ambientOcclusionChunk');
    const { PostProcess } = await import('@babylonjs/core/PostProcesses/postProcess');
    const engine = new NullEngine();
    engine.getCaps().maxMSAASamples = 8;
    const scene = new Scene(engine);
    const camera = new FreeCamera('eye', Vector3.Zero(), scene);
    scene.activeCamera = camera;
    const names = (): string[] => camera._postProcesses.filter(Boolean).map((p) => p!.name);
    const picture = (): { samples: number } => camera._postProcesses.find((p) => p?.name === 'viewAmbientOcclusionPicture') as unknown as { samples: number };

    // Bloom first, then the occlusion: it goes after, and the scene's samples are bloom's.
    const bloom = new PostProcess('bloomStandIn', 'pass', { camera, engine, size: 1 });
    bloom.samples = 4;
    const ao = createAmbientOcclusion(scene, camera);
    expect(names()).toEqual(['bloomStandIn', 'viewAmbientOcclusionPicture', 'viewAmbientOcclusion', 'viewAmbientOcclusionCombine']);
    expect(picture().samples).toBe(1);

    // Bloom gone: the picture is first and takes its own samples.
    bloom.dispose(camera);
    scene.render();
    expect(names()[0]).toBe('viewAmbientOcclusionPicture');
    expect(picture().samples).toBe(4);

    // Bloom again, after the occlusion: by the next frame the occlusion is after it again, without samples.
    const later = new PostProcess('bloomAgain', 'pass', { camera, engine, size: 1 });
    later.samples = 4;
    scene.render();
    expect(names()).toEqual(['bloomAgain', 'viewAmbientOcclusionPicture', 'viewAmbientOcclusion', 'viewAmbientOcclusionCombine']);
    expect(picture().samples).toBe(1);
    ao.dispose();
    later.dispose(camera);
  });
});
