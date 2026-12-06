// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The fog profile's arithmetic (specs/veml/profiles/fog.md), the reference
 * the fog shaders follow (fogHeightChunk.ts, fogVolumeChunk.ts) and the
 * tests hold. Air is described by its thickness, the fraction hidden per
 * metre; along a line the thicknesses add, and of what lies at the end a
 * fraction 1 − e^(−T) is hidden.
 */

export interface FogVec3 {
  x: number;
  y: number;
  z: number;
}

/** `amount` 1: half of what lies 35 m away is hidden (ln 2 / 0.02 = 34.7 m). */
export const FOG_AMOUNT_PER_M = 0.02;
/** `haze` 1: half of what is 10 km away is hidden. */
export const HAZE_PER_M = Math.LN2 / 10_000;
/** A volume's `density` 1: half of what lies 1 m into it is hidden. */
export const VOLUME_PER_M = Math.LN2;

/** The fraction hidden behind a thickness `t`. */
export const hidden = (t: number): number => 1 - Math.exp(-t);

export interface FogAir {
  amount: number;
  height: number | null;
  floor: number;
  haze: number;
}

/** The world's fog at its floor, and its haze, per metre: what even fog draws. */
export function evenFogPerMetre(fog: FogAir): number {
  return fog.amount * FOG_AMOUNT_PER_M + fog.haze * HAZE_PER_M;
}

/**
 * The fog's thickness gathered at heights up to `y`, per metre of height: the
 * antiderivative of its thickness over height, 0 at the floor. Below the floor
 * the fog is whole; above it, it thins by e every `height` metres.
 */
function gathered(k: number, height: number, floor: number, y: number): number {
  return y <= floor ? k * (y - floor) : k * height * (1 - Math.exp(-(y - floor) / height));
}

/** The world's fog and haze summed along the line from `eye` to `point`, without patches. */
export function heightFogThickness(fog: FogAir, eye: FogVec3, point: FogVec3): number {
  const len = Math.hypot(point.x - eye.x, point.y - eye.y, point.z - eye.z);
  const haze = fog.haze * HAZE_PER_M * len;
  const k = fog.amount * FOG_AMOUNT_PER_M;
  if (fog.height === null) return k * len + haze;
  const rise = point.y - eye.y;
  // Level enough to take the thickness at one height along the whole line.
  if (Math.abs(rise) < 1e-6) {
    const y = eye.y;
    return (y <= fog.floor ? k : k * Math.exp(-(y - fog.floor) / fog.height)) * len + haze;
  }
  // The height changes evenly along a straight line: integrate over height, and scale to the line's length.
  const over = gathered(k, fog.height, fog.floor, point.y) - gathered(k, fog.height, fog.floor, eye.y);
  return (len * over) / rise + haze;
}

export type FogShape = 'box' | 'sphere' | 'cylinder' | 'cone';

/**
 * How far into a unit shape (fitting a 1 m cube, centred; a cone's point up)
 * the local point `p` lies, from 0 at its surface to 1 at its middle, and
 * below 0 outside it.
 */
export function insideness(shape: FogShape, p: FogVec3): number {
  const ay = 0.5 - Math.abs(p.y);
  const r = Math.hypot(p.x, p.z);
  switch (shape) {
    case 'sphere':
      return (0.5 - Math.hypot(p.x, p.y, p.z)) / 0.5;
    case 'cylinder':
      return Math.min(0.5 - r, ay) / 0.5;
    case 'cone':
      // The radius at a height: 0.5 at the base (y −0.5), 0 at the point (y 0.5).
      return Math.min(0.5 * (0.5 - p.y) - r, ay) / 0.5;
    default:
      return Math.min(0.5 - Math.abs(p.x), ay, 0.5 - Math.abs(p.z)) / 0.5;
  }
}

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** The share of `density` at a point `ins` into the shape: none at its surface, rising over `falloff`. */
export function densityShare(ins: number, falloff: number): number {
  if (ins <= 0) return 0;
  return falloff <= 0 ? 1 : smoothstep(0, falloff, ins);
}

/**
 * A volume's thickness along the ray `origin + t·dir`, in the shape's own
 * space, from `tIn` to `tOut`: `tIn` is where the ray enters it, or the eye
 * when the eye is inside, and `tOut` where it leaves, or the first opaque
 * surface met before that. `dir` carries the world's metres, so `t` is metres.
 * Sampled at `steps` points, as the shader samples it.
 */
export function volumeThickness(
  shape: FogShape,
  density: number,
  falloff: number,
  origin: FogVec3,
  dir: FogVec3,
  tIn: number,
  tOut: number,
  steps: number,
): number {
  if (!(tOut > tIn)) return 0;
  const dt = (tOut - tIn) / steps;
  let sum = 0;
  for (let i = 0; i < steps; i++) {
    const t = tIn + (i + 0.5) * dt;
    sum += densityShare(insideness(shape, { x: origin.x + dir.x * t, y: origin.y + dir.y * t, z: origin.z + dir.z * t }), falloff);
  }
  return density * VOLUME_PER_M * sum * dt;
}

/** The indices of the `cap` centres nearest `eye`, nearest first. */
export function nearestFirst(centres: readonly FogVec3[], eye: FogVec3, cap: number): number[] {
  const dist = centres.map((c, i) => ({ i, d: (c.x - eye.x) ** 2 + (c.y - eye.y) ** 2 + (c.z - eye.z) ** 2 }));
  dist.sort((a, b) => a.d - b.d);
  return dist.slice(0, Math.max(0, cap)).map((e) => e.i);
}
