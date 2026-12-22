// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The neutral environment is graded, not flat: bright overhead, a horizon, a darker ground, and grey in every
 * channel (core §3.2's neutral default environment, profiles/lighting.md). The faces are checked as built; the
 * cube itself needs a real engine and is drawn in the browser.
 */
import { describe, expect, it } from 'vitest';
import { flatFaces, neutralFaces, neutralShade } from '../../src/scene/environment/neutralEnvironment';

const mean = (face: Uint8Array): number => {
  let sum = 0;
  for (let i = 0; i < face.length; i += 4) sum += face[i]!;
  return sum / (face.length / 4);
};
const row = (face: Uint8Array, size: number, r: number): number => {
  let sum = 0;
  for (let c = 0; c < size; c++) sum += face[(r * size + c) * 4]!;
  return sum / size;
};

describe('the graded neutral environment', () => {
  const size = 16;
  const faces = neutralFaces(size);

  it('is six faces of the asked size, every texel opaque grey', () => {
    expect(faces).toHaveLength(6);
    for (const face of faces) {
      expect(face).toHaveLength(size * size * 4);
      for (let i = 0; i < face.length; i += 4) {
        expect(face[i + 1]).toBe(face[i]);
        expect(face[i + 2]).toBe(face[i]);
        expect(face[i + 3]).toBe(255);
      }
    }
  });

  it('is brightest straight up, darkest straight down, with the sides between', () => {
    const [px, nx, py, ny, pz, nz] = faces.map(mean);
    for (const side of [px!, nx!, pz!, nz!]) {
      expect(py!).toBeGreaterThan(side);
      expect(side).toBeGreaterThan(ny!);
    }
    expect(py! - ny!).toBeGreaterThan(120);
  });

  it('on each side, the top rows are brighter than the bottom ones: a horizon across the middle', () => {
    for (const side of [0, 1, 4, 5]) {
      const face = faces[side]!;
      expect(row(face, size, 0)).toBeGreaterThan(row(face, size, size / 2 - 1));
      expect(row(face, size, size / 2)).toBeGreaterThan(row(face, size, size - 1));
    }
  });

  it('rises from the ground to the sky without a step', () => {
    let last = neutralShade(-1);
    for (let y = -0.95; y <= 1.0001; y += 0.05) {
      const now = neutralShade(y);
      expect(now).toBeGreaterThanOrEqual(last);
      last = now;
    }
  });
});

describe('the flat neutral environment, for a world with a look of its own', () => {
  it('is the same mid grey in every texel of every face, as every world had it before', () => {
    const faces = flatFaces(16);
    expect(faces).toHaveLength(6);
    for (const face of faces) {
      for (let i = 0; i < face.length; i += 4) {
        expect([face[i], face[i + 1], face[i + 2], face[i + 3]]).toEqual([128, 128, 128, 255]);
      }
    }
  });
});
