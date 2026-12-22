// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet's water, drawn moving and reflecting — CODE-SPLIT.
 *
 * A REGISTERED CHUNK MANIFEST MODULE (MANIFEST_MODULES and ALLOWLIST in
 * tooling/check-shader-imports.mjs): the import site of `MaterialPluginBase`
 * and the depth renderer for the water, loaded only by dynamic `import()` from
 * the planet view, so a world whose water neither moves nor reflects never
 * fetches it.
 *
 * A material plugin on every lit material named `water` (the far terrain's
 * and the blocks'). In its vertices the surface rises and falls with the tide
 * and, close to the eye, the swell (waterMotion.ts). In its fragments the
 * swell and the ripple lean it; it mirrors the sky where the reflected view
 * points, by Fresnel's share, with a sheen far off and the sun's glint, sharp
 * close to and spreading with distance; and it hides its bed as it deepens:
 * by the thickness of water before what lies behind it, where the visitor's
 * tier measures it (a depth map of the scene, without the water), or by a few
 * metres along the eye's slant where it does not. Where it measures it, the
 * shore shows too: foam where the water is shallow, breathing with the swell
 * and broken up by noise pushed about by the ripple, and the sun's caustics on
 * the bed seen through it. To an eye under it the surface shows the sky
 * through Snell's window and mirrors the water outside it. A second plugin,
 * on the ground, lays the caustics on the bed about an eye under the water.
 * Where the tier measures depth and traces it, the water mirrors what stands
 * over it, not only the sky: the reflected view is followed across the depth
 * map, and where it meets something drawn there the water shows the colour
 * drawn at that place the frame before (waterMirror.ts), from the temporal
 * anti-aliasing's last picture where it runs, or from a picture the water
 * keeps on the camera itself where it does not.
 * The sky is three colours
 * and the glint, which the planet view works out from the air each frame. A
 * physically based material's colour is linear and a standard one's is not,
 * so the sky goes into each as it keeps colour.
 *
 * The swell's and the ripple's sums are written out from the reference's own
 * tables, so the two cannot drift apart. As skyChunk.ts does, the code is
 * written in WGSL for WebGPU and GLSL for WebGL2, chosen by the material's
 * shader language. The two are kept in step.
 */
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage';
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Frustum } from '@babylonjs/core/Maths/math.frustum';
import { Matrix } from '@babylonjs/core/Maths/math.vector';
import { PostProcess } from '@babylonjs/core/PostProcesses/postProcess';
import { ShaderStore } from '@babylonjs/core/Engines/shaderStore';
import { Constants } from '@babylonjs/core/Engines/constants';
import { ThinTexture } from '@babylonjs/core/Materials/Textures/thinTexture';
import type { InternalTexture } from '@babylonjs/core/Materials/Textures/internalTexture';
import type { RenderTargetWrapper } from '@babylonjs/core/Engines/renderTargetWrapper';
import type { Observer } from '@babylonjs/core/Misc/observable';
import '@babylonjs/core/Rendering/depthRendererSceneComponent';
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer';
import type { DepthRenderer } from '@babylonjs/core/Rendering/depthRenderer';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Scene } from '@babylonjs/core/scene';
import type { DrawnPicture, WaterReflectHandle, WaterReflectState } from './waterSky';
import { RIPPLE, SHORE, SWELL, SWELL_CREST } from './waterMotion';
import { MIRROR, mirrorMarch } from './waterMirror';
import { testCutoutsByTheirPicture } from './cutoutDepth';
import { materialArrivals } from './materialArrivals';
import { isAway, takePlugin } from './awayMaterials';
import { drawOrigin } from '../drawOrigin';

/** Every input the water takes, in both languages. */
export const WATER_REFLECT_UNIFORMS = [
  'waterEye',
  'waterCentre',
  'waterSun',
  'waterZenith',
  'waterTowardSun',
  'waterAwaySun',
  'waterGlint',
  'waterStrength',
  'waterRipple',
  'waterTime',
  'waterWaveOrigin',
  'waterWaveEast',
  'waterWaveNorth',
  'waterWaves',
  'waterWaveLength',
  'waterWaveReach',
  'waterWaveBearing',
  'waterTide',
  'waterTideRange',
  'waterShallowFall',
  'waterClarity',
  'waterScreen',
  'waterForward',
  'waterFoam',
  'waterFoamWidth',
  'waterCaustics',
  'waterUnder',
  'waterEyeUnder',
  'waterFocal',
  'waterFogDensity',
  'mirrorNow',
  'mirrorBefore',
  'mirrorStrength',
  'mirrorSteps',
  'mirrorGrowth',
  'mirrorFirst',
] as const;

/** A number as both languages write a float. */
const f = (x: number): string => (Number.isInteger(x) ? x.toFixed(1) : String(x));

const UNIFORMS_GLSL = `#ifdef WATERREFLECT
uniform vec3 waterEye;
uniform vec3 waterCentre;
uniform vec3 waterSun;
uniform vec3 waterZenith;
uniform vec3 waterTowardSun;
uniform vec3 waterAwaySun;
uniform vec3 waterGlint;
uniform float waterStrength;
uniform float waterRipple;
uniform float waterTime;
uniform vec3 waterWaveOrigin;
uniform vec3 waterWaveEast;
uniform vec3 waterWaveNorth;
uniform float waterWaves;
uniform float waterWaveLength;
uniform float waterWaveReach;
uniform float waterWaveBearing;
uniform float waterTide;
uniform float waterTideRange;
uniform float waterShallowFall;
uniform float waterClarity;
uniform vec2 waterScreen;
uniform vec3 waterForward;
uniform float waterFoam;
uniform float waterFoamWidth;
uniform float waterCaustics;
uniform vec3 waterUnder;
uniform float waterEyeUnder;
uniform float waterFocal;
uniform float waterFogDensity;
uniform mat4 mirrorNow;
uniform mat4 mirrorBefore;
uniform float mirrorStrength;
uniform float mirrorSteps;
uniform float mirrorGrowth;
uniform float mirrorFirst;
#endif
`;

const UNIFORMS_WGSL = `#ifdef WATERREFLECT
uniform waterEye: vec3f;
uniform waterCentre: vec3f;
uniform waterSun: vec3f;
uniform waterZenith: vec3f;
uniform waterTowardSun: vec3f;
uniform waterAwaySun: vec3f;
uniform waterGlint: vec3f;
uniform waterStrength: f32;
uniform waterRipple: f32;
uniform waterTime: f32;
uniform waterWaveOrigin: vec3f;
uniform waterWaveEast: vec3f;
uniform waterWaveNorth: vec3f;
uniform waterWaves: f32;
uniform waterWaveLength: f32;
uniform waterWaveReach: f32;
uniform waterWaveBearing: f32;
uniform waterTide: f32;
uniform waterTideRange: f32;
uniform waterShallowFall: f32;
uniform waterClarity: f32;
uniform waterScreen: vec2f;
uniform waterForward: vec3f;
uniform waterFoam: f32;
uniform waterFoamWidth: f32;
uniform waterCaustics: f32;
uniform waterUnder: vec3f;
uniform waterEyeUnder: f32;
uniform waterFocal: f32;
uniform waterFogDensity: f32;
uniform mirrorNow: mat4x4f;
uniform mirrorBefore: mat4x4f;
uniform mirrorStrength: f32;
uniform mirrorSteps: f32;
uniform mirrorGrowth: f32;
uniform mirrorFirst: f32;
#endif
`;

const SAMPLER_GLSL = `#ifdef WATERDEPTH
uniform sampler2D waterDepthMap;
#endif
#ifdef WATERMIRROR
uniform sampler2D waterMirrorFrame;
#endif
`;

const SAMPLER_WGSL = `#ifdef WATERDEPTH
var waterDepthMapSampler: sampler;
var waterDepthMap: texture_2d<f32>;
#endif
#ifdef WATERMIRROR
var waterMirrorFrameSampler: sampler;
var waterMirrorFrame: texture_2d<f32>;
#endif
`;

// ---- The waves, written out from the reference's tables (waterMotion.ts). ----

// The depth map is declared with the definitions: a plugin's uniform declarations carry no textures.

/** The swell's height sum and its slope sum, and the ripple's slope sum, in GLSL. */
function wavesGlsl(): string {
  const swellH = SWELL.map(
    ([share, bearing, height, phase]) => `  { float len = waterWaveLength * ${f(share)}; float k = 6.2831853 / len; h += ${f(height)} * len * sin(k * dot(rel, waterDir(${f(bearing)})) - sqrt(9.81 * k) * waterTime + ${f(phase)}); }`,
  ).join('\n');
  const swellS = SWELL.map(
    ([share, bearing, height, phase]) =>
      `  { float len = waterWaveLength * ${f(share)}; float k = 6.2831853 / len; vec3 d = waterDir(${f(bearing)}); s += d * (${f(height)} * len * k * cos(k * dot(rel, d) - sqrt(9.81 * k) * waterTime + ${f(phase)}) * waterSeen(len, distance)); }`,
  ).join('\n');
  const rippleS = RIPPLE.map(
    ([length, bearing, slope, phase]) =>
      `  { float k = 6.2831853 / ${f(length)}; vec3 d = waterDir(${f(bearing)}); s += d * (${f(slope)} * cos(k * dot(rel, d) - sqrt(9.81 * k) * waterTime + ${f(phase)}) * waterSeen(${f(length)}, distance)); }`,
  ).join('\n');
  return `
// A bearing, degrees clockwise from north off the swell's own, as a direction along the water.
vec3 waterDir(float offsetDeg) {
  float b = waterWaveBearing + radians(offsetDeg);
  return waterWaveNorth * cos(b) + waterWaveEast * sin(b);
}
// How much of a wave this long is left seen from this far: all close to, less as a pixel grows to span it.
float waterSeen(float len, float distance) {
  float r = distance * 0.0025 / len;
  return 1.0 / (1.0 + r * r);
}
float waterSwellHeight(vec3 p) {
  if (waterWaves <= 0.0) return 0.0;
  vec3 rel = p - waterWaveOrigin;
  float h = 0.0;
${swellH}
  return h * waterWaves;
}
float waterSwellCrest() {
  return waterWaves <= 0.0 ? 0.0 : ${f(SWELL_CREST)} * waterWaveLength * waterWaves;
}
// The swell's share left as the tide falls, so the two together sink the water no further than the deeper of them alone.
float waterSwellShare(float tide) {
  float trough = 2.0 * waterSwellCrest();
  if (trough <= 0.0) return 1.0;
  return clamp((max(waterTideRange, trough) + tide) / trough, 0.0, 1.0);
}
// How far the surface stands under its drawn level: the tide, and the swell with its crests at that level, close to the eye; far water lies at its drawn level.
// Where its depth to its bed is known (bed, metres; under 0 where not), it falls at most a share of it.
float waterRaiseAt(vec3 p, float distance, float bed) {
  float tide = waterTide * (1.0 - smoothstep(300.0, 1000.0, distance));
  float raise = tide + (waterSwellHeight(p) - waterSwellCrest()) * waterSwellShare(tide) * (1.0 - smoothstep(0.4 * waterWaveReach, waterWaveReach, distance));
  float most = max(waterTideRange, 2.0 * waterSwellCrest());
  return bed < 0.0 || most <= 0.0 ? raise : raise * clamp(waterShallowFall * bed / most, 0.0, 1.0);
}
vec3 waterSwellSlope(vec3 p, float distance) {
  vec3 s = vec3(0.0);
  if (waterWaves <= 0.0) return s;
  vec3 rel = p - waterWaveOrigin;
${swellS}
  return s * waterWaves;
}
vec3 waterRippleSlope(vec3 p, float distance) {
  vec3 s = vec3(0.0);
  if (waterRipple <= 0.0) return s;
  vec3 rel = p - waterWaveOrigin;
${rippleS}
  return s * waterRipple;
}`;
}

function wavesWgsl(): string {
  const swellH = SWELL.map(
    ([share, bearing, height, phase]) => `  { let len = uniforms.waterWaveLength * ${f(share)}; let k = 6.2831853 / len; h += ${f(height)} * len * sin(k * dot(rel, waterDir(${f(bearing)})) - sqrt(9.81 * k) * uniforms.waterTime + ${f(phase)}); }`,
  ).join('\n');
  const swellS = SWELL.map(
    ([share, bearing, height, phase]) =>
      `  { let len = uniforms.waterWaveLength * ${f(share)}; let k = 6.2831853 / len; let d = waterDir(${f(bearing)}); s += d * (${f(height)} * len * k * cos(k * dot(rel, d) - sqrt(9.81 * k) * uniforms.waterTime + ${f(phase)}) * waterSeen(len, distance)); }`,
  ).join('\n');
  const rippleS = RIPPLE.map(
    ([length, bearing, slope, phase]) =>
      `  { let k = 6.2831853 / ${f(length)}; let d = waterDir(${f(bearing)}); s += d * (${f(slope)} * cos(k * dot(rel, d) - sqrt(9.81 * k) * uniforms.waterTime + ${f(phase)}) * waterSeen(${f(length)}, distance)); }`,
  ).join('\n');
  return `
fn waterDir(offsetDeg: f32) -> vec3f {
  let b = uniforms.waterWaveBearing + radians(offsetDeg);
  return uniforms.waterWaveNorth * cos(b) + uniforms.waterWaveEast * sin(b);
}
fn waterSeen(len: f32, distance: f32) -> f32 {
  let r = distance * 0.0025 / len;
  return 1.0 / (1.0 + r * r);
}
fn waterSwellHeight(p: vec3f) -> f32 {
  if (uniforms.waterWaves <= 0.0) { return 0.0; }
  let rel = p - uniforms.waterWaveOrigin;
  var h: f32 = 0.0;
${swellH}
  return h * uniforms.waterWaves;
}
fn waterSwellCrest() -> f32 {
  if (uniforms.waterWaves <= 0.0) { return 0.0; }
  return ${f(SWELL_CREST)} * uniforms.waterWaveLength * uniforms.waterWaves;
}
fn waterSwellShare(tide: f32) -> f32 {
  let trough = 2.0 * waterSwellCrest();
  if (trough <= 0.0) { return 1.0; }
  return clamp((max(uniforms.waterTideRange, trough) + tide) / trough, 0.0, 1.0);
}
fn waterRaiseAt(p: vec3f, distance: f32, bed: f32) -> f32 {
  let tide = uniforms.waterTide * (1.0 - smoothstep(300.0, 1000.0, distance));
  let raise = tide + (waterSwellHeight(p) - waterSwellCrest()) * waterSwellShare(tide) * (1.0 - smoothstep(0.4 * uniforms.waterWaveReach, uniforms.waterWaveReach, distance));
  let most = max(uniforms.waterTideRange, 2.0 * waterSwellCrest());
  if (bed < 0.0 || most <= 0.0) { return raise; }
  return raise * clamp(uniforms.waterShallowFall * bed / most, 0.0, 1.0);
}
fn waterSwellSlope(p: vec3f, distance: f32) -> vec3f {
  var s = vec3f(0.0);
  if (uniforms.waterWaves <= 0.0) { return s; }
  let rel = p - uniforms.waterWaveOrigin;
${swellS}
  return s * uniforms.waterWaves;
}
fn waterRippleSlope(p: vec3f, distance: f32) -> vec3f {
  var s = vec3f(0.0);
  if (uniforms.waterRipple <= 0.0) { return s; }
  let rel = p - uniforms.waterWaveOrigin;
${rippleS}
  return s * uniforms.waterRipple;
}`;
}

// ---- The shore, written out from the reference (waterMotion.ts): pure functions, shared by the water and its bed. ----

const S = SHORE;

const SHORE_GLSL = `
// A cell's random number, 0 to 1, and a second one.
float waterHash(vec2 c) {
  return fract(sin(c.x * 127.1 + c.y * 311.7) * 43758.5453);
}
vec2 waterHash2(vec2 c) {
  return vec2(waterHash(c), fract(sin(c.x * 269.5 + c.y * 183.3) * 43758.5453));
}
float waterValueNoise(vec2 q) {
  vec2 i = floor(q);
  vec2 f = q - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(waterHash(i), waterHash(i + vec2(1.0, 0.0)), u.x), mix(waterHash(i + vec2(0.0, 1.0)), waterHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
// The foam's breakup, drifting with the waves' clock.
float waterFoamNoise(vec2 q, float t) {
  return 0.65 * waterValueNoise(q * 2.3 + vec2(t * 0.15, 0.0)) + 0.35 * waterValueNoise(q * 5.9 + vec2(-t * 0.23, t * 0.11));
}
// How much foam lies on water this deep: whole at the waterline, breaking into patches toward the band's edge.
float waterFoamAt(float depth, float foam, float width, float swell, float noise, float distance) {
  if (foam <= 0.0 || depth < 0.0) return 0.0;
  float w = max(1e-3, width * (1.0 + ${f(S.foamSwellBreath)} * swell));
  float t = min(1.0, depth / w);
  return min(1.0, foam * smoothstep(t, t + ${f(S.foamSoft)}, noise)) * (1.0 - smoothstep(${f(S.foamFromM)}, ${f(S.foamToM)}, distance));
}
// One web of the caustics: the edges between moving cells, warped so they do not lie straight.
float waterCausticWeb(vec2 q, float t) {
  vec2 p = q + 0.25 * vec2(sin(q.y * 1.7 + t * 0.8), sin(q.x * 1.9 - t * 0.6));
  vec2 c = floor(p);
  vec2 fr = p - c;
  float d1 = 8.0;
  float d2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 o = vec2(float(i), float(j));
      vec2 h = waterHash2(c + o);
      vec2 pt = o + 0.5 + 0.4 * sin(t * (0.6 + 0.5 * h) + 6.2831 * h);
      float d = length(pt - fr);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
    }
  }
  return exp(-(d2 - d1) * ${f(S.causticSharpness)});
}
// The sun's caustics on a bed: two webs of different sizes, moving at different speeds, laid over each other.
float waterCausticPattern(vec2 xy, float t) {
  vec2 q = xy / ${f(S.causticCellM)};
  return min(1.0, 0.7 * (waterCausticWeb(q, t) + waterCausticWeb(q * 1.6 + vec2(3.1, 7.7), t * 1.3)));
}
// How much of the caustics shows on a bed this deep, seen from this far.
float waterCausticFade(float under, float far) {
  if (under <= 0.0) return 0.0;
  return smoothstep(0.0, ${f(S.causticShallowM)}, under) * exp(under * (-1.0 / ${f(S.causticDepthM)})) * (1.0 - smoothstep(${f(S.causticFromM)}, ${f(S.causticToM)}, far));
}`;

const SHORE_WGSL = `
fn waterHash(c: vec2f) -> f32 {
  return fract(sin(c.x * 127.1 + c.y * 311.7) * 43758.5453);
}
fn waterHash2(c: vec2f) -> vec2f {
  return vec2f(waterHash(c), fract(sin(c.x * 269.5 + c.y * 183.3) * 43758.5453));
}
fn waterValueNoise(q: vec2f) -> f32 {
  let i = floor(q);
  let f = q - i;
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(waterHash(i), waterHash(i + vec2f(1.0, 0.0)), u.x), mix(waterHash(i + vec2f(0.0, 1.0)), waterHash(i + vec2f(1.0, 1.0)), u.x), u.y);
}
fn waterFoamNoise(q: vec2f, t: f32) -> f32 {
  return 0.65 * waterValueNoise(q * 2.3 + vec2f(t * 0.15, 0.0)) + 0.35 * waterValueNoise(q * 5.9 + vec2f(-t * 0.23, t * 0.11));
}
fn waterFoamAt(depth: f32, foam: f32, width: f32, swell: f32, noise: f32, distance: f32) -> f32 {
  if (foam <= 0.0 || depth < 0.0) { return 0.0; }
  let w = max(1e-3, width * (1.0 + ${f(S.foamSwellBreath)} * swell));
  let t = min(1.0, depth / w);
  return min(1.0, foam * smoothstep(t, t + ${f(S.foamSoft)}, noise)) * (1.0 - smoothstep(${f(S.foamFromM)}, ${f(S.foamToM)}, distance));
}
fn waterCausticWeb(q: vec2f, t: f32) -> f32 {
  let p = q + 0.25 * vec2f(sin(q.y * 1.7 + t * 0.8), sin(q.x * 1.9 - t * 0.6));
  let c = floor(p);
  let fr = p - c;
  var d1: f32 = 8.0;
  var d2: f32 = 8.0;
  for (var j: i32 = -1; j <= 1; j++) {
    for (var i: i32 = -1; i <= 1; i++) {
      let o = vec2f(f32(i), f32(j));
      let h = waterHash2(c + o);
      let pt = o + 0.5 + 0.4 * sin(t * (0.6 + 0.5 * h) + 6.2831 * h);
      let d = length(pt - fr);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
    }
  }
  return exp(-(d2 - d1) * ${f(S.causticSharpness)});
}
fn waterCausticPattern(xy: vec2f, t: f32) -> f32 {
  let q = xy / ${f(S.causticCellM)};
  return min(1.0, 0.7 * (waterCausticWeb(q, t) + waterCausticWeb(q * 1.6 + vec2f(3.1, 7.7), t * 1.3)));
}
fn waterCausticFade(under: f32, far: f32) -> f32 {
  if (under <= 0.0) { return 0.0; }
  return smoothstep(0.0, ${f(S.causticShallowM)}, under) * exp(under * (-1.0 / ${f(S.causticDepthM)})) * (1.0 - smoothstep(${f(S.causticFromM)}, ${f(S.causticToM)}, far));
}`;

/** Metres across the footprint the water's depth is read over, the most pixels its reach may span, and how much deeper than the
 * centre a neighbour may count, so a neighbour off the water's edge does not fill the shore with depth. */
const FOOTPRINT_M = 1.2;
const FOOTPRINT_MAX_PX = 96;
const FOOTPRINT_CAP_M = 1;

/** How strongly the caustics light what they fall on: on the bed seen through the water, and on the ground under an eye in it. */
const CAUSTIC_GAIN_THROUGH = 0.6;
const CAUSTIC_GAIN_UNDER = 2.5;

const DEFINITIONS_GLSL = `#ifdef WATERREFLECT
${SAMPLER_GLSL}${wavesGlsl()}${SHORE_GLSL}
// Up from the planet's centre, leaned by the swell's and the ripple's slope here.
vec3 waterNormalFrom(vec3 p, vec3 s) {
  vec3 n = normalize(p - waterCentre);
  s -= n * dot(s, n);
  return normalize(n - s);
}
// The surface seen from under it: the sky through a window over the eye, which Snell's law makes, the sun in it, and outside
// the window the water under the surface mirrored whole. Opaque: the world over the water is not seen straight through it.
vec4 waterFromBelow(vec3 n, vec3 v, float linearSpace) {
  float c = clamp(-dot(v, n), 0.0, 1.0);
  float inWindow = smoothstep(${f(S.windowCos)} - 0.04, ${f(S.windowCos)} + 0.04, c);
  vec3 sky = mix(mix(waterAwaySun, waterTowardSun, 0.5), waterZenith, c);
  vec3 under = waterUnder;
  vec3 sun = waterGlint;
  if (linearSpace > 0.5) {
    sky = pow(sky, vec3(2.2));
    under = pow(under, vec3(2.2));
    sun = pow(sun, vec3(2.2));
  }
  // Toward the window's edge, more of the light is mirrored back down, all of it past the edge.
  float through = inWindow * (1.0 - pow(1.0 - (c - ${f(S.windowCos)}) / (1.0 - ${f(S.windowCos)}), 3.0) * 0.6);
  float glint = pow(max(dot(-v, normalize(waterSun)), 0.0), 300.0) * 3.0 * inWindow;
  return vec4(mix(under, sky, clamp(through, 0.0, 1.0)) + sun * glint, 1.0);
}
// How much water the eye looks through here before what lies behind it.
#ifdef WATERDEPTH
// The water's thickness to what lies behind the pixel at frag, no more than cap: a neighbour off the water's edge counts as cap.
float waterDepthAt(vec2 frag, float here, float distance, float cap) {
  float behind = texture2D(waterDepthMap, frag / waterScreen).r;
  if (behind <= 0.0) return cap;
  return min(max(behind - here, 0.0) * distance / here, cap);
}
#endif
#ifdef WATERMIRROR
// How much of the mirror a place on the screen keeps: none at the screen's edges, all of it a little way in.
float waterMirrorEdge(vec2 uv) {
  return smoothstep(0.0, ${f(MIRROR.edge)}, min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y)));
}
bool waterMirrorOff(vec2 uv) {
  return uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0;
}
// What the view reflected at the water point p, along r, meets on the screen (waterMirror.ts mirrorTrace): its colour drawn
// the frame before, and how much of it is kept; nothing where the ray leaves the screen, turns into the water or meets nothing.
// Points are taken relative to the eye, where the scene's numbers are fine.
vec4 waterMirrorAt(vec3 p, vec3 v, vec3 n, vec3 up, float distance, vec2 frag) {
  // The view reflected in the surface leaned by a share of the waves' lean (waterMirror.ts mirrorRay).
  vec3 nt = normalize(mix(up, n, ${f(MIRROR.lean)}));
  vec3 r = 2.0 * dot(v, nt) * nt - v;
  if (dot(r, up) <= 0.0) return vec4(0.0);
  vec3 q0 = p - waterEye;
  vec4 c0 = mirrorNow * vec4(q0, 1.0);
  if (c0.w <= 1e-4) return vec4(0.0);
  // A line stays a line through the projection: the ray's point t along it is c0 + cr t, before the divide.
  vec4 cr = mirrorNow * vec4(r, 0.0);
  vec2 n0 = c0.xy / c0.w;
  vec2 uv0 = frag / waterScreen;
  float stepM = max(${f(MIRROR.firstStepM)}, ${f(MIRROR.firstShare)} * distance) * mirrorFirst;
  float before = 0.0;
  float t = 0.0;
  for (int i = 0; i < ${MIRROR.steps}; i++) {
    if (float(i) >= mirrorSteps) break;
    t += stepM;
    vec4 c = c0 + cr * t;
    if (c.w <= 1e-4 || c.w > ${f(MIRROR.reachM)}) return vec4(0.0);
    vec2 uv = uv0 + (c.xy / c.w - n0) * 0.5;
    if (waterMirrorOff(uv)) return vec4(0.0);
    float drawn = texture2D(waterDepthMap, uv).r;
    if (drawn > 0.0 && c.w > drawn && c.w - drawn < max(${f(MIRROR.thickM)}, ${f(MIRROR.thickShare)} * stepM)) {
      // Met: halve the last step toward the meeting.
      float lo = before;
      float hi = t;
      for (int j = 0; j < ${MIRROR.refine}; j++) {
        float mid = (lo + hi) * 0.5;
        vec4 m = c0 + cr * mid;
        vec2 mu = uv0 + (m.xy / max(m.w, 1e-4) - n0) * 0.5;
        float md = waterMirrorOff(mu) ? 0.0 : texture2D(waterDepthMap, mu).r;
        if (m.w > 1e-4 && md > 0.0 && m.w > md) hi = mid; else lo = mid;
      }
      vec3 hit = q0 + r * hi;
      vec4 h = c0 + cr * hi;
      vec2 huv = uv0 + (h.xy / max(h.w, 1e-4) - n0) * 0.5;
      // Where it was drawn the frame before, on that frame's picture.
      vec4 b = mirrorBefore * vec4(hit, 1.0);
      if (b.w <= 1e-4) return vec4(0.0);
      vec2 buv = b.xy / b.w * 0.5 + 0.5;
      if (waterMirrorOff(buv)) return vec4(0.0);
      return vec4(texture2D(waterMirrorFrame, buv).rgb, waterMirrorEdge(huv) * waterMirrorEdge(buv));
    }
    before = t;
    stepM *= mirrorGrowth;
  }
  return vec4(0.0);
}
#endif
float waterThickness(vec3 p, float vn, float distance) {
  float assumed = 2.5 / max(vn, 0.1);
#ifdef WATERDEPTH
  float behind = texture2D(waterDepthMap, gl_FragCoord.xy / waterScreen).r;
  if (behind <= 0.0) return 1000.0;
  float here = max(dot(p - waterEye, waterForward), 1e-3);
  // Read over a footprint about ${f(FOOTPRINT_M)} m across, so a bed in block steps reads as a slope, not as squares.
  float r = clamp(${f(FOOTPRINT_M)} * 0.5 * waterFocal / here, 0.0, ${f(FOOTPRINT_MAX_PX)});
  float cap = waterDepthAt(gl_FragCoord.xy, here, distance, 1000.0) + ${f(FOOTPRINT_CAP_M)};
  vec2 c = gl_FragCoord.xy;
  // The pixel, and two rings of six about it, the inner turned between the outer's.
  float measured = (waterDepthAt(c, here, distance, cap) + waterDepthAt(c + vec2(1, 0.0) * r, here, distance, cap) + waterDepthAt(c + vec2(0.433, 0.25) * r, here, distance, cap) + waterDepthAt(c + vec2(0.5, 0.866) * r, here, distance, cap) + waterDepthAt(c + vec2(0.0, 0.5) * r, here, distance, cap) + waterDepthAt(c + vec2(-0.5, 0.866) * r, here, distance, cap) + waterDepthAt(c + vec2(-0.433, 0.25) * r, here, distance, cap) + waterDepthAt(c + vec2(-1, 0.0) * r, here, distance, cap) + waterDepthAt(c + vec2(-0.433, -0.25) * r, here, distance, cap) + waterDepthAt(c + vec2(-0.5, -0.866) * r, here, distance, cap) + waterDepthAt(c + vec2(0.0, -0.5) * r, here, distance, cap) + waterDepthAt(c + vec2(0.5, -0.866) * r, here, distance, cap) + waterDepthAt(c + vec2(0.433, -0.25) * r, here, distance, cap)) / 13.0;
  return mix(measured, assumed, smoothstep(250.0, 400.0, distance));
#else
  return assumed;
#endif
}
// The water's colour with the sky in it, and how opaque it is, before the shore.
vec4 waterMirrored(vec3 base, vec3 p, float alpha, float linearSpace, vec3 up, vec3 v, vec3 n, float vn, float distance, float deep, vec2 frag) {
  if (waterStrength <= 0.0) return vec4(base, max(alpha, deep));
  vec3 r = 2.0 * vn * n - v;
  float e = clamp(dot(r, up), 0.0, 1.0);
  vec3 s = normalize(waterSun);
  vec3 rh = r - up * dot(r, up);
  vec3 sh = s - up * dot(s, up);
  float toward = (length(rh) > 1e-4 && length(sh) > 1e-4) ? dot(normalize(rh), normalize(sh)) * 0.5 + 0.5 : 0.5;
  float c = clamp(vn, 0.0, 1.0);
  // Fresnel's share, and at the least a sheen of sky far off.
  float sheen = 0.15 * smoothstep(300.0, 3000.0, distance);
  float fr = waterStrength * max(0.02 + 0.98 * pow(1.0 - c, 5.0), sheen);
  // The glint: sharp close to, spread and dimmer far off, where many ripples catch the sun at once.
  float sharp = 900.0 / (1.0 + distance / 250.0);
  float glint = pow(max(dot(r, s), 0.0), sharp) * 6.0 * sqrt(sharp / 900.0) * waterStrength;
  vec3 horizon = mix(waterAwaySun, waterTowardSun, toward);
  vec3 sky = mix(horizon, waterZenith, sqrt(e));
  vec3 sun = waterGlint;
  if (linearSpace > 0.5) {
    sky = pow(sky, vec3(2.2));
    sun = pow(sun, vec3(2.2));
  }
#ifdef WATERMIRROR
  // What stands over the water, where the trace meets it, in place of the sky; it hides the sun's glint behind it.
  if (fr > ${f(MIRROR.minShare)} && distance < ${f(MIRROR.fadeToM)}) {
    vec4 m = waterMirrorAt(p, v, n, up, distance, frag);
    float keep = m.a * mirrorStrength * (1.0 - smoothstep(${f(MIRROR.fadeFromM)}, ${f(MIRROR.fadeToM)}, distance));
    vec3 seen = linearSpace > 0.5 ? pow(max(m.rgb, vec3(0.0)), vec3(2.2)) : m.rgb;
    sky = mix(sky, seen, keep);
    glint *= 1.0 - keep;
  }
#endif
  vec3 color = mix(base, sky, fr) + sun * glint;
  float g = max(waterGlint.r, max(waterGlint.g, waterGlint.b));
  return vec4(color, max(max(alpha + (1.0 - alpha) * fr, deep), min(1.0, glint * g)));
}
// The fog about an eye under the water, over the water itself: as thick as the world asks, toward the colour under it.
vec4 waterUnderFog(vec4 col, float distance, float linearSpace) {
  if (waterFogDensity <= 0.0) return col;
  vec3 fog = linearSpace > 0.5 ? pow(waterUnder, vec3(2.2)) : waterUnder;
  float seen = exp(-waterFogDensity * distance);
  return vec4(mix(fog, col.rgb, seen), mix(1.0, col.a, seen));
}
// The water's colour with the sky in it, and how opaque it is; linearSpace > 0.5 for a material whose colour is linear.
vec4 waterReflected(vec3 base, vec3 p, float alpha, float linearSpace) {
  vec3 up = normalize(p - waterCentre);
  vec3 toEye = waterEye - p;
  float distance = length(toEye);
  vec3 v = toEye / max(distance, 1e-6);
  vec3 slope = waterSwellSlope(p, distance) + waterRippleSlope(p, distance);
  vec3 n = waterNormalFrom(p, slope);
  // From below as the eye is under the water: judged once, at the eye, against the surface drawn there, and blended over a few
  // centimetres. Not each fragment against its own surface, which shows the swell near the eye from above and the far water,
  // lying at its drawn level, from below.
  vec4 below = waterEyeUnder > 0.0 ? waterFromBelow(n, v, linearSpace) : vec4(0.0);
  if (waterEyeUnder >= 1.0) return waterUnderFog(below, distance, linearSpace);
  float vn = dot(v, n);
  float vu = clamp(dot(v, up), 0.0, 1.0);
  float thick = waterThickness(p, vu, distance);
  float deep = 1.0 - exp(-thick / max(waterClarity, 0.001));
  vec4 col = waterMirrored(base, p, alpha, linearSpace, up, v, n, vn, distance, deep, gl_FragCoord.xy);
#ifdef WATERDEPTH
  // The shore, where the water's depth is measured: foam where it is shallow, and the sun's caustics on the bed seen through it.
  vec3 sunUp = waterGlint * clamp(dot(up, normalize(waterSun)), 0.0, 1.0);
  // Only on water the eye looks down on: level with it, its depth along the eye's line says nothing of the bed.
  float down = smoothstep(0.0, 0.01, dot(v, up));
  vec3 zenith = waterZenith;
  if (linearSpace > 0.5) {
    sunUp = pow(sunUp, vec3(2.2));
    zenith = pow(zenith, vec3(2.2));
  }
  if (waterFoam > 0.0 && distance < ${f(S.foamToM)}) {
    vec3 rel = p - waterWaveOrigin;
    vec2 xy = vec2(dot(rel, waterWaveEast), dot(rel, waterWaveNorth)) + vec2(dot(slope, waterWaveEast), dot(slope, waterWaveNorth)) * 1.5;
    float swell = clamp(waterSwellHeight(p) / max(waterSwellCrest(), 1e-4), -1.0, 1.0);
    float foam = waterFoamAt(thick * vu, waterFoam, waterFoamWidth, swell, waterFoamNoise(xy, waterTime), distance) * down;
    col = vec4(mix(col.rgb, min(zenith * 0.6 + sunUp * 0.9, vec3(1.0)), foam), max(col.a, foam));
  }
  if (waterCaustics > 0.0 && distance < ${f(S.causticToM)}) {
    vec3 bed = p - v * thick;
    float fade = waterCausticFade(thick * vu, distance) * waterCaustics * down;
    if (fade > 0.0) {
      vec3 rb = bed - waterWaveOrigin;
      float c = waterCausticPattern(vec2(dot(rb, waterWaveEast), dot(rb, waterWaveNorth)), waterTime);
      // Light added to the bed, which shows through as much as the water lets it.
      col.rgb += sunUp * (c * fade * ${f(CAUSTIC_GAIN_THROUGH)}) * (1.0 - col.a) / max(col.a, 0.05);
    }
  }
#endif
  if (waterEyeUnder > 0.0) col = mix(col, below, waterEyeUnder);
  return waterUnderFog(col, distance, linearSpace);
}
#endif
`;

const DEFINITIONS_WGSL = `#ifdef WATERREFLECT
${SAMPLER_WGSL}${wavesWgsl()}${SHORE_WGSL}
fn waterNormalFrom(p: vec3f, slope: vec3f) -> vec3f {
  let n = normalize(p - uniforms.waterCentre);
  var s = slope;
  s -= n * dot(s, n);
  return normalize(n - s);
}
fn waterFromBelow(n: vec3f, v: vec3f, linearSpace: f32) -> vec4f {
  let c = clamp(-dot(v, n), 0.0, 1.0);
  let inWindow = smoothstep(${f(S.windowCos)} - 0.04, ${f(S.windowCos)} + 0.04, c);
  var sky = mix(mix(uniforms.waterAwaySun, uniforms.waterTowardSun, 0.5), uniforms.waterZenith, c);
  var under = uniforms.waterUnder;
  var sun = uniforms.waterGlint;
  if (linearSpace > 0.5) {
    sky = pow(sky, vec3f(2.2));
    under = pow(under, vec3f(2.2));
    sun = pow(sun, vec3f(2.2));
  }
  let through = inWindow * (1.0 - pow(1.0 - (c - ${f(S.windowCos)}) / (1.0 - ${f(S.windowCos)}), 3.0) * 0.6);
  let glint = pow(max(dot(-v, normalize(uniforms.waterSun)), 0.0), 300.0) * 3.0 * inWindow;
  return vec4f(mix(under, sky, clamp(through, 0.0, 1.0)) + sun * glint, 1.0);
}
#ifdef WATERDEPTH
fn waterDepthAt(frag: vec2f, here: f32, distance: f32, cap: f32) -> f32 {
  let behind = textureSampleLevel(waterDepthMap, waterDepthMapSampler, frag / uniforms.waterScreen, 0.0).r;
  if (behind <= 0.0) { return cap; }
  return min(max(behind - here, 0.0) * distance / here, cap);
}
#endif
#ifdef WATERMIRROR
fn waterMirrorEdge(uv: vec2f) -> f32 {
  return smoothstep(0.0, ${f(MIRROR.edge)}, min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y)));
}
fn waterMirrorOff(uv: vec2f) -> bool {
  return uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0;
}
fn waterMirrorAt(p: vec3f, v: vec3f, n: vec3f, up: vec3f, distance: f32, frag: vec2f) -> vec4f {
  let nt = normalize(mix(up, n, ${f(MIRROR.lean)}));
  let r = 2.0 * dot(v, nt) * nt - v;
  if (dot(r, up) <= 0.0) { return vec4f(0.0); }
  let q0 = p - uniforms.waterEye;
  let c0 = uniforms.mirrorNow * vec4f(q0, 1.0);
  if (c0.w <= 1e-4) { return vec4f(0.0); }
  let cr = uniforms.mirrorNow * vec4f(r, 0.0);
  let n0 = c0.xy / c0.w;
  let uv0 = frag / uniforms.waterScreen;
  var stepM = max(${f(MIRROR.firstStepM)}, ${f(MIRROR.firstShare)} * distance) * uniforms.mirrorFirst;
  var before: f32 = 0.0;
  var t: f32 = 0.0;
  for (var i: i32 = 0; i < ${MIRROR.steps}; i++) {
    if (f32(i) >= uniforms.mirrorSteps) { break; }
    t += stepM;
    let c = c0 + cr * t;
    if (c.w <= 1e-4 || c.w > ${f(MIRROR.reachM)}) { return vec4f(0.0); }
    let uv = uv0 + (c.xy / c.w - n0) * 0.5;
    if (waterMirrorOff(uv)) { return vec4f(0.0); }
    let drawn = textureSampleLevel(waterDepthMap, waterDepthMapSampler, uv, 0.0).r;
    if (drawn > 0.0 && c.w > drawn && c.w - drawn < max(${f(MIRROR.thickM)}, ${f(MIRROR.thickShare)} * stepM)) {
      var lo = before;
      var hi = t;
      for (var j: i32 = 0; j < ${MIRROR.refine}; j++) {
        let mid = (lo + hi) * 0.5;
        let m = c0 + cr * mid;
        let mu = uv0 + (m.xy / max(m.w, 1e-4) - n0) * 0.5;
        var md: f32 = 0.0;
        if (!waterMirrorOff(mu)) { md = textureSampleLevel(waterDepthMap, waterDepthMapSampler, mu, 0.0).r; }
        if (m.w > 1e-4 && md > 0.0 && m.w > md) { hi = mid; } else { lo = mid; }
      }
      let hit = q0 + r * hi;
      let h = c0 + cr * hi;
      let huv = uv0 + (h.xy / max(h.w, 1e-4) - n0) * 0.5;
      let b = uniforms.mirrorBefore * vec4f(hit, 1.0);
      if (b.w <= 1e-4) { return vec4f(0.0); }
      let buv = b.xy / b.w * 0.5 + 0.5;
      if (waterMirrorOff(buv)) { return vec4f(0.0); }
      return vec4f(textureSampleLevel(waterMirrorFrame, waterMirrorFrameSampler, buv, 0.0).rgb, waterMirrorEdge(huv) * waterMirrorEdge(buv));
    }
    before = t;
    stepM *= uniforms.mirrorGrowth;
  }
  return vec4f(0.0);
}
#endif
fn waterThickness(p: vec3f, vn: f32, distance: f32, frag: vec2f) -> f32 {
  let assumed = 2.5 / max(vn, 0.1);
#ifdef WATERDEPTH
  let behind = textureSampleLevel(waterDepthMap, waterDepthMapSampler, frag / uniforms.waterScreen, 0.0).r;
  if (behind <= 0.0) { return 1000.0; }
  let here = max(dot(p - uniforms.waterEye, uniforms.waterForward), 1e-3);
  let r = clamp(${f(FOOTPRINT_M)} * 0.5 * uniforms.waterFocal / here, 0.0, ${f(FOOTPRINT_MAX_PX)});
  let cap = waterDepthAt(frag, here, distance, 1000.0) + ${f(FOOTPRINT_CAP_M)};
  let measured = (waterDepthAt(frag, here, distance, cap) + waterDepthAt(frag + vec2f(1, 0.0) * r, here, distance, cap) + waterDepthAt(frag + vec2f(0.433, 0.25) * r, here, distance, cap) + waterDepthAt(frag + vec2f(0.5, 0.866) * r, here, distance, cap) + waterDepthAt(frag + vec2f(0.0, 0.5) * r, here, distance, cap) + waterDepthAt(frag + vec2f(-0.5, 0.866) * r, here, distance, cap) + waterDepthAt(frag + vec2f(-0.433, 0.25) * r, here, distance, cap) + waterDepthAt(frag + vec2f(-1, 0.0) * r, here, distance, cap) + waterDepthAt(frag + vec2f(-0.433, -0.25) * r, here, distance, cap) + waterDepthAt(frag + vec2f(-0.5, -0.866) * r, here, distance, cap) + waterDepthAt(frag + vec2f(0.0, -0.5) * r, here, distance, cap) + waterDepthAt(frag + vec2f(0.5, -0.866) * r, here, distance, cap) + waterDepthAt(frag + vec2f(0.433, -0.25) * r, here, distance, cap)) / 13.0;
  return mix(measured, assumed, smoothstep(250.0, 400.0, distance));
#else
  return assumed;
#endif
}
fn waterMirrored(base: vec3f, p: vec3f, alpha: f32, linearSpace: f32, up: vec3f, v: vec3f, n: vec3f, vn: f32, distance: f32, deep: f32, frag: vec2f) -> vec4f {
  if (uniforms.waterStrength <= 0.0) { return vec4f(base, max(alpha, deep)); }
  let r = 2.0 * vn * n - v;
  let e = clamp(dot(r, up), 0.0, 1.0);
  let s = normalize(uniforms.waterSun);
  let rh = r - up * dot(r, up);
  let sh = s - up * dot(s, up);
  var toward: f32 = 0.5;
  if (length(rh) > 1e-4 && length(sh) > 1e-4) { toward = dot(normalize(rh), normalize(sh)) * 0.5 + 0.5; }
  let c = clamp(vn, 0.0, 1.0);
  let sheen = 0.15 * smoothstep(300.0, 3000.0, distance);
  let fr = uniforms.waterStrength * max(0.02 + 0.98 * pow(1.0 - c, 5.0), sheen);
  let sharp = 900.0 / (1.0 + distance / 250.0);
  var glint = pow(max(dot(r, s), 0.0), sharp) * 6.0 * sqrt(sharp / 900.0) * uniforms.waterStrength;
  let horizon = mix(uniforms.waterAwaySun, uniforms.waterTowardSun, toward);
  var sky = mix(horizon, uniforms.waterZenith, sqrt(e));
  var sun = uniforms.waterGlint;
  if (linearSpace > 0.5) {
    sky = pow(sky, vec3f(2.2));
    sun = pow(sun, vec3f(2.2));
  }
#ifdef WATERMIRROR
  if (fr > ${f(MIRROR.minShare)} && distance < ${f(MIRROR.fadeToM)}) {
    let m = waterMirrorAt(p, v, n, up, distance, frag);
    let keep = m.a * uniforms.mirrorStrength * (1.0 - smoothstep(${f(MIRROR.fadeFromM)}, ${f(MIRROR.fadeToM)}, distance));
    var seen = m.rgb;
    if (linearSpace > 0.5) { seen = pow(max(m.rgb, vec3f(0.0)), vec3f(2.2)); }
    sky = mix(sky, seen, keep);
    glint *= 1.0 - keep;
  }
#endif
  let color = mix(base, sky, fr) + sun * glint;
  let g = max(uniforms.waterGlint.r, max(uniforms.waterGlint.g, uniforms.waterGlint.b));
  return vec4f(color, max(max(alpha + (1.0 - alpha) * fr, deep), min(1.0, glint * g)));
}
fn waterUnderFog(col: vec4f, distance: f32, linearSpace: f32) -> vec4f {
  if (uniforms.waterFogDensity <= 0.0) { return col; }
  var fog = uniforms.waterUnder;
  if (linearSpace > 0.5) { fog = pow(fog, vec3f(2.2)); }
  let seen = exp(-uniforms.waterFogDensity * distance);
  return vec4f(mix(fog, col.rgb, seen), mix(1.0, col.a, seen));
}
fn waterReflected(base: vec3f, p: vec3f, alpha: f32, linearSpace: f32, frag: vec2f) -> vec4f {
  let up = normalize(p - uniforms.waterCentre);
  let toEye = uniforms.waterEye - p;
  let distance = length(toEye);
  let v = toEye / max(distance, 1e-6);
  let slope = waterSwellSlope(p, distance) + waterRippleSlope(p, distance);
  let n = waterNormalFrom(p, slope);
  var below = vec4f(0.0);
  if (uniforms.waterEyeUnder > 0.0) { below = waterFromBelow(n, v, linearSpace); }
  if (uniforms.waterEyeUnder >= 1.0) { return waterUnderFog(below, distance, linearSpace); }
  let vn = dot(v, n);
  let vu = clamp(dot(v, up), 0.0, 1.0);
  let thick = waterThickness(p, vu, distance, frag);
  let deep = 1.0 - exp(-thick / max(uniforms.waterClarity, 0.001));
  var col = waterMirrored(base, p, alpha, linearSpace, up, v, n, vn, distance, deep, frag);
#ifdef WATERDEPTH
  var sunUp = uniforms.waterGlint * clamp(dot(up, normalize(uniforms.waterSun)), 0.0, 1.0);
  let down = smoothstep(0.0, 0.01, dot(v, up));
  var zenith = uniforms.waterZenith;
  if (linearSpace > 0.5) {
    sunUp = pow(sunUp, vec3f(2.2));
    zenith = pow(zenith, vec3f(2.2));
  }
  if (uniforms.waterFoam > 0.0 && distance < ${f(S.foamToM)}) {
    let rel = p - uniforms.waterWaveOrigin;
    let xy = vec2f(dot(rel, uniforms.waterWaveEast), dot(rel, uniforms.waterWaveNorth)) + vec2f(dot(slope, uniforms.waterWaveEast), dot(slope, uniforms.waterWaveNorth)) * 1.5;
    let swell = clamp(waterSwellHeight(p) / max(waterSwellCrest(), 1e-4), -1.0, 1.0);
    let foam = waterFoamAt(thick * vu, uniforms.waterFoam, uniforms.waterFoamWidth, swell, waterFoamNoise(xy, uniforms.waterTime), distance) * down;
    col = vec4f(mix(col.rgb, min(zenith * 0.6 + sunUp * 0.9, vec3f(1.0)), foam), max(col.a, foam));
  }
  if (uniforms.waterCaustics > 0.0 && distance < ${f(S.causticToM)}) {
    let bed = p - v * thick;
    let fade = waterCausticFade(thick * vu, distance) * uniforms.waterCaustics * down;
    if (fade > 0.0) {
      let rb = bed - uniforms.waterWaveOrigin;
      let c = waterCausticPattern(vec2f(dot(rb, uniforms.waterWaveEast), dot(rb, uniforms.waterWaveNorth)), uniforms.waterTime);
      col = vec4f(col.rgb + sunUp * (c * fade * ${f(CAUSTIC_GAIN_THROUGH)}) * (1.0 - col.a) / max(col.a, 0.05), col.a);
    }
  }
#endif
  if (uniforms.waterEyeUnder > 0.0) { col = mix(col, below, uniforms.waterEyeUnder); }
  return waterUnderFog(col, distance, linearSpace);
}
#endif
`;

// A chunk's water carries each point's depth to its bed in its fourth coordinates (WATERBED); the material declares
// them itself only where its textures read them (UV4).
const VERTEX_DEFINITIONS_GLSL = `#ifdef WATERREFLECT
${wavesGlsl()}
#if defined(WATERBED) && !defined(UV4)
attribute vec2 uv4;
#endif
#endif
`;

const VERTEX_DEFINITIONS_WGSL = `#ifdef WATERREFLECT
${wavesWgsl()}
#if defined(WATERBED) && !defined(UV4)
attribute uv4: vec2f;
#endif
#endif
`;

export interface WaterReflectCode {
  uniforms: string;
  /** Declared once, before the material's fragment main. */
  definitions: string;
  /** In a physically based material, on its composed colour (linear), before its fog. */
  pbr: string;
  /** In a standard material, on its colour, before its fog. */
  standard: string;
  /** Declared once, before the material's vertex main. */
  vertexDefinitions: string;
  /** In the vertices, on the world position before it is drawn: the surface raised by the tide and the swell. */
  vertex: string;
}

/** The water's code for a material: WGSL on WebGPU, GLSL elsewhere. */
export function selectWaterReflectCode(engineKind?: string): WaterReflectCode {
  if (engineKind === 'webgpu') {
    return {
      uniforms: UNIFORMS_WGSL,
      definitions: DEFINITIONS_WGSL,
      pbr: `#ifdef WATERREFLECT
finalColor = waterReflected(finalColor.rgb, fragmentInputs.vPositionW, finalColor.a, 1.0, fragmentInputs.position.xy);
#endif
`,
      standard: `#ifdef WATERREFLECT
color = waterReflected(color.rgb, fragmentInputs.vPositionW, color.a, 0.0, fragmentInputs.position.xy);
#endif
`,
      vertexDefinitions: VERTEX_DEFINITIONS_WGSL,
      vertex: `#ifdef WATERREFLECT
var waterBed: f32 = -1.0;
#ifdef WATERBED
waterBed = vertexInputs.uv4.x;
#endif
worldPos = vec4f(worldPos.xyz + normalize(worldPos.xyz - uniforms.waterCentre) * waterRaiseAt(worldPos.xyz, length(worldPos.xyz - uniforms.waterEye), waterBed), worldPos.w);
#endif
`,
    };
  }
  return {
    uniforms: UNIFORMS_GLSL,
    definitions: DEFINITIONS_GLSL,
    pbr: `#ifdef WATERREFLECT
finalColor = waterReflected(finalColor.rgb, vPositionW, finalColor.a, 1.0);
#endif
`,
    standard: `#ifdef WATERREFLECT
color = waterReflected(color.rgb, vPositionW, color.a, 0.0);
#endif
`,
    vertexDefinitions: VERTEX_DEFINITIONS_GLSL,
    vertex: `#ifdef WATERREFLECT
float waterBed = -1.0;
#ifdef WATERBED
waterBed = uv4.x;
#endif
worldPos.xyz += normalize(worldPos.xyz - waterCentre) * waterRaiseAt(worldPos.xyz, length(worldPos.xyz - waterEye), waterBed);
#endif
`,
  };
}

const PLUGIN_NAME = 'WaterReflect';

/** What every plugin binds: the frame's state, the depth map where the tier measures depth, the screen and the camera's forward. */
interface Shared {
  now: WaterReflectState | null;
  depthMap: ReturnType<DepthRenderer['getDepthMap']> | null;
  screen: [number, number];
  forward: Vector3;
  /** Pixels a metre spans a metre in front of the eye: the screen's height over twice the tangent of half the camera's field. */
  focal: number;
  /** The mirror of what stands over the water, where it is traced this frame. */
  mirror: MirrorShared;
}

/** What the water's plugins bind for its mirror, written by the handle each frame. */
interface MirrorShared {
  /** Traced this frame: asked for, the depth measured, and a frame before to take colours from. */
  on: boolean;
  /** The picture drawn the frame before. */
  frame: ThinTexture | null;
  /** From a point relative to the water's eye to the screen now, and to the screen of the frame before (without its jitter). */
  now: Matrix;
  before: Matrix;
  /** How much is mirrored: the world's ask, none for a frame after the camera jumped. */
  strength: number;
  /** The march at the tier's detail (waterMirror.ts mirrorMarch). */
  steps: number;
  growth: number;
  first: number;
}

class WaterReflectPlugin extends MaterialPluginBase {
  private _isEnabled = true;

  constructor(
    material: ConstructorParameters<typeof MaterialPluginBase>[0],
    private state: Shared,
  ) {
    super(material, PLUGIN_NAME, 310, { WATERREFLECT: false, WATERBED: false, WATERDEPTH: false, WATERMIRROR: false }, true, true);
  }

  /** Draws from another planet's state from now on (awayMaterials.ts). */
  rebind(state: Shared): void {
    this.state = state;
  }

  /**
   * A physically based material, whose composed colour is linear; otherwise
   * a standard one. Read from the base's material, since the plugin manager
   * asks for the code inside the base's constructor, before this class's own
   * fields are set.
   */
  private get pbr(): boolean {
    return this._material.getClassName() === 'PBRMaterial';
  }

  get isEnabled(): boolean {
    return this._isEnabled;
  }

  set isEnabled(value: boolean) {
    if (this._isEnabled === value) return;
    this._isEnabled = value;
    this.markAllDefinesAsDirty();
    this._enable(value);
  }

  private _mirrorHeld = false;

  /** The mirror held off, whatever is asked: the GPU profiler's, to time it. */
  get mirrorHeld(): boolean {
    return this._mirrorHeld;
  }

  set mirrorHeld(value: boolean) {
    if (this._mirrorHeld === value) return;
    this._mirrorHeld = value;
    this.markAllDefinesAsDirty();
  }

  /** The depth map, or the mirror, came or went: the shader changes with it. */
  depthChanged(): void {
    this.markAllDefinesAsDirty();
  }

  override getClassName(): string {
    return 'WaterReflectPlugin';
  }

  override isCompatible(shaderLanguage: ShaderLanguage): boolean {
    return shaderLanguage === ShaderLanguage.GLSL || shaderLanguage === ShaderLanguage.WGSL;
  }

  /** Whether this mesh's water carries its points' depths to their bed: a chunk's does. */
  private bedded(mesh: AbstractMesh | undefined): boolean {
    return mesh !== undefined && mesh.isVerticesDataPresent('uv4');
  }

  override prepareDefines(defines: Parameters<MaterialPluginBase['prepareDefines']>[0], _scene?: Scene, mesh?: AbstractMesh): void {
    const d = defines as unknown as Record<string, boolean>;
    d['WATERREFLECT'] = this._isEnabled;
    d['WATERBED'] = this._isEnabled && this.bedded(mesh);
    d['WATERDEPTH'] = this._isEnabled && this.state.depthMap !== null;
    d['WATERMIRROR'] = d['WATERDEPTH'] && this.state.mirror.on && !this._mirrorHeld;
  }

  override getAttributes(attributes: string[], _scene: Scene, mesh: AbstractMesh): void {
    if (this._isEnabled && this.bedded(mesh) && !attributes.includes('uv4')) attributes.push('uv4');
  }

  override getSamplers(samplers: string[]): void {
    samplers.push('waterDepthMap', 'waterMirrorFrame');
  }

  override getUniforms(shaderLanguage: ShaderLanguage = ShaderLanguage.GLSL) {
    const code = selectWaterReflectCode(shaderLanguage === ShaderLanguage.WGSL ? 'webgpu' : 'webgl2');
    return {
      ubo: [
        { name: 'waterEye', size: 3, type: 'vec3' },
        { name: 'waterCentre', size: 3, type: 'vec3' },
        { name: 'waterSun', size: 3, type: 'vec3' },
        { name: 'waterZenith', size: 3, type: 'vec3' },
        { name: 'waterTowardSun', size: 3, type: 'vec3' },
        { name: 'waterAwaySun', size: 3, type: 'vec3' },
        { name: 'waterGlint', size: 3, type: 'vec3' },
        { name: 'waterStrength', size: 1, type: 'float' },
        { name: 'waterRipple', size: 1, type: 'float' },
        { name: 'waterTime', size: 1, type: 'float' },
        { name: 'waterWaveOrigin', size: 3, type: 'vec3' },
        { name: 'waterWaveEast', size: 3, type: 'vec3' },
        { name: 'waterWaveNorth', size: 3, type: 'vec3' },
        { name: 'waterWaves', size: 1, type: 'float' },
        { name: 'waterWaveLength', size: 1, type: 'float' },
        { name: 'waterWaveReach', size: 1, type: 'float' },
        { name: 'waterWaveBearing', size: 1, type: 'float' },
        { name: 'waterTide', size: 1, type: 'float' },
        { name: 'waterTideRange', size: 1, type: 'float' },
        { name: 'waterShallowFall', size: 1, type: 'float' },
        { name: 'waterClarity', size: 1, type: 'float' },
        { name: 'waterScreen', size: 2, type: 'vec2' },
        { name: 'waterForward', size: 3, type: 'vec3' },
        { name: 'waterFoam', size: 1, type: 'float' },
        { name: 'waterFoamWidth', size: 1, type: 'float' },
        { name: 'waterCaustics', size: 1, type: 'float' },
        { name: 'waterUnder', size: 3, type: 'vec3' },
        { name: 'waterEyeUnder', size: 1, type: 'float' },
        { name: 'waterFocal', size: 1, type: 'float' },
        { name: 'waterFogDensity', size: 1, type: 'float' },
        { name: 'mirrorNow', size: 16, type: 'mat4' },
        { name: 'mirrorBefore', size: 16, type: 'mat4' },
        { name: 'mirrorStrength', size: 1, type: 'float' },
        { name: 'mirrorSteps', size: 1, type: 'float' },
        { name: 'mirrorGrowth', size: 1, type: 'float' },
        { name: 'mirrorFirst', size: 1, type: 'float' },
      ],
      vertex: shaderLanguage === ShaderLanguage.WGSL ? UNIFORMS_WGSL : UNIFORMS_GLSL,
      fragment: code.uniforms,
    };
  }

  override bindForSubMesh(ubo: UniformBuffer, scene: Scene): void {
    if (!this._isEnabled) return;
    const s = this.state.now;
    const v3 = (name: string, v: readonly number[]) => ubo.updateFloat3(name, v[0]!, v[1]!, v[2]!);
    // A place in the scene, counted from where the scene is drawn about, as the point of the water drawn is.
    const origin = drawOrigin(scene);
    const place = (name: string, v: readonly number[]) => ubo.updateFloat3(name, v[0]! - origin.x, v[1]! - origin.y, v[2]! - origin.z);
    if (!s) {
      ubo.updateFloat('waterStrength', 0);
      ubo.updateFloat('waterWaves', 0);
      ubo.updateFloat('waterRipple', 0);
      ubo.updateFloat('waterTide', 0);
      ubo.updateFloat('waterTideRange', 0);
      ubo.updateFloat('waterShallowFall', 1);
      ubo.updateFloat('waterClarity', 1000);
      ubo.updateFloat('waterFoam', 0);
      ubo.updateFloat('waterCaustics', 0);
      ubo.updateFloat('waterEyeUnder', 0);
      ubo.updateFloat('waterFogDensity', 0);
      return;
    }
    place('waterEye', s.eye);
    place('waterCentre', s.centre);
    v3('waterSun', s.sun);
    v3('waterZenith', s.sky.zenith);
    v3('waterTowardSun', s.sky.towardSun);
    v3('waterAwaySun', s.sky.awaySun);
    v3('waterGlint', s.sky.glint);
    ubo.updateFloat('waterStrength', s.strength);
    ubo.updateFloat('waterRipple', s.ripple);
    ubo.updateFloat('waterTime', s.timeS);
    place('waterWaveOrigin', s.waveOrigin);
    v3('waterWaveEast', s.waveEast);
    v3('waterWaveNorth', s.waveNorth);
    ubo.updateFloat('waterWaves', s.motion.waves);
    ubo.updateFloat('waterWaveLength', Math.max(0.1, s.motion.waveLength));
    ubo.updateFloat('waterWaveReach', Math.max(0.001, s.motion.waveReach));
    ubo.updateFloat('waterWaveBearing', (s.motion.waveBearing * Math.PI) / 180);
    ubo.updateFloat('waterTide', s.tideNow);
    ubo.updateFloat('waterTideRange', Math.max(0, s.motion.tide));
    ubo.updateFloat('waterShallowFall', Math.min(1, Math.max(0, s.motion.shallowFall)));
    ubo.updateFloat('waterClarity', s.motion.clarity);
    // The depth map is read by the pixel's place on the target the water is drawn into: the scene's, which a
    // temporal upscale draws smaller than the screen. Its pixels span as much more of a metre.
    const engine = this._material.getScene().getEngine();
    const drawn = [engine.getRenderWidth() || 1, engine.getRenderHeight() || 1] as const;
    ubo.updateFloat2('waterScreen', drawn[0], drawn[1]);
    ubo.updateFloat3('waterForward', this.state.forward.x, this.state.forward.y, this.state.forward.z);
    ubo.updateFloat('waterFoam', s.foam);
    ubo.updateFloat('waterFoamWidth', Math.max(0.01, s.foamWidth));
    ubo.updateFloat('waterCaustics', s.caustics);
    v3('waterUnder', s.under);
    ubo.updateFloat('waterEyeUnder', Math.min(1, Math.max(0, s.eyeUnder)));
    ubo.updateFloat('waterFocal', drawn[1] === this.state.screen[1] ? this.state.focal : (this.state.focal * drawn[1]) / this.state.screen[1]);
    ubo.updateFloat('waterFogDensity', Math.max(0, s.fogDensity));
    if (this.state.depthMap) ubo.setTexture('waterDepthMap', this.state.depthMap);
    const m = this.state.mirror;
    if (m.on && m.frame && !this._mirrorHeld) {
      ubo.updateMatrix('mirrorNow', m.now);
      ubo.updateMatrix('mirrorBefore', m.before);
      ubo.updateFloat('mirrorStrength', m.strength);
      ubo.updateFloat('mirrorSteps', m.steps);
      ubo.updateFloat('mirrorGrowth', m.growth);
      ubo.updateFloat('mirrorFirst', m.first);
      ubo.setTexture('waterMirrorFrame', m.frame);
    }
  }

  override getCustomCode(shaderType: string, shaderLanguage: ShaderLanguage = ShaderLanguage.GLSL): { [pointName: string]: string } | null {
    const code = selectWaterReflectCode(shaderLanguage === ShaderLanguage.WGSL ? 'webgpu' : 'webgl2');
    if (shaderType === 'vertex') return { CUSTOM_VERTEX_DEFINITIONS: code.vertexDefinitions, CUSTOM_VERTEX_UPDATE_WORLDPOS: code.vertex };
    if (shaderType !== 'fragment') return null;
    // Both kinds have a point named for fog: in a physically based material it lies in its colour
    // composition, after `finalColor` is made; in a standard one, after `color` is.
    return { CUSTOM_FRAGMENT_DEFINITIONS: code.definitions, CUSTOM_FRAGMENT_BEFORE_FOG: this.pbr ? code.pbr : code.standard };
  }
}

/** The water: lit materials named `water`. */
const isWater = (m: Scene['materials'][number]): boolean => {
  if (m.name !== 'water') return false;
  const kind = m.getClassName();
  return kind === 'StandardMaterial' || kind === 'PBRMaterial';
};

// ---- The caustics on the ground under the water the eye is in. ----

/** Every input the ground's caustics take, in both languages. */
export const GROUND_CAUSTIC_UNIFORMS = ['causticSurface', 'causticUp', 'causticEye', 'causticSun', 'causticOrigin', 'causticEast', 'causticNorth'] as const;

const GROUND_UNIFORMS_GLSL = `#ifdef GROUNDCAUSTICS
uniform vec4 causticSurface;
uniform vec4 causticUp;
uniform vec4 causticEye;
uniform vec4 causticSun;
uniform vec4 causticOrigin;
uniform vec4 causticEast;
uniform vec4 causticNorth;
#endif
`;

const GROUND_UNIFORMS_WGSL = `#ifdef GROUNDCAUSTICS
uniform causticSurface: vec4f;
uniform causticUp: vec4f;
uniform causticEye: vec4f;
uniform causticSun: vec4f;
uniform causticOrigin: vec4f;
uniform causticEast: vec4f;
uniform causticNorth: vec4f;
#endif
`;

const GROUND_DEFINITIONS_GLSL = `#ifdef GROUNDCAUSTICS
${SHORE_GLSL}
// The caustics on the ground at posW: under the surface over the eye, by its depth there, near the eye, by day. None while the
// eye is out of the water (no strength).
float groundCausticAt(vec3 posW) {
  if (causticSurface.w <= 0.0) return 0.0;
  float below = dot(causticSurface.xyz - posW, causticUp.xyz);
  float fade = waterCausticFade(below, length(posW - causticEye.xyz)) * causticSurface.w;
  if (fade <= 0.0) return 0.0;
  vec3 rel = posW - causticOrigin.xyz;
  return fade * clamp(dot(causticUp.xyz, normalize(causticSun.xyz)), 0.0, 1.0) * waterCausticPattern(vec2(dot(rel, causticEast.xyz), dot(rel, causticNorth.xyz)), causticUp.w);
}
#endif
`;

const GROUND_DEFINITIONS_WGSL = `#ifdef GROUNDCAUSTICS
${SHORE_WGSL}
fn groundCausticAt(posW: vec3f) -> f32 {
  if (uniforms.causticSurface.w <= 0.0) { return 0.0; }
  let below = dot(uniforms.causticSurface.xyz - posW, uniforms.causticUp.xyz);
  let fade = waterCausticFade(below, length(posW - uniforms.causticEye.xyz)) * uniforms.causticSurface.w;
  if (fade <= 0.0) { return 0.0; }
  let rel = posW - uniforms.causticOrigin.xyz;
  return fade * clamp(dot(uniforms.causticUp.xyz, normalize(uniforms.causticSun.xyz)), 0.0, 1.0) * waterCausticPattern(vec2f(dot(rel, uniforms.causticEast.xyz), dot(rel, uniforms.causticNorth.xyz)), uniforms.causticUp.w);
}
#endif
`;

export interface GroundCausticCode {
  uniforms: string;
  /** Declared once, before the material's fragment main. */
  definitions: string;
  /** In a physically based material, on its light from the sun, before its colour is composed. */
  pbr: string;
  /** In a standard material, on its colour, before its fog. */
  standard: string;
}

/** The ground's caustics for a material: WGSL on WebGPU, GLSL elsewhere. They brighten the light the ground takes from the sun, so what lies in shadow takes none. */
export function selectGroundCausticCode(engineKind?: string): GroundCausticCode {
  const gain = f(CAUSTIC_GAIN_UNDER);
  if (engineKind === 'webgpu') {
    return {
      uniforms: GROUND_UNIFORMS_WGSL,
      definitions: GROUND_DEFINITIONS_WGSL,
      pbr: `#ifdef GROUNDCAUSTICS
finalDiffuse *= 1.0 + ${gain} * groundCausticAt(fragmentInputs.vPositionW);
#endif
`,
      standard: `#ifdef GROUNDCAUSTICS
color = vec4f(color.rgb * (1.0 + ${gain} * groundCausticAt(fragmentInputs.vPositionW)), color.a);
#endif
`,
    };
  }
  return {
    uniforms: GROUND_UNIFORMS_GLSL,
    definitions: GROUND_DEFINITIONS_GLSL,
    pbr: `#ifdef GROUNDCAUSTICS
finalDiffuse *= 1.0 + ${gain} * groundCausticAt(vPositionW);
#endif
`,
    standard: `#ifdef GROUNDCAUSTICS
color.rgb *= 1.0 + ${gain} * groundCausticAt(vPositionW);
#endif
`,
  };
}

const CAUSTIC_PLUGIN_NAME = 'WaterCaustics';

/** What the ground's plugins bind, written by the handle each frame: the surface over an eye under the water, or no strength. */
interface CausticShared {
  eye: Vector3;
  surface: Vector3;
  up: Vector3;
  sun: Vector3;
  strength: number;
  timeS: number;
  origin: Vector3;
  east: Vector3;
  north: Vector3;
}

class GroundCausticPlugin extends MaterialPluginBase {
  private _isEnabled = true;

  constructor(
    material: ConstructorParameters<typeof MaterialPluginBase>[0],
    private state: CausticShared,
  ) {
    super(material, CAUSTIC_PLUGIN_NAME, 305, { GROUNDCAUSTICS: false }, true, true);
  }

  /** Draws from another planet's state from now on (awayMaterials.ts). */
  rebind(state: CausticShared): void {
    this.state = state;
  }

  /** A physically based material, lit in its direct light; otherwise a standard one. Read from the base's material, as the water's plugin does. */
  private get pbr(): boolean {
    return this._material.getClassName() === 'PBRMaterial';
  }

  get isEnabled(): boolean {
    return this._isEnabled;
  }

  set isEnabled(value: boolean) {
    if (this._isEnabled === value) return;
    this._isEnabled = value;
    this.markAllDefinesAsDirty();
    this._enable(value);
  }

  override getClassName(): string {
    return 'GroundCausticPlugin';
  }

  override isCompatible(shaderLanguage: ShaderLanguage): boolean {
    return shaderLanguage === ShaderLanguage.GLSL || shaderLanguage === ShaderLanguage.WGSL;
  }

  override prepareDefines(defines: Parameters<MaterialPluginBase['prepareDefines']>[0]): void {
    (defines as unknown as Record<string, boolean>)['GROUNDCAUSTICS'] = this._isEnabled;
  }

  override getUniforms(shaderLanguage: ShaderLanguage = ShaderLanguage.GLSL) {
    return {
      ubo: [
        // Whole vectors of four, as the cloud shadows' are: the surface with the strength, the up with the waves' clock.
        { name: 'causticSurface', size: 4, type: 'vec4' },
        { name: 'causticUp', size: 4, type: 'vec4' },
        { name: 'causticEye', size: 4, type: 'vec4' },
        { name: 'causticSun', size: 4, type: 'vec4' },
        { name: 'causticOrigin', size: 4, type: 'vec4' },
        { name: 'causticEast', size: 4, type: 'vec4' },
        { name: 'causticNorth', size: 4, type: 'vec4' },
      ],
      fragment: shaderLanguage === ShaderLanguage.WGSL ? GROUND_UNIFORMS_WGSL : GROUND_UNIFORMS_GLSL,
    };
  }

  override bindForSubMesh(ubo: UniformBuffer, scene: Scene): void {
    if (!this._isEnabled) return;
    const s = this.state;
    const v4 = (name: string, v: Vector3, w = 0) => ubo.updateFloat4(name, v.x, v.y, v.z, w);
    // A place in the scene, counted from where the scene is drawn about, as the point of the ground drawn is.
    const origin = drawOrigin(scene);
    const place = (name: string, v: Vector3, w = 0) => ubo.updateFloat4(name, v.x - origin.x, v.y - origin.y, v.z - origin.z, w);
    place('causticSurface', s.surface, s.strength);
    if (s.strength <= 0) return;
    v4('causticUp', s.up, s.timeS);
    place('causticEye', s.eye);
    v4('causticSun', s.sun);
    place('causticOrigin', s.origin);
    v4('causticEast', s.east);
    v4('causticNorth', s.north);
  }

  override getCustomCode(shaderType: string, shaderLanguage: ShaderLanguage = ShaderLanguage.GLSL): { [pointName: string]: string } | null {
    if (shaderType !== 'fragment') return null;
    const code = selectGroundCausticCode(shaderLanguage === ShaderLanguage.WGSL ? 'webgpu' : 'webgl2');
    // As the cloud shadows: a physically based material on its direct light, before its colour is composed; a standard one on its colour.
    return this.pbr
      ? { CUSTOM_FRAGMENT_DEFINITIONS: code.definitions, CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: code.pbr }
      : { CUSTOM_FRAGMENT_DEFINITIONS: code.definitions, CUSTOM_FRAGMENT_BEFORE_FOG: code.standard };
  }
}

// ---- The fog under the water, on every lit material but the water. ----

/** Every input the fog under the water takes, in both languages. */
export const UNDERWATER_FOG_UNIFORMS = ['underFogEye', 'underFogColour'] as const;

const UNDER_FOG_UNIFORMS_GLSL = `#ifdef UNDERWATERFOG
uniform vec4 underFogEye;
uniform vec4 underFogColour;
#endif
`;

const UNDER_FOG_UNIFORMS_WGSL = `#ifdef UNDERWATERFOG
uniform underFogEye: vec4f;
uniform underFogColour: vec4f;
#endif
`;

export interface UnderwaterFogCode {
  uniforms: string;
  /** Declared once, before the material's fragment main. */
  definitions: string;
  /** In a physically based material, on its composed colour (linear), before its fog. */
  pbr: string;
  /** In a standard material, on its colour, before its fog. */
  standard: string;
}

/**
 * The fog under the water for a material: WGSL on WebGPU, GLSL elsewhere. From the world position the material passes on
 * already, so it adds no input to the fragment, as the scene's fog would. The eye's position carries the density in its
 * fourth part (0: none); the colour is gamma-encoded, as the scene's fog colour is.
 */
export function selectUnderwaterFogCode(engineKind?: string): UnderwaterFogCode {
  if (engineKind === 'webgpu') {
    return {
      uniforms: UNDER_FOG_UNIFORMS_WGSL,
      definitions: `#ifdef UNDERWATERFOG
fn underFogOver(c: vec3f, posW: vec3f, linearSpace: f32) -> vec3f {
  if (uniforms.underFogEye.w <= 0.0) { return c; }
  var fog = uniforms.underFogColour.rgb;
  if (linearSpace > 0.5) { fog = pow(fog, vec3f(2.2)); }
  return mix(fog, c, exp(-uniforms.underFogEye.w * length(posW - uniforms.underFogEye.xyz)));
}
#endif
`,
      pbr: `#ifdef UNDERWATERFOG
finalColor = vec4f(underFogOver(finalColor.rgb, fragmentInputs.vPositionW, 1.0), finalColor.a);
#endif
`,
      standard: `#ifdef UNDERWATERFOG
color = vec4f(underFogOver(color.rgb, fragmentInputs.vPositionW, 0.0), color.a);
#endif
`,
    };
  }
  return {
    uniforms: UNDER_FOG_UNIFORMS_GLSL,
    definitions: `#ifdef UNDERWATERFOG
vec3 underFogOver(vec3 c, vec3 posW, float linearSpace) {
  if (underFogEye.w <= 0.0) return c;
  vec3 fog = linearSpace > 0.5 ? pow(underFogColour.rgb, vec3(2.2)) : underFogColour.rgb;
  return mix(fog, c, exp(-underFogEye.w * length(posW - underFogEye.xyz)));
}
#endif
`,
    pbr: `#ifdef UNDERWATERFOG
finalColor.rgb = underFogOver(finalColor.rgb, vPositionW, 1.0);
#endif
`,
    standard: `#ifdef UNDERWATERFOG
color.rgb = underFogOver(color.rgb, vPositionW, 0.0);
#endif
`,
  };
}

const FOG_PLUGIN_NAME = 'UnderwaterFog';

/** What the fog's plugins bind, written by the handle each frame: the eye with the density, and the colour. */
interface FogShared {
  eye: Vector3;
  density: number;
  colour: [number, number, number];
}

class UnderwaterFogPlugin extends MaterialPluginBase {
  private _isEnabled = true;

  constructor(
    material: ConstructorParameters<typeof MaterialPluginBase>[0],
    private state: FogShared,
  ) {
    super(material, FOG_PLUGIN_NAME, 320, { UNDERWATERFOG: false }, true, true);
  }

  /** Draws from another planet's state from now on (awayMaterials.ts). */
  rebind(state: FogShared): void {
    this.state = state;
  }

  /** A physically based material, whose composed colour is linear; otherwise a standard one. */
  private get pbr(): boolean {
    return this._material.getClassName() === 'PBRMaterial';
  }

  get isEnabled(): boolean {
    return this._isEnabled;
  }

  set isEnabled(value: boolean) {
    if (this._isEnabled === value) return;
    this._isEnabled = value;
    this.markAllDefinesAsDirty();
    this._enable(value);
  }

  override getClassName(): string {
    return 'UnderwaterFogPlugin';
  }

  override isCompatible(shaderLanguage: ShaderLanguage): boolean {
    return shaderLanguage === ShaderLanguage.GLSL || shaderLanguage === ShaderLanguage.WGSL;
  }

  override prepareDefines(defines: Parameters<MaterialPluginBase['prepareDefines']>[0]): void {
    (defines as unknown as Record<string, boolean>)['UNDERWATERFOG'] = this._isEnabled;
  }

  override getUniforms(shaderLanguage: ShaderLanguage = ShaderLanguage.GLSL) {
    return {
      ubo: [
        { name: 'underFogEye', size: 4, type: 'vec4' },
        { name: 'underFogColour', size: 4, type: 'vec4' },
      ],
      fragment: shaderLanguage === ShaderLanguage.WGSL ? UNDER_FOG_UNIFORMS_WGSL : UNDER_FOG_UNIFORMS_GLSL,
    };
  }

  override bindForSubMesh(ubo: UniformBuffer, scene: Scene): void {
    if (!this._isEnabled) return;
    const s = this.state;
    // Counted from where the scene is drawn about, as the point drawn is.
    const origin = drawOrigin(scene);
    ubo.updateFloat4('underFogEye', s.eye.x - origin.x, s.eye.y - origin.y, s.eye.z - origin.z, s.density);
    if (s.density > 0) ubo.updateFloat4('underFogColour', s.colour[0], s.colour[1], s.colour[2], 1);
  }

  override getCustomCode(shaderType: string, shaderLanguage: ShaderLanguage = ShaderLanguage.GLSL): { [pointName: string]: string } | null {
    if (shaderType !== 'fragment') return null;
    const code = selectUnderwaterFogCode(shaderLanguage === ShaderLanguage.WGSL ? 'webgpu' : 'webgl2');
    return { CUSTOM_FRAGMENT_DEFINITIONS: code.definitions, CUSTOM_FRAGMENT_BEFORE_FOG: this.pbr ? code.pbr : code.standard };
  }
}

/** Lit materials but the water, which lays the fog on itself. */
const isLitNotWater = (m: Scene['materials'][number]): boolean => {
  if (m.name === 'water') return false;
  const kind = m.getClassName();
  return kind === 'StandardMaterial' || kind === 'PBRMaterial';
};

/** The ground: lit materials named `ground`, the beds of the planet's water among them. */
const isGround = (m: Scene['materials'][number]): boolean => {
  if (m.name !== 'ground') return false;
  const kind = m.getClassName();
  return kind === 'StandardMaterial' || kind === 'PBRMaterial';
};

/**
 * How far from the eye, in metres, the depth map draws what lies under the
 * water: the water's measured depth gives way to its assumed one by 400 m
 * (waterThickness), so beyond that the map is never read.
 */
export const DEPTH_REACH_M = 400;

/**
 * Draw every lit material named `water` in the scene, and each one that
 * arrives (from the next `update`), moving and reflecting. Where the state
 * asks for depth, a depth map of the scene without its water is drawn, near
 * the eye only, and the water measures its thickness from it. With
 * `groundCaustics`, every lit material named `ground` takes the sun's
 * caustics too, while the eye is under the water (`overEye` in the state).
 * `dispose` turns it all off and adds it to no more.
 */
export function createWaterReflectionsOn(scene: Scene, opts: { engineKind?: string; groundCaustics?: boolean; previousFrame?: () => DrawnPicture | null }): WaterReflectHandle {
  const mirror: MirrorShared = { on: false, frame: null, now: Matrix.Identity(), before: Matrix.Identity(), strength: 0, steps: 0, growth: 1, first: 1 };
  const shared: Shared = { now: null, depthMap: null, screen: [1, 1], forward: new Vector3(0, 0, 1), focal: 600, mirror };
  const caustics: CausticShared = {
    eye: new Vector3(),
    surface: new Vector3(),
    up: new Vector3(0, 1, 0),
    sun: new Vector3(0, 1, 0),
    strength: 0,
    timeS: 0,
    origin: new Vector3(),
    east: new Vector3(1, 0, 0),
    north: new Vector3(0, 0, 1),
  };
  const fog: FogShared = { eye: new Vector3(), density: 0, colour: [0, 0, 0] };
  const plugins: (WaterReflectPlugin | GroundCausticPlugin | UnderwaterFogPlugin)[] = [];
  // Every material in the scene, and each one as it arrives: a tile's or a chunk's water moves and reflects from the
  // next frame, and its ground takes the caustics.
  const arrivals = materialArrivals(scene);
  const attachAll = () =>
    arrivals.take((m) => {
      // A planet's that holds no one yet: taken once it does. Declined for good, its water kept no look of its own.
      if (isAway(m) && (isWater(m) || isGround(m) || isLitNotWater(m))) return false;
      const taken = [
        isWater(m) ? takePlugin(m, PLUGIN_NAME, shared, () => new WaterReflectPlugin(m, shared)) : undefined,
        !isWater(m) && opts.groundCaustics && isGround(m) ? takePlugin(m, CAUSTIC_PLUGIN_NAME, caustics, () => new GroundCausticPlugin(m, caustics)) : undefined,
        isLitNotWater(m) ? takePlugin(m, FOG_PLUGIN_NAME, fog, () => new UnderwaterFogPlugin(m, fog)) : undefined,
      ];
      for (const p of taken) if (p) plugins.push(p);
    });
  attachAll();
  let depth: { renderer: DepthRenderer; camera: Camera } | null = null;
  const setDepth = (on: boolean) => {
    const camera = scene.activeCamera;
    if (on && !depth && camera) {
      // Camera-space depth, half float (filterable everywhere), sampled nearest; see-through meshes, the water among them, are left out.
      const renderer = scene.enableDepthRenderer(camera, false, false, 1, true);
      // A plant's clear texels are not ground: the water behind one is as deep as the bed says.
      testCutoutsByTheirPicture(renderer);
      const map = renderer.getDepthMap();
      // The meshes drawn into it, chosen once a frame and handed over at drawing time. Not as its render list: a list
      // refilled each frame passes through empty, and Babylon then has every mesh in the scene work its lights out again.
      // Only what the eye sees within the reach, as only the water in view reads the map; and none while no water near
      // the eye is in view.
      const near: AbstractMesh[] = [];
      let chosenFor = -1;
      map.getCustomRenderList = () => {
        const frame = scene.getFrameId();
        if (frame === chosenFor) return near;
        chosenFor = frame;
        near.length = 0;
        const planes = Frustum.GetPlanes(camera.getTransformationMatrix());
        let wet = false;
        for (const mesh of scene.meshes) {
          if (!mesh.isEnabled()) continue;
          const b = mesh.getBoundingInfo().boundingSphere;
          if (Vector3.Distance(b.centerWorld, camera.globalPosition) - b.radiusWorld >= DEPTH_REACH_M || !mesh.isInFrustum(planes)) continue;
          if (mesh.material?.name === 'water') wet = true;
          else near.push(mesh);
        }
        if (!wet) near.length = 0;
        return near;
      };
      depth = { renderer, camera };
      shared.depthMap = map;
      for (const p of plugins) if (p instanceof WaterReflectPlugin) p.depthChanged();
    } else if (!on && depth) {
      scene.disableDepthRenderer(depth.camera);
      depth = null;
      shared.depthMap = null;
      for (const p of plugins) if (p instanceof WaterReflectPlugin) p.depthChanged();
    }
  };
  const keeper = createMirrorKeeper(scene, opts.engineKind);
  // The picture the mirror reads, one wrapper for each texture it is drawn into.
  const wrapped = new Map<InternalTexture, ThinTexture>();
  const wrap = (t: InternalTexture | null): ThinTexture | null => {
    if (!t) return null;
    let w = wrapped.get(t);
    if (!w) {
      w = new ThinTexture(t);
      wrapped.set(t, w);
    }
    return w;
  };
  // Where the camera was and how it looked the frame the picture before was drawn, kept as each frame ends.
  const pose = { before: null as CameraNow | null, eye: [0, 0, 0] as readonly number[], asked: 0 };
  const viewed: Observer<Camera> = scene.onAfterCameraRenderObservable.add((camera) => {
    if (camera !== scene.activeCamera) return;
    pose.before = cameraNow(camera);
  });
  // As the camera's frame is drawn, where it stands and looks then: a point relative to the water's eye, moved to the
  // camera's, turned and projected; and as it was the frame before. None for a frame after the camera jumped.
  const aimed: Observer<Camera> = scene.onBeforeCameraRenderObservable.add((camera) => {
    if (!mirror.on || camera !== scene.activeCamera || !pose.before) return;
    const now = cameraNow(camera);
    aboutEye(now, pose.eye, mirror.now);
    aboutEye(pose.before, pose.eye, mirror.before);
    mirror.strength = Vector3.Distance(now.position, pose.before.position) > MIRROR.jumpM ? 0 : pose.asked;
  });
  const setMirror = (s: WaterReflectState) => {
    const camera = scene.activeCamera;
    const wanted = !!camera && s.depth && (s.mirror ?? 0) > 0 && (s.mirrorDetail ?? 0) > 0;
    // Without the temporal anti-aliasing's picture, the water keeps one of its own: only while it mirrors.
    if (!opts.previousFrame) keeper.want(wanted ? camera : null);
    // The temporal passes hand over Babylon's own textures, typed as pictures by the modules between.
    const frame = !wanted ? null : opts.previousFrame ? (opts.previousFrame() as InternalTexture | null) : keeper.previous();
    const on = wanted && frame !== null && pose.before !== null;
    mirror.frame = on ? wrap(frame) : null;
    if (on !== mirror.on) {
      mirror.on = on;
      for (const p of plugins) if (p instanceof WaterReflectPlugin) p.depthChanged();
    }
    if (!on) return;
    const march = mirrorMarch(s.mirrorDetail ?? 0);
    pose.eye = s.eye;
    pose.asked = Math.min(1, Math.max(0, s.mirror ?? 0));
    mirror.steps = march.steps;
    mirror.growth = march.growth;
    mirror.first = march.firstScale;
  };
  let stopped = false;
  return {
    update(s) {
      if (stopped) return;
      attachAll();
      shared.now = s;
      const engine = scene.getEngine();
      shared.screen = [engine.getRenderWidth() || 1, engine.getRenderHeight() || 1];
      const camera = scene.activeCamera;
      if (camera) {
        shared.forward = camera.getDirection(Vector3.Forward());
        shared.focal = shared.screen[1] / (2 * Math.tan(camera.fov / 2));
      }
      setDepth(s.depth);
      setMirror(s);
      // The surface over an eye under the water, as a point and its up, so the ground's depth under it is worked out near the
      // eye, where the scene's numbers are fine.
      fog.eye.set(s.eye[0], s.eye[1], s.eye[2]);
      fog.density = Math.max(0, s.fogDensity);
      fog.colour = [s.under[0], s.under[1], s.under[2]];
      caustics.strength = s.overEye > 0 ? s.caustics : 0;
      if (caustics.strength > 0) {
        const centre = Vector3.FromArray(s.centre);
        caustics.eye.set(s.eye[0], s.eye[1], s.eye[2]);
        caustics.up.copyFrom(caustics.eye.subtract(centre).normalize());
        caustics.surface.copyFrom(caustics.eye.add(caustics.up.scale(s.overEye)));
        caustics.sun.set(s.sun[0], s.sun[1], s.sun[2]);
        caustics.timeS = s.timeS;
        caustics.origin.set(s.waveOrigin[0], s.waveOrigin[1], s.waveOrigin[2]);
        caustics.east.set(s.waveEast[0], s.waveEast[1], s.waveEast[2]);
        caustics.north.set(s.waveNorth[0], s.waveNorth[1], s.waveNorth[2]);
      }
    },
    dispose() {
      stopped = true;
      arrivals.dispose();
      scene.onAfterCameraRenderObservable.remove(viewed);
      scene.onBeforeCameraRenderObservable.remove(aimed);
      keeper.dispose();
      wrapped.clear();
      setDepth(false);
      for (const p of plugins) p.isEnabled = false;
      plugins.length = 0;
    },
  };
}

/** A camera as drawn: where it is, its view turned only, and its projection without the temporal jitter. */
interface CameraNow {
  position: Vector3;
  turn: Matrix;
  projection: Matrix;
}

function cameraNow(camera: Camera): CameraNow {
  const turn = camera.getViewMatrix().clone();
  turn.setTranslationFromFloats(0, 0, 0);
  // The temporal passes move the projection by their jitter in its third row; on a perspective, Babylon's own has nothing there.
  const projection = camera.getProjectionMatrix().clone();
  const m = projection.asArray() as unknown as number[];
  if (camera.mode === 0) projection.setRowFromFloats(2, 0, 0, m[10]!, m[11]!);
  return { position: camera.globalPosition.clone(), turn, projection };
}

/** Into `out`: from a point relative to `eye` to the camera's screen, as Babylon's matrices go (a row vector on the left). */
function aboutEye(c: CameraNow, eye: readonly number[], out: Matrix): void {
  Matrix.TranslationToRef(eye[0]! - c.position.x, eye[1]! - c.position.y, eye[2]! - c.position.z, out);
  out.multiplyToRef(c.turn, out);
  out.multiplyToRef(c.projection, out);
}

const KEEP_NAME = 'planetMirrorKeep';
const KEEP_GLSL = `
varying vec2 vUV;
uniform sampler2D textureSampler;
void main(void) {
  gl_FragColor = texture2D(textureSampler, vUV);
}`;
const KEEP_WGSL = `
varying vUV: vec2f;
var textureSamplerSampler: sampler;
var textureSampler: texture_2d<f32>;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  fragmentOutputs.color = textureSampleLevel(textureSampler, textureSamplerSampler, input.vUV, 0.0);
}`;

/**
 * Where no temporal anti-aliasing keeps the picture drawn, the water keeps
 * one: a pass first on the camera, which the scene is drawn into, in two
 * textures taking turns, and which copies it on to the passes after or the
 * screen. While the scene is drawn into one, the other holds the frame before.
 */
function createMirrorKeeper(scene: Scene, engineKind?: string) {
  const engine = scene.getEngine();
  const wgsl = engineKind === 'webgpu';
  let made: { pass: PostProcess; camera: Camera; textures: RenderTargetWrapper[]; write: number; drawn: boolean; turning: Observer<Camera> } | null = null;
  const placeFirst = (pass: PostProcess, camera: Camera) => {
    const active = camera._postProcesses.filter((p) => p !== null);
    if (active[0] === pass) return;
    const i = camera._postProcesses.indexOf(pass);
    if (i >= 0) camera._postProcesses.splice(i, 1);
    camera._postProcesses.unshift(pass);
  };
  const stop = () => {
    if (!made) return;
    scene.onBeforeCameraRenderObservable.remove(made.turning);
    made.pass.dispose(made.camera);
    made.textures.forEach((t) => t.dispose());
    made = null;
  };
  return {
    /** Kept on `camera`, or not kept at all (null). */
    want(camera: Camera | null) {
      if (made && made.camera !== camera) stop();
      if (!camera || made) return;
      const store = wgsl ? ShaderStore.ShadersStoreWGSL : ShaderStore.ShadersStore;
      store[`${KEEP_NAME}PixelShader`] ??= wgsl ? KEEP_WGSL : KEEP_GLSL;
      const pass = new PostProcess(KEEP_NAME, KEEP_NAME, { engine, size: 1, samplingMode: Constants.TEXTURE_BILINEAR_SAMPLINGMODE, textureType: Constants.TEXTURETYPE_HALF_FLOAT, shaderLanguage: wgsl ? ShaderLanguage.WGSL : ShaderLanguage.GLSL });
      camera.attachPostProcess(pass, 0);
      placeFirst(pass, camera);
      const keep = { pass, camera, textures: [] as RenderTargetWrapper[], write: 0, drawn: false, turning: null as unknown as Observer<Camera> };
      // Before the camera's frame: the scene is drawn into the texture whose turn it is.
      keep.turning = scene.onBeforeCameraRenderObservable.add((cam) => {
        if (cam !== camera) return;
        placeFirst(pass, camera);
        const width = engine.getRenderWidth(true);
        const height = engine.getRenderHeight(true);
        if (!keep.textures[0] || keep.textures[0].width !== width || keep.textures[0].height !== height) {
          keep.textures.forEach((t) => t.dispose());
          const make = () =>
            engine.createRenderTargetTexture(
              { width, height },
              { generateMipMaps: false, generateDepthBuffer: true, generateStencilBuffer: engine.isStencilEnable, type: Constants.TEXTURETYPE_HALF_FLOAT, samplingMode: Constants.TEXTURE_BILINEAR_SAMPLINGMODE, label: 'planetMirrorKeep' },
            );
          keep.textures = [make(), make()];
          keep.drawn = false;
        } else {
          keep.write = 1 - keep.write;
          keep.drawn = true;
        }
        pass.inputTexture = keep.textures[keep.write]!;
      });
      made = keep;
    },
    /** The picture drawn the frame before: the texture not drawn into next; null before one is. */
    previous(): InternalTexture | null {
      if (!made || !made.drawn) return null;
      return made.textures[made.write]?.texture ?? null;
    },
    dispose: stop,
  };
}
