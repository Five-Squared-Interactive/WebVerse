// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A set of points read from a glTF file (specs/veml/profiles/marks.md,
 * "From a file"): the POINTS primitives of the default scene, placed by
 * their nodes, mirrored on x as an asset is, with each point's own colour
 * and size where the file has them; and a reason for every file refused.
 */
import { describe, expect, it } from 'vitest';
import { readPointsFile, type PointsFile } from '../../src/scene/marks/pointsFile';
import { pointsGlb, pointsGltf } from '../helpers/pointsGlb';

const read = (bytes: Uint8Array, most = 1000): PointsFile => {
  const out = readPointsFile(bytes, most);
  if ('refused' in out) throw new Error(`refused: ${out.refused}`);
  return out;
};
const refusal = (bytes: Uint8Array, most = 1000): string => {
  const out = readPointsFile(bytes, most);
  return 'refused' in out ? out.refused : 'read';
};

describe('a file of points', () => {
  it('gives the positions of its POINTS primitive, mirrored on x into the left-handed frame', () => {
    const file = read(pointsGlb({ positions: [1, 2, 3, -4, 5, 6] }));
    expect([...file.positions]).toEqual([-1, 2, 3, 4, 5, 6]);
    expect(file.colors).toBeNull();
    expect(file.sizes).toBeNull();
  });

  it('gives each point its own colour from COLOR_0 and its own size from _SIZE', () => {
    const file = read(pointsGlb({ positions: [0, 0, 1, 0, 1, 0], colors: [1, 0.5, 0.25, 0, 0, 1], sizes: [3, 7] }));
    expect([...file.colors!]).toEqual([1, 0.5, 0.25, 1, 0, 0, 1, 1]);
    expect([...file.sizes!]).toEqual([3, 7]);
  });

  it('reads colours stored as bytes, and with an alpha', () => {
    const file = read(pointsGlb({ positions: [0, 0, 1], colorBytes: [255, 0, 51, 102] }));
    expect(file.colors![0]).toBe(1);
    expect(file.colors![2]).toBeCloseTo(0.2, 6);
    expect(file.colors![3]).toBeCloseTo(0.4, 6);
  });

  it('places each primitive by its node, through its parents', () => {
    // A parent moved 10 along x, a child twice the size: the point (1, 0, 0) lands at x 12, then is mirrored.
    const file = read(pointsGlb({ positions: [1, 0, 0], nodes: [{ translation: [10, 0, 0], children: [1] }, { scale: [2, 2, 2], mesh: 0 }], roots: [0] }));
    expect([...file.positions]).toEqual([-12, 0, 0]);
  });

  it('turns a point by its node\'s rotation', () => {
    // A quarter turn about y takes +z to +x.
    const s = Math.SQRT1_2;
    const file = read(pointsGlb({ positions: [0, 0, 1], nodes: [{ rotation: [0, s, 0, s], mesh: 0 }], roots: [0] }));
    expect(file.positions[0]).toBeCloseTo(-1, 6);
    expect(file.positions[2]).toBeCloseTo(0, 6);
  });

  it('ignores primitives that are not points, and nodes outside the default scene', () => {
    const file = read(pointsGlb({ positions: [1, 2, 3], extraTriangles: true, nodes: [{ mesh: 0 }, { mesh: 0, translation: [50, 0, 0] }], roots: [0] }));
    expect([...file.positions]).toEqual([-1, 2, 3]);
  });

  it('reads a JSON file whose buffer is a data URI', () => {
    const file = read(pointsGltf({ positions: [1, 2, 3], sizes: [4] }));
    expect([...file.positions]).toEqual([-1, 2, 3]);
    expect([...file.sizes!]).toEqual([4]);
  });

  it('marks the points of a primitive without colours or sizes, beside one with them', () => {
    const file = read(pointsGlb({ positions: [0, 0, 1], colors: [1, 0, 0], sizes: [5], second: [0, 1, 0] }));
    expect([...file.colors!]).toEqual([1, 0, 0, 1, 0, 0, 0, -1]);
    expect([...file.sizes!]).toEqual([5, 0]);
  });

  it('reads sixty thousand points', () => {
    const positions = Array.from({ length: 61_701 * 3 }, (_, i) => Math.sin(i));
    const file = read(pointsGlb({ positions }), 100_000);
    expect(file.positions).toHaveLength(61_701 * 3);
    expect(file.positions[3]).toBeCloseTo(-Math.fround(Math.sin(3)), 6);
  });
});

describe('a file that is refused', () => {
  it('says why: not glTF, more points than the bound, a required extension, a buffer elsewhere, a file cut short', () => {
    expect(refusal(new TextEncoder().encode('ra,dec,mag\n1,2,3'))).toMatch(/not a glTF file/);
    expect(refusal(new TextEncoder().encode('{"asset":{"version":"1.0"}}'))).toBe('not glTF 2.0');
    expect(refusal(pointsGlb({ positions: [0, 0, 1, 0, 1, 0, 1, 0, 0] }), 2)).toBe('more than 2 points');
    expect(refusal(pointsGlb({ positions: [0, 0, 1], required: ['KHR_draco_mesh_compression'] }))).toBe('the extension KHR_draco_mesh_compression');
    expect(refusal(pointsGltf({ positions: [0, 0, 1] }, 'points.bin'))).toBe('a buffer in another file');
    const whole = pointsGlb({ positions: [0, 0, 1, 0, 1, 0] });
    expect(refusal(whole.subarray(0, whole.length - 8))).toMatch(/cut short|past its buffer/);
  });

  it('never follows nodes that loop', () => {
    expect(refusal(pointsGlb({ positions: [0, 0, 1], nodes: [{ children: [0], mesh: 0 }], roots: [0] }))).toBe('nodes nested too deep');
  });
});
