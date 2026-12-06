// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The sky shader is WGSL-NATIVE on WebGPU (no GLSL→WGSL
// transpiler, no cdn.babylonjs.com fetch). This asserts the engine-kind →
// shader-language/source selection: WebGPU takes WGSL, the WebGL2 floor takes
// GLSL, both inline sources exist and are the ones wired into the real
// ShaderMaterial. skyChunk is a CHUNK manifest module (dynamic-import ONLY —
// the lint forbids a static import), so it is loaded via `await import()` here.
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import type { ProceduralSkyConfig } from '../../src/scene/environment/skyConfig';

// ShaderLanguage enum values (Babylon): GLSL = 0, WGSL = 1. Compared numerically
// so this test needs no forbidden @babylonjs/core/Materials import.
const GLSL = 0;
const WGSL = 1;

const CONFIG: ProceduralSkyConfig = {
  groundEnabled: true,
  groundColor: { r: 0.1, g: 0.1, b: 0.1 },
  groundHeight: -0.02,
  groundFadeAmount: 0.02,
  horizonSkyBlend: 0.579,
  horizonColor: { r: 0.2, g: 0.5, b: 0.8 },
  skyColor: { r: 0.03, g: 0.07, b: 0.25 },
  sunEnabled: true,
  sunDiameter: 2,
  sunColor: { r: 0.6, g: 0.5, b: 0.2 },
  dayNightCycleEnabled: true,
  sunEntityTag: 'sun',
};

describe('sky shader language selection by engine kind (Story 3.2 R1 — WGSL-native on WebGPU)', () => {
  it('selectSkyShaderSources: WebGPU → WGSL source, others → GLSL source', async () => {
    const { selectSkyShaderSources } = await import('../../src/scene/environment/skyChunk');

    const webgpu = selectSkyShaderSources('webgpu');
    expect(webgpu.shaderLanguage).toBe(WGSL);
    // WGSL dialect markers (Babylon ShaderMaterial): entry attribute + output.
    expect(webgpu.vertexSource).toContain('vertexOutputs.position');
    expect(webgpu.fragmentSource).toContain('fragmentOutputs.color');
    // ...and NOT the GLSL markers.
    expect(webgpu.fragmentSource).not.toContain('gl_FragColor');

    for (const kind of ['webgl2', undefined, 'anything-else']) {
      const glsl = selectSkyShaderSources(kind);
      expect(glsl.shaderLanguage).toBe(GLSL);
      expect(glsl.fragmentSource).toContain('gl_FragColor');
      expect(glsl.vertexSource).toContain('gl_Position');
      expect(glsl.fragmentSource).not.toContain('fragmentOutputs.color');
    }

    // Both sources are real, non-trivial, and DISTINCT (dual authoring, in sync).
    expect(webgpu.fragmentSource.length).toBeGreaterThan(100);
    expect(selectSkyShaderSources('webgl2').fragmentSource).not.toBe(webgpu.fragmentSource);
  });

  it('createProceduralSky wires the selected language + source into the ShaderMaterial', async () => {
    const { createProceduralSky } = await import('../../src/scene/environment/skyChunk');
    const engine = new NullEngine();

    for (const [kind, lang, token] of [
      ['webgpu', WGSL, 'fragmentOutputs.color'],
      ['webgl2', GLSL, 'gl_FragColor'],
    ] as const) {
      const scene = new Scene(engine);
      // Constructing a WGSL ShaderMaterial under NullEngine must not throw (no
      // compile happens until render/isReady — we only introspect the config).
      const handle = createProceduralSky(CONFIG, scene, kind);
      const mat = scene.getMaterialByName('proceduralSkyMaterial') as unknown as {
        options: { shaderLanguage?: number };
        shaderPath: { fragmentSource: string };
      } | null;
      expect(mat).not.toBeNull();
      expect(mat!.options.shaderLanguage).toBe(lang);
      expect(mat!.shaderPath.fragmentSource).toContain(token);
      handle.dispose();
      scene.dispose();
    }

    engine.dispose();
  });
});
