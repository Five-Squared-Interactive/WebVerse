// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// applyEnvironment fog + default-lighting wiring,
// unit tier under NullEngine. Asserts fog flows into info.fog for ANY background
// branch, and the default-lighting deferred method is attached for EVERY
// background branch (color/neutral/panorama/lite-procedural-sky) — a zero-light
// world under a panorama/procedural sky must still get the rig so its
// StandardMaterial primitives are not left black.
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial, Texture } from '../../src/engine/shaderImports';
import { applyEnvironment } from '../../src/scene/environment/applyEnvironment';
import type { NeutralEnvironmentHandle } from '../../src/scene/environment/neutralEnvironment';
import type { PanoramaDomeModule, PanoramaDomeHandle } from '../../src/scene/environment/photoDomeChunk';
import type { ProceduralSkyModule } from '../../src/scene/environment/skyChunk';
import type { EntityRegistry } from '../../src/scene/entityRegistry';
import type { VemlBackground, VemlLiteFog } from '../../src/veml/documentModel';

/** A registry whose all() reports the given entity types (only .type is read). */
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

const fakePanoramaLoader = async (): Promise<PanoramaDomeModule> => ({
  async createPanoramaDome(_url, scene): Promise<PanoramaDomeHandle> {
    const mesh = CreateBox('panoramaDome', { size: 1000 }, scene);
    const mat = new StandardMaterial('panoramaDomeMat', scene);
    mesh.material = mat;
    const ibl = new Texture(null, scene);
    scene.environmentTexture = ibl;
    return {
      iblApplied: true,
      setPickableFalse() {},
      dispose() {
        if (scene.environmentTexture === ibl) scene.environmentTexture = null;
        ibl.dispose();
        mat.dispose();
        mesh.dispose();
      },
    };
  },
});

const fakeSkyLoader = async (): Promise<ProceduralSkyModule> => ({
  createProceduralSky: () => ({
    setPickableFalse() {},
    setSunDirection() {},
    isReady() {
      return true;
    },
    dispose() {},
  }),
});

const FOG_ON: VemlLiteFog = { fogEnabled: true, color: '#204060ff', density: 0.02 };
const COLOR_BG: VemlBackground = { kind: 'color', color: '#101010ff' };

describe('applyEnvironment — fog observability (Story 3.3 AC1)', () => {
  it('lite-fog enabled → info.fog reflects EXP + parsed color/density', async () => {
    const w = makeScene();
    const env = await applyEnvironment(COLOR_BG, w.scene, { ...NEUTRAL, liteFog: FOG_ON });
    expect(env.info.fog.enabled).toBe(true);
    expect(env.info.fog.mode).toBe('exp');
    expect(env.info.fog.density).toBe(0.02);
    expect(env.info.fog.color.r).toBeCloseTo(0x20 / 255, 4);
    expect(env.info.fog.color.g).toBeCloseTo(0x40 / 255, 4);
    expect(env.info.fog.color.b).toBeCloseTo(0x60 / 255, 4);
    env.dispose();
    // Fog reset to baseline on dispose (churn).
    expect(w.scene.fogMode).toBe(Scene.FOGMODE_NONE);
    w.dispose();
  });

  it('no lite-fog → info.fog is none', async () => {
    const w = makeScene();
    const env = await applyEnvironment(COLOR_BG, w.scene, NEUTRAL);
    expect(env.info.fog.enabled).toBe(false);
    expect(env.info.fog.mode).toBe('none');
    env.dispose();
    w.dispose();
  });

  it('fog is orthogonal — a panorama world also gets fog', async () => {
    const w = makeScene();
    const bg: VemlBackground = {
      kind: 'panorama',
      panorama: { raw: 'sky.jpg', resolved: 'https://x/sky.jpg' },
    };
    const env = await applyEnvironment(bg, w.scene, {
      ...NEUTRAL,
      panoramaChunkLoader: () => fakePanoramaLoader(),
      liteFog: FOG_ON,
    });
    expect(env.info.fog.mode).toBe('exp');
    env.dispose();
    w.dispose();
  });
});

describe('applyEnvironment — default-lighting method attachment (AC2/AC3, EVERY background kind)', () => {
  it('color background → applyDefaultLightingAfterEntities is PRESENT', async () => {
    const w = makeScene();
    const env = await applyEnvironment(COLOR_BG, w.scene, NEUTRAL);
    expect(typeof env.applyDefaultLightingAfterEntities).toBe('function');
    env.dispose();
    w.dispose();
  });

  it('neutral (absent) background → applyDefaultLightingAfterEntities is PRESENT', async () => {
    const w = makeScene();
    const env = await applyEnvironment(undefined, w.scene, NEUTRAL);
    expect(typeof env.applyDefaultLightingAfterEntities).toBe('function');
    env.dispose();
    w.dispose();
  });

  it('panorama background → method PRESENT; zero lights → rig injected (primitives not black)', async () => {
    const w = makeScene();
    const bg: VemlBackground = {
      kind: 'panorama',
      panorama: { raw: 'sky.jpg', resolved: 'https://x/sky.jpg' },
    };
    const env = await applyEnvironment(bg, w.scene, {
      ...NEUTRAL,
      panoramaChunkLoader: () => fakePanoramaLoader(),
    });
    expect(typeof env.applyDefaultLightingAfterEntities).toBe('function');
    const before = w.scene.lights.length;
    env.applyDefaultLightingAfterEntities!(fakeRegistry([]), w.scene);
    expect(w.scene.lights.length).toBe(before + 2); // hemi + key on top of panorama IBL
    expect(env.info.defaultLightingProfileApplied).toBe(true);
    env.dispose();
    w.dispose();
  });

  it('panorama background + >=1 declared light → NO injection (world lights authoritative, AC3)', async () => {
    const w = makeScene();
    const bg: VemlBackground = {
      kind: 'panorama',
      panorama: { raw: 'sky.jpg', resolved: 'https://x/sky.jpg' },
    };
    const env = await applyEnvironment(bg, w.scene, {
      ...NEUTRAL,
      panoramaChunkLoader: () => fakePanoramaLoader(),
    });
    const before = w.scene.lights.length;
    env.applyDefaultLightingAfterEntities!(fakeRegistry(['light']), w.scene);
    expect(w.scene.lights.length).toBe(before); // nothing injected
    expect(env.info.defaultLightingProfileApplied).toBe(false);
    env.dispose();
    w.dispose();
  });

  it('lite-procedural-sky background → method PRESENT; zero lights → rig injected', async () => {
    const w = makeScene();
    const bg: VemlBackground = { kind: 'lite-procedural-sky', sky: {} };
    const env = await applyEnvironment(bg, w.scene, {
      ...NEUTRAL,
      skyChunkLoader: () => fakeSkyLoader(),
    });
    expect(typeof env.applyDefaultLightingAfterEntities).toBe('function');
    const before = w.scene.lights.length;
    env.applyDefaultLightingAfterEntities!(fakeRegistry([]), w.scene);
    expect(w.scene.lights.length).toBe(before + 2);
    expect(env.info.defaultLightingProfileApplied).toBe(true);
    env.dispose();
    w.dispose();
  });
});

describe('applyEnvironment — asset-delivered lights stand the default rig down (issue #69)', () => {
  it('zero declared light entities + >=1 asset light → NO injection (the profile lights are authoritative)', async () => {
    const w = makeScene();
    const env = await applyEnvironment(COLOR_BG, w.scene, NEUTRAL);
    const before = w.scene.lights.length;
    env.applyDefaultLightingAfterEntities!(fakeRegistry([]), w.scene, 1);
    expect(w.scene.lights.length).toBe(before); // nothing injected
    expect(env.info.defaultLightingProfileApplied).toBe(false);
    env.dispose();
    w.dispose();
  });

  it('an explicit assetLightCount of 0 changes nothing: zero lights still inject the rig (never black)', async () => {
    const w = makeScene();
    const env = await applyEnvironment(COLOR_BG, w.scene, NEUTRAL);
    const before = w.scene.lights.length;
    env.applyDefaultLightingAfterEntities!(fakeRegistry([]), w.scene, 0);
    expect(w.scene.lights.length).toBe(before + 2);
    expect(env.info.defaultLightingProfileApplied).toBe(true);
    env.dispose();
    w.dispose();
  });
});

describe('panorama IBL fallback (WebGPU float-filtering regression)', () => {
  /** A dome that could NOT install its sky IBL — the capability-gated path. */
  const noIblPanoramaLoader = async (): Promise<PanoramaDomeModule> => ({
    async createPanoramaDome(_url, scene): Promise<PanoramaDomeHandle> {
      const mesh = CreateBox('panoramaDome', { size: 1000 }, scene);
      const mat = new StandardMaterial('panoramaDomeMat', scene);
      mesh.material = mat;
      return {
        iblApplied: false, // device cannot linearly filter float textures
        setPickableFalse() {},
        dispose() {
          mat.dispose();
          mesh.dispose();
        },
      };
    },
  });

  it('installs the neutral IBL when the dome could not (PBR materials stay lit)', async () => {
    const w = makeScene();
    const bg: VemlBackground = {
      kind: 'panorama',
      panorama: { raw: 'sky.jpg', resolved: 'https://x/sky.jpg' },
    };
    const env = await applyEnvironment(bg, w.scene, {
      ...NEUTRAL,
      panoramaChunkLoader: () => noIblPanoramaLoader(),
    });
    // Without this fallback a panorama world on such a device has NO
    // environment texture at all and every PBR material renders unlit.
    expect(w.scene.environmentTexture).not.toBeNull();
    expect(env.info.kind).toBe('panorama');
    env.dispose();
    // Churn: the fallback IBL is released with the environment.
    expect(w.scene.environmentTexture).toBeNull();
    w.dispose();
  });

  it('does not double-install when the dome DID provide its own IBL', async () => {
    const w = makeScene();
    const bg: VemlBackground = {
      kind: 'panorama',
      panorama: { raw: 'sky.jpg', resolved: 'https://x/sky.jpg' },
    };
    const env = await applyEnvironment(bg, w.scene, {
      ...NEUTRAL,
      panoramaChunkLoader: () => fakePanoramaLoader(),
    });
    const texture = w.scene.environmentTexture;
    expect(texture).not.toBeNull();
    expect(texture!.name).not.toContain('neutral');
    env.dispose();
    w.dispose();
  });
});
