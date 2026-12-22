// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The arithmetic of the marks profile (specs/veml/profiles/marks.md), with
 * no engine in it: the buffers a line, a set of points and a label are drawn
 * from, and each step of their shaders written again here in single
 * precision, so the shaders have a reference a test can run.
 *
 * **Exact far from the origin.** A mark's points are kept in doubles. A
 * graphics card works in single precision, where a point 7,000 km from its
 * origin lands on a half-metre grid. So each coordinate goes to the card as
 * two singles, the nearest single and what is left over, and so does the
 * eye, in the mark's own axes. The card subtracts like from like: the two
 * large parts cancel exactly where the point is near the eye, and the small
 * parts carry the rest. What it then turns and projects is the short way
 * from the eye to the point.
 *
 * **Dashes that hold still.** A dash is a length in pixels, but a pattern
 * measured in pixels crawls along the line whenever the view moves. The
 * pattern is laid out along the line's own length instead, at a scale chosen
 * per pixel: the line's length per pixel there, rounded to a power of two.
 * Within one such scale the dashes are fixed on the line; from one to the
 * next every other dash edge stays where it was.
 */

const f = Math.fround;

/** `values` as the nearest singles, and what each has left over. */
export function splitDoubles(values: ArrayLike<number>): { high: Float32Array; low: Float32Array } {
  const high = new Float32Array(values.length);
  const low = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const h = f(values[i]!);
    high[i] = h;
    low[i] = values[i]! - h;
  }
  return { high, low };
}

/** One number as the nearest single and what is left over. */
export function splitDouble(value: number): [number, number] {
  const h = f(value);
  return [h, f(value - h)];
}

/**
 * From the eye to a point, along one axis, as the shader works it out: both
 * given as a single and its remainder, every step rounded to single precision.
 */
export function fromEye32(high: number, low: number, eyeHigh: number, eyeLow: number): number {
  return f(f(f(high) - f(eyeHigh)) + f(f(low) - f(eyeLow)));
}

/** The most whole steps of the dash pattern's unit a line's length is counted in: singles hold them exactly. */
const DASH_STEPS = 2 ** 22;

export interface LineBuffers {
  /** Four corners for each straight piece, three numbers each: this end's position, as singles. */
  position: Float32Array;
  positionLow: Float32Array;
  /** The piece's other end. */
  other: Float32Array;
  otherLow: Float32Array;
  /** Per corner: the side of the line it is on (1 or -1), whole steps of the dash unit before the piece, and the length along the line at this end and at the other, past those steps. */
  along: Float32Array;
  indices: Uint32Array;
  /** The power of two the dash unit is: lengths along the line are counted in `period * 2^unit`. */
  unit: number;
  pieces: number;
}

/**
 * A line's buffers: for each straight piece a quad the shader widens on
 * screen. `points` holds three numbers a point, in doubles. `period` is the
 * dash and the gap together, in pixels, or 0 for a solid line.
 */
export function lineBuffers(points: ArrayLike<number>, closed: boolean, period: number): LineBuffers {
  const count = Math.floor(points.length / 3);
  const pieces = count < 2 ? 0 : closed && count > 2 ? count : count - 1;
  const position = new Float32Array(pieces * 12);
  const positionLow = new Float32Array(pieces * 12);
  const other = new Float32Array(pieces * 12);
  const otherLow = new Float32Array(pieces * 12);
  const along = new Float32Array(pieces * 16);
  const indices = new Uint32Array(pieces * 6);

  const lengths = new Float64Array(pieces);
  let total = 0;
  for (let p = 0; p < pieces; p++) {
    const a = p * 3;
    const b = ((p + 1) % count) * 3;
    lengths[p] = Math.hypot(points[b]! - points[a]!, points[b + 1]! - points[a + 1]!, points[b + 2]! - points[a + 2]!);
    total += lengths[p]!;
  }
  // The dash unit: the pattern's length times a power of two, large enough that the whole line is few enough steps.
  const unit = period > 0 && total > 0 ? Math.max(-40, Math.ceil(Math.log2(total / (period * DASH_STEPS)))) : 0;
  const step = period > 0 ? period * 2 ** unit : 0;

  let before = 0;
  for (let p = 0; p < pieces; p++) {
    const a = p * 3;
    const b = ((p + 1) % count) * 3;
    const steps = step > 0 ? Math.floor(before / step) : 0;
    const past = step > 0 ? before - steps * step : 0;
    const end = past + lengths[p]!;
    for (let corner = 0; corner < 4; corner++) {
      const atA = corner < 2;
      const mine = atA ? a : b;
      const theirs = atA ? b : a;
      const v = (p * 4 + corner) * 3;
      for (let k = 0; k < 3; k++) {
        const [h, l] = splitDouble(points[mine + k]!);
        const [oh, ol] = splitDouble(points[theirs + k]!);
        position[v + k] = h;
        positionLow[v + k] = l;
        other[v + k] = oh;
        otherLow[v + k] = ol;
      }
      const w = (p * 4 + corner) * 4;
      // The far end sees the piece run the other way, so its sides are swapped to land on the same edges.
      const side = corner % 2 === 0 ? 1 : -1;
      along[w] = atA ? side : -side;
      along[w + 1] = steps;
      along[w + 2] = atA ? past : end;
      along[w + 3] = atA ? end : past;
    }
    const i = p * 6;
    const v0 = p * 4;
    indices.set([v0, v0 + 1, v0 + 2, v0 + 2, v0 + 1, v0 + 3], i);
    before += lengths[p]!;
  }
  return { position, positionLow, other, otherLow, along, indices, unit, pieces };
}

/**
 * Where in the dash pattern a pixel falls, from 0 to 1, as the line's
 * fragment shader works it out. `steps` and `past` are the corner values of
 * `lineBuffers`; `perPixel` is the line's length under one pixel there.
 */
export function dashPhase(steps: number, past: number, perPixel: number, period: number, unit: number): number {
  const scale = Math.floor(Math.log2(Math.max(perPixel, 1e-30)) + 0.5);
  const length = period * 2 ** scale;
  const whole = steps * 2 ** (unit - scale);
  const phase = whole - Math.floor(whole) + past / length;
  return phase - Math.floor(phase);
}

/** How many times longer or shorter than asked a dash is drawn, for a line with `perPixel` of its length under a pixel. */
export function dashStretch(perPixel: number): number {
  return 2 ** Math.floor(Math.log2(Math.max(perPixel, 1e-30)) + 0.5) / perPixel;
}

export interface PointBuffers {
  position: Float32Array;
  positionLow: Float32Array;
  /** Red, green, blue and alpha for each corner; an alpha below 0 is a point with no colour of its own. */
  color: Float32Array;
  /** Per corner: which corner (x and y, each 1 or -1) and the point's own size in pixels, 0 for none. */
  corner: Float32Array;
  indices: Uint32Array;
  /** The points drawn: fewer than given where some have no direction at infinity. */
  drawn: number;
}

const CORNERS = [-1, -1, 1, -1, -1, 1, 1, 1] as const;

/**
 * A set of points' buffers: four corners a point, widened on screen by the
 * shader. `atInfinity` keeps each point's direction only, and leaves out a
 * point at the origin, which has none.
 */
export function pointBuffers(
  points: ArrayLike<number>,
  colors: ArrayLike<number> | null,
  sizes: ArrayLike<number> | null,
  atInfinity: boolean,
  sizeRange: { min: number; max: number },
): PointBuffers {
  const count = Math.floor(points.length / 3);
  const position = new Float32Array(count * 12);
  const positionLow = new Float32Array(count * 12);
  const color = new Float32Array(count * 16);
  const corner = new Float32Array(count * 12);
  const indices = new Uint32Array(count * 6);
  let drawn = 0;
  for (let p = 0; p < count; p++) {
    let x = points[p * 3]!;
    let y = points[p * 3 + 1]!;
    let z = points[p * 3 + 2]!;
    if (atInfinity) {
      const length = Math.hypot(x, y, z);
      if (!(length > 0) || !Number.isFinite(length)) continue;
      x /= length;
      y /= length;
      z /= length;
    }
    const xyz = [splitDouble(x), splitDouble(y), splitDouble(z)] as const;
    const own = colors !== null && p * 4 + 3 < colors.length;
    const size = sizes !== null && p < sizes.length && sizes[p]! > 0 ? Math.min(sizeRange.max, Math.max(sizeRange.min, sizes[p]!)) : 0;
    for (let c = 0; c < 4; c++) {
      const v = (drawn * 4 + c) * 3;
      for (let k = 0; k < 3; k++) {
        position[v + k] = xyz[k]![0];
        positionLow[v + k] = atInfinity ? 0 : xyz[k]![1];
      }
      const w = (drawn * 4 + c) * 4;
      color[w] = own ? colors![p * 4]! : 0;
      color[w + 1] = own ? colors![p * 4 + 1]! : 0;
      color[w + 2] = own ? colors![p * 4 + 2]! : 0;
      color[w + 3] = own ? Math.min(1, Math.max(0, colors![p * 4 + 3]!)) : -1;
      corner[v] = CORNERS[c * 2]!;
      corner[v + 1] = CORNERS[c * 2 + 1]!;
      corner[v + 2] = size;
    }
    const v0 = drawn * 4;
    indices.set([v0, v0 + 1, v0 + 2, v0 + 2, v0 + 1, v0 + 3], drawn * 6);
    drawn += 1;
  }
  const cut = <T extends Float32Array | Uint32Array>(a: T, n: number): T => (drawn === count ? a : (a.slice(0, n) as T));
  return { position: cut(position, drawn * 12), positionLow: cut(positionLow, drawn * 12), color: cut(color, drawn * 16), corner: cut(corner, drawn * 12), indices: cut(indices, drawn * 6), drawn };
}

/** A fraction of the way to the eye a label is drawn nearer than its point, so that what its point rests on does not cut it. */
export const LABEL_PULL = { perPixel: 1.5, most: 0.25 } as const;

/**
 * How far towards the eye a label of `sizePx` is drawn, as a fraction of its
 * distance: one and a half times the text's own height at that distance.
 * `pixelY` is one pixel in the view's clip space and `projectionY` the
 * projection's vertical scale, so their ratio is the angle a pixel takes.
 */
export function labelPull(sizePx: number, pixelY: number, projectionY: number): number {
  const angle = pixelY / Math.max(1e-9, Math.abs(projectionY));
  return Math.min(LABEL_PULL.most, LABEL_PULL.perPixel * sizePx * angle);
}

export type LabelAnchor = 'above' | 'below' | 'left' | 'right' | 'center';

/** The gap between a label's point and its text, in pixels. */
export const LABEL_GAP_PX = 4;

/** Where a label's middle sits from its point, in pixels, x to the right and y up. */
export function labelOffset(anchor: LabelAnchor, widthPx: number, heightPx: number): [number, number] {
  switch (anchor) {
    case 'above':
      return [0, heightPx / 2 + LABEL_GAP_PX];
    case 'below':
      return [0, -heightPx / 2 - LABEL_GAP_PX];
    case 'left':
      return [-widthPx / 2 - LABEL_GAP_PX, 0];
    case 'right':
      return [widthPx / 2 + LABEL_GAP_PX, 0];
    default:
      return [0, 0];
  }
}

/** A label's picture: its size on screen in pixels, and the texture's in texels. */
export interface LabelLayout {
  widthPx: number;
  heightPx: number;
  texW: number;
  texH: number;
  font: string;
  /** Texels of outline round each glyph. */
  outline: number;
}

/** Texels drawn for each pixel of a label, so its text stays sharp on a dense display. */
export const LABEL_TEXELS_PER_PX = 2;

/**
 * A label's layout from its text's width in pixels at `sizePx`. Where no
 * canvas can measure the text, a sans glyph is taken as 0.56 of its height.
 */
export function labelLayout(text: string, sizePx: number, measuredPx?: number): LabelLayout {
  const outline = Math.max(2, Math.round(sizePx * LABEL_TEXELS_PER_PX * 0.12));
  const pad = outline / LABEL_TEXELS_PER_PX + 1;
  const textW = measuredPx ?? text.length * sizePx * 0.56;
  const widthPx = Math.ceil(textW + 2 * pad);
  const heightPx = Math.ceil(sizePx * 1.3 + 2 * pad);
  return {
    widthPx,
    heightPx,
    texW: Math.min(4096, widthPx * LABEL_TEXELS_PER_PX),
    texH: Math.min(4096, heightPx * LABEL_TEXELS_PER_PX),
    font: `600 ${sizePx * LABEL_TEXELS_PER_PX}px system-ui, sans-serif`,
    outline,
  };
}
