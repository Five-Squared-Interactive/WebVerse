// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A small high-dynamic-range panorama, as a Radiance (`.hdr`) file's bytes,
 * for the tests that need one: no such file is committed, since this one is
 * a few lines to make and says in code what is in it.
 *
 * The picture is an equirectangular sky: dark blue above the horizon, dark
 * brown below it, and a small sun just above the horizon in the middle of
 * the image, many times brighter than white. The top rows are tinted red
 * and the bottom rows green, so a reader that draws it upside down shows.
 */

/** One pixel as Radiance stores it: three mantissas and a shared exponent. */
function rgbe(r: number, g: number, b: number): [number, number, number, number] {
  const top = Math.max(r, g, b);
  if (top < 1e-32) return [0, 0, 0, 0];
  const exponent = Math.ceil(Math.log2(top) + 1e-12);
  const scale = 256 / 2 ** exponent;
  const m = (x: number) => Math.min(255, Math.floor(x * scale));
  return [m(r), m(g), m(b), exponent + 128];
}

export interface HdrSky {
  bytes: Uint8Array;
  width: number;
  height: number;
  /** How bright the sun's pixels are, where white is 1. */
  sun: number;
}

/** The file's bytes, written flat (no run-length coding), which every reader takes. */
export function hdrSky(width = 256, height = 128, sun = 60): HdrSky {
  const header = `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`;
  const head = new TextEncoder().encode(header);
  const bytes = new Uint8Array(head.length + width * height * 4);
  bytes.set(head, 0);
  const sunX = width / 2;
  const sunY = height * 0.42;
  const sunR = Math.max(2, width / 64);
  let at = head.length;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let c: [number, number, number];
      if (Math.hypot(x - sunX, y - sunY) <= sunR) c = [sun, sun, sun * 0.9];
      else if (y < height * 0.08) c = [0.5, 0.02, 0.02];
      else if (y > height * 0.92) c = [0.02, 0.5, 0.02];
      else if (y < height / 2) c = [0.02, 0.03, 0.09];
      else c = [0.08, 0.05, 0.03];
      bytes.set(rgbe(...c), at);
      at += 4;
    }
  }
  return { bytes, width, height, sun };
}
