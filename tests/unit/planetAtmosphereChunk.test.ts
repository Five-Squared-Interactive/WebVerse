// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The atmosphere's shader: WGSL on WebGPU and GLSL on WebGL, each the same
 * scattering as the processor's reference (atmosphere.ts), with the same
 * inputs. The chunk is code-split, so it is imported here as the planet view
 * imports it, dynamically.
 */
import { describe, expect, it } from 'vitest';
import { HAZE_SEEN_K } from '../../src/scene/planet/fog';
import { STAR_CONSTANTS } from '../../src/scene/planet/stars';
import { SUN_GLOW_CONSTANTS } from '../../src/scene/planet/atmosphere';

describe('the atmosphere’s shader', () => {
  it('is WGSL on WebGPU and GLSL elsewhere, the two taking the same inputs', async () => {
    const { selectAtmosphereShaderSources, ATMOSPHERE_UNIFORMS } = await import('../../src/scene/planet/atmosphereChunk');
    const wgsl = selectAtmosphereShaderSources('webgpu');
    const glsl = selectAtmosphereShaderSources('webgl2');
    expect(wgsl.vertexSource).toMatch(/@vertex/);
    expect(glsl.vertexSource).not.toMatch(/@vertex/);
    for (const name of ATMOSPHERE_UNIFORMS) {
      expect(wgsl.vertexSource + wgsl.fragmentSource, name).toContain(name);
      expect(glsl.vertexSource + glsl.fragmentSource, name).toContain(name);
    }
    // The stars, as the reference makes them, and the sun's disc and glow.
    for (const s of [wgsl.fragmentSource, glsl.fragmentSource]) for (const c of [...STAR_CONSTANTS, ...SUN_GLOW_CONSTANTS]) expect(s, c).toContain(c);
    for (const u of ['toStars', 'starDensity', 'starSeed', 'time']) expect(ATMOSPHERE_UNIFORMS).toContain(u);
    // The reference's constants: the haze's forward scattering and the sun's brightness, the same in both.
    for (const s of [wgsl.fragmentSource, glsl.fragmentSource]) {
      expect(s).toContain('0.76');
      expect(s).toContain('20.0');
    }
  });
});

describe('the sky the atmosphere draws', () => {
  it('surrounds the eye wherever it is: above the air too, so space and its stars show all round and not only where the air lies', async () => {
    const { NullEngine } = await import('@babylonjs/core/Engines/nullEngine');
    const { Scene } = await import('@babylonjs/core/scene');
    const { Vector3 } = await import('@babylonjs/core/Maths/math.vector');
    const { createAtmosphere } = await import('../../src/scene/planet/atmosphereChunk');
    const { atmosphereOf } = await import('../../src/scene/planet/atmosphere');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const R = 25_000;
    const a = atmosphereOf(R);
    const sky = createAtmosphere(scene, a, { steps: 4, lightSteps: 2 });
    const mesh = scene.getMeshByName('atmosphere')!;
    const centre = new Vector3(0, -R, 0);
    const sun = new Vector3(0, 1, 0);
    const reach = () => (a.radius + a.top) * mesh.scaling.x;
    // Standing on the ground: the air's own shell, as before.
    sky.update(new Vector3(0, 2, 0), centre, sun);
    expect(mesh.scaling.x).toBeCloseTo(1, 9);
    // Above the air, and far out in orbit: the sky still lies all round the eye.
    for (const up of [a.top + 500, a.top * 3, R * 4]) {
      const eye = new Vector3(0, up, 0);
      sky.update(eye, centre, sun);
      expect(reach(), String(up)).toBeGreaterThan(Vector3.Distance(eye, centre) * 1.02);
    }
    sky.dispose();
    scene.dispose();
    engine.dispose();
  });
});

describe('the air’s veil', () => {
  it('is written for both languages, on a lit material’s colour before fog, with every input and the reference’s numbers', async () => {
    const { selectAirVeilCode, AIR_VEIL_UNIFORMS } = await import('../../src/scene/planet/atmosphereChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const code = selectAirVeilCode(kind);
      const all = code.vertexDefinitions + code.vertexEnd + code.definitions + code.pbr + code.standard;
      for (const u of AIR_VEIL_UNIFORMS) expect(all, `${kind} ${u}`).toContain(u);
      // The haze is seen as the reference sees it: little near, half at its distance, most beyond.
      expect(code.definitions, kind).toContain(HAZE_SEEN_K);
      // The fog's patches use the cloud noise, offset as the reference offsets it, for each vertex.
      for (const c of ['0.1031', '31.32', '17.3', '5.1']) expect(code.vertexDefinitions, `${kind} ${c}`).toContain(c);
      expect(code.vertexEnd, kind).toContain('airVeilWet(worldPos.xyz)');
      expect(code.pbr).toContain('finalColor');
      expect(code.standard).toContain('color');
      // A physically based material's colour is linear there, a standard one's is as shown: the veil's colours, given as shown, are made linear for the first.
      expect(code.pbr).toMatch(/airVeil\([^;]*, 1\.0\)/);
      expect(code.standard).toMatch(/airVeil\([^;]*, 0\.0\)/);
    }
    expect(selectAirVeilCode('webgpu').definitions).toMatch(/fn /);
    expect(selectAirVeilCode('webgl2').definitions).not.toMatch(/fn /);
  });
});

describe('the star field', () => {
  it('is drawn by direction alone and never left out of a frame: one the eye has flown kilometres from since its place was last worked out still surrounds it', async () => {
    // Its sphere was placed on the eye a frame late: flying fast, it lay kilometres off, outside the view, and was left
    // out, so the stars went whenever the visitor moved quickly in space.
    const { selectStarFieldSources, createStarField } = await import('../../src/scene/planet/atmosphereChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const { vertexSource } = selectStarFieldSources(kind);
      expect(vertexSource, kind).not.toContain('worldViewProjection');
      expect(vertexSource, kind).toMatch(/projection/);
      expect(vertexSource, kind).toMatch(/view/);
    }
    const { NullEngine } = await import('@babylonjs/core/Engines/nullEngine');
    const { Scene } = await import('@babylonjs/core/scene');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const field = createStarField(scene, {});
    const mesh = scene.meshes.find((m) => m.name === 'starField')!;
    expect(mesh.alwaysSelectAsActiveMesh).toBe(true);
    field.dispose();
    engine.dispose();
  });
});
