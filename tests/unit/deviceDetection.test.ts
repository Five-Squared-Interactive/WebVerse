// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests for the touch-primary detection rule.
// THE RULE: touch-primary ⇔ (pointer: coarse) AND maxTouchPoints > 0.
// v4 browser policy — see src/input/deviceDetection.ts header.
import { describe, expect, it } from 'vitest';
import {
  detectTouchPrimary,
  isTouchPrimary,
  type DetectionWindow,
} from '../../src/input/deviceDetection';

describe('isTouchPrimary — the pure rule, all four combinations', () => {
  it('coarse primary pointer + touch points ⇒ touch-primary (phone/tablet)', () => {
    expect(isTouchPrimary(true, 1)).toBe(true);
    expect(isTouchPrimary(true, 10)).toBe(true);
  });

  it('fine primary pointer + touch points ⇒ desktop (the desktop-with-touchscreen case)', () => {
    // Touch-CAPABLE is not touch-PRIMARY: a laptop with a touchscreen keeps
    // its mouse as the primary pointer and must get desktop input.
    expect(isTouchPrimary(false, 5)).toBe(false);
  });

  it('coarse primary pointer + zero touch points ⇒ desktop (TV/console remotes)', () => {
    expect(isTouchPrimary(true, 0)).toBe(false);
  });

  it('fine primary pointer + zero touch points ⇒ desktop', () => {
    expect(isTouchPrimary(false, 0)).toBe(false);
  });
});

describe('detectTouchPrimary — browser adapter', () => {
  const win = (
    matchMedia: DetectionWindow['matchMedia'],
    maxTouchPoints?: number,
  ): DetectionWindow => ({ matchMedia, navigator: { maxTouchPoints } });

  it('feeds the media query result and maxTouchPoints into the rule', () => {
    const queries: string[] = [];
    const coarseWin = win((q) => {
      queries.push(q);
      return { matches: true };
    }, 2);
    expect(detectTouchPrimary(coarseWin)).toBe(true);
    expect(queries).toEqual(['(pointer: coarse)']);

    expect(detectTouchPrimary(win(() => ({ matches: false }), 2))).toBe(false);
    expect(detectTouchPrimary(win(() => ({ matches: true }), 0))).toBe(false);
  });

  it('missing matchMedia reads as NOT coarse → desktop, never a throw', () => {
    expect(detectTouchPrimary(win(undefined, 4))).toBe(false);
  });

  it('a throwing matchMedia reads as NOT coarse → desktop, never a throw', () => {
    expect(
      detectTouchPrimary(
        win(() => {
          throw new Error('exotic embedder');
        }, 4),
      ),
    ).toBe(false);
  });

  it('missing maxTouchPoints reads as 0 → desktop', () => {
    expect(detectTouchPrimary(win(() => ({ matches: true }), undefined))).toBe(false);
  });

  it('missing navigator entirely reads as 0 → desktop, never a throw', () => {
    // Same exotic-embedder class the matchMedia guard covers (review finding).
    expect(detectTouchPrimary({ matchMedia: () => ({ matches: true }) })).toBe(false);
  });
});
