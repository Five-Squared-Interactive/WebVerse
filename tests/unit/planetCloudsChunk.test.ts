// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The clouds' shader: WGSL on WebGPU and GLSL on WebGL, each the same sums
 * as the processor's reference (clouds.ts), with the same inputs. The chunk
 * is code-split, so it is imported here as the planet view imports it.
 */
import { describe, expect, it } from 'vitest';
import { CLOUD_BASE_CONSTANTS, CLOUD_CONSTANTS, CLOUD_VOLUME_CONSTANTS } from '../../src/scene/planet/clouds';
import { HAZE_SEEN_K } from '../../src/scene/planet/fog';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { StandardMaterial } from '../../src/engine/shaderImports';

describe('the clouds’ shader', () => {
  it('is WGSL on WebGPU and GLSL elsewhere, the two taking the same inputs and the reference’s constants', async () => {
    const { selectCloudShaderSources, CLOUD_UNIFORMS } = await import('../../src/scene/planet/cloudChunk');
    const wgsl = selectCloudShaderSources('webgpu');
    const glsl = selectCloudShaderSources('webgl2');
    expect(wgsl.vertexSource).toMatch(/@vertex/);
    expect(glsl.vertexSource).not.toMatch(/@vertex/);
    // Far cloud fades by the haze summed along the eye's line, as the ground does.
    for (const name of ['hazeBeta', 'hazeHeight', 'planetRadius']) expect(CLOUD_UNIFORMS).toContain(name);
    for (const s of [wgsl.fragmentSource, glsl.fragmentSource]) expect(s).toContain(HAZE_SEEN_K);
    // The volumes too: far cloud is lost in the haze as the ground's is, whichever way it is drawn.
    for (const kind of ['webgpu', 'webgl2']) expect(selectCloudShaderSources(kind, true).fragmentSource, kind).toContain('vhd * vhd * ' + HAZE_SEEN_K);
    for (const name of CLOUD_UNIFORMS) {
      expect(wgsl.vertexSource + wgsl.fragmentSource, name).toContain(name);
      expect(glsl.vertexSource + glsl.fragmentSource, name).toContain(name);
    }
    for (const s of [wgsl.fragmentSource, glsl.fragmentSource]) {
      for (const c of CLOUD_CONSTANTS) expect(s, c).toContain(c);
    }
  });
});

describe('the clouds’ volume', () => {
  it('is marched in WGSL on WebGPU and GLSL elsewhere, through the layer’s shell, the two taking the same inputs and the noise’s constants', async () => {
    const { selectCloudShaderSources, CLOUD_VOLUME_UNIFORMS } = await import('../../src/scene/planet/cloudChunk');
    const wgsl = selectCloudShaderSources('webgpu', true);
    const glsl = selectCloudShaderSources('webgl2', true);
    expect(wgsl.vertexSource).toMatch(/@vertex/);
    expect(glsl.vertexSource).not.toMatch(/@vertex/);
    // The volume is the 2D layer's inputs and its own: a thickness and how many steps to march through it and toward the sun.
    for (const name of ['thickness', 'steps', 'lightSteps', 'hazeBeta', 'cover', 'size', 'wind']) expect(CLOUD_VOLUME_UNIFORMS).toContain(name);
    for (const name of CLOUD_VOLUME_UNIFORMS) {
      expect(wgsl.vertexSource + wgsl.fragmentSource, `wgsl ${name}`).toContain(name);
      expect(glsl.vertexSource + glsl.fragmentSource, `glsl ${name}`).toContain(name);
    }
    for (const s of [wgsl.fragmentSource, glsl.fragmentSource]) {
      for (const c of CLOUD_CONSTANTS) expect(s, c).toContain(c);
      // Light scattered forward by the cloud (Henyey-Greenstein) and the powder darkening of its sunlit inside, as the reference sums them.
      for (const c of CLOUD_VOLUME_CONSTANTS) expect(s, c).toContain(c);
    }
    // The 2D layer is unchanged for the tiers that draw it.
    expect(selectCloudShaderSources('webgl2').fragmentSource).not.toContain('lightSteps');
  });

  it('raises and lowers each cloud’s base, flat or marched, in both languages, as the reference does', async () => {
    const { selectCloudShaderSources, CLOUD_UNIFORMS, CLOUD_VOLUME_UNIFORMS } = await import('../../src/scene/planet/cloudChunk');
    expect(CLOUD_UNIFORMS).toContain('baseVariety');
    expect(CLOUD_VOLUME_UNIFORMS).toContain('baseVariety');
    for (const kind of ['webgpu', 'webgl2']) {
      for (const volume of [false, true]) {
        const s = selectCloudShaderSources(kind, volume).fragmentSource;
        // Declared once and called: the volume's shape and the flat layer's underside each read the base.
        expect(s.split('cloudBaseOf(').length - 1, `${kind} ${volume}`).toBe(2);
        if (!volume) expect(s.split('cloudUndersideOf(').length - 1, `${kind} underside`).toBe(2);
        for (const c of CLOUD_BASE_CONSTANTS) expect(s, `${kind} ${volume} ${c}`).toContain(c);
      }
    }
  });
});

describe('the clouds’ shadows', () => {
  it('are written for both languages, into a lit material’s direct light, with the reference’s constants and every input', async () => {
    const { selectCloudShadowCode, CLOUD_SHADOW_UNIFORMS } = await import('../../src/scene/planet/cloudChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const code = selectCloudShadowCode(kind);
      const all = code.definitions + code.pbr + code.standard;
      for (const c of CLOUD_CONSTANTS) expect(code.definitions, `${kind} ${c}`).toContain(c);
      for (const u of CLOUD_SHADOW_UNIFORMS) expect(all, `${kind} ${u}`).toContain(u);
      // A physically based material shades only the sun's direct light; the sky's still reaches the ground.
      expect(code.pbr).toContain('finalDiffuse');
      expect(code.pbr).not.toContain('finalAmbient');
    }
    expect(selectCloudShadowCode('webgpu').definitions).toMatch(/fn /);
    expect(selectCloudShadowCode('webgl2').definitions).not.toMatch(/fn /);
  });

  it('shade every lit material in the scene, those to come as well from the next frame, and stop with the shadows', async () => {
    const { createCloudShadows } = await import('../../src/scene/planet/cloudChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const before = new StandardMaterial('before', scene);
    const shadows = createCloudShadows(scene, {});
    const after = new StandardMaterial('after', scene);
    const plugin = (m: StandardMaterial) => m.pluginManager?.getPlugin<{ isEnabled: boolean }>('CloudShadow') ?? null;
    expect(plugin(before)?.isEnabled, 'before').toBe(true);
    shadows.update(new Vector3(0, 0, 0), Matrix.Identity(), new Vector3(0, 1, 0), 0);
    expect(plugin(after)?.isEnabled, 'after').toBe(true);
    shadows.dispose();
    expect(plugin(before)?.isEnabled, 'before, stopped').toBe(false);
    expect(plugin(new StandardMaterial('later', scene))).toBeNull();
    engine.dispose();
  });
it('give a physically based material its own point, the direct light, from the moment it is added', async () => {
    const { createCloudShadows } = await import('../../src/scene/planet/cloudChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    // A material that is physically based in name: the plugin chooses its code by the material's class.
    class Physical extends StandardMaterial {
      override getClassName(): string {
        return 'PBRMaterial';
      }
    }
    const pbr = new Physical('pbr', scene);
    const standard = new StandardMaterial('standard', scene);
    createCloudShadows(scene, {});
    const points = (m: StandardMaterial) => Object.keys((m.pluginManager as unknown as { _codeInjectionPoints: { fragment?: Record<string, unknown> } })._codeInjectionPoints.fragment ?? {});
    expect(points(pbr)).toContain('CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION');
    expect(points(pbr)).not.toContain('CUSTOM_FRAGMENT_BEFORE_FOG');
    expect(points(standard)).toContain('CUSTOM_FRAGMENT_BEFORE_FOG');
    expect(points(standard)).not.toContain('CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION');
    engine.dispose();
  });
});

describe('the volume’s ground in front', () => {
  it('never takes ground for in front of the clouds from a depth past what the map can hold: from high up the clouds flickered, then went', async () => {
    // The ground's depth is kept in half floats, which top out at 65504 m: from 75 km up the ground was kept nearer than
    // the clouds, the march left them out, and they flickered while the terrain came, then were gone.
    const { selectCloudShaderSources } = await import('../../src/scene/planet/cloudChunk');
    const { cloudHiddenByGround, CLOUD_DEPTH_TRUSTED_M } = await import('../../src/scene/planet/clouds');
    expect(CLOUD_DEPTH_TRUSTED_M).toBeLessThan(65504);
    const all = (z: number) => new Array(9).fill(z);
    // Ground nearer than the shell, within what the map holds: in front.
    expect(cloudHiddenByGround(all(30000), 40000)).toBe(true);
    // A depth at the map's limit says nothing about where the ground is.
    expect(cloudHiddenByGround(all(65504), 70000)).toBe(false);
    expect(cloudHiddenByGround(all(CLOUD_DEPTH_TRUSTED_M), 70000)).toBe(false);
    // Sky in any of the nine, or ground behind the shell: not in front.
    expect(cloudHiddenByGround([...all(30000).slice(0, 8), 0], 40000)).toBe(false);
    expect(cloudHiddenByGround(all(50000), 40000)).toBe(false);
    // The shaders hold to the same limit.
    for (const kind of ['webgpu', 'webgl2']) expect(selectCloudShaderSources(kind, true).fragmentSource, kind).toContain(CLOUD_DEPTH_TRUSTED_M.toFixed(1));
  });
});
