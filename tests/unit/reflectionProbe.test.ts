// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Room reflection probe — wiring
// under NullEngine: the probe builds from world meshes, renders once, and
// attaches to exactly the mirror-ish materials (glass by alpha, chrome by
// metallic, near-smooth by roughness); dispose restores priors and removes
// the probe; reflective meshes never feed their own probe (the WebGL
// feedback-loop class); repeated load/unload cycles leave nothing behind.
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { createRoomReflectionProbe } from '../../src/scene/environment/reflectionProbeChunk';

function pbrLike(
  scene: Scene,
  name: string,
  alpha: number,
  roughness?: number,
  metallic?: number,
): StandardMaterial {
  const mat = new StandardMaterial(name, scene);
  mat.alpha = alpha;
  (mat as unknown as { roughness?: number }).roughness = roughness;
  (mat as unknown as { metallic?: number }).metallic = metallic;
  // The chunk keys on the Babylon class name (real glb materials are PBR).
  (mat as unknown as { getClassName: () => string }).getClassName = () => 'PBRMaterial';
  return mat;
}

function reflectionTextureOf(mat: StandardMaterial): unknown {
  return (mat as unknown as { reflectionTexture?: unknown }).reflectionTexture;
}

describe('createRoomReflectionProbe', () => {
  // Item 1.
  it('attaches to mirror-ish materials only — glass (alpha), chrome (metallic), near-smooth (roughness) — and skips walls', () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const box = CreateBox('room', { size: 4 }, scene);

    const glass = pbrLike(scene, 'glass', 0.3, 1, 0);
    const chromeSmooth = pbrLike(scene, 'chrome-smooth', 1, 0.1, 0);
    const chromeMetallic = pbrLike(scene, 'chrome-metallic', 1, 0.5, 0.8);
    const wall = pbrLike(scene, 'wall', 1, 0.9, 0);

    const handle = createRoomReflectionProbe(scene, [box]);
    expect([...handle.reflectiveMaterialNames].sort()).toEqual([
      'chrome-metallic',
      'chrome-smooth',
      'glass',
    ]);
    const tex = reflectionTextureOf(glass);
    expect(tex).toBeTruthy();
    expect(reflectionTextureOf(chromeSmooth)).toBe(tex);
    expect(reflectionTextureOf(chromeMetallic)).toBe(tex);
    expect(reflectionTextureOf(wall)).toBeFalsy();
    expect(scene.reflectionProbes?.some((p) => p.name === 'roomReflectionProbe')).toBe(true);

    handle.dispose();
    engine.dispose();
  });

  // Item 2.
  it('excludes reflective meshes from the probe\'s own render list (feedback-loop prevention)', () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const mirror = CreateBox('mirror', { size: 1 }, scene);
    mirror.material = pbrLike(scene, 'mirrorMat', 1, 0.05, 1);
    const wallMesh = CreateBox('wallMesh', { size: 4 }, scene);
    wallMesh.material = pbrLike(scene, 'wallMat', 1, 0.9, 0);

    const handle = createRoomReflectionProbe(scene, [mirror, wallMesh]);
    const probe = scene.reflectionProbes?.find((p) => p.name === 'roomReflectionProbe');
    expect(probe).toBeDefined();
    // The mirror mesh may never both FEED the probe and SAMPLE it.
    expect(probe!.renderList).not.toContain(mirror);
    // A non-reflective mesh still contributes to the captured room.
    expect(probe!.renderList).toContain(wallMesh);

    handle.dispose();
    engine.dispose();
  });

  // Item 3.
  it('dispose restores every material\'s prior reflection texture and removes the probe from the scene', () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const box = CreateBox('room', { size: 4 }, scene);
    const glass = pbrLike(scene, 'glass', 0.3, 1, 0);

    const handle = createRoomReflectionProbe(scene, [box]);
    expect(reflectionTextureOf(glass)).toBeTruthy();
    expect(scene.reflectionProbes?.some((p) => p.name === 'roomReflectionProbe')).toBe(true);

    handle.dispose();
    expect(reflectionTextureOf(glass)).toBeFalsy();
    expect(scene.reflectionProbes?.some((p) => p.name === 'roomReflectionProbe')).toBe(false);

    engine.dispose();
  });

  // Item 4.
  it('churn: load → unload → load ×3 leaves no probe, no render target, and no altered material behind', () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const box = CreateBox('room', { size: 4 }, scene);
    const glass = pbrLike(scene, 'glass', 0.3, 1, 0);

    for (let cycle = 0; cycle < 3; cycle++) {
      const handle = createRoomReflectionProbe(scene, [box]);
      expect(handle.reflectiveMaterialNames, `cycle ${cycle}`).toContain('glass');
      expect(scene.reflectionProbes?.length, `cycle ${cycle} attached`).toBe(1);
      handle.dispose();
      expect(reflectionTextureOf(glass), `cycle ${cycle} restored`).toBeFalsy();
      expect(scene.reflectionProbes?.length, `cycle ${cycle} disposed`).toBe(0);
    }

    engine.dispose();
  });

  it('is a safe no-op with no meshes', () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const handle = createRoomReflectionProbe(scene, []);
    expect(handle.reflectiveMaterialNames).toEqual([]);
    handle.dispose();
    engine.dispose();
  });
});
