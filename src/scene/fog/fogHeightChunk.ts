// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The world's fog with its height, its patches and its haze
 * (specs/veml/profiles/fog.md, fog:fog) — a code-split chunk, loaded for a
 * world whose fog has a `height` or `patchiness`, on a tier that draws them.
 *
 * Every lit material in the scene, and each one added later, gets a plugin
 * that fogs its colour by the thickness gathered along the line from the eye
 * to the point drawn: the fog whole below its floor, thinning by e every
 * `height` metres above it, in patches about 50 m across as far as
 * `patchiness` asks, and the haze even at every height. fogMaths.ts is the
 * reference the shader follows. While it is on, the scene's own even fog is
 * off, so nothing is fogged twice; `dispose` turns it back on.
 */
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase';
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage';
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer';
import type { Scene } from '@babylonjs/core/scene';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import { materialArrivals } from '../planet/materialArrivals';
import { FOG_AMOUNT_PER_M, HAZE_PER_M } from './fogMaths';
import { drawOrigin } from '../drawOrigin';

export interface HeightFogSpec {
  amount: number;
  height: number | null;
  floor: number;
  color: { r: number; g: number; b: number };
  patchiness: number;
  haze: number;
}

export interface HeightFogHandle {
  /** Materials fogged so far. */
  count(): number;
  dispose(): void;
}

export type FogHeightChunkModule = {
  startHeightFog(scene: Scene, camera: Camera, fog: HeightFogSpec): HeightFogHandle;
};

const PLUGIN_NAME = 'HeightFog';
/** Metres across a patch: a distance a walker passes through in under a minute (profiles/fog.md). */
export const FOG_PATCH_M = 50;

const UNIFORMS_GLSL = `#ifdef HEIGHTFOG
uniform vec3 heightFogEye;
uniform vec4 heightFogAir;
uniform vec3 heightFogColor;
uniform float heightFogPatch;
uniform vec2 heightFogShift;
#endif`;

const UNIFORMS_WGSL = `#ifdef HEIGHTFOG
uniform heightFogEye: vec3f;
uniform heightFogAir: vec4f;
uniform heightFogColor: vec3f;
uniform heightFogPatch: f32;
uniform heightFogShift: vec2f;
#endif`;

const DEFINITIONS_GLSL = `#ifdef HEIGHTFOG
float heightFogGathered(float k, float h, float f, float y) {
  return y <= f ? k * (y - f) : k * h * (1.0 - exp(-(y - f) / h));
}
float heightFogHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float heightFogNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(heightFogHash(i), heightFogHash(i + vec2(1.0, 0.0)), f.x), mix(heightFogHash(i + vec2(0.0, 1.0)), heightFogHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float heightFogThickness(vec3 p) {
  float len = length(p - heightFogEye);
  float k = heightFogAir.x * mix(1.0, smoothstep(0.35, 0.65, heightFogNoise((p.xz + heightFogShift) / ${FOG_PATCH_M.toFixed(1)})), heightFogPatch);
  float h = heightFogAir.y;
  float f = heightFogAir.z;
  float t;
  if (h <= 0.0) { t = k * len; }
  else {
    float rise = p.y - heightFogEye.y;
    if (abs(rise) < 1e-4) { t = (heightFogEye.y <= f ? k : k * exp(-(heightFogEye.y - f) / h)) * len; }
    else { t = len * (heightFogGathered(k, h, f, p.y) - heightFogGathered(k, h, f, heightFogEye.y)) / rise; }
  }
  return t + heightFogAir.w * len;
}
#endif`;

const DEFINITIONS_WGSL = `#ifdef HEIGHTFOG
fn heightFogGathered(k: f32, h: f32, f: f32, y: f32) -> f32 {
  if (y <= f) { return k * (y - f); }
  return k * h * (1.0 - exp(-(y - f) / h));
}
fn heightFogHash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453); }
fn heightFogNoise(p: vec2f) -> f32 {
  let i = floor(p); var f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(heightFogHash(i), heightFogHash(i + vec2f(1.0, 0.0)), f.x), mix(heightFogHash(i + vec2f(0.0, 1.0)), heightFogHash(i + vec2f(1.0, 1.0)), f.x), f.y);
}
fn heightFogThickness(p: vec3f) -> f32 {
  let len = length(p - uniforms.heightFogEye);
  let k = uniforms.heightFogAir.x * mix(1.0, smoothstep(0.35, 0.65, heightFogNoise((p.xz + uniforms.heightFogShift) / ${FOG_PATCH_M.toFixed(1)})), uniforms.heightFogPatch);
  let h = uniforms.heightFogAir.y;
  let f = uniforms.heightFogAir.z;
  var t: f32;
  if (h <= 0.0) { t = k * len; }
  else {
    let rise = p.y - uniforms.heightFogEye.y;
    if (abs(rise) < 1e-4) {
      var at = k;
      if (uniforms.heightFogEye.y > f) { at = k * exp(-(uniforms.heightFogEye.y - f) / h); }
      t = at * len;
    } else { t = len * (heightFogGathered(k, h, f, p.y) - heightFogGathered(k, h, f, uniforms.heightFogEye.y)) / rise; }
  }
  return t + uniforms.heightFogAir.w * len;
}
#endif`;

/** The two shader languages the plugin is written in, for whoever checks both. */
export const HEIGHT_FOG_LANGUAGES = [ShaderLanguage.GLSL, ShaderLanguage.WGSL] as const;

/** The code each kind of material gets, by shader language: its colour is `color` before fog in a standard one, `finalColor` in a physically based one. */
export function selectHeightFogCode(shaderLanguage: ShaderLanguage, pbr: boolean): { definitions: string; apply: string } {
  const wgsl = shaderLanguage === ShaderLanguage.WGSL;
  const target = pbr ? 'finalColor' : 'color';
  const apply = wgsl
    ? `#ifdef HEIGHTFOG
${target} = vec4f(mix(${target}.rgb, uniforms.heightFogColor, 1.0 - exp(-heightFogThickness(fragmentInputs.vPositionW))), ${target}.a);
#endif`
    : `#ifdef HEIGHTFOG
${target}.rgb = mix(${target}.rgb, heightFogColor, 1.0 - exp(-heightFogThickness(vPositionW)));
#endif`;
  return { definitions: wgsl ? DEFINITIONS_WGSL : DEFINITIONS_GLSL, apply };
}

interface FogState {
  eye: { x: number; y: number; z: number };
  fog: HeightFogSpec;
}

class HeightFogPlugin extends MaterialPluginBase {
  constructor(
    material: ConstructorParameters<typeof MaterialPluginBase>[0],
    private readonly state: FogState,
  ) {
    super(material, PLUGIN_NAME, 310, { HEIGHTFOG: false }, true, true);
  }

  private get pbr(): boolean {
    return this._material.getClassName() === 'PBRMaterial';
  }

  override getClassName(): string {
    return 'HeightFogPlugin';
  }

  override isCompatible(shaderLanguage: ShaderLanguage): boolean {
    return shaderLanguage === ShaderLanguage.GLSL || shaderLanguage === ShaderLanguage.WGSL;
  }

  override prepareDefines(defines: Parameters<MaterialPluginBase['prepareDefines']>[0]): void {
    (defines as unknown as Record<string, boolean>)['HEIGHTFOG'] = true;
  }

  override getUniforms(shaderLanguage: ShaderLanguage = ShaderLanguage.GLSL) {
    return {
      ubo: [
        { name: 'heightFogEye', size: 3, type: 'vec3' },
        { name: 'heightFogAir', size: 4, type: 'vec4' },
        { name: 'heightFogColor', size: 3, type: 'vec3' },
        { name: 'heightFogPatch', size: 1, type: 'float' },
        { name: 'heightFogShift', size: 2, type: 'vec2' },
      ],
      fragment: shaderLanguage === ShaderLanguage.WGSL ? UNIFORMS_WGSL : UNIFORMS_GLSL,
    };
  }

  override bindForSubMesh(ubo: UniformBuffer, scene: Scene): void {
    const { eye, fog } = this.state;
    // The point drawn reaches the shader counted from where the scene is drawn about. The eye and the fog's floor
    // are counted from there too, so the line between them and the heights along it come out the same; the patches
    // lie where they are in the world, so that point is added back for them alone.
    const origin = drawOrigin(scene);
    ubo.updateFloat3('heightFogEye', eye.x - origin.x, eye.y - origin.y, eye.z - origin.z);
    ubo.updateFloat4('heightFogAir', fog.amount * FOG_AMOUNT_PER_M, fog.height ?? 0, fog.floor - origin.y, fog.haze * HAZE_PER_M);
    ubo.updateFloat3('heightFogColor', fog.color.r, fog.color.g, fog.color.b);
    ubo.updateFloat('heightFogPatch', fog.patchiness);
    ubo.updateFloat2('heightFogShift', origin.x, origin.z);
  }

  override getCustomCode(shaderType: string, shaderLanguage: ShaderLanguage = ShaderLanguage.GLSL): { [pointName: string]: string } | null {
    if (shaderType !== 'fragment') return null;
    const code = selectHeightFogCode(shaderLanguage, this.pbr);
    return { CUSTOM_FRAGMENT_DEFINITIONS: code.definitions, CUSTOM_FRAGMENT_BEFORE_FOG: code.apply };
  }
}

/** Lit materials: those whose shaders carry the plugin's points. */
const isLit = (m: Scene['materials'][number]): boolean => {
  const name = m.getClassName();
  return name === 'StandardMaterial' || name === 'PBRMaterial';
};

export function startHeightFog(scene: Scene, camera: Camera, fog: HeightFogSpec): HeightFogHandle {
  const state: FogState = { eye: { x: 0, y: 0, z: 0 }, fog };
  const plugins: HeightFogPlugin[] = [];
  const arrivals = materialArrivals(scene);
  const fogModeBefore = scene.fogMode;
  // The scene's even fog is what this replaces; on with it, everything would be fogged twice.
  scene.fogMode = 0;
  const observer = scene.onBeforeRenderObservable.add(() => {
    const e = camera.globalPosition;
    state.eye = { x: e.x, y: e.y, z: e.z };
    arrivals.take((m) => {
      if (!isLit(m) || m.pluginManager?.getPlugin(PLUGIN_NAME)) return;
      plugins.push(new HeightFogPlugin(m, state));
    });
  });
  return {
    count: () => plugins.length,
    dispose() {
      scene.onBeforeRenderObservable.remove(observer);
      arrivals.dispose();
      for (const p of plugins) p.dispose();
      plugins.length = 0;
      scene.fogMode = fogModeBefore;
    },
  };
}
