// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * How the things that move on a planet are drawn: the world's `planet.things`, `planet.things-color` and
 * `planet.things-glide` hints, under the visitor's own choice of whether they are drawn at all.
 */
import { describe, expect, it } from 'vitest';
import { thingsLookOf } from '../../src/scene/planet/thingsLook';

const world = (set: Record<string, string>) => (n: string) => set[n] ?? 'auto';

describe('how the things that move are drawn', () => {
  it('follows the world, the shell’s own where it says nothing', () => {
    expect(thingsLookOf(world({}), 'auto')).toEqual({ shown: true, colour: null, glide: true });
    expect(thingsLookOf(world({ 'planet.things': 'none' }), 'auto').shown).toBe(false);
    expect(thingsLookOf(world({ 'planet.things-color': '#ff0000' }), 'auto').colour).toEqual([1, 0, 0]);
    expect(thingsLookOf(world({ 'planet.things-color': 'not a colour' }), 'auto').colour).toBeNull();
    expect(thingsLookOf(world({ 'planet.things-glide': 'none' }), 'auto').glide).toBe(false);
  });

  it('lets the visitor’s choice of whether they are drawn win over the world’s', () => {
    expect(thingsLookOf(world({ 'planet.things': 'none' }), 'shown').shown).toBe(true);
    expect(thingsLookOf(world({}), 'hidden').shown).toBe(false);
  });
});
