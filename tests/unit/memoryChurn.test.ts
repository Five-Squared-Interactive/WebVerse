// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Memory-churn harness, UNIT tier. The deterministic
// discriminator: build the REPRESENTATIVE world (the checked-in
// tests/fixtures/memory-churn.veml — primitives + glb + audio + UI-with-
// textures + lights) into ONE NullEngine scene, then dispose and assert EVERY
// resource count returns to the pre-build baseline. Counts are exact (=== not a
// tolerance), so a skipped dispose is an unambiguous RED — this is the tier the
// deliberate-leak proof exercises (headless heap is noisy; counts are not).
//
// This CONSOLIDATES the scattered per-slice baseline asserts (entity-model
// scene-baseline, buildWorldUi texture-baseline, buildWorldLightAudio
// sound-dispose) into one standing whole-world guard across EVERY dispose path.
// The per-slice tests stay as focused coverage.
//
// jsdom -> DOMParser (parseVeml); NullEngine -> scene. The glb + audio paths are
// injected (fake gltfChunkLoader + fake soundFactory) so the tier runs fast and
// AudioContext/loader-free; the e2e tier drives the REAL chunks in a browser.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial, Texture } from '../../src/engine/shaderImports';
import { parseVeml } from '../../src/veml/parser';
import { createEntityRegistry, type EntityRegistry } from '../../src/scene/entityRegistry';
import { buildWorld } from '../../src/scene/buildWorld';
import { createCapabilityRegistry } from '../../src/capabilities/capabilityRegistry';
import { createAudioGestureGate } from '../../src/scene/audioGesture';
import type { GltfChunkModule } from '../../src/engine/gltfChunk';
import type { SoundFactory, SpatialSound } from '../../src/scene/audioEntity';

// A world-doc URL so the fixture's relative asset URLs (assets/box.glb,
// blip.wav, ui-label.png) fully-qualify — the fake fetch/loader ignore the URL.
const BASE = 'https://worlds.example.com/demo/index.veml';

// The SAME representative fixture the e2e churns — read from disk, not inlined,
// so the unit tier proves the checked-in world (not a divergent copy).
const CHURN_WORLD_XML = readFileSync(
  join(process.cwd(), 'tests', 'fixtures', 'memory-churn.veml'),
  'utf8',
);

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

function parseChurnWorld() {
  const r = parseVeml(CHURN_WORLD_XML, BASE);
  if (!r.ok) throw new Error('churn fixture parse failed: ' + JSON.stringify(r.report.errors));
  return r.document;
}

/**
 * A chunk loader that fabricates a 1-mesh AssetContainer. It emulates the REAL
 * glTF loader faithfully: the loaded mesh/material/TEXTURE are HELD in the
 * container, DETACHED from the scene (real `LoadAssetContainerAsync` pulls its
 * assets out of the scene until `addAllToScene()`). buildWorld calls
 * `addAllToScene()` exactly once — so a naive CreateBox-into-scene would
 * double-add and leave a ghost after dispose. Removing them here makes the
 * container behave like the real one and keeps the churn baseline honest.
 *
 * The container carries a texture (the box glb embeds one) so buildWorld's
 * `textures: [...container.textures]` registration — and therefore the
 * registry's glb-texture dispose path — is EXERCISED directly by the unit tier,
 * not only implied via the UI DynamicTexture path.
 */
function fakeChunk(): { loader: () => Promise<GltfChunkModule> } {
  const loader = async (): Promise<GltfChunkModule> => ({
    async loadGlbContainer(_bytes, s) {
      const container = new AssetContainer(s);
      const mesh = CreateBox('glbmesh', { size: 1 }, s);
      const mat = new StandardMaterial('glbmat', s);
      const tex = new Texture(null, s); // the embedded glb texture (no URL; NullEngine never fetches)
      tex.name = 'glbtex';
      mat.diffuseTexture = tex;
      mesh.material = mat;
      // Detach from the scene into the container (mirror the real loader).
      s.removeMesh(mesh);
      s.removeMaterial(mat);
      s.removeTexture(tex);
      container.meshes.push(mesh);
      container.materials.push(mat);
      container.textures.push(tex);
      container.rootNodes.push(mesh);
      return container;
    },
  });
  return { loader };
}

/** A fetch returning fixed bytes with a Content-Length (glb byte stream). */
function okFetch(bytes = new Uint8Array([1, 2, 3, 4])): typeof fetch {
  return (async () =>
    ({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: {
        get: (k: string) => (k.toLowerCase() === 'content-length' ? String(bytes.length) : null),
      },
      body: null,
      async arrayBuffer() {
        return bytes.buffer;
      },
    }) as unknown as Response) as unknown as typeof fetch;
}

/** A fake spatial-sound factory that counts dispose() calls. */
function fakeFactory(): { factory: SoundFactory; disposed: () => number } {
  let disposedCount = 0;
  const factory: SoundFactory = (_n, _u, _s, o) => {
    let playing = false;
    const sound: SpatialSound = {
      loop: o.loop,
      spatialSound: o.spatialSound,
      get isPlaying() {
        return playing;
      },
      setPosition() {},
      setVolume() {},
      setPlaybackRate() {},
      stop() {},
      play() {
        playing = true;
      },
      dispose() {
        disposedCount++;
      },
    };
    return sound;
  };
  return { factory, disposed: () => disposedCount };
}

interface Baseline {
  meshes: number;
  materials: number;
  textures: number;
  lights: number;
  transformNodes: number;
}

function snapshot(scene: Scene): Baseline {
  return {
    meshes: scene.meshes.length,
    materials: scene.materials.length,
    textures: scene.textures.length,
    lights: scene.lights.length,
    transformNodes: scene.transformNodes.length,
  };
}

async function buildChurnWorld(
  scene: Scene,
  registry: EntityRegistry,
  factory: SoundFactory,
): Promise<void> {
  await buildWorld(parseChurnWorld(), scene, registry, {
    gltfChunkLoader: fakeChunk().loader,
    fetchImpl: okFetch(),
    audioGate: createAudioGestureGate(),
    soundFactory: factory,
    capabilityRegistry: createCapabilityRegistry(),
  });
}

describe('memory-churn harness — unit tier (Story 2.8 AC1, NFR4)', () => {
  it('a representative world built + disposed returns registry + scene resource counts to baseline', async () => {
    const w = makeScene();

    // Warmup: one build + dispose to prime any ONE-TIME scene singletons
    // (Babylon lazily creates a shared `Scene.defaultMaterial` on first build,
    // reused forever after — a scene-level resource, NOT per-world content, and
    // in the e2e it dies with the fresh-per-load scene so it never accumulates).
    // Mirrors the e2e's cycle-1 warmup. A REAL per-world leak still accumulates ON
    // TOP of this baseline every cycle, so warmup does NOT hide leaks.
    {
      const warm = createEntityRegistry();
      await buildChurnWorld(w.scene, warm, fakeFactory().factory);
      warm.disposeAll();
    }

    const registry = createEntityRegistry();
    const { factory, disposed } = fakeFactory();

    // Baseline AFTER warmup: the steady-state empty scene.
    const baseline = snapshot(w.scene);
    expect(registry.count).toBe(0);

    await buildChurnWorld(w.scene, registry, factory);

    // The world actually loaded resources across EVERY dispose path — assert
    // GROWTH before asserting return-to-baseline (anti-tautology: a world that
    // quietly loaded nothing would make the baseline assertion vacuous).
    const built = snapshot(w.scene);
    expect(registry.count).toBeGreaterThan(0);
    expect(built.meshes).toBeGreaterThan(baseline.meshes); // primitives + glb + UI planes
    expect(built.materials).toBeGreaterThan(baseline.materials); // StandardMaterials + UI plane mats
    expect(built.textures).toBeGreaterThan(baseline.textures); // text DynamicTexture + image Texture + button
    expect(built.lights).toBeGreaterThan(baseline.lights); // directional + point

    // Refresh world matrices (NullEngine has no render loop)
    // before the geometric walkability assert. The floor entity's mesh must be
    // registry-walkable and its world bounds must span the origin column.
    const walkables = registry.walkableMeshes();
    expect(walkables.length).toBeGreaterThan(0);
    for (const m of walkables) m.computeWorldMatrix(true);
    const floorMesh = registry.findByTag('floor')!.ownedMeshes()[0]!;
    const bb = floorMesh.getBoundingInfo().boundingBox;
    expect(bb.minimumWorld.x).toBeLessThanOrEqual(0);
    expect(bb.maximumWorld.x).toBeGreaterThanOrEqual(0);
    expect(bb.minimumWorld.z).toBeLessThanOrEqual(0);
    expect(bb.maximumWorld.z).toBeGreaterThanOrEqual(0);

    // Dispose the whole world deterministically.
    registry.disposeAll();

    // Every count returns EXACTLY to baseline — the no-leak guarantee, generalized
    // across meshes/materials/textures/lights/transformNodes.
    expect(registry.count).toBe(0);
    const after = snapshot(w.scene);
    expect(after.meshes).toBe(baseline.meshes);
    expect(after.materials).toBe(baseline.materials);
    expect(after.textures).toBe(baseline.textures);
    expect(after.lights).toBe(baseline.lights);
    expect(after.transformNodes).toBe(baseline.transformNodes);
    // The audio Sound was released with its entity (via disposers, not a mesh).
    expect(disposed()).toBe(1);

    w.dispose();
  });

  it('plateaus under repetition — N build/dispose cycles show no monotonic growth', async () => {
    const w = makeScene();

    // Warmup (prime one-time scene singletons — see the baseline test above).
    {
      const warm = createEntityRegistry();
      await buildChurnWorld(w.scene, warm, fakeFactory().factory);
      warm.disposeAll();
    }
    const baseline = snapshot(w.scene);

    // The deterministic unit-tier analogue of the e2e heap plateau: repeated
    // build -> disposeAll must land on IDENTICAL counts every cycle. A leak
    // (an undisposed texture/material/light) would accumulate here.
    const CYCLES = 3;
    for (let i = 0; i < CYCLES; i++) {
      const registry = createEntityRegistry();
      const { factory } = fakeFactory();
      await buildChurnWorld(w.scene, registry, factory);
      expect(registry.count).toBeGreaterThan(0);
      registry.disposeAll();
      expect(registry.count).toBe(0);
      expect(snapshot(w.scene)).toEqual(baseline);
    }

    w.dispose();
  });
});
