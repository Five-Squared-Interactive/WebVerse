// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The ground probe on glTF geometry. A glTF asset enters a world mirrored on
 * x (VEML §4.4): Babylon's loader gives its root a negative scale and flips
 * the culling to match, so the faces it draws are the faces glTF calls front.
 * Which way a triangle faces, as the walker judges it, has to agree with what
 * is drawn, or a model's floor reads as its ceiling.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { probeWalkableSurfaceY } from '../../src/controller/groundProbe';

const importGltfChunk = () => import('../../src/engine/gltfChunk');

describe('the ground probe on a glTF model', () => {
  it('stands a walker above a loaded box on its top face, not its underside', async () => {
    const { loadGlbContainer } = await importGltfChunk();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const bytes = readFileSync(join(process.cwd(), 'tests', 'fixtures', 'assets', 'box.glb'));
    const container = await loadGlbContainer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), scene, 'box.glb');
    container.addAllToScene();
    const box = container.meshes.find((m) => m.getTotalVertices() > 0)!;
    box.computeWorldMatrix(true);
    const b = box.getBoundingInfo().boundingBox;
    const top = b.maximumWorld.y;
    const centre = b.centerWorld;
    // A walker just above the box, and one well above it, both stand on its top.
    expect(probeWalkableSurfaceY(() => [box], centre.x, centre.z, top + 0.2)).toBeCloseTo(top, 3);
    expect(probeWalkableSurfaceY(() => [box], centre.x, centre.z, top + 50)).toBeCloseTo(top, 3);
    engine.dispose();
  });
});
