// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What a script's grid and a model's copies need of the engine beyond a
 * plain mesh (script interface §2.6 and §2.7) — a code-split chunk, fetched
 * the first time a world's script asks for one of them:
 *
 * - **A grid's ramp.** A grid carries a second number at every point, and
 *   inside a circle the surface is drawn in the colour a ramp gives that
 *   number, in place of the grid's own colour. It is a plugin on the grid's
 *   one unlit material: the number and the point's place reach the fragment
 *   shader as two varyings, and the circle, the range and the colour stops
 *   are uniforms, so moving a slider or the circle rewrites nothing at the
 *   points. The ramp takes the place of the surface's colour and nothing
 *   else: the point's shade and the grid's pictures still multiply it.
 * - **A grid's shade map.** A picture a script fills, laid once across the
 *   grid and multiplied over it: the material's own light-map slot, used as
 *   a shadow map, which the engine's stock shader already multiplies in for
 *   an unlit surface. No shader of ours.
 * - **A grid's detail.** A picture repeated across the surface every so many
 *   units, multiplied over it about a middle grey: small stones on ground.
 *   A second plugin on the grid's material, with one sampler and one
 *   varying. Where a point falls in the picture comes from the point's own
 *   place, not from its row and column, so the picture does not slide when a
 *   script rewrites the grid's points to follow the view.
 * - **Copies of a model.** The engine's thin instances, which this chunk
 *   brings in.
 * - **A hole in what an entity draws** (§2.8). A plugin on each material the
 *   entity's meshes are drawn with, standard or physically based, that
 *   throws away every fragment inside a box. The box reaches the shader as
 *   one matrix, from where the fragment is to the box's own axes, and three
 *   half sizes; it adds no varying, using the place the engine's shader
 *   already carries. Which box, if any, is asked mesh by mesh as each is
 *   drawn, so a material two entities share cuts only the one that has a
 *   hole. A fragment thrown away writes no depth. The shadow pass does not
 *   use this plugin, so what is cut still casts its shadow.
 *
 * The plugin is written in both shader languages. Its code is short and
 * joined to the engine's standard shader at points both languages have.
 */
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase';
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { Constants } from '@babylonjs/core/Engines/constants';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer';
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { SubMesh } from '@babylonjs/core/Meshes/subMesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';
import { drawOrigin, fromDrawnToRef, type Point } from './drawOrigin';

/** The most colour stops a ramp has. */
export const RAMP_STOPS = 8;
/** The name a grid's second number is known by on its mesh and in the shader. */
export const GRID_VALUE = 'gridValue';

/** A ramp as the shader is given it. `opacity` 0 draws the grid's own colour everywhere. */
export interface RampState {
  /** The grid's own colour, which the plugin supplies in the material's place while it is on. */
  base: [number, number, number];
  center: [number, number, number];
  radius: number;
  low: number;
  high: number;
  opacity: number;
  /** Red, green and blue of each stop in turn: 2 to RAMP_STOPS of them. */
  stops: number[];
  /** The width over which the ramp fades to nothing at the circle's edge; 0 for none. */
  edge: number;
  /** Values outside low to high: shown as the nearer end's colour, or not shown at all. */
  outside: 'clamp' | 'none';
  /** Whether the point's shade and the shade map multiply the ramp, as they do the grid's colour, or it is laid over them as given. */
  shaded: boolean;
}

const stopNames = Array.from({ length: RAMP_STOPS }, (_, i) => `gridRampStop${i}`);

const UNIFORMS_GLSL = `#ifdef GRIDRAMP
uniform vec3 gridRampBase;
uniform vec4 gridRampCircle;
uniform vec4 gridRampRange;
uniform vec4 gridRampLook;
${stopNames.map((n) => `uniform vec3 ${n};`).join('\n')}
#endif`;

const UNIFORMS_WGSL = `#ifdef GRIDRAMP
uniform gridRampBase: vec3f;
uniform gridRampCircle: vec4f;
uniform gridRampRange: vec4f;
uniform gridRampLook: vec4f;
${stopNames.map((n) => `uniform ${n}: vec3f;`).join('\n')}
#endif`;

const VERTEX_DEFINITIONS_GLSL = `#ifdef GRIDRAMP
attribute float ${GRID_VALUE};
varying float vGridValue;
varying vec3 vGridPlace;
#endif`;

const VERTEX_DEFINITIONS_WGSL = `#ifdef GRIDRAMP
attribute ${GRID_VALUE}: f32;
varying vGridValue: f32;
varying vGridPlace: vec3f;
#endif`;

const VERTEX_GLSL = `#ifdef GRIDRAMP
vGridValue = ${GRID_VALUE};
vGridPlace = position;
#endif`;

const VERTEX_WGSL = `#ifdef GRIDRAMP
vertexOutputs.vGridValue = vertexInputs.${GRID_VALUE};
vertexOutputs.vGridPlace = vertexInputs.position;
#endif`;

// The ramp's colour for a number already brought to 0 at the first stop and (stops - 1) at the last: each stop is
// blended in over the one unit before it, so the colour runs evenly from stop to stop. Stops past the ramp's own
// are given the last one's colour, and are never reached.
const FRAGMENT_DEFINITIONS_GLSL = `#ifdef GRIDRAMP
varying float vGridValue;
varying vec3 vGridPlace;
vec3 gridRampColor(float t) {
  vec3 c = gridRampStop0;
${stopNames.slice(1).map((n, i) => `  c = mix(c, ${n}, clamp(t - ${i}.0, 0.0, 1.0));`).join('\n')}
  return c;
}
// The ramp's colour for a point's number, and how much of the ramp the point shows: all of its opacity inside the
// circle, fading evenly to none over the edge's width, and none for a number outside the range where that is asked.
vec3 gridRampOf(float value) {
  return gridRampColor(clamp((value - gridRampRange.x) / max(gridRampRange.y - gridRampRange.x, 1e-20), 0.0, 1.0) * gridRampRange.w);
}
float gridRampShown(vec3 place, float value) {
  float inside = clamp((gridRampCircle.w - distance(place, gridRampCircle.xyz)) / max(gridRampLook.x, 1e-20), 0.0, 1.0);
  float inRange = step(gridRampRange.x, value) * step(value, gridRampRange.y);
  return inside * mix(1.0, inRange, gridRampLook.y) * gridRampRange.z;
}
#endif`;

const FRAGMENT_DEFINITIONS_WGSL = `#ifdef GRIDRAMP
varying vGridValue: f32;
varying vGridPlace: vec3f;
fn gridRampColor(t: f32) -> vec3f {
  var c = uniforms.gridRampStop0;
${stopNames.slice(1).map((n, i) => `  c = mix(c, uniforms.${n}, clamp(t - ${i}.0, 0.0, 1.0));`).join('\n')}
  return c;
}
fn gridRampOf(value: f32) -> vec3f {
  return gridRampColor(clamp((value - uniforms.gridRampRange.x) / max(uniforms.gridRampRange.y - uniforms.gridRampRange.x, 1e-20), 0.0, 1.0) * uniforms.gridRampRange.w);
}
fn gridRampShown(place: vec3f, value: f32) -> f32 {
  let inside = clamp((uniforms.gridRampCircle.w - distance(place, uniforms.gridRampCircle.xyz)) / max(uniforms.gridRampLook.x, 1e-20), 0.0, 1.0);
  let inRange = step(uniforms.gridRampRange.x, value) * step(value, uniforms.gridRampRange.y);
  return inside * mix(1.0, inRange, uniforms.gridRampLook.y) * uniforms.gridRampRange.z;
}
#endif`;

// Inside the circle the surface's colour is the ramp's, as far as the ramp's opacity; outside it, and where the
// ramp is off, the grid's own. The point's shade and the grid's pictures multiply whichever it is, afterwards.
const DIFFUSE_GLSL = `#ifdef GRIDRAMP
baseColor.rgb *= mix(gridRampBase, gridRampOf(vGridValue), gridRampShown(vGridPlace, vGridValue) * (1.0 - gridRampLook.z));
#endif`;

const DIFFUSE_WGSL = `#ifdef GRIDRAMP
baseColor = vec4f(baseColor.rgb * mix(uniforms.gridRampBase, gridRampOf(fragmentInputs.vGridValue), gridRampShown(fragmentInputs.vGridPlace, fragmentInputs.vGridValue) * (1.0 - uniforms.gridRampLook.z)), baseColor.a);
#endif`;

// A ramp that is not shaded is laid over the finished colour instead, after the shade and the shade map have
// multiplied what is under it: it shows as given even where the surface is in shadow.
const OVER_GLSL = `#ifdef GRIDRAMP
color.rgb = mix(color.rgb, gridRampOf(vGridValue), gridRampShown(vGridPlace, vGridValue) * gridRampLook.z);
#endif`;

const OVER_WGSL = `#ifdef GRIDRAMP
color = vec4f(mix(color.rgb, gridRampOf(fragmentInputs.vGridValue), gridRampShown(fragmentInputs.vGridPlace, fragmentInputs.vGridValue) * uniforms.gridRampLook.z), color.a);
#endif`;

/** The plugin's code for one shader language and one shader, by the point of the engine's shader it joins. */
export function gridRampCode(shaderLanguage: ShaderLanguage, shaderType: string): { [pointName: string]: string } | null {
  const wgsl = shaderLanguage === ShaderLanguage.WGSL;
  if (shaderType === 'vertex') {
    return { CUSTOM_VERTEX_DEFINITIONS: wgsl ? VERTEX_DEFINITIONS_WGSL : VERTEX_DEFINITIONS_GLSL, CUSTOM_VERTEX_MAIN_END: wgsl ? VERTEX_WGSL : VERTEX_GLSL };
  }
  if (shaderType === 'fragment') {
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: wgsl ? FRAGMENT_DEFINITIONS_WGSL : FRAGMENT_DEFINITIONS_GLSL,
      CUSTOM_FRAGMENT_UPDATE_DIFFUSE: wgsl ? DIFFUSE_WGSL : DIFFUSE_GLSL,
      CUSTOM_FRAGMENT_BEFORE_FOG: wgsl ? OVER_WGSL : OVER_GLSL,
    };
  }
  return null;
}

/** What the shader's uniforms are given for a ramp: the circle, the range with its opacity and its last stop's number, and eight colours. */
export function rampUniforms(ramp: RampState): {
  circle: [number, number, number, number];
  range: [number, number, number, number];
  /** The edge's width, whether numbers outside the range are left alone, and whether the ramp is laid over the shade; each of the last two 1 or 0. */
  look: [number, number, number, number];
  stops: Array<[number, number, number]>;
} {
  const count = Math.min(RAMP_STOPS, Math.max(2, Math.floor(ramp.stops.length / 3)));
  const stops: Array<[number, number, number]> = [];
  for (let i = 0; i < RAMP_STOPS; i++) {
    const at = Math.min(i, count - 1) * 3;
    stops.push([ramp.stops[at] ?? 0, ramp.stops[at + 1] ?? 0, ramp.stops[at + 2] ?? 0]);
  }
  return {
    circle: [ramp.center[0], ramp.center[1], ramp.center[2], ramp.radius],
    range: [ramp.low, ramp.high, ramp.opacity, count - 1],
    look: [ramp.edge, ramp.outside === 'none' ? 1 : 0, ramp.shaded ? 0 : 1, 0],
    stops,
  };
}

/**
 * The shader's own rule for how much of the ramp a point shows, for a point's number and its distance from the
 * circle's centre: `shaded` is the part the point's shade multiplies, `over` the part laid over the finished colour.
 */
export function rampShown(ramp: RampState, value: number, distance: number): { shaded: number; over: number } {
  const u = rampUniforms(ramp);
  const inside = Math.min(1, Math.max(0, (u.circle[3] - distance) / Math.max(u.look[0], 1e-20)));
  const inRange = value >= u.range[0] && value <= u.range[1] ? 1 : 0;
  const shown = inside * (u.look[1] === 1 ? inRange : 1) * u.range[2];
  return u.look[2] === 1 ? { shaded: 0, over: shown } : { shaded: shown, over: 0 };
}

class GridRampPlugin extends MaterialPluginBase {
  constructor(
    material: ConstructorParameters<typeof MaterialPluginBase>[0],
    private readonly ramp: RampState,
  ) {
    super(material, 'GridRamp', 205, { GRIDRAMP: false }, true, true);
  }

  override getClassName(): string {
    return 'GridRampPlugin';
  }

  override isCompatible(shaderLanguage: ShaderLanguage): boolean {
    return shaderLanguage === ShaderLanguage.GLSL || shaderLanguage === ShaderLanguage.WGSL;
  }

  override prepareDefines(defines: Parameters<MaterialPluginBase['prepareDefines']>[0]): void {
    (defines as unknown as Record<string, boolean>)['GRIDRAMP'] = true;
  }

  override getAttributes(attributes: string[], _scene: Scene, _mesh: AbstractMesh): void {
    if (!attributes.includes(GRID_VALUE)) attributes.push(GRID_VALUE);
  }

  override getUniforms(shaderLanguage: ShaderLanguage = ShaderLanguage.GLSL) {
    return {
      ubo: [
        { name: 'gridRampBase', size: 3, type: 'vec3' },
        { name: 'gridRampCircle', size: 4, type: 'vec4' },
        { name: 'gridRampRange', size: 4, type: 'vec4' },
        { name: 'gridRampLook', size: 4, type: 'vec4' },
        ...stopNames.map((name) => ({ name, size: 3, type: 'vec3' })),
      ],
      fragment: shaderLanguage === ShaderLanguage.WGSL ? UNIFORMS_WGSL : UNIFORMS_GLSL,
    };
  }

  override bindForSubMesh(ubo: UniformBuffer): void {
    const u = rampUniforms(this.ramp);
    ubo.updateFloat3('gridRampBase', this.ramp.base[0], this.ramp.base[1], this.ramp.base[2]);
    ubo.updateFloat4('gridRampCircle', ...u.circle);
    ubo.updateFloat4('gridRampRange', ...u.range);
    ubo.updateFloat4('gridRampLook', ...u.look);
    u.stops.forEach((stop, i) => ubo.updateFloat3(stopNames[i]!, ...stop));
  }

  override getCustomCode(shaderType: string, shaderLanguage: ShaderLanguage = ShaderLanguage.GLSL): { [pointName: string]: string } | null {
    return gridRampCode(shaderLanguage, shaderType);
  }
}

/** As much of a grid's material as is set here. */
interface GridMaterial {
  emissiveColor: { set(r: number, g: number, b: number): unknown };
  lightmapTexture: unknown;
  useLightmapAsShadowmap: boolean;
}

/**
 * Puts the ramp plugin on a grid's material, reading `ramp` each time the material is bound: whoever holds `ramp`
 * changes it in place, and the next frame is drawn with it. From here on the plugin supplies the surface's colour,
 * so the material's own is made white.
 */
export function attachRamp(material: unknown, ramp: RampState): void {
  new GridRampPlugin(material as ConstructorParameters<typeof MaterialPluginBase>[0], ramp);
  (material as GridMaterial).emissiveColor.set(1, 1, 1);
}

/** A picture a script fills, multiplied over a grid. */
export interface ShadeMap {
  readonly width: number;
  readonly height: number;
  /** Writes every pixel again: four bytes a pixel, of this map's own size. */
  update(rgba: Uint8Array): void;
  dispose(): void;
}

/**
 * Makes a shade map of `width` by `height` from four bytes a pixel and lays it over the grid whose material this
 * is: its first row along the grid's first row. Blended between pixels, and not repeated past its edges.
 */
export function makeShadeMap(scene: Scene, material: unknown, width: number, height: number, rgba: Uint8Array): ShadeMap {
  const texture = RawTexture.CreateRGBATexture(rgba, width, height, scene, false, false, Constants.TEXTURE_BILINEAR_SAMPLINGMODE);
  texture.wrapU = Constants.TEXTURE_CLAMP_ADDRESSMODE;
  texture.wrapV = Constants.TEXTURE_CLAMP_ADDRESSMODE;
  const m = material as GridMaterial;
  m.lightmapTexture = texture;
  m.useLightmapAsShadowmap = true;
  return {
    width,
    height,
    update: (next) => texture.update(next),
    dispose() {
      if (m.lightmapTexture === texture) m.lightmapTexture = null;
      texture.dispose();
    },
  };
}

/** As much of a picture as the detail needs of it. */
export interface DetailTexture {
  isReady(): boolean;
  onLoadObservable: { addOnce(fn: () => void): unknown };
  dispose(): void;
}

/** A grid's detail: a picture, the size of one repeat, how strongly it multiplies, and where the entity's origin is on the ground it tiles. */
export interface DetailState {
  image: string;
  tile: number;
  strength: number;
  offset: [number, number, number];
  texture: DetailTexture;
}

/**
 * What the shader is given for a detail: one over the tile, where in a tile the entity's origin falls along x
 * and along z, and the strength. Only what is left of the offset after whole tiles is passed on, worked out here
 * in full precision: the shader's numbers are too short to hold a planet's radius and a stone's width at once.
 */
export function detailUniforms(detail: DetailState | null): [number, number, number, number] {
  if (!detail) return [0, 0, 0, 0];
  const within = (v: number): number => {
    const tiles = v / detail.tile;
    return tiles - Math.floor(tiles);
  };
  return [1 / detail.tile, within(detail.offset[0]), within(detail.offset[2]), detail.strength];
}

/** The shader's own rule for where a point falls in the picture, in repeats across and down: its x and z over the tile, from the entity's origin's place in a tile. */
export function detailAt(detail: DetailState | null, place: readonly [number, number, number]): [number, number] {
  const u = detailUniforms(detail);
  return [place[0] * u[0] + u[1], place[2] * u[0] + u[2]];
}

/** The shader's own rule for what the surface is multiplied by: 1 where the picture is a middle grey, twice that where it is white, as far as the strength. */
export function detailTimes(texel: number, strength: number): number {
  return 1 + (2 * texel - 1) * strength;
}

/** Whether a detail is drawn: it has a picture and the picture has arrived. Until then the surface is drawn without it. */
export function detailShown(detail: DetailState | null): boolean {
  return !!detail && detail.texture.isReady();
}

const DETAIL_UNIFORMS_GLSL = `#ifdef GRIDDETAIL
uniform vec4 gridDetailLook;
#endif`;

const DETAIL_UNIFORMS_WGSL = `#ifdef GRIDDETAIL
uniform gridDetailLook: vec4f;
#endif`;

const DETAIL_VERTEX_DEFINITIONS_GLSL = `#ifdef GRIDDETAIL
varying vec2 vGridDetailUv;
#endif`;

const DETAIL_VERTEX_DEFINITIONS_WGSL = `#ifdef GRIDDETAIL
varying vGridDetailUv: vec2f;
#endif`;

// Across the picture with x and down it with z. A picture's rows are counted upward by the engine, so down is less.
const DETAIL_VERTEX_GLSL = `#ifdef GRIDDETAIL
vGridDetailUv = (position.xz * gridDetailLook.x + gridDetailLook.yz) * vec2(1.0, -1.0);
#endif`;

const DETAIL_VERTEX_WGSL = `#ifdef GRIDDETAIL
vertexOutputs.vGridDetailUv = (vertexInputs.position.xz * uniforms.gridDetailLook.x + uniforms.gridDetailLook.yz) * vec2f(1.0, -1.0);
#endif`;

const DETAIL_FRAGMENT_DEFINITIONS_GLSL = `#ifdef GRIDDETAIL
varying vec2 vGridDetailUv;
uniform sampler2D gridDetailSampler;
#endif`;

const DETAIL_FRAGMENT_DEFINITIONS_WGSL = `#ifdef GRIDDETAIL
varying vGridDetailUv: vec2f;
var gridDetailSamplerSampler: sampler;
var gridDetailSampler: texture_2d<f32>;
#endif`;

// The surface's colour times the picture about a middle grey, as far as the strength: a grey of a half changes
// nothing, so the picture adds grain without darkening. The point's shade and the shade map multiply the result.
const DETAIL_DIFFUSE_GLSL = `#ifdef GRIDDETAIL
baseColor.rgb *= mix(vec3(1.0), 2.0 * texture2D(gridDetailSampler, vGridDetailUv).rgb, gridDetailLook.w);
#endif`;

const DETAIL_DIFFUSE_WGSL = `#ifdef GRIDDETAIL
baseColor = vec4f(baseColor.rgb * mix(vec3f(1.0), 2.0 * textureSample(gridDetailSampler, gridDetailSamplerSampler, fragmentInputs.vGridDetailUv).rgb, uniforms.gridDetailLook.w), baseColor.a);
#endif`;

/** The detail plugin's code for one shader language and one shader. */
export function gridDetailCode(shaderLanguage: ShaderLanguage, shaderType: string): { [pointName: string]: string } | null {
  const wgsl = shaderLanguage === ShaderLanguage.WGSL;
  if (shaderType === 'vertex') {
    return { CUSTOM_VERTEX_DEFINITIONS: wgsl ? DETAIL_VERTEX_DEFINITIONS_WGSL : DETAIL_VERTEX_DEFINITIONS_GLSL, CUSTOM_VERTEX_MAIN_END: wgsl ? DETAIL_VERTEX_WGSL : DETAIL_VERTEX_GLSL };
  }
  if (shaderType === 'fragment') {
    return { CUSTOM_FRAGMENT_DEFINITIONS: wgsl ? DETAIL_FRAGMENT_DEFINITIONS_WGSL : DETAIL_FRAGMENT_DEFINITIONS_GLSL, CUSTOM_FRAGMENT_UPDATE_DIFFUSE: wgsl ? DETAIL_DIFFUSE_WGSL : DETAIL_DIFFUSE_GLSL };
  }
  return null;
}

class GridDetailPlugin extends MaterialPluginBase {
  /** Whether the shader in use samples the picture. */
  private shown = false;

  constructor(
    material: ConstructorParameters<typeof MaterialPluginBase>[0],
    private readonly detail: () => DetailState | null,
  ) {
    super(material, 'GridDetail', 207, { GRIDDETAIL: false }, true, true);
  }

  override getClassName(): string {
    return 'GridDetailPlugin';
  }

  override isCompatible(shaderLanguage: ShaderLanguage): boolean {
    return shaderLanguage === ShaderLanguage.GLSL || shaderLanguage === ShaderLanguage.WGSL;
  }

  // On only while there is a picture and it has arrived: the shader never samples a picture that is not there, and
  // the surface is drawn in the meantime.
  override prepareDefines(defines: Parameters<MaterialPluginBase['prepareDefines']>[0]): void {
    (defines as unknown as Record<string, boolean>)['GRIDDETAIL'] = this.shown = detailShown(this.detail());
  }

  override getSamplers(samplers: string[]): void {
    samplers.push('gridDetailSampler');
  }

  override getActiveTextures(activeTextures: BaseTexture[]): void {
    const detail = this.detail();
    if (detail) activeTextures.push(detail.texture as unknown as BaseTexture);
  }

  override hasTexture(texture: BaseTexture): boolean {
    return (this.detail()?.texture as unknown) === texture;
  }

  override getUniforms(shaderLanguage: ShaderLanguage = ShaderLanguage.GLSL) {
    const declared = shaderLanguage === ShaderLanguage.WGSL ? DETAIL_UNIFORMS_WGSL : DETAIL_UNIFORMS_GLSL;
    return { ubo: [{ name: 'gridDetailLook', size: 4, type: 'vec4' }], vertex: declared, fragment: declared };
  }

  override bindForSubMesh(ubo: UniformBuffer): void {
    const detail = this.detail();
    ubo.updateFloat4('gridDetailLook', ...detailUniforms(detail));
    // A picture that arrived or went without a word is noticed here, and the shader follows on the next frame.
    if (detailShown(detail) !== this.shown) this.markAllDefinesAsDirty();
    else if (this.shown) ubo.setTexture('gridDetailSampler', detail!.texture as unknown as BaseTexture);
  }

  override getCustomCode(shaderType: string, shaderLanguage: ShaderLanguage = ShaderLanguage.GLSL): { [pointName: string]: string } | null {
    return gridDetailCode(shaderLanguage, shaderType);
  }
}

/**
 * Puts the detail plugin on a grid's material. `detail` says, each time the grid is drawn, what its detail is now.
 * The function handed back is to be called when a picture comes, goes or arrives: the shader changes with it.
 */
export function attachDetail(material: unknown, detail: () => DetailState | null): () => void {
  const plugin = new GridDetailPlugin(material as ConstructorParameters<typeof MaterialPluginBase>[0], detail);
  return () => plugin.markAllDefinesAsDirty();
}

/** A hole in what an entity draws: a box, or a round one, in the frame of the entity's own node. */
export interface HoleState {
  root: TransformNode;
  center: [number, number, number];
  /** A quaternion of length 1: x, y, z, w. */
  rotation: [number, number, number, number];
  /** Half the box's width and height across it, and its depth to each side through it. */
  half: [number, number, number];
  /** Round across it: an ellipse with the same half sizes, in place of the rectangle. As deep either way. */
  round: boolean;
}

const HOLE_UNIFORMS_GLSL = `#ifdef MODELHOLE
uniform mat4 modelHoleToBox;
uniform vec3 modelHoleHalf;
uniform float modelHoleRound;
#endif`;

const HOLE_UNIFORMS_WGSL = `#ifdef MODELHOLE
uniform modelHoleToBox: mat4x4f;
uniform modelHoleHalf: vec3f;
uniform modelHoleRound: f32;
#endif`;

// Whether a place lies inside the hole: brought to the hole's own axes, it is within the depth, and across it
// within each half size, or for a round hole within the ellipse those half sizes make. With no hole the half sizes
// are 0 and nothing is.
const HOLE_DEFINITIONS_GLSL = `#ifdef MODELHOLE
bool modelHoleCut(vec3 p) {
  vec3 h = abs((modelHoleToBox * vec4(p, 1.0)).xyz);
  if (h.z >= modelHoleHalf.z) return false;
  if (modelHoleRound > 0.5) {
    vec2 q = h.xy / modelHoleHalf.xy;
    return dot(q, q) < 1.0;
  }
  return h.x < modelHoleHalf.x && h.y < modelHoleHalf.y;
}
#endif`;

const HOLE_DEFINITIONS_WGSL = `#ifdef MODELHOLE
fn modelHoleCut(p: vec3f) -> bool {
  let h = abs((uniforms.modelHoleToBox * vec4f(p, 1.0)).xyz);
  if (h.z >= uniforms.modelHoleHalf.z) { return false; }
  if (uniforms.modelHoleRound > 0.5) {
    let q = h.xy / uniforms.modelHoleHalf.xy;
    return dot(q, q) < 1.0;
  }
  return h.x < uniforms.modelHoleHalf.x && h.y < uniforms.modelHoleHalf.y;
}
#endif`;

const HOLE_CUT_GLSL = `#ifdef MODELHOLE
if (modelHoleCut(vPositionW)) discard;
#endif`;

const HOLE_CUT_WGSL = `#ifdef MODELHOLE
if (modelHoleCut(fragmentInputs.vPositionW)) { discard; }
#endif`;

/** The hole plugin's code for one shader language and one shader. The same for a standard and a physically based material. */
export function modelHoleCode(shaderLanguage: ShaderLanguage, shaderType: string): { [pointName: string]: string } | null {
  if (shaderType !== 'fragment') return null;
  const wgsl = shaderLanguage === ShaderLanguage.WGSL;
  return { CUSTOM_FRAGMENT_DEFINITIONS: wgsl ? HOLE_DEFINITIONS_WGSL : HOLE_DEFINITIONS_GLSL, CUSTOM_FRAGMENT_MAIN_BEGIN: wgsl ? HOLE_CUT_WGSL : HOLE_CUT_GLSL };
}

const ONE = new Vector3(1, 1, 1);
const NONE: [number, number, number] = [0, 0, 0];

/**
 * What the shader is given for a mesh's hole: the matrix that takes a place, counted from where the scene is being
 * drawn about, to the box's own axes, the box's half sizes, and 1 for a round hole. For no hole, half sizes of 0,
 * which cut nothing.
 */
export function holeUniforms(hole: HoleState | null, origin: Point): { toBox: Matrix; half: [number, number, number]; round: number } {
  if (!hole) return { toBox: Matrix.Identity(), half: NONE, round: 0 };
  // From the scene to the entity's frame, then from the entity's frame to the box's.
  const toEntity = hole.root.getWorldMatrix().clone().invert();
  const toBox = Matrix.Compose(ONE, new Quaternion(...hole.rotation), new Vector3(...hole.center)).invert();
  const all = toEntity.multiply(toBox);
  return { toBox: fromDrawnToRef(all, origin, all), half: hole.half, round: hole.round ? 1 : 0 };
}

/** The shader's own test, for a place counted as the shader counts it: whether it is cut. */
export function inHole(toBox: Matrix, half: readonly [number, number, number], p: readonly [number, number, number], round = 0): boolean {
  const m = toBox.m;
  const x = p[0] * m[0]! + p[1] * m[4]! + p[2] * m[8]! + m[12]!;
  const y = p[0] * m[1]! + p[1] * m[5]! + p[2] * m[9]! + m[13]!;
  const z = p[0] * m[2]! + p[1] * m[6]! + p[2] * m[10]! + m[14]!;
  if (!(Math.abs(z) < half[2])) return false;
  if (round > 0.5) return (x / half[0]) ** 2 + (y / half[1]) ** 2 < 1;
  return Math.abs(x) < half[0] && Math.abs(y) < half[1];
}

class ModelHolePlugin extends MaterialPluginBase {
  constructor(
    material: ConstructorParameters<typeof MaterialPluginBase>[0],
    private readonly holeFor: (mesh: AbstractMesh) => HoleState | null,
  ) {
    super(material, 'ModelHole', 206, { MODELHOLE: false }, true, true);
  }

  override getClassName(): string {
    return 'ModelHolePlugin';
  }

  override isCompatible(shaderLanguage: ShaderLanguage): boolean {
    return shaderLanguage === ShaderLanguage.GLSL || shaderLanguage === ShaderLanguage.WGSL;
  }

  override prepareDefines(defines: Parameters<MaterialPluginBase['prepareDefines']>[0]): void {
    (defines as unknown as Record<string, boolean>)['MODELHOLE'] = true;
  }

  override getUniforms(shaderLanguage: ShaderLanguage = ShaderLanguage.GLSL) {
    return {
      ubo: [
        { name: 'modelHoleToBox', size: 16, type: 'mat4' },
        { name: 'modelHoleHalf', size: 3, type: 'vec3' },
        { name: 'modelHoleRound', size: 1, type: 'float' },
      ],
      fragment: shaderLanguage === ShaderLanguage.WGSL ? HOLE_UNIFORMS_WGSL : HOLE_UNIFORMS_GLSL,
    };
  }

  override bindForSubMesh(ubo: UniformBuffer, scene: Scene, _engine: unknown, subMesh: SubMesh): void {
    // Asked for each mesh as it is drawn: a material may be drawn by meshes of several entities, and each has its
    // own hole or none.
    const u = holeUniforms(this.holeFor(subMesh.getMesh()), drawOrigin(scene));
    ubo.updateMatrix('modelHoleToBox', u.toBox);
    ubo.updateFloat3('modelHoleHalf', u.half[0], u.half[1], u.half[2]);
    ubo.updateFloat('modelHoleRound', u.round);
  }

  override getCustomCode(shaderType: string, shaderLanguage: ShaderLanguage = ShaderLanguage.GLSL): { [pointName: string]: string } | null {
    return modelHoleCode(shaderLanguage, shaderType);
  }
}

/** Puts the hole plugin on a material. `holeFor` says, for each mesh the material draws, which hole it is in. */
export function attachHole(material: unknown, holeFor: (mesh: AbstractMesh) => HoleState | null): void {
  new ModelHolePlugin(material as ConstructorParameters<typeof MaterialPluginBase>[0], holeFor);
}

export type GridLookModule = { attachRamp: typeof attachRamp; makeShadeMap: typeof makeShadeMap; attachHole: typeof attachHole; attachDetail: typeof attachDetail };
