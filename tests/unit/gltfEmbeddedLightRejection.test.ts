// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Embedded glb lights + environment/IBL are ignored on
// import. Loads embedded-light.glb (a KHR_lights_punctual point light) through
// the REAL gltfChunk under NullEngine and asserts the light is stripped so
// container.addAllToScene() adds NO light to the scene; and that a glb cannot
// replace the world's scene.environmentTexture (an EXT_lights_image_based IBL is
// rejected). box.glb (no light) proves the strip does not perturb a normal load
// (anti-tautology). The world's declared lights are authoritative, so an
// asset's KHR_lights_punctual lights are stripped rather than imported as
// scene lights.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';

const importGltfChunk = () => import('../../src/engine/gltfChunk');
const projectRoot = process.cwd();

function readGlb(name: string): ArrayBuffer {
  const bytes = readFileSync(join(projectRoot, 'tests', 'fixtures', 'assets', name));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

describe('gltfChunk embedded-light / IBL rejection (Story 3.4 AC2, FR6)', () => {
  it('strips a glb-embedded KHR_lights_punctual light so it never enters the scene', async () => {
    const { loadGlbContainer } = await importGltfChunk();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const lightsBefore = scene.lights.length;

    const container = await loadGlbContainer(readGlb('embedded-light.glb'), scene, 'embedded-light.glb');

    // (i) The container carries NO lights — the embedded KHR_lights_punctual
    // point light was disposed + removed on import.
    expect(container.lights.length).toBe(0);
    // The box still imported (the world still renders the mesh).
    expect(container.meshes.filter((m) => m.getTotalVertices() > 0).length).toBeGreaterThan(0);

    // (ii) Adding the container to the scene adds NO light (the glb light is gone).
    container.addAllToScene();
    expect(scene.lights.length).toBe(lightsBefore);

    engine.dispose();
  });

  it('preserves the world scene.environmentTexture across a glb load (an embedded IBL is rejected)', async () => {
    const { loadGlbContainer } = await importGltfChunk();
    const engine = new NullEngine();
    const scene = new Scene(engine);

    // A sentinel standing in for the world's IBL (the neutral/panorama IBL,
    // applied before buildWorld). NullEngine cannot build a RawCubeTexture, so a
    // plain object cast to the texture type is enough to assert identity is kept.
    const sentinel = {} as unknown as NonNullable<Scene['environmentTexture']>;
    scene.environmentTexture = sentinel;

    await loadGlbContainer(readGlb('embedded-light.glb'), scene, 'embedded-light.glb');
    expect(scene.environmentTexture).toBe(sentinel); // world IBL untouched

    engine.dispose();
  });

  // The lighting profile: a world declaring <profile>lighting</profile>
  // opts in to its assets' KHR_lights_punctual lights. The strip becomes
  // conditional; the IBL rejection is NOT part of the profile (punctual only).
  it('honorEmbeddedLights: true KEEPS the KHR_lights_punctual light and addAllToScene delivers it', async () => {
    const { loadGlbContainer } = await importGltfChunk();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const lightsBefore = scene.lights.length;

    const container = await loadGlbContainer(
      readGlb('embedded-light.glb'),
      scene,
      'embedded-light.glb',
      undefined,
      { honorEmbeddedLights: true },
    );

    expect(container.lights.length).toBe(1);
    container.addAllToScene();
    expect(scene.lights.length).toBe(lightsBefore + 1);
    expect(scene.lights.some((l) => l.name === 'EmbeddedGlbLight')).toBe(true);

    engine.dispose();
  });

  it('honored point lights are photometrically normalized (candela → Babylon scale)', async () => {
    const { loadGlbContainer, PUNCTUAL_CANDELA_TO_BABYLON } = await importGltfChunk();
    const engine = new NullEngine();
    const scene = new Scene(engine);

    const container = await loadGlbContainer(
      readGlb('embedded-light.glb'),
      scene,
      'embedded-light.glb',
      undefined,
      { honorEmbeddedLights: true },
    );
    // The fixture's point light is authored at intensity 50 (candela). Raw
    // candela through Babylon's FALLOFF_GLTF with no exposure washes real
    // scenes out (the living-room corpus finding) — the honor path scales it.
    expect(container.lights[0]!.intensity).toBeCloseTo(50 * PUNCTUAL_CANDELA_TO_BABYLON, 6);

    engine.dispose();
  });

  it('honorEmbeddedLights: true still REJECTS an embedded environment/IBL (profile bounds: punctual only)', async () => {
    const { loadGlbContainer } = await importGltfChunk();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const sentinel = {} as unknown as NonNullable<Scene['environmentTexture']>;
    scene.environmentTexture = sentinel;

    await loadGlbContainer(readGlb('embedded-light.glb'), scene, 'embedded-light.glb', undefined, {
      honorEmbeddedLights: true,
    });
    expect(scene.environmentTexture).toBe(sentinel);

    engine.dispose();
  });

  it('does not perturb a normal lightless glb (box.glb) — no lights, IBL preserved (anti-tautology)', async () => {
    const { loadGlbContainer } = await importGltfChunk();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const sentinel = {} as unknown as NonNullable<Scene['environmentTexture']>;
    scene.environmentTexture = sentinel;

    const container = await loadGlbContainer(readGlb('box.glb'), scene, 'box.glb');
    expect(container.lights.length).toBe(0);
    container.addAllToScene();
    expect(scene.lights.length).toBe(0);
    expect(scene.environmentTexture).toBe(sentinel);

    engine.dispose();
  });
});
