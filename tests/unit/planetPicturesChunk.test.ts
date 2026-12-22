// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The drawing of a planet's pictures: WGSL on WebGPU and GLSL on WebGL2,
 * each the same sums as the reference (planetPictures.ts) with the same
 * inputs, and the two things drawn. The chunk is code-split, so it is
 * imported here as the planet view imports it. No shader is compiled here:
 * these runs are on an engine with no card.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Constants } from '@babylonjs/core/Engines/constants';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { NIGHT_FULL_CONSTANT, pictureUv } from '../../src/scene/planet/planetPictures';
import type { CloudLayer } from '../../src/scene/planet/clouds';

/** What these tests read of a drawn thing's material. */
interface ShaderMaterial {
  backFaceCulling: boolean;
  disableDepthWrite: boolean;
  zOffsetUnits: number;
  alphaMode: number;
}
const layer: CloudLayer = { cover: 1, altitude: 2000, radius: 27000, size: 2500, wind: 0, color: [1, 0.9, 0.8], opacity: 0.8, shadow: 0.5, thickness: 500, baseVariety: 0 };
const noHaze = { beta: 0, height: 1, planetRadius: 25000 };
const pixels = (width: number, height: number) => ({ width, height, data: new Uint8Array(width * height * 4) });

describe('the pictures’ shaders', () => {
  it('are WGSL on WebGPU and GLSL elsewhere, the two taking the same inputs', async () => {
    const { selectPictureShaderSources, CLOUD_MAP_UNIFORMS, NIGHT_LIGHTS_UNIFORMS } = await import('../../src/scene/planet/picturesChunk');
    for (const [what, uniforms, samplers] of [['cloud-map', CLOUD_MAP_UNIFORMS, ['pictureA', 'pictureB']], ['night-lights', NIGHT_LIGHTS_UNIFORMS, ['picture']]] as const) {
      const wgsl = selectPictureShaderSources(what, 'webgpu');
      const glsl = selectPictureShaderSources(what, 'webgl2');
      expect(wgsl.vertexSource).toMatch(/@vertex/);
      expect(wgsl.fragmentSource).toMatch(/@fragment/);
      expect(glsl.vertexSource + glsl.fragmentSource).not.toMatch(/@vertex|@fragment|vec3f/);
      expect(selectPictureShaderSources(what).fragmentSource, 'an engine that does not say is drawn in GLSL').toBe(glsl.fragmentSource);
      for (const name of uniforms) {
        expect(wgsl.vertexSource + wgsl.fragmentSource, `wgsl ${name}`).toMatch(new RegExp(`uniform ${name}:`));
        expect(glsl.vertexSource + glsl.fragmentSource, `glsl ${name}`).toMatch(new RegExp(`uniform \\w+ ${name};`));
      }
      for (const s of samplers) {
        expect(wgsl.fragmentSource, s).toContain(`var ${s}Sampler: sampler;`);
        expect(wgsl.fragmentSource, s).toContain(`var ${s}: texture_2d<f32>;`);
        expect(glsl.fragmentSource, s).toContain(`uniform sampler2D ${s};`);
      }
    }
  });

  it('read a picture where the reference says a direction falls on it, in both languages', async () => {
    const { selectPictureShaderSources } = await import('../../src/scene/planet/picturesChunk');
    for (const what of ['cloud-map', 'night-lights'] as const) {
      const glsl = selectPictureShaderSources(what, 'webgl2').fragmentSource;
      const wgsl = selectPictureShaderSources(what, 'webgpu').fragmentSource;
      expect(glsl).toContain('vec2(atan(d.z, d.x) * 0.15915494 + 0.5, 0.5 - asin(clamp(d.y, -1.0, 1.0)) * 0.31830989)');
      expect(wgsl).toContain('vec2f(atan2(d.z, d.x) * 0.15915494 + 0.5, 0.5 - asin(clamp(d.y, -1.0, 1.0)) * 0.31830989)');
    }
    // The line the shaders carry, worked on the processor, is the reference.
    const shaderUv = (d: [number, number, number]) => [Math.atan2(d[2], d[0]) * 0.15915494 + 0.5, 0.5 - Math.asin(Math.max(-1, Math.min(1, d[1]))) * 0.31830989];
    for (const d of [[1, 0, 0], [0, 0, 1], [0, 0, -1], [0.6, 0.64, 0.48], [-0.6, -0.64, 0.48]] as [number, number, number][]) {
      const [u, v] = pictureUv(d);
      expect(shaderUv(d)[0]).toBeCloseTo(u, 6);
      expect(shaderUv(d)[1]).toBeCloseTo(v, 6);
    }
  });

  it('show the night lights by the sun’s height at the place the eye’s line meets the ground, as the reference does', async () => {
    const { selectPictureShaderSources } = await import('../../src/scene/planet/picturesChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const s = selectPictureShaderSources('night-lights', kind).fragmentSource;
      expect(s, kind).toContain(`-sunUp / ${NIGHT_FULL_CONSTANT}, 0.0, 1.0)`);
      expect(s, kind).toContain('x * x * (3.0 - 2.0 * x)');
      // Nothing is drawn where the line misses the ground, or where no light shows.
      expect(s, kind).toMatch(/h < 0\.0 \|\| b > 0\.0\) \{? ?discard/);
      expect(s, kind).toMatch(/share <= 0\.0\) \{? ?discard/);
      // The sun adds nothing to them: its direction is read only for where it is down.
      expect(s.split('sunDirection').length - 1, kind).toBe(2);
    }
  });

  it('light the cloud map as a flat layer of clouds is lit, its cloud the pictures’ brightness mixed', async () => {
    const { selectPictureShaderSources } = await import('../../src/scene/planet/picturesChunk');
    const { selectCloudShaderSources } = await import('../../src/scene/planet/cloudChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const s = selectPictureShaderSources('cloud-map', kind).fragmentSource;
      const flat = selectCloudShaderSources(kind).fragmentSource;
      for (const line of ['smoothstep(-0.1, 0.2, sunUp)', 'smoothstep(0.0, 0.3, sunUp)', '(0.35 + 0.65 * day)', 'exp(-hd * hd * 1.4427)']) {
        expect(flat, `${kind} flat ${line}`).toContain(line);
        expect(s, `${kind} ${line}`).toContain(line);
      }
      expect(s, kind).toContain('0.2126, 0.7152, 0.0722');
      expect(s, kind).toMatch(/mix\(pictureBrightness\(.*pictureA.*\), pictureBrightness\(.*pictureB.*\), (uniforms\.)?mixShare\)/);
      // No wind and no noise: a picture stays over the ground it pictures.
      expect(s, kind).not.toMatch(/wind|cloudDensityOf|time/);
    }
  });
});

describe('a cloud map, drawn', () => {
  it('draws nothing until it has pictures, then draws between the two it is given', async () => {
    const { createCloudMap, uploadPicture } = await import('../../src/scene/planet/picturesChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const map = createCloudMap(scene, layer, {});
    const mesh = scene.getMeshByName('cloud-map')!;
    const material = mesh.material as unknown as ShaderMaterial;
    expect(mesh.isEnabled()).toBe(false);
    expect(map.isReady()).toBe(true);
    const a = uploadPicture(scene, pixels(8, 4));
    const b = uploadPicture(scene, pixels(8, 4));
    map.setPictures({ a, b, mix: 0.25 });
    expect(mesh.isEnabled()).toBe(true);
    const textures = (material as unknown as { _textures: Record<string, unknown> })._textures;
    expect(textures.pictureA).toBe(a);
    expect(textures.pictureB).toBe(b);
    expect((material as unknown as { _floats: Record<string, number> })._floats.mixShare).toBe(0.25);
    map.setPictures(null);
    expect(mesh.isEnabled()).toBe(false);
    map.dispose();
    engine.dispose();
  });

  it('sits at the layer’s height around the planet, seen from both sides, writing no depth, hidden with its planet', async () => {
    const { createCloudMap, uploadPicture } = await import('../../src/scene/planet/picturesChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const map = createCloudMap(scene, layer, {});
    const mesh = scene.getMeshByName('cloud-map')!;
    const material = mesh.material as unknown as ShaderMaterial;
    const picture = uploadPicture(scene, pixels(8, 4));
    map.setPictures({ a: picture, b: picture, mix: 0 });
    map.update(new Vector3(0, 30000, 0), new Vector3(5, 6, 7), Matrix.Identity(), new Vector3(0, 1, 0), 0, noHaze, 1);
    expect(mesh.position.asArray()).toEqual([5, 6, 7]);
    expect(mesh.scaling.x).toBe(27000);
    expect(material.backFaceCulling).toBe(false);
    expect(material.disableDepthWrite).toBe(true);
    expect(mesh.isPickable).toBe(false);
    // Drawn smaller about a point with its planet.
    map.update(new Vector3(0, 30000, 0), new Vector3(1, 2, 3), Matrix.Identity(), new Vector3(0, 1, 0), 0, noHaze, 1, { centre: new Vector3(1, 2, 3), scale: 0.01 });
    expect(mesh.scaling.x).toBeCloseTo(270, 9);
    map.setOutside!(true);
    expect(material.backFaceCulling).toBe(true);
    expect(material.zOffsetUnits).toBeLessThan(0);
    map.setEnabled!(false);
    expect(mesh.isEnabled()).toBe(false);
    map.setPictures({ a: picture, b: picture, mix: 0 });
    expect(mesh.isEnabled(), 'pictures arriving do not show a hidden planet’s clouds').toBe(false);
    map.setEnabled!(true);
    expect(mesh.isEnabled()).toBe(true);
    map.setGroup!(2);
    expect(mesh.renderingGroupId).toBe(2);
    map.dispose();
    expect(scene.getMeshByName('cloud-map')).toBeNull();
    engine.dispose();
  });
});

describe('the night lights, drawn', () => {
  it('show from outside the sphere that carries them only, coming in over its height', async () => {
    const { nightLightsStrength } = await import('../../src/scene/planet/picturesChunk');
    const R = 25000, C = 27000;
    expect(nightLightsStrength(R + 2, R, C)).toBe(0);
    expect(nightLightsStrength(C, R, C)).toBe(0);
    expect(nightLightsStrength(C + 1000, R, C)).toBeCloseTo(0.5, 9);
    expect(nightLightsStrength(C + 2000, R, C)).toBe(1);
    expect(nightLightsStrength(1e9, R, C)).toBe(1);
  });

  it('are light added to what is behind, from the near side, writing no depth, and nothing without a picture', async () => {
    const { createNightLights, uploadPicture } = await import('../../src/scene/planet/picturesChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const night = createNightLights(scene, { planetRadius: 25000, carrierRadius: 27000 });
    const mesh = scene.getMeshByName('night-lights')!;
    const material = mesh.material as unknown as ShaderMaterial;
    expect(material.alphaMode).toBe(Constants.ALPHA_ADD);
    expect(material.backFaceCulling).toBe(true);
    expect(material.disableDepthWrite).toBe(true);
    expect(mesh.isEnabled()).toBe(false);
    const far = new Vector3(0, 60000, 0);
    night.update(far, Vector3.Zero(), Matrix.Identity(), new Vector3(0, -1, 0));
    expect(mesh.isEnabled(), 'no picture yet').toBe(false);
    night.setPicture(uploadPicture(scene, pixels(8, 4)));
    expect(mesh.isEnabled()).toBe(true);
    expect(mesh.scaling.x).toBe(27000);
    // From under the sphere that carries them, nothing of them is drawn.
    night.update(new Vector3(0, 25002, 0), Vector3.Zero(), Matrix.Identity(), new Vector3(0, -1, 0));
    expect(mesh.isEnabled()).toBe(false);
    // Drawn smaller with its planet, the eye given at its true distance: the same lights.
    night.update(far, new Vector3(9, 9, 9).add(Vector3.Zero()), Matrix.Identity(), new Vector3(0, -1, 0), { centre: new Vector3(9, 9, 9), scale: 0.001 });
    const floats = (material as unknown as { _floats: Record<string, number> })._floats;
    expect(floats.drawnScale).toBe(0.001);
    expect(mesh.scaling.x).toBeCloseTo(27, 9);
    expect(mesh.position.asArray()).toEqual([9, 9, 9]);
    night.setEnabled(false);
    expect(mesh.isEnabled()).toBe(false);
    night.setPicture(null);
    night.setEnabled(true);
    expect(mesh.isEnabled()).toBe(false);
    night.dispose();
    expect(scene.getMeshByName('night-lights')).toBeNull();
    engine.dispose();
  });
});

describe('a picture on the card', () => {
  it('meets left to right, is held at the poles, and has its first row at the top', async () => {
    const { uploadPicture } = await import('../../src/scene/planet/picturesChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const t = uploadPicture(scene, { width: 8, height: 4, data: new Uint8ClampedArray(8 * 4 * 4) });
    expect(t.wrapU).toBe(Constants.TEXTURE_WRAP_ADDRESSMODE);
    expect(t.wrapV).toBe(Constants.TEXTURE_CLAMP_ADDRESSMODE);
    expect(t.getSize()).toEqual({ width: 8, height: 4 });
    expect((t as unknown as { _invertY: boolean })._invertY).toBe(false);
    expect(t.noMipmap).toBe(true);
    engine.dispose();
  });
});
