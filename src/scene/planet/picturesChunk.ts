// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Pictures of the whole planet, drawn: CODE-SPLIT.
 *
 * A REGISTERED CHUNK MANIFEST MODULE (MANIFEST_MODULES and ALLOWLIST in
 * tooling/check-shader-imports.mjs): the import site of `ShaderMaterial` and
 * `RawTexture` for a planet's night lights and cloud map, loaded only by
 * dynamic `import()` from the planet view, so a planet whose description
 * names no picture never fetches it.
 *
 * The cloud map is one sphere at the first cloud layer's height, as a flat
 * layer of clouds is (cloudChunk.ts), with the same light and the same haze.
 * How much cloud lies in a direction is read from the picture, or from two
 * pictures of a sequence mixed, where the layer's noise would have been.
 *
 * The night lights are a sphere above the ground and the air, seen from
 * outside it only. Each fragment follows the eye's line down to the sphere of
 * altitude 0 and reads the picture there, so the lights lie on the ground
 * they picture and not on the sphere that carries them. They are added to
 * what is behind, and only where the sun is under that place's horizon
 * (planetPictures.ts, nightShare).
 *
 * Both read a picture by the planet frame's own latitude and longitude
 * (planetPictures.ts, pictureUv). As in cloudChunk.ts, every shader is
 * written in WGSL for WebGPU and GLSL for WebGL2, chosen by engine kind.
 */
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import { Constants } from '@babylonjs/core/Engines/constants';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Matrix } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import type { CloudLayer } from './clouds';
import type { CloudsHandle } from './planetView';
import type { PicturePixels } from './planetPictures';
import { atEachBind } from '../drawOrigin';

/** Every input the cloud map's shader takes, in both languages. */
export const CLOUD_MAP_UNIFORMS = ['world', 'worldViewProjection', 'eye', 'centre', 'toPlanet', 'sunDirection', 'cloudColor', 'opacity', 'mixShare', 'hazeBeta', 'hazeHeight', 'planetRadius'] as const;
/** Every input the night lights' shader takes, in both languages. */
export const NIGHT_LIGHTS_UNIFORMS = ['world', 'worldViewProjection', 'eye', 'centre', 'toPlanet', 'sunDirection', 'planetRadius', 'drawnScale', 'strength'] as const;

/** Drawn after every other see-through surface, as a layer of clouds is; the night lights just before, so cloud covers them. */
const CLOUD_MAP_ALPHA_INDEX = 10;
const NIGHT_LIGHTS_ALPHA_INDEX = 9;
/** How far a sphere seen from outside is pulled toward the eye, in the least steps the depth can tell apart (cloudChunk.ts). */
const OUTSIDE_DEPTH_UNITS = 64;

// Where a direction in the planet's frame falls on a picture: 1/(2 pi) and 1/pi, as pictureUv has them.
const UV_GLSL = `
vec2 pictureUv(vec3 d) {
  return vec2(atan(d.z, d.x) * 0.15915494 + 0.5, 0.5 - asin(clamp(d.y, -1.0, 1.0)) * 0.31830989);
}`;
const UV_WGSL = `
fn pictureUv(d: vec3f) -> vec2f {
  return vec2f(atan2(d.z, d.x) * 0.15915494 + 0.5, 0.5 - asin(clamp(d.y, -1.0, 1.0)) * 0.31830989);
}`;

const VERTEX_GLSL = `
precision highp float;
attribute vec3 position;
uniform mat4 world;
uniform mat4 worldViewProjection;
varying vec3 vWorld;
void main(void) {
  vWorld = (world * vec4(position, 1.0)).xyz;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}`;

const VERTEX_WGSL = `
attribute position: vec3f;
uniform world: mat4x4f;
uniform worldViewProjection: mat4x4f;
varying vWorld: vec3f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.vWorld = (uniforms.world * vec4f(vertexInputs.position, 1.0)).xyz;
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(vertexInputs.position, 1.0);
}`;

// ---- The cloud map: a flat layer's light and haze, its cloud read from the picture. ----
const CLOUD_MAP_FRAGMENT_GLSL = `
precision highp float;
varying vec3 vWorld;
uniform vec3 eye;
uniform vec3 centre;
uniform mat4 toPlanet;
uniform vec3 sunDirection;
uniform vec3 cloudColor;
uniform float opacity;
uniform float mixShare;
uniform float hazeBeta;
uniform float hazeHeight;
uniform float planetRadius;
uniform sampler2D pictureA;
uniform sampler2D pictureB;
${UV_GLSL}
float pictureBrightness(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}
float cloudHazeDepth(float a0, float a1, float len) {
  if (hazeBeta <= 0.0 || len <= 0.0) return 0.0;
  float u0 = max(a0, 0.0) / hazeHeight;
  float u1 = max(a1, 0.0) / hazeHeight;
  float du = u1 - u0;
  if (abs(du) < 1e-4) return hazeBeta * len * exp(-u0);
  return hazeBeta * len * (exp(-u0) - exp(-u1)) / du;
}
void main(void) {
  if (opacity <= 0.0) discard;
  vec3 up = normalize(vWorld - centre);
  vec3 d = normalize((toPlanet * vec4(up, 0.0)).xyz);
  vec2 uv = pictureUv(d);
  float density = mix(pictureBrightness(texture2D(pictureA, uv).rgb), pictureBrightness(texture2D(pictureB, uv).rgb), mixShare);
  if (density <= 0.001) discard;
  float sunUp = dot(up, normalize(sunDirection));
  float day = smoothstep(-0.1, 0.2, sunUp);
  float warm = 1.0 - smoothstep(0.0, 0.3, sunUp);
  vec3 night = vec3(0.12, 0.13, 0.17);
  vec3 light = (night + (cloudColor - night) * day) * (vec3(1.0) - warm * (vec3(1.0) - vec3(1.0, 0.62, 0.42)));
  float alpha = density * opacity * (0.35 + 0.65 * day);
  float hd = cloudHazeDepth(length(eye - centre) - planetRadius, length(vWorld - centre) - planetRadius, length(vWorld - eye));
  alpha *= exp(-hd * hd * 1.4427);
  gl_FragColor = vec4(light, alpha);
}`;

const CLOUD_MAP_FRAGMENT_WGSL = `
varying vWorld: vec3f;
uniform eye: vec3f;
uniform centre: vec3f;
uniform toPlanet: mat4x4f;
uniform sunDirection: vec3f;
uniform cloudColor: vec3f;
uniform opacity: f32;
uniform mixShare: f32;
uniform hazeBeta: f32;
uniform hazeHeight: f32;
uniform planetRadius: f32;
var pictureASampler: sampler;
var pictureA: texture_2d<f32>;
var pictureBSampler: sampler;
var pictureB: texture_2d<f32>;
${UV_WGSL}
fn pictureBrightness(c: vec3f) -> f32 {
  return dot(c, vec3f(0.2126, 0.7152, 0.0722));
}
fn cloudHazeDepth(a0: f32, a1: f32, len: f32) -> f32 {
  if (uniforms.hazeBeta <= 0.0 || len <= 0.0) { return 0.0; }
  let u0 = max(a0, 0.0) / uniforms.hazeHeight;
  let u1 = max(a1, 0.0) / uniforms.hazeHeight;
  let du = u1 - u0;
  if (abs(du) < 1e-4) { return uniforms.hazeBeta * len * exp(-u0); }
  return uniforms.hazeBeta * len * (exp(-u0) - exp(-u1)) / du;
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  if (uniforms.opacity <= 0.0) { discard; }
  let up = normalize(input.vWorld - uniforms.centre);
  let d = normalize((uniforms.toPlanet * vec4f(up, 0.0)).xyz);
  let uv = pictureUv(d);
  let density = mix(pictureBrightness(textureSampleLevel(pictureA, pictureASampler, uv, 0.0).rgb), pictureBrightness(textureSampleLevel(pictureB, pictureBSampler, uv, 0.0).rgb), uniforms.mixShare);
  if (density <= 0.001) { discard; }
  let sunUp = dot(up, normalize(uniforms.sunDirection));
  let day = smoothstep(-0.1, 0.2, sunUp);
  let warm = 1.0 - smoothstep(0.0, 0.3, sunUp);
  let night = vec3f(0.12, 0.13, 0.17);
  let light = (night + (uniforms.cloudColor - night) * day) * (vec3f(1.0) - warm * (vec3f(1.0) - vec3f(1.0, 0.62, 0.42)));
  var alpha = density * uniforms.opacity * (0.35 + 0.65 * day);
  let hd = cloudHazeDepth(length(uniforms.eye - uniforms.centre) - uniforms.planetRadius, length(input.vWorld - uniforms.centre) - uniforms.planetRadius, length(input.vWorld - uniforms.eye));
  alpha *= exp(-hd * hd * 1.4427);
  fragmentOutputs.color = vec4f(light, alpha);
}`;

// ---- The night lights: read where the eye's line meets altitude 0, shown where the sun is down there. ----
const NIGHT_FRAGMENT_GLSL = `
precision highp float;
varying vec3 vWorld;
uniform vec3 eye;
uniform vec3 centre;
uniform mat4 toPlanet;
uniform vec3 sunDirection;
uniform float planetRadius;
uniform float drawnScale;
uniform float strength;
uniform sampler2D picture;
${UV_GLSL}
void main(void) {
  if (strength <= 0.0) discard;
  // The eye from the centre at the planet's own size, and the line from it through this point of the sphere.
  vec3 o = eye - centre;
  vec3 dir = normalize((vWorld - centre) / drawnScale - o);
  float b = dot(o, dir);
  float h = b * b - (dot(o, o) - planetRadius * planetRadius);
  if (h < 0.0 || b > 0.0) discard;
  vec3 up = normalize(o + (-b - sqrt(h)) * dir);
  float sunUp = dot(up, normalize(sunDirection));
  float x = clamp(-sunUp / 0.104528, 0.0, 1.0);
  float share = x * x * (3.0 - 2.0 * x) * strength;
  if (share <= 0.0) discard;
  vec3 d = normalize((toPlanet * vec4(up, 0.0)).xyz);
  gl_FragColor = vec4(texture2D(picture, pictureUv(d)).rgb * share, 1.0);
}`;

const NIGHT_FRAGMENT_WGSL = `
varying vWorld: vec3f;
uniform eye: vec3f;
uniform centre: vec3f;
uniform toPlanet: mat4x4f;
uniform sunDirection: vec3f;
uniform planetRadius: f32;
uniform drawnScale: f32;
uniform strength: f32;
var pictureSampler: sampler;
var picture: texture_2d<f32>;
${UV_WGSL}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  if (uniforms.strength <= 0.0) { discard; }
  let o = uniforms.eye - uniforms.centre;
  let dir = normalize((input.vWorld - uniforms.centre) / uniforms.drawnScale - o);
  let b = dot(o, dir);
  let h = b * b - (dot(o, o) - uniforms.planetRadius * uniforms.planetRadius);
  if (h < 0.0 || b > 0.0) { discard; }
  let up = normalize(o + (-b - sqrt(h)) * dir);
  let sunUp = dot(up, normalize(uniforms.sunDirection));
  let x = clamp(-sunUp / 0.104528, 0.0, 1.0);
  let share = x * x * (3.0 - 2.0 * x) * uniforms.strength;
  if (share <= 0.0) { discard; }
  let d = normalize((uniforms.toPlanet * vec4f(up, 0.0)).xyz);
  fragmentOutputs.color = vec4f(textureSampleLevel(picture, pictureSampler, pictureUv(d), 0.0).rgb * share, 1.0);
}`;

export interface PictureShaderSources {
  shaderLanguage: ShaderLanguage;
  vertexSource: string;
  fragmentSource: string;
}

/** WGSL on WebGPU, natively; GLSL on every other engine. */
export function selectPictureShaderSources(what: 'cloud-map' | 'night-lights', engineKind?: string): PictureShaderSources {
  const wgsl = engineKind === 'webgpu';
  const fragmentSource = what === 'cloud-map' ? (wgsl ? CLOUD_MAP_FRAGMENT_WGSL : CLOUD_MAP_FRAGMENT_GLSL) : wgsl ? NIGHT_FRAGMENT_WGSL : NIGHT_FRAGMENT_GLSL;
  return { shaderLanguage: wgsl ? ShaderLanguage.WGSL : ShaderLanguage.GLSL, vertexSource: wgsl ? VERTEX_WGSL : VERTEX_GLSL, fragmentSource };
}

/** A picture on the card. */
export type PictureTexture = RawTexture;

/**
 * Reads a PNG's or a JPEG's bytes to pixels of the given size, rows from the
 * top, by the browser's own decoder. A larger picture is drawn smaller as it
 * is decoded.
 */
export async function decodePicture(bytes: Uint8Array, width: number, height: number): Promise<PicturePixels> {
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart]), { resizeWidth: width, resizeHeight: height, resizeQuality: 'medium', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  try {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('no canvas to read the picture with');
    context.drawImage(bitmap, 0, 0, width, height);
    return { width, height, data: context.getImageData(0, 0, width, height).data };
  } finally {
    bitmap.close();
  }
}

/** Puts pixels on the card: read smoothly, meeting left to right, held at the poles, with no smaller copies. */
export function uploadPicture(scene: Scene, pixels: PicturePixels): PictureTexture {
  const data = pixels.data instanceof Uint8Array ? pixels.data : new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength);
  const texture = RawTexture.CreateRGBATexture(data, pixels.width, pixels.height, scene, false, false, Constants.TEXTURE_BILINEAR_SAMPLINGMODE);
  texture.wrapU = Texture.WRAP_ADDRESSMODE;
  texture.wrapV = Texture.CLAMP_ADDRESSMODE;
  return texture;
}

/** A cloud map as drawn: a layer of clouds whose cloud is the pictures given it. */
export interface CloudMapHandle extends CloudsHandle {
  /** The two pictures to draw between and how far from the first toward the second; null draws nothing. */
  setPictures(now: { a: PictureTexture; b: PictureTexture; mix: number } | null): void;
}

export function createCloudMap(scene: Scene, layer: CloudLayer, opts: { engineKind?: string }): CloudMapHandle {
  const sources = selectPictureShaderSources('cloud-map', opts.engineKind);
  // A unit sphere, scaled to the layer, as a layer of clouds is.
  const mesh = CreateSphere('cloud-map', { diameter: 2, segments: 192 }, scene);
  mesh.isPickable = false;
  mesh.applyFog = false;
  mesh.alphaIndex = CLOUD_MAP_ALPHA_INDEX;
  const material = new ShaderMaterial(
    'cloud-map',
    scene,
    { vertexSource: sources.vertexSource, fragmentSource: sources.fragmentSource },
    { attributes: ['position'], uniforms: [...CLOUD_MAP_UNIFORMS], samplers: ['pictureA', 'pictureB'], needAlphaBlending: true, shaderLanguage: sources.shaderLanguage },
  );
  material.backFaceCulling = false;
  material.disableDepthWrite = true;
  mesh.material = material;
  let radius = layer.radius;
  let layerOpacity = 1;
  let strengthNow = 1;
  let pictured = false;
  let shown = true;
  const setLayer = (l: CloudLayer) => {
    radius = l.radius;
    mesh.scaling.setAll(radius);
    layerOpacity = l.opacity;
    material.setFloat('opacity', layerOpacity * strengthNow);
    material.setColor3('cloudColor', new Color3(...l.color));
  };
  setLayer(layer);
  material.setFloat('mixShare', 0);
  // Nothing is drawn until there is a picture to read: a sampler with no texture is not a shader to run.
  mesh.setEnabled(false);
  const places = { eye: new Vector3(), centre: new Vector3() };
  atEachBind(material, scene, (inputs, origin) => {
    inputs.setFloat3('eye', places.eye.x - origin.x, places.eye.y - origin.y, places.eye.z - origin.z);
    inputs.setFloat3('centre', places.centre.x - origin.x, places.centre.y - origin.y, places.centre.z - origin.z);
  });
  return {
    setLayer,
    setPictures(now) {
      pictured = now !== null;
      if (now) {
        material.setTexture('pictureA', now.a);
        material.setTexture('pictureB', now.b);
        material.setFloat('mixShare', Math.max(0, Math.min(1, now.mix)));
      }
      mesh.setEnabled(pictured && shown);
    },
    update(eye, centre, toPlanet, sun, _timeS, haze, strength = 1, drawn) {
      if (strength !== strengthNow) {
        strengthNow = strength;
        material.setFloat('opacity', layerOpacity * strengthNow);
      }
      mesh.position.copyFrom(drawn?.centre ?? centre);
      mesh.scaling.setAll(radius * (drawn?.scale ?? 1));
      places.eye.copyFrom(eye);
      places.centre.copyFrom(centre);
      material.setMatrix('toPlanet', toPlanet);
      material.setVector3('sunDirection', sun);
      material.setFloat('hazeBeta', haze.beta);
      material.setFloat('hazeHeight', haze.height);
      material.setFloat('planetRadius', haze.planetRadius);
    },
    // Ready with no picture too: there is then nothing of it to wait for.
    isReady: () => !pictured || material.isReady(mesh),
    setGroup(id) {
      mesh.renderingGroupId = id;
    },
    setOutside(on) {
      material.backFaceCulling = on;
      material.zOffsetUnits = on ? -OUTSIDE_DEPTH_UNITS : 0;
    },
    setEnabled(on) {
      shown = on;
      mesh.setEnabled(pictured && shown);
    },
    dispose() {
      mesh.dispose(false, false);
      material.dispose();
    },
  };
}

/** The night lights as drawn. */
export interface NightLightsHandle {
  /** The picture to draw; null draws nothing. */
  setPicture(picture: PictureTexture | null): void;
  /**
   * Each frame: the eye and the planet's centre in the scene, the turn from
   * the scene's axes to the planet's, and the direction toward the sun.
   * `drawn`, for a planet drawn smaller about a point: where its centre is
   * drawn and how much smaller; `centre` is then that drawn centre, and `eye`
   * as far from it as the eye truly is from the planet's.
   */
  update(eye: Vector3, centre: Vector3, toPlanet: Matrix, sun: Vector3, drawn?: { centre: Vector3; scale: number }): void;
  setGroup(id: number): void;
  setOutside(on: boolean): void;
  setEnabled(on: boolean): void;
  dispose(): void;
}

/**
 * The night lights of a planet of `planetRadius`, carried on a sphere of
 * `carrierRadius` around it, above its ground and its air. They show from
 * outside that sphere only, coming in over the first of its height above it.
 */
export function createNightLights(scene: Scene, o: { planetRadius: number; carrierRadius: number; engineKind?: string }): NightLightsHandle {
  const sources = selectPictureShaderSources('night-lights', o.engineKind);
  const mesh = CreateSphere('night-lights', { diameter: 2, segments: 96 }, scene);
  mesh.isPickable = false;
  mesh.applyFog = false;
  mesh.alphaIndex = NIGHT_LIGHTS_ALPHA_INDEX;
  mesh.scaling.setAll(o.carrierRadius);
  const material = new ShaderMaterial(
    'night-lights',
    scene,
    { vertexSource: sources.vertexSource, fragmentSource: sources.fragmentSource },
    { attributes: ['position'], uniforms: [...NIGHT_LIGHTS_UNIFORMS], samplers: ['picture'], needAlphaBlending: true, shaderLanguage: sources.shaderLanguage },
  );
  // Light added to what is behind it, from the sphere's near side only.
  material.alphaMode = Constants.ALPHA_ADD;
  material.backFaceCulling = true;
  material.disableDepthWrite = true;
  material.setFloat('planetRadius', o.planetRadius);
  material.setFloat('drawnScale', 1);
  material.setFloat('strength', 0);
  mesh.material = material;
  mesh.setEnabled(false);
  let pictured = false;
  let shown = true;
  let strength = 0;
  const places = { eye: new Vector3(), centre: new Vector3() };
  atEachBind(material, scene, (inputs, origin) => {
    inputs.setFloat3('eye', places.eye.x - origin.x, places.eye.y - origin.y, places.eye.z - origin.z);
    inputs.setFloat3('centre', places.centre.x - origin.x, places.centre.y - origin.y, places.centre.z - origin.z);
  });
  const show = () => mesh.setEnabled(pictured && shown && strength > 0);
  return {
    setPicture(picture) {
      pictured = picture !== null;
      if (picture) material.setTexture('picture', picture);
      show();
    },
    update(eye, centre, toPlanet, sun, drawn) {
      const scale = drawn?.scale ?? 1;
      mesh.position.copyFrom(drawn?.centre ?? centre);
      mesh.scaling.setAll(o.carrierRadius * scale);
      places.eye.copyFrom(eye);
      places.centre.copyFrom(centre);
      strength = nightLightsStrength(Vector3.Distance(eye, centre), o.planetRadius, o.carrierRadius);
      material.setFloat('strength', strength);
      material.setFloat('drawnScale', scale);
      material.setMatrix('toPlanet', toPlanet);
      material.setVector3('sunDirection', sun);
      show();
    },
    setGroup(id) {
      mesh.renderingGroupId = id;
    },
    setOutside(on) {
      material.zOffsetUnits = on ? -OUTSIDE_DEPTH_UNITS : 0;
    },
    setEnabled(on) {
      shown = on;
      show();
    },
    dispose() {
      mesh.dispose(false, false);
      material.dispose();
    },
  };
}

/**
 * How much of the night lights shows for an eye `distance` from the planet's
 * centre: none at the carrying sphere or under it, all from twice its height
 * over the ground, and evenly between.
 */
export function nightLightsStrength(distance: number, planetRadius: number, carrierRadius: number): number {
  const height = carrierRadius - planetRadius;
  if (!(height > 0)) return distance > carrierRadius ? 1 : 0;
  return Math.max(0, Math.min(1, (distance - carrierRadius) / height));
}
