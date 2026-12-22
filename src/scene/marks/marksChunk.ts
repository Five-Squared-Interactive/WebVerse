// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The marks profile, drawn (specs/veml/profiles/marks.md): a code-split
 * chunk, loaded with a world's first line, set of points or label.
 *
 * Each mark is one mesh with its own material, so a set of points is one
 * draw however many points it holds. A mark's corners all sit at its points;
 * the vertex shader works out where each point falls on screen and moves the
 * corner out from there by a number of pixels, so a line is as wide, a dot
 * as large and a label as tall at any distance.
 *
 * **Where a point falls.** Points reach the shader as two singles each, and
 * so does the eye in the mark's own axes, handed over as each camera draws
 * (marksMaths.ts says why). The shader takes one from the other, turns the
 * short way that is left by the mark's world matrix, and projects it with
 * the scene's own matrix, which is counted from the eye too (drawOrigin.ts).
 *
 * **What hides a mark.** A mark writes no depth. An occluded one is tested
 * against the depth of what is drawn opaque; one that is not is drawn
 * whatever is in front. A label is drawn a little nearer than its point, by
 * its own text's height, so the surface its point rests on does not cut it;
 * what is nearer than that hides the part of the label it covers.
 *
 * **How a mark meets what is behind it.** It covers it by its alpha, or,
 * where the mark is additive, adds its colour times its alpha to it, so
 * marks that overlap grow brighter and none darkens anything.
 *
 * A mark's mesh is never a child of its entity's node: it copies the node's
 * world matrix each frame instead, so it is never counted in the entity's
 * bounds, picked, collided with or given a body. Shaders are authored in
 * GLSL and WGSL, chosen by engine kind.
 */
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Constants } from '@babylonjs/core/Engines/constants';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { Matrix, Vector3, Vector4 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { atEachBind } from '../drawOrigin';
import { labelLayout, labelOffset, labelPull, lineBuffers, pointBuffers, splitDouble, type LabelLayout } from './marksMaths';
import { POINT_SIZE, type LabelState, type LineState, type MarkState, type MarksRealizer, type PointsState } from './marks';

/** The start of every vertex shader: from the eye to a point given as two singles, turned and projected. */
const CLIP_GLSL = `
precision highp float;
uniform mat4 world;
uniform mat4 viewProjection;
uniform vec3 eyeHigh;
uniform vec3 eyeLow;
uniform vec4 view4;
vec3 fromEye(vec3 hi, vec3 lo) {
  return (world * vec4((hi - eyeHigh) + (lo - eyeLow), 0.0)).xyz;
}`;
const CLIP_WGSL = `
uniform world : mat4x4f;
uniform viewProjection : mat4x4f;
uniform eyeHigh : vec3f;
uniform eyeLow : vec3f;
uniform view4 : vec4f;
fn fromEye(hi: vec3f, lo: vec3f) -> vec3f {
  return (uniforms.world * vec4f((hi - uniforms.eyeHigh) + (lo - uniforms.eyeLow), 0.0)).xyz;
}`;

// view4 is one pixel in clip space (x, y), device pixels per pixel, and a number of the kind's own:
// the near plane for a line, the distance points at infinity are drawn at, a label's pull towards the eye.
// A line's look is its width, dash, gap and dash unit.
const LINE_VERTEX_GLSL = `${CLIP_GLSL}
attribute vec3 position;
attribute vec3 posLow;
attribute vec3 other;
attribute vec3 otherLow;
attribute vec4 along;
uniform vec4 look;
varying vec2 vAlong;
void main(void) {
  vec4 a = viewProjection * vec4(fromEye(position, posLow), 1.0);
  vec4 b = viewProjection * vec4(fromEye(other, otherLow), 1.0);
  float da = along.z;
  float near = view4.w;
  float hidden = 0.0;
  if (a.w < near) {
    if (b.w < near) {
      hidden = 1.0;
    } else {
      float t = (near - a.w) / (b.w - a.w);
      a = mix(a, b, t);
      da = mix(da, along.w, t);
    }
  } else if (b.w < near) {
    b = mix(b, a, (near - b.w) / (a.w - b.w));
  }
  vec2 sa = a.xy / (a.w * view4.xy);
  vec2 sb = b.xy / (b.w * view4.xy);
  vec2 d = sb - sa;
  float len = length(d);
  d = len > 1e-6 ? d / len : vec2(1.0, 0.0);
  vec2 off = (vec2(-d.y, d.x) * along.x - d) * (look.x * 0.5);
  vAlong = vec2(da, along.y);
  gl_Position = hidden > 0.5 ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(a.xy + off * view4.xy * a.w, a.z, a.w);
}`;
const LINE_FRAGMENT_GLSL = `
precision highp float;
varying vec2 vAlong;
uniform vec4 color;
uniform vec4 look;
uniform vec4 view4;
void main(void) {
  float perPixel = max(length(vec2(dFdx(vAlong.x), dFdy(vAlong.x))) * view4.z, 1e-30);
  if (look.y > 0.0) {
    float scale = floor(log2(perPixel) + 0.5);
    float period = (look.y + look.z) * exp2(scale);
    float phase = fract(fract(vAlong.y * exp2(look.w - scale)) + vAlong.x / period);
    if (phase > look.y / (look.y + look.z)) discard;
  }
  gl_FragColor = color;
}`;
const LINE_VERTEX_WGSL = `${CLIP_WGSL}
attribute position : vec3f;
attribute posLow : vec3f;
attribute other : vec3f;
attribute otherLow : vec3f;
attribute along : vec4f;
uniform look : vec4f;
varying vAlong : vec2f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  var a = uniforms.viewProjection * vec4f(fromEye(vertexInputs.position, vertexInputs.posLow), 1.0);
  var b = uniforms.viewProjection * vec4f(fromEye(vertexInputs.other, vertexInputs.otherLow), 1.0);
  var da = vertexInputs.along.z;
  let near = uniforms.view4.w;
  var hidden = false;
  if (a.w < near) {
    if (b.w < near) {
      hidden = true;
    } else {
      let t = (near - a.w) / (b.w - a.w);
      a = mix(a, b, t);
      da = mix(da, vertexInputs.along.w, t);
    }
  } else if (b.w < near) {
    b = mix(b, a, (near - b.w) / (a.w - b.w));
  }
  let sa = a.xy / (a.w * uniforms.view4.xy);
  let sb = b.xy / (b.w * uniforms.view4.xy);
  var d = sb - sa;
  let len = length(d);
  if (len > 1e-6) { d = d / len; } else { d = vec2f(1.0, 0.0); }
  let off = (vec2f(-d.y, d.x) * vertexInputs.along.x - d) * (uniforms.look.x * 0.5);
  vertexOutputs.vAlong = vec2f(da, vertexInputs.along.y);
  if (hidden) {
    vertexOutputs.position = vec4f(2.0, 2.0, 2.0, 1.0);
  } else {
    vertexOutputs.position = vec4f(a.xy + off * uniforms.view4.xy * a.w, a.z, a.w);
  }
}`;
const LINE_FRAGMENT_WGSL = `
varying vAlong : vec2f;
uniform color : vec4f;
uniform look : vec4f;
uniform view4 : vec4f;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let perPixel = max(length(vec2f(dpdx(fragmentInputs.vAlong.x), dpdy(fragmentInputs.vAlong.x))) * uniforms.view4.z, 1e-30);
  if (uniforms.look.y > 0.0) {
    let scale = floor(log2(perPixel) + 0.5);
    let period = (uniforms.look.y + uniforms.look.z) * exp2(scale);
    let phase = fract(fract(fragmentInputs.vAlong.y * exp2(uniforms.look.w - scale)) + fragmentInputs.vAlong.x / period);
    if (phase > uniforms.look.y / (uniforms.look.y + uniforms.look.z)) { discard; }
  }
  fragmentOutputs.color = uniforms.color;
}`;

// A set of points' look is the size of a point with none of its own, whether the points are at infinity, the
// opacity of the whole set, which fades each point's own colour with the rest, and whether the points are soft.
// A point that is not soft is a flat disc, its last pixel smoothed; a soft one keeps the square of how far a
// fragment is from the rim, which is all of its colour at the middle and none at the rim at any size.
const POINTS_VERTEX_GLSL = `${CLIP_GLSL}
attribute vec3 position;
attribute vec3 posLow;
attribute vec4 color;
attribute vec3 corner;
uniform vec4 look;
uniform vec4 tint;
varying vec4 vColor;
varying vec3 vCorner;
void main(void) {
  vec3 r = look.y > 0.5 ? normalize((world * vec4(position, 0.0)).xyz) * view4.w : fromEye(position, posLow);
  vec4 c = viewProjection * vec4(r, 1.0);
  float size = corner.z > 0.0 ? corner.z : look.x;
  c.xy += corner.xy * (size * 0.5) * view4.xy * c.w;
  vec4 shown = color.a < 0.0 ? tint : color;
  vColor = vec4(shown.rgb, shown.a * look.z);
  vCorner = vec3(corner.xy, size * view4.z);
  gl_Position = c;
}`;
const POINTS_FRAGMENT_GLSL = `
precision highp float;
varying vec4 vColor;
varying vec3 vCorner;
uniform vec4 look;
void main(void) {
  float r = length(vCorner.xy);
  if (r > 1.0) discard;
  float disc = clamp((1.0 - r) * vCorner.z * 0.5, 0.0, 1.0);
  float glow = (1.0 - r) * (1.0 - r);
  gl_FragColor = vec4(vColor.rgb, vColor.a * mix(disc, glow, look.w));
}`;
const POINTS_VERTEX_WGSL = `${CLIP_WGSL}
attribute position : vec3f;
attribute posLow : vec3f;
attribute color : vec4f;
attribute corner : vec3f;
uniform look : vec4f;
uniform tint : vec4f;
varying vColor : vec4f;
varying vCorner : vec3f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  var r = fromEye(vertexInputs.position, vertexInputs.posLow);
  if (uniforms.look.y > 0.5) {
    r = normalize((uniforms.world * vec4f(vertexInputs.position, 0.0)).xyz) * uniforms.view4.w;
  }
  var c = uniforms.viewProjection * vec4f(r, 1.0);
  var size = uniforms.look.x;
  if (vertexInputs.corner.z > 0.0) { size = vertexInputs.corner.z; }
  c = vec4f(c.xy + vertexInputs.corner.xy * (size * 0.5) * uniforms.view4.xy * c.w, c.z, c.w);
  var shown = vertexInputs.color;
  if (vertexInputs.color.a < 0.0) { shown = uniforms.tint; }
  vertexOutputs.vColor = vec4f(shown.rgb, shown.a * uniforms.look.z);
  vertexOutputs.vCorner = vec3f(vertexInputs.corner.xy, size * uniforms.view4.z);
  vertexOutputs.position = c;
}`;
const POINTS_FRAGMENT_WGSL = `
varying vColor : vec4f;
varying vCorner : vec3f;
uniform look : vec4f;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let r = length(fragmentInputs.vCorner.xy);
  if (r > 1.0) { discard; }
  let disc = clamp((1.0 - r) * fragmentInputs.vCorner.z * 0.5, 0.0, 1.0);
  let glow = (1.0 - r) * (1.0 - r);
  fragmentOutputs.color = vec4f(fragmentInputs.vColor.rgb, fragmentInputs.vColor.a * mix(disc, glow, uniforms.look.w));
}`;

// A label's box is its size on screen and where its middle sits from its point, in pixels.
const LABEL_VERTEX_GLSL = `${CLIP_GLSL}
attribute vec3 position;
attribute vec3 posLow;
attribute vec2 uv;
uniform vec4 box;
varying vec2 vUV;
void main(void) {
  vec4 c = viewProjection * vec4(fromEye(position, posLow) * (1.0 - view4.w), 1.0);
  c.xy += ((uv - 0.5) * box.xy + box.zw) * view4.xy * c.w;
  vUV = uv;
  gl_Position = c;
}`;
const LABEL_FRAGMENT_GLSL = `
precision highp float;
varying vec2 vUV;
uniform vec4 color;
uniform sampler2D label;
void main(void) {
  vec4 t = texture2D(label, vUV);
  gl_FragColor = vec4(t.rgb * color.rgb, t.a * color.a);
}`;
const LABEL_VERTEX_WGSL = `${CLIP_WGSL}
attribute position : vec3f;
attribute posLow : vec3f;
attribute uv : vec2f;
uniform box : vec4f;
varying vUV : vec2f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  let c = uniforms.viewProjection * vec4f(fromEye(vertexInputs.position, vertexInputs.posLow) * (1.0 - uniforms.view4.w), 1.0);
  vertexOutputs.vUV = vertexInputs.uv;
  vertexOutputs.position = vec4f(c.xy + ((vertexInputs.uv - vec2f(0.5)) * uniforms.box.xy + uniforms.box.zw) * uniforms.view4.xy * c.w, c.z, c.w);
}`;
const LABEL_FRAGMENT_WGSL = `
varying vUV : vec2f;
uniform color : vec4f;
var labelSampler : sampler;
var label : texture_2d<f32>;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let t = textureSample(label, labelSampler, fragmentInputs.vUV);
  fragmentOutputs.color = vec4f(t.rgb * uniforms.color.rgb, t.a * uniforms.color.a);
}`;

export interface MarkShaderSources {
  shaderLanguage: ShaderLanguage;
  vertexSource: string;
  fragmentSource: string;
}

const SOURCES = {
  line: { glsl: [LINE_VERTEX_GLSL, LINE_FRAGMENT_GLSL], wgsl: [LINE_VERTEX_WGSL, LINE_FRAGMENT_WGSL] },
  points: { glsl: [POINTS_VERTEX_GLSL, POINTS_FRAGMENT_GLSL], wgsl: [POINTS_VERTEX_WGSL, POINTS_FRAGMENT_WGSL] },
  label: { glsl: [LABEL_VERTEX_GLSL, LABEL_FRAGMENT_GLSL], wgsl: [LABEL_VERTEX_WGSL, LABEL_FRAGMENT_WGSL] },
} as const;

/** WGSL on WebGPU, GLSL on the WebGL2 floor. Pure, so the selection is unit-tested without a GPU. */
export function selectMarkShaderSources(kind: MarkState['kind'], engineKind?: string): MarkShaderSources {
  const s = SOURCES[kind];
  return engineKind === 'webgpu'
    ? { shaderLanguage: ShaderLanguage.WGSL, vertexSource: s.wgsl[0], fragmentSource: s.wgsl[1] }
    : { shaderLanguage: ShaderLanguage.GLSL, vertexSource: s.glsl[0], fragmentSource: s.glsl[1] };
}

/**
 * One pixel in clip space, and device pixels per pixel, for the picture
 * being drawn. On the visitor's screen a pixel is a CSS pixel; in a picture
 * drawn at a size of its own (a world's camera shown on a surface) it is one
 * of that picture's.
 */
export function pixelInClip(o: { renderWidth: number; renderHeight: number; screenHeight: number; cssHeight: number; viewportWidth: number; viewportHeight: number }): { x: number; y: number; ratio: number } {
  const onScreen = o.renderHeight === o.screenHeight;
  const ratio = onScreen && o.cssHeight > 0 ? o.screenHeight / o.cssHeight : 1;
  return { x: (2 * ratio) / Math.max(1, o.renderWidth * o.viewportWidth), y: (2 * ratio) / Math.max(1, o.renderHeight * o.viewportHeight), ratio };
}

/** The distance points at infinity are drawn at: just inside the far plane, so everything else is in front of them. */
export function infinityDistance(maxZ: number): number {
  return maxZ > 0 && Number.isFinite(maxZ) ? maxZ * 0.99 : 1e12;
}

export interface MarksRealizerDeps {
  scene: Scene;
  /** The main view's camera. */
  camera: Camera;
  engineKind?: string;
  /** The marks, read every frame. */
  states(): readonly MarkState[];
  /** The node of an entity that carries a mark, or null when the entity is gone. */
  nodeOf(id: string): TransformNode | null;
  /** The node whose own axes are the world's, or null where the scene's are. */
  worldNode(): TransformNode | null;
  /** Told of a mark whose carrier is gone. */
  drop(id: string): void;
}

interface Drawn {
  kind: MarkState['kind'];
  mesh: Mesh;
  material: ShaderMaterial;
  /** The carrier's world matrix, copied each frame. */
  world: Matrix;
  shape: number;
  /** The mark's colour and its look, as the material holds them. */
  color: Vector4;
  look: Vector4;
  texture?: DynamicTexture;
  layout?: LabelLayout;
}

export interface MarksRealizerHandle extends MarksRealizer {
  /** The mesh a mark is drawn as, for tests and measurements. */
  meshOf(id: string): Mesh | null;
  /** Brings what is drawn up to date with the marks; runs before every frame. */
  update(): void;
}

const IDENTITY = Matrix.Identity();
const BASE_UNIFORMS = ['world', 'viewProjection', 'eyeHigh', 'eyeLow', 'view4'];
const ATTRIBUTES = {
  line: ['position', 'posLow', 'other', 'otherLow', 'along'],
  points: ['position', 'posLow', 'color', 'corner'],
  label: ['position', 'posLow', 'uv'],
} as const;
const UNIFORMS = { line: ['look', 'color'], points: ['look', 'tint'], label: ['box', 'color'] } as const;

/** The parts of a 2D context a label's paint uses. */
interface LabelContext {
  font: string;
  textAlign: unknown;
  textBaseline: unknown;
  lineJoin: unknown;
  lineWidth: number;
  strokeStyle: unknown;
  fillStyle: unknown;
  clearRect(x: number, y: number, w: number, h: number): void;
  strokeText(text: string, x: number, y: number): void;
  fillText(text: string, x: number, y: number): void;
}

/** White text with a dark outline: the material tints the white with the label's colour and leaves the outline dark. */
export function paintLabel(ctx: LabelContext, text: string, layout: LabelLayout): void {
  ctx.clearRect(0, 0, layout.texW, layout.texH);
  ctx.font = layout.font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = layout.outline * 2;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
  ctx.strokeText(text, layout.texW / 2, layout.texH / 2);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, layout.texW / 2, layout.texH / 2);
}

export function createMarksRealizer(deps: MarksRealizerDeps): MarksRealizerHandle {
  const { scene } = deps;
  const engine = scene.getEngine();
  const drawn = new Map<string, Drawn>();
  const inverse = new Matrix();
  const eye = new Vector3();
  let disposed = false;

  const make = (state: MarkState): Drawn => {
    const sources = selectMarkShaderSources(state.kind, deps.engineKind);
    const mesh = new Mesh(`mark:${state.id}`, scene);
    // Never solid, never selected, and never left out for where its corners sit: the shader moves them.
    mesh.isPickable = false;
    mesh.checkCollisions = false;
    mesh.receiveShadows = false;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.doNotSyncBoundingInfo = true;
    const material = new ShaderMaterial(
      `mark:${state.id}`,
      scene,
      { vertexSource: sources.vertexSource, fragmentSource: sources.fragmentSource },
      {
        attributes: [...ATTRIBUTES[state.kind]],
        uniforms: [...BASE_UNIFORMS, ...UNIFORMS[state.kind]],
        samplers: state.kind === 'label' ? ['label'] : [],
        needAlphaBlending: true,
        shaderLanguage: sources.shaderLanguage,
      },
    );
    material.backFaceCulling = false;
    material.disableDepthWrite = true;
    material.alphaMode = Constants.ALPHA_COMBINE;
    const d: Drawn = { kind: state.kind, mesh, material, world: new Matrix(), shape: -1, color: new Vector4(), look: new Vector4() };
    // As each camera draws: the eye in the mark's own axes, as two singles, and what a pixel is in that picture.
    atEachBind(material, scene, (inputs, origin) => {
      d.world.invertToRef(inverse);
      eye.set(origin.x, origin.y, origin.z);
      Vector3.TransformCoordinatesToRef(eye, inverse, eye);
      const [hx, lx] = splitDouble(eye.x);
      const [hy, ly] = splitDouble(eye.y);
      const [hz, lz] = splitDouble(eye.z);
      inputs.setFloat3('eyeHigh', hx, hy, hz);
      inputs.setFloat3('eyeLow', lx, ly, lz);
      const drawing = scene.activeCamera ?? deps.camera;
      const canvas = engine.getRenderingCanvas();
      const pixel = pixelInClip({
        renderWidth: engine.getRenderWidth(),
        renderHeight: engine.getRenderHeight(),
        screenHeight: engine.getRenderHeight(true),
        cssHeight: canvas?.clientHeight ?? 0,
        viewportWidth: drawing.viewport.width,
        viewportHeight: drawing.viewport.height,
      });
      const own =
        d.kind === 'line'
          ? drawing.minZ
          : d.kind === 'points'
            ? infinityDistance(drawing.maxZ)
            : labelPull(d.layout ? d.layout.heightPx : 0, pixel.y, scene.getProjectionMatrix().m[5]!);
      inputs.setFloat4('view4', pixel.x, pixel.y, pixel.ratio, own);
    });
    mesh.material = material;
    return d;
  };

  const setBuffers = (mesh: Mesh, buffers: Record<string, [Float32Array, number]>, indices: Uint32Array, vertices: number): void => {
    for (const [kind, [data, stride]] of Object.entries(buffers)) mesh.setVerticesData(kind, data, false, stride);
    mesh.setIndices(indices, vertices);
  };

  const shapeLine = (d: Drawn, s: LineState): boolean => {
    const b = lineBuffers(s.points, s.closed, s.dash + s.gap);
    if (b.pieces === 0) return false;
    setBuffers(d.mesh, { position: [b.position, 3], posLow: [b.positionLow, 3], other: [b.other, 3], otherLow: [b.otherLow, 3], along: [b.along, 4] }, b.indices, b.pieces * 4);
    d.mesh.metadata = { dashUnit: b.unit };
    return true;
  };
  const shapePoints = (d: Drawn, s: PointsState): boolean => {
    const b = pointBuffers(s.points, s.colors, s.sizes, s.atInfinity, POINT_SIZE);
    if (b.drawn === 0) return false;
    setBuffers(d.mesh, { position: [b.position, 3], posLow: [b.positionLow, 3], color: [b.color, 4], corner: [b.corner, 3] }, b.indices, b.drawn * 4);
    return true;
  };
  const shapeLabel = (d: Drawn, s: LabelState): boolean => {
    d.texture?.dispose();
    delete d.texture;
    if (s.text === '') return false;
    let measured: number | undefined;
    try {
      const probe = globalThis.document?.createElement('canvas').getContext('2d');
      if (probe) {
        probe.font = `600 ${s.size}px system-ui, sans-serif`;
        measured = probe.measureText(s.text).width;
      }
    } catch {
      // No canvas to measure with: the layout estimates the width.
    }
    const layout = labelLayout(s.text, s.size, measured);
    d.layout = layout;
    // A headless engine has no canvas to paint on: the label then keeps its box and is drawn with no picture.
    try {
      const texture = new DynamicTexture(`mark:${s.id}:text`, { width: layout.texW, height: layout.texH }, scene, false);
      const ctx = texture.getContext() as unknown as LabelContext | null;
      if (ctx) {
        d.texture = texture;
        texture.hasAlpha = true;
        paintLabel(ctx, s.text, layout);
        texture.update(true);
        d.material.setTexture('label', texture);
      } else texture.dispose();
    } catch {
      // As above.
    }
    return true;
  };

  const update = (): void => {
    if (disposed) return;
    const seen = new Set<string>();
    for (const s of deps.states()) {
      const carrier = s.carrier.kind === 'world' ? deps.worldNode() : s.carrier.kind === 'node' ? (s.carrier.node.isDisposed() ? undefined : s.carrier.node) : (deps.nodeOf(s.carrier.id) ?? undefined);
      if (carrier === undefined) {
        // The entity that carried it is gone, and the mark with it.
        deps.drop(s.id);
        continue;
      }
      seen.add(s.id);
      let d = drawn.get(s.id);
      if (!d) drawn.set(s.id, (d = make(s)));
      if (d.shape !== s.shape) {
        d.shape = s.shape;
        const any = s.kind === 'line' ? shapeLine(d, s) : s.kind === 'points' ? shapePoints(d, s) : shapeLabel(d, s);
        d.mesh.metadata = { ...(d.mesh.metadata as object | null), empty: !any };
      }
      const meta = d.mesh.metadata as { empty?: boolean; dashUnit?: number };
      // Hidden with its entity, as anything the entity carries is.
      d.mesh.isVisible = s.visible && s.opacity > 0 && !meta.empty && (carrier === null || carrier.isEnabled());
      if (!d.mesh.isVisible) continue;
      d.world.copyFrom(carrier ? carrier.computeWorldMatrix(true) : IDENTITY);
      d.mesh.freezeWorldMatrix(d.world);
      // Tested against what is drawn opaque, or drawn whatever is in front.
      d.material.depthFunction = s.occluded ? 0 : Constants.ALWAYS;
      d.material.alphaMode = s.additive ? Constants.ALPHA_ADD : Constants.ALPHA_COMBINE;
      // A line and a label are one colour, faded here; a set of points is faded in its shader.
      d.color.set(s.color[0], s.color[1], s.color[2], s.kind === 'points' ? s.color[3] : s.color[3] * s.opacity);
      if (s.kind === 'line') {
        d.material.setVector4('color', d.color);
        d.material.setVector4('look', d.look.set(s.width, s.dash, s.gap, meta.dashUnit ?? 0));
      } else if (s.kind === 'points') {
        d.material.setVector4('tint', d.color);
        d.material.setVector4('look', d.look.set(s.size, s.atInfinity ? 1 : 0, s.opacity, s.soft ? 1 : 0));
      } else {
        const layout = d.layout!;
        const [ox, oy] = labelOffset(s.anchor, layout.widthPx, layout.heightPx);
        const [hx, lx] = splitDouble(s.point[0]);
        const [hy, ly] = splitDouble(s.point[1]);
        const [hz, lz] = splitDouble(s.point[2]);
        if (d.mesh.metadata.at !== `${s.point[0]},${s.point[1]},${s.point[2]}`) {
          d.mesh.metadata.at = `${s.point[0]},${s.point[1]},${s.point[2]}`;
          setBuffers(
            d.mesh,
            { position: [new Float32Array([hx, hy, hz, hx, hy, hz, hx, hy, hz, hx, hy, hz]), 3], posLow: [new Float32Array([lx, ly, lz, lx, ly, lz, lx, ly, lz, lx, ly, lz]), 3], uv: [new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2] },
            new Uint32Array([0, 1, 2, 2, 1, 3]),
            4,
          );
        }
        d.material.setVector4('color', d.color);
        d.material.setVector4('box', d.look.set(layout.widthPx, layout.heightPx, ox, oy));
      }
    }
    for (const [id, d] of drawn) {
      if (seen.has(id)) continue;
      d.texture?.dispose();
      d.material.dispose();
      d.mesh.dispose();
      drawn.delete(id);
    }
  };

  const observer = scene.onBeforeRenderObservable.add(update);
  return {
    meshOf: (id) => drawn.get(id)?.mesh ?? null,
    update,
    dispose() {
      if (disposed) return;
      disposed = true;
      scene.onBeforeRenderObservable.remove(observer);
      for (const d of drawn.values()) {
        d.texture?.dispose();
        d.material.dispose();
        d.mesh.dispose();
      }
      drawn.clear();
    },
  };
}
