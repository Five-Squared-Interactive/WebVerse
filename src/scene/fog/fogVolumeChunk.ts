// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The fog profile's volumes, drawn (specs/veml/profiles/fog.md, fog:volume) —
 * a code-split chunk, loaded only for a world that places a volume.
 *
 * Each volume is a unit box under its entity's node, so it goes where the
 * entity goes, drawn with its own material after everything opaque. Its
 * shader takes the eye's ray through the pixel into the shape's own space,
 * finds where it enters the box and where it leaves, and gathers the
 * volume's thickness between, at twelve points, with the shape and its
 * falloff deciding how much each point holds (fogMaths.ts is the reference).
 *
 * The two things the profile makes a shell keep:
 * - **The eye inside.** The box's back faces are drawn, never its front, so
 *   the volume covers the view from within it, and the ray is gathered from
 *   the eye where the eye is inside.
 * - **Surfaces inside.** The ray stops at the first opaque surface, read from
 *   a map of the scene's depth drawn before the volumes, so a wall a volume
 *   passes through is fogged only by what is in front of it and the volume
 *   thins to nothing along the wall, with no hard edge. The depth test is
 *   off for the volumes: the map does that work, per pixel, smoothly.
 *
 * A volume is never solid: its box is not pickable, collides with nothing,
 * and is never registered, so nothing walks on it or selects it. The shader
 * is authored in GLSL and WGSL, chosen by engine kind, as the water's is.
 */
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage';
import { RenderTargetTexture } from '@babylonjs/core/Materials/Textures/renderTargetTexture';
import { DepthRenderer } from '@babylonjs/core/Rendering/depthRenderer';
import { Constants } from '@babylonjs/core/Engines/constants';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { Color4 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Vector2, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { nearestFirst, VOLUME_PER_M, type FogShape } from './fogMaths';
import { atEachBind, fromDrawnToRef } from '../drawOrigin';

/** Points sampled along each ray inside a volume: enough that a falloff of 0.1 shows no banding at a 5 m cone. */
export const FOG_VOLUME_STEPS = 12;
const SHAPE_CODE: Record<FogShape, number> = { box: 0, sphere: 1, cylinder: 2, cone: 3 };

export interface FogVolumeSpec {
  shape: FogShape;
  density: number;
  color: { r: number; g: number; b: number; a: number };
  falloff: number;
  glow: number;
}

export interface FogVolumeLayer {
  /** Place a volume under `parent` (the world frame when null). */
  add(volume: FogVolumeSpec, parent: TransformNode | null): void;
  /** How many are drawn at most, nearest first; 0 draws none. */
  setCap(cap: number): void;
  /** Per frame, before the scene is drawn. */
  update(): void;
  /** The volumes placed, and those drawn last frame. */
  counts(): { placed: number; drawn: number };
  dispose(): void;
}

export type FogVolumeChunkModule = {
  createFogVolumeLayer(scene: Scene, camera: Camera, engineKind?: string, cap?: number): FogVolumeLayer;
};

const VERTEX_GLSL = `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
uniform mat4 world;
varying vec3 vWorldPos;
void main(void) {
  vWorldPos = (world * vec4(position, 1.0)).xyz;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}`;

const FRAGMENT_GLSL = `
precision highp float;
varying vec3 vWorldPos;
uniform vec3 eye;
uniform mat4 toLocal;
uniform float shape;
uniform float density;
uniform float falloff;
uniform vec4 color;
uniform float glow;
uniform float light;
uniform sampler2D sceneDepth;
uniform vec2 screenSize;
uniform vec3 camForward;
uniform float camFar;
float insideness(vec3 p) {
  float ay = 0.5 - abs(p.y);
  float r = length(p.xz);
  if (shape < 0.5) return min(min(0.5 - abs(p.x), ay), 0.5 - abs(p.z)) / 0.5;
  if (shape < 1.5) return (0.5 - length(p)) / 0.5;
  if (shape < 2.5) return min(0.5 - r, ay) / 0.5;
  return min(0.5 * (0.5 - p.y) - r, ay) / 0.5;
}
float share(float ins) {
  if (ins <= 0.0) return 0.0;
  return falloff <= 0.0 ? 1.0 : smoothstep(0.0, falloff, ins);
}
void main(void) {
  vec3 toFace = vWorldPos - eye;
  vec3 d = normalize(toFace);
  vec3 o = (toLocal * vec4(eye, 1.0)).xyz;
  vec3 dl = (toLocal * vec4(d, 0.0)).xyz;
  vec3 safe = sign(dl) * max(abs(dl), vec3(1e-6)) + vec3(equal(dl, vec3(0.0))) * 1e-6;
  vec3 t0 = (vec3(-0.5) - o) / safe;
  vec3 t1 = (vec3(0.5) - o) / safe;
  vec3 tn = min(t0, t1);
  vec3 tf = max(t0, t1);
  float tIn = max(max(max(tn.x, tn.y), tn.z), 0.0);
  float tOut = min(min(tf.x, tf.y), tf.z);
  float z = texture2D(sceneDepth, gl_FragCoord.xy / screenSize).r;
  if (z > 0.0 && z < camFar) tOut = min(tOut, z / max(dot(d, camForward), 1e-4));
  if (tOut <= tIn) discard;
  float dt = (tOut - tIn) / ${FOG_VOLUME_STEPS}.0;
  float sum = 0.0;
  for (int i = 0; i < ${FOG_VOLUME_STEPS}; i++) {
    sum += share(insideness(o + dl * (tIn + (float(i) + 0.5) * dt)));
  }
  float a = 1.0 - exp(-density * ${VOLUME_PER_M.toFixed(7)} * sum * dt);
  gl_FragColor = vec4(color.rgb * (light * (1.0 - glow) + glow), a * color.a);
}`;

const VERTEX_WGSL = `
attribute position: vec3f;
uniform worldViewProjection: mat4x4f;
uniform world: mat4x4f;
varying vWorldPos: vec3f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.vWorldPos = (uniforms.world * vec4f(vertexInputs.position, 1.0)).xyz;
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(vertexInputs.position, 1.0);
}`;

const FRAGMENT_WGSL = `
varying vWorldPos: vec3f;
uniform eye: vec3f;
uniform toLocal: mat4x4f;
uniform shape: f32;
uniform density: f32;
uniform falloff: f32;
uniform color: vec4f;
uniform glow: f32;
uniform light: f32;
var sceneDepthSampler: sampler;
var sceneDepth: texture_2d<f32>;
uniform screenSize: vec2f;
uniform camForward: vec3f;
uniform camFar: f32;
fn insideness(p: vec3f) -> f32 {
  let ay = 0.5 - abs(p.y);
  let r = length(p.xz);
  if (uniforms.shape < 0.5) { return min(min(0.5 - abs(p.x), ay), 0.5 - abs(p.z)) / 0.5; }
  if (uniforms.shape < 1.5) { return (0.5 - length(p)) / 0.5; }
  if (uniforms.shape < 2.5) { return min(0.5 - r, ay) / 0.5; }
  return min(0.5 * (0.5 - p.y) - r, ay) / 0.5;
}
fn share(ins: f32) -> f32 {
  if (ins <= 0.0) { return 0.0; }
  if (uniforms.falloff <= 0.0) { return 1.0; }
  return smoothstep(0.0, uniforms.falloff, ins);
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let d = normalize(input.vWorldPos - uniforms.eye);
  let o = (uniforms.toLocal * vec4f(uniforms.eye, 1.0)).xyz;
  let dl = (uniforms.toLocal * vec4f(d, 0.0)).xyz;
  let safe = select(dl, vec3f(1e-6), abs(dl) < vec3f(1e-6));
  let t0 = (vec3f(-0.5) - o) / safe;
  let t1 = (vec3f(0.5) - o) / safe;
  let tn = min(t0, t1);
  let tf = max(t0, t1);
  let tIn = max(max(max(tn.x, tn.y), tn.z), 0.0);
  var tOut = min(min(tf.x, tf.y), tf.z);
  let z = textureSampleLevel(sceneDepth, sceneDepthSampler, fragmentInputs.position.xy / uniforms.screenSize, 0.0).r;
  if (z > 0.0 && z < uniforms.camFar) { tOut = min(tOut, z / max(dot(d, uniforms.camForward), 1e-4)); }
  if (tOut <= tIn) { discard; }
  let dt = (tOut - tIn) / ${FOG_VOLUME_STEPS}.0;
  var sum = 0.0;
  for (var i: i32 = 0; i < ${FOG_VOLUME_STEPS}; i++) {
    sum = sum + share(insideness(o + dl * (tIn + (f32(i) + 0.5) * dt)));
  }
  let a = 1.0 - exp(-uniforms.density * ${VOLUME_PER_M.toFixed(7)} * sum * dt);
  fragmentOutputs.color = vec4f(uniforms.color.rgb * (uniforms.light * (1.0 - uniforms.glow) + uniforms.glow), a * uniforms.color.a);
}`;

export interface FogVolumeShaderSources {
  shaderLanguage: ShaderLanguage;
  vertexSource: string;
  fragmentSource: string;
}

/** WGSL on WebGPU, GLSL on the WebGL2 floor. Pure, so the selection is unit-tested without a GPU. */
export function selectFogVolumeShaderSources(engineKind?: string): FogVolumeShaderSources {
  if (engineKind === 'webgpu') return { shaderLanguage: ShaderLanguage.WGSL, vertexSource: VERTEX_WGSL, fragmentSource: FRAGMENT_WGSL };
  return { shaderLanguage: ShaderLanguage.GLSL, vertexSource: VERTEX_GLSL, fragmentSource: FRAGMENT_GLSL };
}

/** How brightly the world lights a volume that gives no light of its own: its lights, as a share of full light. */
function worldLight(scene: Scene): number {
  let sum = scene.ambientColor.r * 0.3 + scene.ambientColor.g * 0.59 + scene.ambientColor.b * 0.11;
  for (const l of scene.lights) {
    if (!l.isEnabled()) continue;
    const c = l.diffuse;
    sum += l.intensity * (c.r * 0.3 + c.g * 0.59 + c.b * 0.11);
  }
  return Math.min(1, sum);
}

interface Placed {
  mesh: Mesh;
  material: ShaderMaterial;
}

export function createFogVolumeLayer(scene: Scene, camera: Camera, engineKind?: string, cap = 8): FogVolumeLayer {
  const sources = selectFogVolumeShaderSources(engineKind);
  const engine = scene.getEngine();
  // The scene's depth, in metres along the camera's view, drawn before the volumes from what is drawn opaque.
  const type = engine.getCaps().textureHalfFloatRender ? Constants.TEXTURETYPE_HALF_FLOAT : Constants.TEXTURETYPE_FLOAT;
  const size = { width: engine.getRenderWidth(), height: engine.getRenderHeight() };
  const map = new RenderTargetTexture('fog-volumes-depth', size, scene, {
    generateMipMaps: false,
    doNotChangeAspectRatio: true,
    type,
    samplingMode: Constants.TEXTURE_NEAREST_SAMPLINGMODE,
    generateDepthBuffer: true,
  });
  const depth = new DepthRenderer(scene, type, camera, false, Constants.TEXTURE_NEAREST_SAMPLINGMODE, true, 'fog-volumes-depth', map);
  const opaque: AbstractMesh[] = [];
  let chosenFor = -1;
  map.getCustomRenderList = (_pass, seen, count) => {
    const frame = scene.getFrameId();
    if (frame === chosenFor) return opaque;
    chosenFor = frame;
    opaque.length = 0;
    for (let i = 0; i < count; i++) {
      const mesh = seen?.[i];
      if (mesh?.material && !mesh.material.needAlphaBlending()) opaque.push(mesh);
    }
    return opaque;
  };
  let mapAttached = false;
  const attachMap = (on: boolean): void => {
    if (on === mapAttached) return;
    mapAttached = on;
    if (on) scene.customRenderTargets.unshift(map);
    else scene.customRenderTargets.splice(scene.customRenderTargets.indexOf(map), 1);
  };

  const placed: Placed[] = [];
  let drawCap = Math.max(0, Math.floor(cap));
  let drawn = 0;
  const screen = new Vector2();

  return {
    add(volume, parent) {
      const mesh = CreateBox(`fog-volume:${placed.length}`, { size: 1 }, scene);
      mesh.parent = parent;
      // Never solid: not selected, not collided with, not stood on (it is never registered).
      mesh.isPickable = false;
      mesh.checkCollisions = false;
      const material = new ShaderMaterial(
        `fog-volume:${placed.length}`,
        scene,
        { vertexSource: sources.vertexSource, fragmentSource: sources.fragmentSource },
        {
          attributes: ['position'],
          uniforms: ['worldViewProjection', 'world', 'eye', 'toLocal', 'shape', 'density', 'falloff', 'color', 'glow', 'light', 'screenSize', 'camForward', 'camFar'],
          samplers: ['sceneDepth'],
          needAlphaBlending: true,
          shaderLanguage: sources.shaderLanguage,
        },
      );
      // Back faces only, so an eye inside still sees the volume; no depth test, as the depth map stops each ray.
      material.backFaceCulling = true;
      material.cullBackFaces = false;
      material.disableDepthWrite = true;
      material.depthFunction = Constants.ALWAYS;
      material.alphaMode = Constants.ALPHA_COMBINE;
      material.setFloat('shape', SHAPE_CODE[volume.shape]);
      material.setFloat('density', volume.density);
      material.setFloat('falloff', volume.falloff);
      material.setColor4('color', new Color4(volume.color.r, volume.color.g, volume.color.b, volume.color.a));
      material.setFloat('glow', volume.glow);
      material.setTexture('sceneDepth', map);
      // The eye, and the way from the scene into the volume's own axes, counted from where the scene is drawn about
      // as this volume is: its faces reach the shader counted from there. Each volume has its own way in.
      const toLocal = new Matrix();
      atEachBind(material, scene, (inputs, origin) => {
        const eye = camera.globalPosition;
        inputs.setFloat3('eye', eye.x - origin.x, eye.y - origin.y, eye.z - origin.z);
        mesh.getWorldMatrix().invertToRef(toLocal);
        inputs.setMatrix('toLocal', fromDrawnToRef(toLocal, origin, toLocal));
      });
      mesh.material = material;
      placed.push({ mesh, material });
    },
    setCap(next) {
      drawCap = Math.max(0, Math.floor(next));
    },
    update() {
      const eye = camera.globalPosition;
      const chosen = new Set(nearestFirst(placed.map((p) => p.mesh.getAbsolutePosition()), eye, drawCap));
      drawn = 0;
      const forward = camera.getDirection(Vector3.Forward());
      screen.set(engine.getRenderWidth(), engine.getRenderHeight());
      const light = worldLight(scene);
      placed.forEach((p, i) => {
        const show = chosen.has(i);
        p.mesh.isVisible = show;
        if (!show || !p.mesh.isEnabled()) return;
        drawn += 1;
        p.mesh.computeWorldMatrix(true);
        p.material.setVector3('camForward', forward);
        p.material.setFloat('camFar', camera.maxZ);
        p.material.setVector2('screenSize', screen);
        p.material.setFloat('light', light);
      });
      if (map.getRenderWidth() !== screen.x || map.getRenderHeight() !== screen.y) map.resize({ width: screen.x, height: screen.y });
      attachMap(drawn > 0);
    },
    counts() {
      return { placed: placed.length, drawn };
    },
    dispose() {
      attachMap(false);
      for (const p of placed) {
        p.material.dispose();
        p.mesh.dispose();
      }
      placed.length = 0;
      depth.dispose();
      map.dispose();
    },
  };
}
