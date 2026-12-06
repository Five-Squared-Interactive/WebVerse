// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Temporal anti-aliasing on a planet, as numbers. The GPU passes
 * (temporalChunk.ts) do this arithmetic per pixel, with these constants.
 *
 * Each frame is drawn a fraction of a pixel off (the jitter), in a Halton
 * sequence that covers the pixel evenly over a round of frames. The resolve
 * blends each frame into the picture kept from the frames before (the
 * history), found again where the camera has moved it: every pixel's depth
 * gives its point in the world, and the camera of the frame before says where
 * that point was drawn then. Drawn at a share of the screen's size, the same
 * blend rebuilds the screen's detail from the jittered frames (upscaling).
 *
 * What the camera's motion does not explain is held back: the history is
 * kept within the colours about the pixel in the present frame, and a pixel
 * that moves by itself, a swaying leaf or the water, is known by its mark (an
 * alpha over 1) and leans on its present, so it neither smears nor ghosts.
 *
 * Pure: no Babylon, no DOM.
 */

export const TEMPORAL = {
  /** The present frame's share in the blend, for a sample drawn right on the pixel's middle. */
  feedback: 0.1,
  /** How the present's share falls with the sample's distance from the pixel's middle: the spread, in the screen's pixels, of a Gaussian. */
  sigma: 0.47,
  /** The least share of the present in a pixel that moves by itself. */
  animatedShare: 0.5,
  /** How far, in standard deviations of the colours about the pixel, the history may stray from their mean; tighter where the pixel moves by itself. */
  gamma: 1,
  gammaAnimated: 0.75,
  /** Alpha over this marks a pixel that moves by itself; the marks written are `mark`. */
  markAbove: 1.001,
  mark: 2,
  /** How hard an upscaled picture is sharpened on its way out, 0 to 1, as AMD's contrast-adaptive sharpening reads it. */
  sharpen: 0.5,
  /** A camera that moves further than this in a frame has jumped: the history is dropped. */
  jumpM: 25,
} as const;

/** The `index`th number of the Halton sequence in `base`, 0 to 1. */
export function halton(index: number, base: number): number {
  let f = 1;
  let r = 0;
  for (let i = index; i > 0; i = Math.floor(i / base)) {
    f /= base;
    r += f * (i % base);
  }
  return r;
}

/** Frames in a round of the jitter: eight to cover a pixel drawn at the screen's size, as many again for each pixel fewer drawn. */
export function jitterPhases(share: number): number {
  const s = Number.isFinite(share) && share > 0 && share <= 1 ? share : 1;
  return Math.ceil(8 / (s * s) - 1e-9);
}

/** The jitter of a frame: how far it is drawn off the pixel's middle, in drawn pixels, each way under half. */
export function jitterAt(frame: number, phases: number): [number, number] {
  const i = (frame % phases) + 1;
  return [halton(i, 2) - 0.5, halton(i, 3) - 0.5];
}

/** A jitter in drawn pixels, as the projection's own units: a pixel is 2 over the width (or height) of its -1 to 1. */
export function jitterNdc(jitter: [number, number], width: number, height: number): [number, number] {
  return [(jitter[0] * 2) / width, (jitter[1] * 2) / height];
}

/**
 * A camera as drawn: where it is (in the scene, kept to the full precision of
 * the processor's numbers), the turn of its view (the upper three rows and
 * columns of Babylon's view matrix, row by row), and its projection without
 * jitter (Babylon's sixteen numbers). Babylon's matrices take a row vector on
 * the left.
 */
export interface CameraPose {
  position: [number, number, number];
  rotation: number[];
  projection: number[];
}

type M4 = number[];

const multiply = (a: M4, b: M4): M4 => {
  const out = new Array<number>(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) out[r * 4 + c] = a[r * 4]! * b[c]! + a[r * 4 + 1]! * b[4 + c]! + a[r * 4 + 2]! * b[8 + c]! + a[r * 4 + 3]! * b[12 + c]!;
  return out;
};

const invert = (m: M4): M4 => {
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;
  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  const d = det === 0 ? 0 : 1 / det;
  return [
    (a11 * b11 - a12 * b10 + a13 * b09) * d,
    (a02 * b10 - a01 * b11 - a03 * b09) * d,
    (a31 * b05 - a32 * b04 + a33 * b03) * d,
    (a22 * b04 - a21 * b05 - a23 * b03) * d,
    (a12 * b08 - a10 * b11 - a13 * b07) * d,
    (a00 * b11 - a02 * b08 + a03 * b07) * d,
    (a32 * b02 - a30 * b05 - a33 * b01) * d,
    (a20 * b05 - a22 * b02 + a23 * b01) * d,
    (a10 * b10 - a11 * b08 + a13 * b06) * d,
    (a01 * b08 - a00 * b10 - a03 * b06) * d,
    (a30 * b04 - a31 * b02 + a33 * b00) * d,
    (a21 * b02 - a20 * b04 - a23 * b00) * d,
    (a11 * b07 - a10 * b09 - a12 * b06) * d,
    (a00 * b09 - a01 * b07 + a02 * b06) * d,
    (a31 * b01 - a30 * b03 - a32 * b00) * d,
    (a20 * b03 - a21 * b01 + a22 * b00) * d,
  ];
};

/** A turn as a four by four. */
const turn = (r: number[]): M4 => [r[0]!, r[1]!, r[2]!, 0, r[3]!, r[4]!, r[5]!, 0, r[6]!, r[7]!, r[8]!, 0, 0, 0, 0, 1];

/**
 * The matrix taking a point as drawn now, at its place on the screen (-1 to
 * 1, jitter and all) and its depth there, to its place on the screen in the
 * frame before, without that frame's jitter: a row vector on the left, as
 * Babylon's are, divided by its fourth number after.
 *
 * Worked about the camera, not the scene's origin: the camera's place only
 * enters as how far it moved, so a planet's millions of metres lose nothing
 * when the GPU's single precision takes the result.
 */
export function reprojection(now: CameraPose, jitter: [number, number], before: CameraPose): number[] {
  const drawn = [...now.projection];
  drawn[8] = jitter[0];
  drawn[9] = jitter[1];
  const moved: M4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, now.position[0] - before.position[0], now.position[1] - before.position[1], now.position[2] - before.position[2], 1];
  // Inverted in full rather than transposed: a turn read from single-precision numbers is not quite a turn.
  return multiply(multiply(multiply(multiply(invert(drawn), invert(turn(now.rotation))), moved), turn(before.rotation)), before.projection);
}

/** Whether the camera moved as a visitor does from `before` to `now`, rather than jumped. */
export function continuous(before: [number, number, number], now: [number, number, number]): boolean {
  return Math.hypot(now[0] - before[0], now[1] - before[1], now[2] - before[2]) <= TEMPORAL.jumpM;
}

/** How much a sample drawn `dx`, `dy` drawn pixels from the pixel's middle counts, at a share of the screen drawn: 1 right on it. */
export function sampleWeight(dx: number, dy: number, share: number): number {
  const d2 = (dx * dx + dy * dy) / (share * share);
  return Math.exp((-0.5 * d2) / (TEMPORAL.sigma * TEMPORAL.sigma));
}

/** The present frame's share in a pixel: by its sample's weight; all of it with no history; at least `animatedShare` where it moves by itself. */
export function currentShare(weight: number, marked: boolean, valid: boolean): number {
  if (!valid) return 1;
  const share = TEMPORAL.feedback * weight;
  return marked ? Math.max(share, TEMPORAL.animatedShare) : share;
}

/** Whether a drawn pixel's alpha marks it as moving by itself. */
export function isMarked(alpha: number): boolean {
  return alpha > TEMPORAL.markAbove;
}
