// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Long shadows on a planet's terrain at a low sun, from horizon data its
 * tiles carry (specs/veml/profiles/planet.md, "Horizon data"). Each vertex
 * of a tile holds, for a ring of compass directions, the sine of the
 * elevation of the highest ground that way. Where the sun stands lower than
 * the ground toward it, the vertex is in that ground's shadow, however far
 * off the ground is: the shell looks at no terrain to know it.
 *
 * The arithmetic is done at each vertex and its one result, how far the sun
 * clears the horizon, is handed to the pixels, which soften the edge over
 * the sun's disc and take the sun's light away. It is written here three
 * times and kept in step: in WGSL for WebGPU, in GLSL for WebGL2, and in
 * script with every step rounded to single precision, which is what the
 * tests hold against a ray marched through the ground.
 *
 * Pure: no engine. The material plugin that draws it is
 * horizonShadowsChunk.ts, fetched only by a planet that names horizon data.
 */

import type { Scene } from '@babylonjs/core/scene';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';

/** The vertex data a tile's horizon attributes are read into: `_HORIZON_n` as `horizon<n>`, four directions each. */
export const HORIZON_KINDS = ['horizon0', 'horizon1', 'horizon2', 'horizon3', 'horizon4', 'horizon5', 'horizon6', 'horizon7'] as const;

/** Closer to the planet's axis than this, as the sine of the angle from it, a vertex has no longitude: its frame is longitude 0's. */
export const HORIZON_AXIS_SINE = 1e-6;

/** The sine of the sun's angular radius, over which a shadow's edge is soft: the disc the shell draws for the sun. */
export const HORIZON_SUN_SINE = 0.008;

/** How nearly a directional light must point from the sun, as a cosine, to be the sun's light. */
const SUN_MATCH = '0.9999';

const f = Math.fround;

/**
 * The vertex shader's arithmetic in single precision: the sine of the sun's
 * elevation at a vertex less the sine of its horizon toward the sun; under
 * 0 the sun is behind the ground. `stored` holds the vertex's `directions`
 * values, 0 to 1 each; `toPlanet` takes the tile's own coordinates to the
 * planet's frame (sixteen numbers, a row vector on the left); `position` is
 * the vertex in the tile's coordinates; `sun` the unit direction toward the
 * sun in the planet's frame.
 */
export function horizonClearanceSingle(stored: ArrayLike<number>, directions: number, toPlanet: ArrayLike<number>, position: readonly [number, number, number], sun: readonly [number, number, number]): number {
  const m = (i: number) => f(toPlanet[i]!);
  const [x, y, z] = [f(position[0]), f(position[1]), f(position[2])];
  const along = (c: number) => f(f(f(f(x * m(c)) + f(y * m(4 + c))) + f(z * m(8 + c))) + m(12 + c));
  const p = [along(0), along(1), along(2)] as const;
  const length = f(Math.sqrt(f(f(f(p[0] * p[0]) + f(p[1] * p[1])) + f(p[2] * p[2]))));
  const up = [f(p[0] / length), f(p[1] / length), f(p[2] / length)] as const;
  const s = [f(sun[0]), f(sun[1]), f(sun[2])] as const;
  const dot = (a: readonly number[], b: readonly number[]) => f(f(f(a[0]! * b[0]!) + f(a[1]! * b[1]!)) + f(a[2]! * b[2]!));
  const across = f(Math.sqrt(f(f(up[0] * up[0]) + f(up[2] * up[2]))));
  let east: readonly number[] = [0, 0, 1];
  let north: readonly number[] = [up[1] > 0 ? -1 : 1, 0, 0];
  if (across >= f(HORIZON_AXIS_SINE)) {
    east = [f(-up[2] / across), 0, f(up[0] / across)];
    north = [f(f(-up[1] * up[0]) / across), across, f(f(-up[1] * up[2]) / across)];
  }
  // The sun's heading in directions: 0 north, a quarter of them east.
  const turn = f(f(f(Math.atan2(dot(s, east), dot(s, north))) / f(6.283185307)) * directions);
  let horizon = 0;
  for (let k = 0; k < directions; k++) {
    let off = f(turn - k);
    off = f(off - f(directions * Math.floor(f(f(off / directions) + 0.5))));
    horizon = f(horizon + f(Math.max(0, f(1 - Math.abs(off))) * f(f(f(stored[k]!) * 2) - 1)));
  }
  return f(dot(up, s) - horizon);
}

/** The pixels' arithmetic: how much of the sun's light is let through, 0 to 1, where the sun clears the horizon by `clear`. */
export function horizonLightOf(clear: number, soft: number): number {
  const t = Math.min(1, Math.max(0, (clear + soft) / (2 * soft)));
  return t * t * (3 - 2 * t);
}

/** The code for one language. */
export interface HorizonCode {
  /** The uniforms, for a material drawn without a uniform buffer. */
  uniforms: string;
  vertexDefinitions: string;
  /** At the vertex's end: how far the sun clears the horizon there. */
  vertex: string;
  fragmentDefinitions: string;
  /** Where light `index` takes its colour: the sun's is cut by the horizon. */
  light(index: number): string;
}

const SET_STARTS = [0, 4, 8, 12, 16, 20, 24, 28];
/** The sets a tile carries with 8 directions, and those 16 and 32 add. */
const GROUPS: { define?: string; sets: number[] }[] = [{ sets: [0, 1] }, { define: 'HORIZON16', sets: [2, 3] }, { define: 'HORIZON32', sets: [4, 5, 6, 7] }];
const grouped = (line: (set: number) => string) =>
  GROUPS.map((g) => (g.define ? `#ifdef ${g.define}\n` : '') + g.sets.map(line).join('\n') + (g.define ? '\n#endif' : '')).join('\n');

const GLSL: HorizonCode = {
  uniforms: `#ifdef HORIZON
uniform mat4 horizonToPlanet;
uniform vec3 horizonSun;
uniform vec3 horizonSunScene;
uniform float horizonSoft;
#endif
`,
  vertexDefinitions: `#ifdef HORIZON
${grouped((k) => `attribute vec4 ${HORIZON_KINDS[k]};`)}
varying float vHorizonClear;
// Four directions' part of the horizon toward the sun: each counts by how near it is to the sun's heading, around the ring.
float horizonSet(vec4 stored, float first, float turn, float count) {
  vec4 off = vec4(turn - first) - vec4(0.0, 1.0, 2.0, 3.0);
  off -= count * floor(off / count + 0.5);
  return dot(max(vec4(0.0), 1.0 - abs(off)), stored * 2.0 - 1.0);
}
#endif
`,
  vertex: `#ifdef HORIZON
vec3 horizonUp = normalize((horizonToPlanet * vec4(position, 1.0)).xyz);
float horizonAcross = length(horizonUp.xz);
vec3 horizonEast = vec3(0.0, 0.0, 1.0);
vec3 horizonNorth = vec3(horizonUp.y > 0.0 ? -1.0 : 1.0, 0.0, 0.0);
if (horizonAcross >= 0.000001) {
  horizonEast = vec3(-horizonUp.z, 0.0, horizonUp.x) / horizonAcross;
  horizonNorth = vec3(-horizonUp.y * horizonUp.x / horizonAcross, horizonAcross, -horizonUp.y * horizonUp.z / horizonAcross);
}
float horizonCount = 8.0;
#ifdef HORIZON16
horizonCount = 16.0;
#endif
#ifdef HORIZON32
horizonCount = 32.0;
#endif
float horizonTurn = atan(dot(horizonSun, horizonEast), dot(horizonSun, horizonNorth)) / 6.283185307 * horizonCount;
float horizonSine = 0.0;
${grouped((k) => `horizonSine += horizonSet(${HORIZON_KINDS[k]}, ${SET_STARTS[k]!.toFixed(1)}, horizonTurn, horizonCount);`)}
vHorizonClear = dot(horizonUp, horizonSun) - horizonSine;
#endif
`,
  fragmentDefinitions: `#ifdef HORIZON
varying float vHorizonClear;
float horizonLight() { return smoothstep(-horizonSoft, horizonSoft, vHorizonClear); }
#endif
`,
  light: (x) => `#if defined(HORIZON) && defined(DIRLIGHT${x})
diffuse${x}.rgb *= mix(1.0, horizonLight(), step(${SUN_MATCH}, dot(-normalize(light${x}.vLightData.xyz), horizonSunScene)));
#endif
`,
};

const WGSL: HorizonCode = {
  uniforms: `#ifdef HORIZON
uniform horizonToPlanet: mat4x4f;
uniform horizonSun: vec3f;
uniform horizonSunScene: vec3f;
uniform horizonSoft: f32;
#endif
`,
  vertexDefinitions: `#ifdef HORIZON
${grouped((k) => `attribute ${HORIZON_KINDS[k]}: vec4f;`)}
varying vHorizonClear: f32;
fn horizonSet(stored: vec4f, first: f32, turn: f32, count: f32) -> f32 {
  var off = vec4f(turn - first) - vec4f(0.0, 1.0, 2.0, 3.0);
  off = off - count * floor(off / count + 0.5);
  return dot(max(vec4f(0.0), 1.0 - abs(off)), stored * 2.0 - 1.0);
}
#endif
`,
  vertex: `#ifdef HORIZON
let horizonUp = normalize((uniforms.horizonToPlanet * vec4f(vertexInputs.position, 1.0)).xyz);
let horizonAcross = length(horizonUp.xz);
var horizonEast = vec3f(0.0, 0.0, 1.0);
var horizonNorth = vec3f(select(1.0, -1.0, horizonUp.y > 0.0), 0.0, 0.0);
if (horizonAcross >= 0.000001) {
  horizonEast = vec3f(-horizonUp.z, 0.0, horizonUp.x) / horizonAcross;
  horizonNorth = vec3f(-horizonUp.y * horizonUp.x / horizonAcross, horizonAcross, -horizonUp.y * horizonUp.z / horizonAcross);
}
var horizonCount = 8.0;
#ifdef HORIZON16
horizonCount = 16.0;
#endif
#ifdef HORIZON32
horizonCount = 32.0;
#endif
let horizonTurn = atan2(dot(uniforms.horizonSun, horizonEast), dot(uniforms.horizonSun, horizonNorth)) / 6.283185307 * horizonCount;
var horizonSine = 0.0;
${grouped((k) => `horizonSine += horizonSet(vertexInputs.${HORIZON_KINDS[k]}, ${SET_STARTS[k]!.toFixed(1)}, horizonTurn, horizonCount);`)}
vertexOutputs.vHorizonClear = dot(horizonUp, uniforms.horizonSun) - horizonSine;
#endif
`,
  fragmentDefinitions: `#ifdef HORIZON
varying vHorizonClear: f32;
fn horizonLight(clear: f32) -> f32 { return smoothstep(-uniforms.horizonSoft, uniforms.horizonSoft, clear); }
#endif
`,
  light: (x) => `#if defined(HORIZON) && defined(DIRLIGHT${x})
diffuse${x} = vec4f(diffuse${x}.rgb * mix(1.0, horizonLight(fragmentInputs.vHorizonClear), step(${SUN_MATCH}, dot(-normalize(light${x}.vLightData.xyz), uniforms.horizonSunScene))), diffuse${x}.a);
#endif
`,
};

/** The horizon's code for a material: WGSL on WebGPU, GLSL elsewhere. */
export function selectHorizonCode(engineKind?: string): HorizonCode {
  return engineKind === 'webgpu' ? WGSL : GLSL;
}

export interface HorizonShadowsHandle {
  /** Takes up the tile materials that have arrived since: called as a tile's materials join the scene, before it draws. */
  update(): void;
  dispose(): void;
}

/** The code-split plugin (horizonShadowsChunk.ts). */
export interface HorizonShadowsModule {
  createHorizonShadowsOn(
    scene: Scene,
    o: {
      isTileMaterial: (m: object) => boolean;
      /** The node the planet's tiles hang under: its frame is the planet's. */
      root: TransformNode;
      /** How many directions the planet's description names. */
      directions: number;
      warn: (name: string) => void;
    },
  ): HorizonShadowsHandle;
}
