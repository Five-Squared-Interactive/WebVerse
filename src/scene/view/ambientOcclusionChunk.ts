// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Ambient occlusion over the view: CODE-SPLIT, loaded only by dynamic `import()` from the switch
 * (ambientOcclusion.ts), once a world is entered on a tier that draws it.
 *
 * The darkening where a thing stands on the ground, where walls meet, in the hollows of a model, found from the
 * scene's depth alone. Three passes over the view:
 *
 * 1. the picture as drawn, kept at full size, with anti-aliasing samples of its own (the canvas's no longer reach
 *    a picture drawn for passes), never more than the device has;
 * 2. the occlusion, at half the view's width and height: each pixel's point is found again from the depth map,
 *    its face from the points beside it, and twelve points in a turning disc about it ask how much nearby
 *    geometry rises over that face, within a reach in meters, fading with distance from the eye;
 * 3. the picture again, darkened by the occlusion, read through a small blur that keeps edges (it weighs each
 *    sample by how near its depth is), so the half-size pass shows no blocks.
 *
 * A pass draws into the next pass's texture, so each pass's size is the size of what the pass before it draws:
 * the occlusion is drawn at half size because the third pass's texture is half size, and the picture is read at
 * full size from the first pass's own texture.
 *
 * The scene is drawn with anti-aliasing samples once: where another whole-view pass is on the camera (bloom, the
 * eye's exposure), these passes go after it, the scene is drawn into that pass's texture, and the picture here
 * takes no samples of its own.
 *
 * The depth map is the engine's depth renderer, as the fog volumes use it: each pixel's distance along the view in
 * meters, one extra draw of the scene. The sky, where nothing was drawn, is far past the camera's far plane. It
 * is written in GLSL for WebGL2 and WGSL for WebGPU, kept in step, chosen by the engine in use, as the other
 * passes over the view are. Only the engine's plain pass is used: its ready-made pipeline, and even its copying
 * pass, move modules the first paint shares into chunks of their own through the bundler, which costs first paint
 * bytes (measured: about 10 KB), so the copy here is a shader of its own.
 */
import { PostProcess } from '@babylonjs/core/PostProcesses/postProcess';
import { DepthRenderer } from '@babylonjs/core/Rendering/depthRenderer';
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage';
import { ShaderStore } from '@babylonjs/core/Engines/shaderStore';
import { Constants } from '@babylonjs/core/Engines/constants';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { Effect } from '@babylonjs/core/Materials/effect';
import type { Scene } from '@babylonjs/core/scene';
import type { AmbientOcclusionHandle } from './ambientOcclusion';

/** How the occlusion is drawn: its share of the view, its reach and strength, and its samples. */
export const AMBIENT_OCCLUSION = {
  /** The share of the view's width and height the occlusion is drawn at. */
  ratio: 0.5,
  /** How far, in meters, a surface looks for what crowds it. */
  radius: 0.9,
  /** How dark full occlusion is. */
  strength: 1.2,
  /** Beyond this distance from the eye, in meters, the darkening fades out. */
  fade: 60,
  /** Points in the disc about each pixel. */
  samples: 12,
  /** How far (the sine of the angle) geometry must rise over a surface before it counts as crowding it. */
  bias: 0.15,
  /** The picture's anti-aliasing samples, where the device has them. */
  pictureSamples: 4,
} as const;

const PICTURE = 'viewAmbientOcclusionPicture';
const AO = 'viewAmbientOcclusion';
const COMBINE = 'viewAmbientOcclusionCombine';
const f = (x: number): string => (Number.isInteger(x) ? `${x}.0` : String(x));

// ---- GLSL (WebGL2) ----

const PICTURE_GLSL = `
varying vec2 vUV;
uniform sampler2D textureSampler;
void main(void) { gl_FragColor = texture2D(textureSampler, vUV); }
`;

const AO_GLSL = `
varying vec2 vUV;
uniform highp sampler2D depthSampler;
uniform vec4 lens;
uniform vec3 range;
uniform vec2 texel;
vec3 pointAt(vec2 uv) {
  // At the centre of the depth texel it falls in, so a point and its depth agree wherever this pass's own, coarser
  // pixels land: between two texels, a pixel would otherwise read one or the other and draw a seam as a line.
  uv = (floor(uv / texel) + 0.5) * texel;
  float z = texture2D(depthSampler, uv).r;
  return vec3((uv * 2.0 - 1.0 - lens.zw) / lens.xy * z, z);
}
float noise(vec2 pixel) { return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715)))); }
void main(void) {
  vec3 p = pointAt(vUV);
  if (p.z <= 0.0 || p.z >= range.y * 0.999) { gl_FragColor = vec4(1.0); return; }
  vec3 r = pointAt(vUV + vec2(texel.x, 0.0)), l = pointAt(vUV - vec2(texel.x, 0.0));
  vec3 u = pointAt(vUV + vec2(0.0, texel.y)), b = pointAt(vUV - vec2(0.0, texel.y));
  vec3 dx = abs(r.z - p.z) < abs(p.z - l.z) ? r - p : p - l;
  vec3 dy = abs(u.z - p.z) < abs(p.z - b.z) ? u - p : p - b;
  vec3 n = normalize(cross(dx, dy));
  if (dot(n, p) > 0.0) n = -n;
  float reach = ${f(AMBIENT_OCCLUSION.radius)} * lens.y / p.z * 0.5;
  float turn = noise(floor(gl_FragCoord.xy)) * 6.2831853;
  float occluded = 0.0;
  for (int i = 0; i < ${AMBIENT_OCCLUSION.samples}; i++) {
    float k = (float(i) + 0.5) / ${f(AMBIENT_OCCLUSION.samples)};
    float a = turn + float(i) * 2.3999632;
    vec2 at = vUV + vec2(cos(a), sin(a)) * reach * sqrt(k);
    vec3 q = pointAt(at) - p;
    float d = length(q);
    float rise = max(0.0, dot(n, q) / max(d, 1e-4) - ${f(AMBIENT_OCCLUSION.bias)});
    occluded += rise * clamp(1.0 - d / ${f(AMBIENT_OCCLUSION.radius * 2)}, 0.0, 1.0);
  }
  float ao = clamp(1.0 - occluded / ${f(AMBIENT_OCCLUSION.samples)} * ${f(AMBIENT_OCCLUSION.strength)}, 0.0, 1.0);
  ao = mix(ao, 1.0, clamp(p.z / range.z, 0.0, 1.0));
  gl_FragColor = vec4(ao, ao, ao, 1.0);
}
`;

const COMBINE_GLSL = `
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform sampler2D sceneSampler;
uniform highp sampler2D depthSampler;
uniform vec2 aoTexel;
void main(void) {
  float z = texture2D(depthSampler, vUV).r;
  float sum = 0.0;
  float weight = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 at = vUV + vec2(float(x), float(y)) * aoTexel;
      float w = 1.0 / (1e-3 + abs(texture2D(depthSampler, at).r - z) * 8.0);
      sum += texture2D(textureSampler, at).r * w;
      weight += w;
    }
  }
  vec4 colour = texture2D(sceneSampler, vUV);
  gl_FragColor = vec4(colour.rgb * (sum / weight), colour.a);
}
`;

// ---- WGSL (WebGPU) ----

const PICTURE_WGSL = `
varying vUV: vec2f;
var textureSamplerSampler: sampler;
var textureSampler: texture_2d<f32>;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  fragmentOutputs.color = textureSampleLevel(textureSampler, textureSamplerSampler, input.vUV, 0.0);
}
`;

const AO_WGSL = `
varying vUV: vec2f;
var depthSampler: texture_2d<f32>;
uniform lens: vec4f;
uniform range: vec3f;
uniform texel: vec2f;
fn pointAt(uv: vec2f) -> vec3f {
  // At the centre of the depth texel it falls in, as the GLSL pass does.
  let size = vec2i(textureDimensions(depthSampler, 0));
  let at = clamp(vec2i(floor(uv * vec2f(size))), vec2i(0), size - 1);
  let z = textureLoad(depthSampler, at, 0).r;
  let c = (vec2f(at) + 0.5) / vec2f(size);
  return vec3f((c * 2.0 - 1.0 - uniforms.lens.zw) / uniforms.lens.xy * z, z);
}
fn noise(pixel: vec2f) -> f32 { return fract(52.9829189 * fract(dot(pixel, vec2f(0.06711056, 0.00583715)))); }
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let p = pointAt(input.vUV);
  if (p.z <= 0.0 || p.z >= uniforms.range.y * 0.999) {
    fragmentOutputs.color = vec4f(1.0);
    return fragmentOutputs;
  }
  let r = pointAt(input.vUV + vec2f(uniforms.texel.x, 0.0));
  let l = pointAt(input.vUV - vec2f(uniforms.texel.x, 0.0));
  let u = pointAt(input.vUV + vec2f(0.0, uniforms.texel.y));
  let b = pointAt(input.vUV - vec2f(0.0, uniforms.texel.y));
  var dx = p - l;
  if (abs(r.z - p.z) < abs(p.z - l.z)) { dx = r - p; }
  var dy = p - b;
  if (abs(u.z - p.z) < abs(p.z - b.z)) { dy = u - p; }
  var n = normalize(cross(dx, dy));
  if (dot(n, p) > 0.0) { n = -n; }
  let reach = ${f(AMBIENT_OCCLUSION.radius)} * uniforms.lens.y / p.z * 0.5;
  let turn = noise(floor(fragmentInputs.position.xy)) * 6.2831853;
  var occluded = 0.0;
  for (var i = 0; i < ${AMBIENT_OCCLUSION.samples}; i++) {
    let k = (f32(i) + 0.5) / ${f(AMBIENT_OCCLUSION.samples)};
    let a = turn + f32(i) * 2.3999632;
    let at = input.vUV + vec2f(cos(a), sin(a)) * reach * sqrt(k);
    let q = pointAt(at) - p;
    let d = length(q);
    let rise = max(0.0, dot(n, q) / max(d, 1e-4) - ${f(AMBIENT_OCCLUSION.bias)});
    occluded += rise * clamp(1.0 - d / ${f(AMBIENT_OCCLUSION.radius * 2)}, 0.0, 1.0);
  }
  var ao = clamp(1.0 - occluded / ${f(AMBIENT_OCCLUSION.samples)} * ${f(AMBIENT_OCCLUSION.strength)}, 0.0, 1.0);
  ao = mix(ao, 1.0, clamp(p.z / uniforms.range.z, 0.0, 1.0));
  fragmentOutputs.color = vec4f(ao, ao, ao, 1.0);
}
`;

const COMBINE_WGSL = `
varying vUV: vec2f;
var textureSamplerSampler: sampler;
var textureSampler: texture_2d<f32>;
var sceneSamplerSampler: sampler;
var sceneSampler: texture_2d<f32>;
var depthSampler: texture_2d<f32>;
uniform aoTexel: vec2f;
fn depthAt(uv: vec2f) -> f32 {
  let size = vec2i(textureDimensions(depthSampler, 0));
  return textureLoad(depthSampler, clamp(vec2i(uv * vec2f(size)), vec2i(0), size - 1), 0).r;
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let z = depthAt(input.vUV);
  var sum = 0.0;
  var weight = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let at = input.vUV + vec2f(f32(x), f32(y)) * uniforms.aoTexel;
      let w = 1.0 / (1e-3 + abs(depthAt(at) - z) * 8.0);
      sum += textureSampleLevel(textureSampler, textureSamplerSampler, at, 0.0).r * w;
      weight += w;
    }
  }
  let colour = textureSampleLevel(sceneSampler, sceneSamplerSampler, input.vUV, 0.0);
  fragmentOutputs.color = vec4f(colour.rgb * (sum / weight), colour.a);
}
`;

export function createAmbientOcclusion(scene: Scene, camera: Camera, opts: { engineKind?: string } = {}): AmbientOcclusionHandle {
  const engine = scene.getEngine();
  const wgsl = opts.engineKind === 'webgpu';
  const language = wgsl ? ShaderLanguage.WGSL : ShaderLanguage.GLSL;
  const store = wgsl ? ShaderStore.ShadersStoreWGSL : ShaderStore.ShadersStore;
  store[`${PICTURE}PixelShader`] ??= wgsl ? PICTURE_WGSL : PICTURE_GLSL;
  store[`${AO}PixelShader`] ??= wgsl ? AO_WGSL : AO_GLSL;
  store[`${COMBINE}PixelShader`] ??= wgsl ? COMBINE_WGSL : COMBINE_GLSL;

  const floats = engine.getCaps().textureFloatRender ? Constants.TEXTURETYPE_FLOAT : Constants.TEXTURETYPE_HALF_FLOAT;
  const depth = new DepthRenderer(scene, floats, camera, false, Constants.TEXTURE_NEAREST_SAMPLINGMODE, true, 'view-ambient-occlusion-depth');
  const depthMap = depth.getDepthMap();
  scene.customRenderTargets.push(depthMap);

  const picture = new PostProcess(PICTURE, PICTURE, {
    camera,
    engine,
    size: 1,
    samplingMode: Constants.TEXTURE_BILINEAR_SAMPLINGMODE,
    textureType: Constants.TEXTURETYPE_HALF_FLOAT,
    shaderLanguage: language,
  });
  const pictureSamples = Math.max(1, Math.min(AMBIENT_OCCLUSION.pictureSamples, engine.getCaps().maxMSAASamples ?? 1));
  const ao = new PostProcess(AO, AO, {
    camera,
    engine,
    size: AMBIENT_OCCLUSION.ratio,
    uniforms: ['lens', 'range', 'texel'],
    samplers: ['depthSampler'],
    samplingMode: Constants.TEXTURE_BILINEAR_SAMPLINGMODE,
    shaderLanguage: language,
  });
  const combine = new PostProcess(COMBINE, COMBINE, {
    camera,
    engine,
    size: AMBIENT_OCCLUSION.ratio,
    uniforms: ['aoTexel'],
    samplers: ['sceneSampler', 'depthSampler'],
    samplingMode: Constants.TEXTURE_BILINEAR_SAMPLINGMODE,
    shaderLanguage: language,
  });

  ao.onApplyObservable.add((effect: Effect) => {
    const projection = camera.getProjectionMatrix();
    effect.setTexture('depthSampler', depthMap);
    // The perspective's scale and its centre's offset, to find each pixel's point again from its depth.
    effect.setFloat4('lens', projection.m[0]!, projection.m[5]!, projection.m[8]!, projection.m[9]!);
    effect.setFloat3('range', camera.minZ, camera.maxZ, AMBIENT_OCCLUSION.fade);
    effect.setFloat2('texel', 1 / Math.max(1, depthMap.getSize().width), 1 / Math.max(1, depthMap.getSize().height));
  });
  combine.onApplyObservable.add((effect: Effect) => {
    // The picture pass's input is the scene as drawn, at full size (its output feeds the half-size pass).
    effect.setTextureFromPostProcess('sceneSampler', picture);
    effect.setTexture('depthSampler', depthMap);
    // The occlusion as drawn: into this pass's own texture.
    effect.setFloat2('aoTexel', 1 / Math.max(1, combine.width), 1 / Math.max(1, combine.height));
  });

  // These passes stay after every other pass on the camera, and the picture takes samples only when it is the
  // first pass, the one the scene is drawn into.
  const mine: readonly PostProcess[] = [picture, ao, combine];
  const chain = (): PostProcess[] =>
    (camera as unknown as { _postProcesses: Array<PostProcess | null> })._postProcesses.filter((p): p is PostProcess => p !== null);
  const keepLast = (): void => {
    const list = chain();
    const from = list.indexOf(picture);
    if (from >= 0 && list.slice(from).some((p) => !mine.includes(p))) {
      for (const p of mine) camera.detachPostProcess(p);
      for (const p of mine) camera.attachPostProcess(p);
    }
    const samples = chain()[0] === picture ? pictureSamples : 1;
    if (picture.samples !== samples) picture.samples = samples;
  };
  keepLast();
  const order = scene.onBeforeCameraRenderObservable.add((drawing) => {
    if (drawing === camera) keepLast();
  });

  return {
    dispose() {
      scene.onBeforeCameraRenderObservable.remove(order);
      combine.dispose(camera);
      ao.dispose(camera);
      picture.dispose(camera);
      const at = scene.customRenderTargets.indexOf(depthMap);
      if (at >= 0) scene.customRenderTargets.splice(at, 1);
      depth.dispose();
    },
  };
}
