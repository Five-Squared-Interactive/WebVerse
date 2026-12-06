// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * `lod` level selection (VEML 4.0 §4.10), as pure logic. A level is active
 * from its range to the next level's; a viewer nearer than the first range
 * sees the first. Crossing a boundary needs to clear a band around it, so a
 * viewer standing on a boundary does not flicker between two levels. With no
 * distance at all, the first non-empty level renders.
 */
import { describe, expect, it } from 'vitest';
import {
  firstNonEmptyLevel,
  lodBand,
  LOD_BAND_FRACTION,
  LOD_BAND_MIN_M,
  selectLodLevel,
} from '../../src/scene/lodSelect';

const RANGES = [0, 50, 150];

describe('level by distance (issue test 4)', () => {
  it('selects levels 0, 1, 2 at 0 m, 60 m and 200 m', () => {
    expect(selectLodLevel(RANGES, 0)).toBe(0);
    expect(selectLodLevel(RANGES, 60)).toBe(1);
    expect(selectLodLevel(RANGES, 200)).toBe(2);
  });

  it('a viewer nearer than the first range sees the first level', () => {
    expect(selectLodLevel([10, 40], 3)).toBe(0);
  });
});

describe('hysteresis (issue test 4, second half)', () => {
  it('the band is a tenth of the boundary, never under a metre', () => {
    expect(LOD_BAND_FRACTION).toBe(0.1);
    expect(LOD_BAND_MIN_M).toBe(1);
    expect(lodBand(50)).toBe(5);
    expect(lodBand(4)).toBe(1);
  });

  it('crossing a boundary back and forth inside the band does not re-select', () => {
    // Walking out from level 0: 52 m is past 50 but inside the band.
    expect(selectLodLevel(RANGES, 52, 0)).toBe(0);
    expect(selectLodLevel(RANGES, 48, 0)).toBe(0);
    expect(selectLodLevel(RANGES, 54.9, 0)).toBe(0);
    // Clearing the band switches.
    expect(selectLodLevel(RANGES, 55, 0)).toBe(1);
    // Walking back in from level 1: 48 m is inside the band, stays 1.
    expect(selectLodLevel(RANGES, 48, 1)).toBe(1);
    expect(selectLodLevel(RANGES, 45.1, 1)).toBe(1);
    expect(selectLodLevel(RANGES, 44.9, 1)).toBe(0);
  });

  it('a jump across several boundaries lands on the right level either way', () => {
    expect(selectLodLevel(RANGES, 400, 0)).toBe(2);
    expect(selectLodLevel(RANGES, 1, 2)).toBe(0);
    expect(selectLodLevel(RANGES, 100, 2)).toBe(1);
  });
});

describe('no distance (§4.10 fallback)', () => {
  it('the first non-empty level, or the first when all are empty', () => {
    expect(firstNonEmptyLevel([0, 3, 1])).toBe(1);
    expect(firstNonEmptyLevel([2, 0])).toBe(0);
    expect(firstNonEmptyLevel([0, 0])).toBe(0);
  });
});
