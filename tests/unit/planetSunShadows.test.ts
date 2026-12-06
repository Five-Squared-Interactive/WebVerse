// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What the sun's shadows draw on a planet, and when: a mesh receives them only
 * within their reach; a caster is drawn into a cascade only where its shadow
 * can fall on what the eye sees through it; and the shadow map is drawn again
 * only when something it shows has changed.
 */
import { describe, expect, it } from 'vitest';
import { castsIntoCascade, castsIntoSlice, shadowMapStale, sunStillAngle, withinShadowReach, type ShadowPose } from '../../src/scene/planet/sunShadows';
import type { Vec3 } from '../../src/scene/planet/planetFrame';

/** The sun overhead, 100 m up: across is x, up the screen is z, along its light is down. */
const overhead = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 100, 1];
/** The sun low in the east, looking west: across is z, up is y, along its light is west. */
const fromEast = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 100, 1];
/** The eye at the origin looking north (+z), 90 degrees across and 53 up and down: the part of its view from 1 m to 50 m. */
const corners = (near: number, far: number): Vec3[] => [near, far].flatMap((d) => [[-d, -d / 2, d], [d, -d / 2, d], [d, d / 2, d], [-d, d / 2, d]] as Vec3[]);
const slice = corners(1, 50);

describe('what the sun’s shadows draw on a planet', () => {
  it('lets a mesh receive them only where some of it lies within their reach', () => {
    expect(withinShadowReach([100, 0, 0], 10, [0, 0, 0], 176)).toBe(true);
    expect(withinShadowReach([180, 0, 0], 10, [0, 0, 0], 176)).toBe(true);
    expect(withinShadowReach([200, 0, 0], 10, [0, 0, 0], 176)).toBe(false);
    expect(withinShadowReach([0, 0, 900], 50, [0, 0, 0], 176)).toBe(false);
  });

  it('draws into a cascade a caster in view, not one behind the eye or beside the view', () => {
    expect(castsIntoSlice(overhead, slice, [0, 0, 20], 1)).toBe(true);
    expect(castsIntoSlice(overhead, slice, [0, 0, -30], 1)).toBe(false);
    expect(castsIntoSlice(overhead, slice, [60, 0, 10], 1)).toBe(false);
    // A caster big enough to reach into the view is drawn.
    expect(castsIntoSlice(overhead, slice, [60, 0, 10], 60)).toBe(true);
  });

  it('draws a caster out of view whose shadow falls into it, and not one beyond the view from the sun', () => {
    // East of the view, the low sun behind it: its shadow falls west, across what the eye sees.
    expect(castsIntoSlice(fromEast, slice, [40, 0, 10], 1)).toBe(true);
    // West of the view: its shadow falls further west, on nothing in view.
    expect(castsIntoSlice(fromEast, slice, [-80, 0, 10], 1)).toBe(false);
  });

  it('looks a margin wider, for the texels the shadow’s filtering reads beside each one', () => {
    // Beside the view's left edge, 1.06 m from it as the sun sees it: just more than its radius.
    expect(castsIntoSlice(overhead, slice, [-11.5, 0, 10], 1, 0)).toBe(false);
    expect(castsIntoSlice(overhead, slice, [-11.5, 0, 10], 1, 1)).toBe(true);
  });

  it('without the slice’s corners, draws what crosses the cascade’s square', () => {
    const min: Vec3 = [-20, -20, 0];
    const max: Vec3 = [20, 20, 120];
    expect(castsIntoCascade(overhead, min, max, [0, 0, 0], 1)).toBe(true);
    expect(castsIntoCascade(overhead, min, max, [25, 0, 0], 1)).toBe(false);
    expect(castsIntoCascade(overhead, min, max, [21, 0, 0], 2)).toBe(true);
    // Below the cascade's far side from the sun: nothing it shades.
    expect(castsIntoCascade(overhead, min, max, [0, -30, 0], 1)).toBe(false);
  });
});

describe('when the sun’s shadow map is drawn again', () => {
  const pose: ShadowPose = { eye: [0, 2, 0], forward: [0, 0, 1], up: [0, 1, 0], fov: 0.8, aspect: 16 / 9, reach: 176, sun: [0, 0.8, 0.6], casters: 3, moving: false };
  const still = sunStillAngle(0.0176, 16);
  const turned = (a: number): Vec3 => [0, Math.cos(Math.acos(0.8) + a), Math.sin(Math.acos(0.8) + a)];

  it('first, and then only when something it shows has changed', () => {
    expect(shadowMapStale(undefined, pose, still)).toBe(true);
    expect(shadowMapStale(pose, { ...pose }, still)).toBe(false);
  });

  it('whenever the eye moves or turns, the view widens or the reach changes', () => {
    expect(shadowMapStale(pose, { ...pose, eye: [0.01, 2, 0] }, still)).toBe(true);
    const a = (0.1 * Math.PI) / 180;
    expect(shadowMapStale(pose, { ...pose, forward: [Math.sin(a), 0, Math.cos(a)] }, still)).toBe(true);
    expect(shadowMapStale(pose, { ...pose, up: [Math.sin(a), Math.cos(a), 0] }, still)).toBe(true);
    expect(shadowMapStale(pose, { ...pose, fov: 0.81 }, still)).toBe(true);
    expect(shadowMapStale(pose, { ...pose, aspect: 4 / 3 }, still)).toBe(true);
    expect(shadowMapStale(pose, { ...pose, reach: 200 }, still)).toBe(true);
  });

  it('when the blocks that cast come or go, or something that casts moves by itself', () => {
    expect(shadowMapStale(pose, { ...pose, casters: 4 }, still)).toBe(true);
    expect(shadowMapStale(pose, { ...pose, moving: true }, still)).toBe(true);
  });

  it('when the sun has moved far enough to shift a tall tree’s shadow by half the nearest cascade’s texel, not before', () => {
    expect(shadowMapStale(pose, { ...pose, sun: turned(still * 0.5) }, still)).toBe(false);
    expect(shadowMapStale(pose, { ...pose, sun: turned(still * 1.5) }, still)).toBe(true);
    // Half a texel of 1.76 cm at the top of a 16 m tree.
    expect(still).toBeCloseTo(0.5 * 0.0176 / 16, 6);
    // A sharper map waits for less.
    expect(sunStillAngle(0.0088, 16)).toBeLessThan(still);
  });
});
