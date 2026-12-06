// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// applyEnvironment dispatcher, unit tier under NullEngine.
// Asserts: color → scene.clearColor matches the parsed color (alpha forced to
// 1) + environmentTexture present (neutral IBL); malformed color → opaque gray,
// never throws; panorama (fake chunk) → the chunk ran, env texture present,
// clean dispose; neutral fallback (undefined + lite-procedural-sky) → neutral
// clear + IBL and NO chunk load.
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial, Texture } from '../../src/engine/shaderImports';
import { applyEnvironment } from '../../src/scene/environment/applyEnvironment';
import type { PanoramaDomeModule, PanoramaDomeHandle } from '../../src/scene/environment/photoDomeChunk';
import type { NeutralEnvironmentHandle } from '../../src/scene/environment/neutralEnvironment';
import type { VemlBackground } from '../../src/veml/documentModel';

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

/**
 * Fake neutral-env factory: Babylon `NullEngine` cannot create the real
 * `RawCubeTexture` (its WebGL texture-type lookup throws headless), so the unit
 * tier injects a plain `Texture(null)` stand-in that still sets
 * scene.environmentTexture — the wiring/disposal contract is what this tier
 * proves; the e2e drives the REAL neutral cube in a browser.
 */
function fakeNeutralFactory(scene: Scene): NeutralEnvironmentHandle {
  const texture = new Texture(null, scene);
  texture.name = 'neutralEnvFake';
  scene.environmentTexture = texture;
  return {
    // NullEngine cannot build the real RawCubeTexture; a Texture stand-in
    // satisfies the wiring/disposal contract (cast for the handle's type).
    texture: texture as unknown as NeutralEnvironmentHandle['texture'],
    dispose(): void {
      if (scene.environmentTexture === texture) scene.environmentTexture = null;
      texture.dispose();
    },
  };
}
const NEUTRAL = { neutralEnvironmentFactory: fakeNeutralFactory };

/**
 * A fake panorama chunk: emulates the real chunk WITHOUT PhotoDome/texture
 * decode (which cannot run headless). It creates a stand-in dome mesh +
 * material + an env texture on the scene, mirroring the real chunk's resource
 * footprint and disposal contract so the churn/disposal path is exercised
 * deterministically. Records invocation for the both-directions assertion.
 */
function fakePanoramaChunk(): {
  loader: () => Promise<PanoramaDomeModule>;
  calls: () => number;
  pickableCalls: () => number;
} {
  let calls = 0;
  let pickableCalls = 0;
  const loader = async (): Promise<PanoramaDomeModule> => ({
    async createPanoramaDome(_url, scene): Promise<PanoramaDomeHandle> {
      calls++;
      const mesh = CreateBox('panoramaDome', { size: 1000 }, scene);
      const mat = new StandardMaterial('panoramaDomeMat', scene);
      mesh.material = mat;
      const ibl = new Texture(null, scene);
      ibl.name = 'panoramaIbl';
      scene.environmentTexture = ibl;
      return {
        iblApplied: true,
        setPickableFalse() {
          pickableCalls++;
          mesh.isPickable = false;
        },
        dispose() {
          if (scene.environmentTexture === ibl) scene.environmentTexture = null;
          ibl.dispose();
          mat.dispose();
          mesh.dispose();
        },
      };
    },
  });
  return { loader, calls: () => calls, pickableCalls: () => pickableCalls };
}

describe('applyEnvironment — color background (AC1)', () => {
  it('sets clearColor to the parsed color with alpha forced to 1, and provides a neutral IBL', async () => {
    const w = makeScene();
    const bg: VemlBackground = { kind: 'color', color: 'color(1 0 0 1)' };
    const before = w.scene.textures.length;

    const env = await applyEnvironment(bg, w.scene, NEUTRAL);

    expect(w.scene.clearColor.r).toBe(1);
    expect(w.scene.clearColor.g).toBe(0);
    expect(w.scene.clearColor.b).toBe(0);
    expect(w.scene.clearColor.a).toBe(1); // opaque sky (never the parser's 0.5)
    expect(w.scene.environmentTexture).not.toBeNull(); // neutral IBL present
    expect(w.scene.textures.length).toBeGreaterThan(before);
    expect(env.info).toMatchObject({ kind: 'color', panorama: false, hasEnvironmentTexture: true });

    env.dispose();
    expect(w.scene.environmentTexture).toBeNull();
    w.dispose();
  });

  it('preserves an HDR (>1) clear color component', async () => {
    const w = makeScene();
    const env = await applyEnvironment({ kind: 'color', color: 'color(2 0 0 1)' }, w.scene, NEUTRAL);
    expect(w.scene.clearColor.r).toBe(2); // HDR preserved in the Color4
    env.dispose();
    w.dispose();
  });

  it('a MALFORMED color never throws and yields an OPAQUE gray clear color', async () => {
    const w = makeScene();
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const env = await applyEnvironment({ kind: 'color', color: 'notacolor' }, w.scene, NEUTRAL);
    expect(w.scene.clearColor.r).toBeCloseTo(0.5, 6);
    expect(w.scene.clearColor.a).toBe(1); // 0.5 alpha fallback opaquified for the sky
    env.dispose();
    spy.mockRestore();
    w.dispose();
  });
});

describe('applyEnvironment — panorama background (AC2)', () => {
  it('loads the code-split chunk, sets the IBL, marks the dome non-pickable, disposes cleanly', async () => {
    const w = makeScene();
    const chunk = fakePanoramaChunk();
    const bg: VemlBackground = {
      kind: 'panorama',
      panorama: { raw: 'sky.jpg', resolved: 'https://worlds.example.com/demo/sky.jpg' },
    };
    const meshesBefore = w.scene.meshes.length;

    const env = await applyEnvironment(bg, w.scene, { panoramaChunkLoader: chunk.loader, ...NEUTRAL });

    expect(chunk.calls()).toBe(1); // the panorama chunk DID load
    expect(chunk.pickableCalls()).toBe(1); // dome meshes set non-pickable
    expect(w.scene.environmentTexture).not.toBeNull(); // skybox-derived IBL
    expect(w.scene.meshes.length).toBeGreaterThan(meshesBefore); // dome mesh present
    expect(env.info).toMatchObject({ kind: 'panorama', panorama: true, hasEnvironmentTexture: true });

    env.dispose();
    expect(w.scene.environmentTexture).toBeNull();
    expect(w.scene.meshes.length).toBe(meshesBefore); // dome mesh released
    w.dispose();
  });
});

describe('applyEnvironment — neutral fallback (absent background); procedural sky is Story 3.2', () => {
  it('lite-procedural-sky → the SKY path (Story 3.2), NOT the panorama chunk', async () => {
    // lite-procedural-sky loads the code-split sky chunk rather than the
    // neutral fallback. This case only asserts the
    // panorama chunk is NOT taken; the full sky path is covered by
    // tests/unit/applyEnvironmentSky.test.ts.
    const w = makeScene();
    const chunk = fakePanoramaChunk();
    const bg: VemlBackground = { kind: 'lite-procedural-sky', sky: {} };

    const env = await applyEnvironment(bg, w.scene, {
      panoramaChunkLoader: chunk.loader,
      skyChunkLoader: async () => ({
        createProceduralSky: () => ({
          setPickableFalse() {},
          setSunDirection() {},
          isReady() {
            return true;
          },
          dispose() {},
        }),
      }),
      ...NEUTRAL,
    });

    expect(chunk.calls()).toBe(0); // NOT the panorama path
    expect(env.info.kind).toBe('lite-procedural-sky');
    expect(w.scene.environmentTexture).not.toBeNull();
    env.dispose();
    w.dispose();
  });

  it('undefined background → neutral clear + IBL, never throws', async () => {
    const w = makeScene();
    const chunk = fakePanoramaChunk();
    const env = await applyEnvironment(undefined, w.scene, { panoramaChunkLoader: chunk.loader, ...NEUTRAL });
    expect(chunk.calls()).toBe(0);
    expect(env.info.kind).toBe('neutral');
    expect(w.scene.environmentTexture).not.toBeNull();
    env.dispose();
    w.dispose();
  });
});

describe('applyEnvironment — Story 9.1 runtime sky swap (Environment.SetSkyTexture/SetSolidColorSky)', () => {
  const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

  it('setBackground swaps color→panorama live, disposing the previous layer and mutating info IN PLACE', async () => {
    const w = makeScene();
    const chunk = fakePanoramaChunk();
    const env = await applyEnvironment({ kind: 'color', color: 'color(1 0 0 1)' }, w.scene, {
      panoramaChunkLoader: chunk.loader,
      ...NEUTRAL,
    });
    const infoRef = env.info; // the stable reference worldState.background holds
    expect(env.info.kind).toBe('color');
    expect(chunk.calls()).toBe(0);

    await env.setBackground!({
      kind: 'panorama',
      panorama: { raw: 'sky.jpg', resolved: 'https://host/sky.jpg' },
    });

    expect(chunk.calls()).toBe(1); // the panorama path ran (reused, not forked)
    expect(env.info).toBe(infoRef); // SAME object — mutated in place
    expect(env.info.kind).toBe('panorama');
    expect(env.info.panorama).toBe(true);
    env.dispose();
    w.dispose();
  });

  it('setSolidColorSky sets the clear color live and preserves fog across the swap', async () => {
    const w = makeScene();
    const env = await applyEnvironment({ kind: 'color', color: 'color(1 0 0 1)' }, w.scene, {
      ...NEUTRAL,
      liteFog: { fogEnabled: true, color: 'color(0.2 0.2 0.2 1)', density: 0.05 },
    });
    expect(env.info.fog.enabled).toBe(true);

    env.setSolidColorSky!({ r: 0, g: 0, b: 1, a: 1 });
    await flush();

    expect(w.scene.clearColor.b).toBe(1);
    expect(w.scene.clearColor.r).toBe(0);
    expect(env.info.kind).toBe('color');
    expect(env.info.fog.enabled).toBe(true); // fog PRESERVED across the sky swap
    env.dispose();
    w.dispose();
  });

  it('setSkyTexture drives the panorama path; a subsequent solid-color swap disposes the dome cleanly', async () => {
    const w = makeScene();
    const chunk = fakePanoramaChunk();
    const env = await applyEnvironment({ kind: 'color', color: 'color(1 0 0 1)' }, w.scene, {
      panoramaChunkLoader: chunk.loader,
      ...NEUTRAL,
    });
    env.setSkyTexture!('https://host/pano.jpg');
    await flush();
    expect(chunk.calls()).toBe(1);
    expect(env.info.panorama).toBe(true);
    const domeMeshes = w.scene.meshes.filter((m) => m.name === 'panoramaDome').length;
    expect(domeMeshes).toBe(1);

    // Swap back to a solid color → the dome layer is disposed (no leak).
    env.setSolidColorSky!({ r: 0.2, g: 0.2, b: 0.2, a: 1 });
    await flush();
    expect(w.scene.meshes.filter((m) => m.name === 'panoramaDome').length).toBe(0);
    expect(env.info.kind).toBe('color');
    env.dispose();
    w.dispose();
  });

  it('setBackground AFTER dispose() is inert — no dome built on the torn-down scene', async () => {
    const w = makeScene();
    const chunk = fakePanoramaChunk();
    const env = await applyEnvironment({ kind: 'color', color: 'color(1 0 0 1)' }, w.scene, {
      panoramaChunkLoader: chunk.loader,
      ...NEUTRAL,
    });
    env.dispose(); // world navigates away
    await env.setBackground!({ kind: 'panorama', panorama: { raw: 'p', resolved: 'p' } });
    expect(chunk.calls()).toBe(0); // guarded BEFORE the panorama chunk loads
    expect(w.scene.meshes.filter((m) => m.name === 'panoramaDome').length).toBe(0);
    w.dispose();
  });

  it('a fire-and-forget panorama swap in flight at dispose() must NOT leak a dome into the dead scene', async () => {
    const w = makeScene();
    // A gated chunk: block inside createPanoramaDome until we release, so the
    // swap is still in flight when dispose() runs (the real-browser navigation
    // race: an async panorama fetch resolving after teardown).
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let calls = 0;
    const gatedLoader = async (): Promise<PanoramaDomeModule> => ({
      async createPanoramaDome(_url, scene): Promise<PanoramaDomeHandle> {
        await gate;
        calls++;
        const mesh = CreateBox('panoramaDome', { size: 1000 }, scene);
        const mat = new StandardMaterial('panoramaDomeMat', scene);
        mesh.material = mat;
        return {
          iblApplied: true,
          setPickableFalse(): void {
            mesh.isPickable = false;
          },
          dispose(): void {
            mat.dispose();
            mesh.dispose();
          },
        };
      },
    });
    const env = await applyEnvironment({ kind: 'color', color: 'color(1 0 0 1)' }, w.scene, {
      panoramaChunkLoader: gatedLoader,
      ...NEUTRAL,
    });
    const inflight = env.setBackground!({ kind: 'panorama', panorama: { raw: 'p', resolved: 'p' } });
    env.dispose(); // teardown while the swap is blocked mid-load
    release();
    await inflight;
    await flush();
    // The dome was built (createPanoramaDome cannot abort mid-flight) but the
    // disposed-guard tore it back down instead of adopting it — nothing remains.
    expect(w.scene.meshes.filter((m) => m.name === 'panoramaDome').length).toBe(0);
    void calls;
    w.dispose();
  });
});
