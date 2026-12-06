// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet's air seen from outside: the haze the shell lays over the
 * planet's own ground is the air's haze, as thick as the planet's
 * `planet.haze` asks, in both shader languages.
 */
import { describe, expect, it } from 'vitest';

describe('the air shell’s haze over the ground', () => {
  it('is scaled by the planet’s own haze in both languages', async () => {
    const { AIR_SHELL_UNIFORMS, SHELL_FRAGMENT_GLSL, SHELL_FRAGMENT_WGSL } = await import('../../src/scene/planet/atmosphereChunk');
    expect(AIR_SHELL_UNIFORMS).toContain('groundHaze');
    expect(SHELL_FRAGMENT_GLSL).toMatch(/uniform float groundHaze;/);
    expect(SHELL_FRAGMENT_WGSL).toMatch(/uniform groundHaze: f32;/);
    // Both the light and how much it covers, over the ground only.
    expect(SHELL_FRAGMENT_GLSL.match(/\* groundHaze/g)?.length).toBe(2);
    expect(SHELL_FRAGMENT_WGSL.match(/\* uniforms\.groundHaze/g)?.length).toBe(2);
  });
});
