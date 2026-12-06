// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet's shores and what lies under its water, as the reference lays them
 * out: foam in a soft band where the water is shallow, breathing with the
 * swell and broken up by noise; the sun's caustics on a shallow bed, by day
 * only, fading with depth and distance; and the look under the water, its
 * light falling off toward blue-green as the eye goes deeper.
 */
import { describe, expect, it } from 'vitest';
import { CAUSTIC_CELL_M, SHORE_DEFAULTS, causticFade, causticLight, causticPattern, foamAt } from '../../src/scene/planet/waterMotion';
import { UNDERWATER_DEFAULTS, underwaterLook } from '../../src/scene/planet/waterSky';

describe('foam on a shore', () => {
  const at = (depth: number, o: Partial<{ foam: number; width: number; swell: number; noise: number; distance: number }> = {}) =>
    foamAt(depth, { foam: 1, width: SHORE_DEFAULTS.foamWidth, swell: 0, noise: 0.7, distance: 5, ...o });

  it('lies where the water is shallow, thinning out to none over its band, with no line where it ends', () => {
    const w = SHORE_DEFAULTS.foamWidth;
    expect(at(0.02)).toBeGreaterThan(0.8);
    expect(at(0.5 * w)).toBeLessThan(at(0.1 * w));
    expect(at(1.01 * w)).toBe(0);
    expect(at(3)).toBe(0);
    // Soft: across the band, no step between two depths a centimetre apart is large.
    let worst = 0;
    for (let d = 0; d < w; d += 0.01) worst = Math.max(worst, Math.abs(at(d + 0.01) - at(d)));
    expect(worst).toBeLessThan(0.1);
  });

  it('breaks up with its noise, more so toward the band’s outer edge', () => {
    const w = SHORE_DEFAULTS.foamWidth;
    // Near the line, nearly all the noise shows foam; further out, only its peaks do.
    expect(at(0.1 * w, { noise: 0.4 })).toBeGreaterThan(0.5);
    expect(at(0.6 * w, { noise: 0.4 })).toBe(0);
    expect(at(0.6 * w, { noise: 1 })).toBeGreaterThan(0.3);
  });

  it('breathes with the swell: a wider band as a crest comes in, a narrower one in its trough', () => {
    const w = SHORE_DEFAULTS.foamWidth;
    expect(at(0.8 * w, { swell: 1, noise: 1 })).toBeGreaterThan(at(0.8 * w, { swell: -1, noise: 1 }));
  });

  it('is as strong as the world asks, none for none, and fades out far from the eye', () => {
    expect(at(0.05, { foam: 0 })).toBe(0);
    expect(at(0.05, { foam: 0.5 })).toBeCloseTo(at(0.05) * 0.5, 6);
    expect(at(0.05, { distance: 400 })).toBe(0);
    expect(at(0.05, { distance: 30 })).toBeCloseTo(at(0.05), 6);
  });
});

describe('caustics on a shallow bed', () => {
  it('are a web of bright lines that moves with time', () => {
    let sum = 0, max = 0, min = 1, moved = 0;
    const n = 40;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        const x = (i / n) * 4 * CAUSTIC_CELL_M, y = (j / n) * 4 * CAUSTIC_CELL_M;
        const c = causticPattern(x, y, 10);
        sum += c;
        max = Math.max(max, c);
        min = Math.min(min, c);
        moved = Math.max(moved, Math.abs(c - causticPattern(x, y, 11)));
        expect(c).toBeGreaterThanOrEqual(0);
        expect(c).toBeLessThanOrEqual(1);
      }
    // Mostly dim, with bright lines.
    expect(sum / (n * n)).toBeLessThan(0.45);
    expect(max).toBeGreaterThan(0.8);
    expect(min).toBeLessThan(0.1);
    expect(moved).toBeGreaterThan(0.3);
  });

  it('show only under water, strongest a little under the surface, fading as it deepens and away from the eye', () => {
    expect(causticFade(0, 5)).toBe(0);
    expect(causticFade(-1, 5)).toBe(0);
    expect(causticFade(0.5, 5)).toBeGreaterThan(causticFade(3, 5));
    expect(causticFade(3, 5)).toBeGreaterThan(causticFade(8, 5));
    expect(causticFade(30, 5)).toBeLessThan(0.01);
    expect(causticFade(0.5, 200)).toBe(0);
  });

  it('come by day, scaled by the sun over the bed and the world’s strength, and are gone at night', () => {
    expect(causticLight(0.5, 5, 1, 1)).toBeGreaterThan(causticLight(0.5, 5, 0.3, 1));
    expect(causticLight(0.5, 5, -0.2, 1)).toBe(0);
    expect(causticLight(0.5, 5, 1, 0)).toBe(0);
    expect(causticLight(0.5, 5, 1, 2)).toBeCloseTo(2 * causticLight(0.5, 5, 1, 1), 9);
  });
});

describe('the look under the water', () => {
  const day: [number, number, number] = [1, 1, 1];
  it('is the world’s water colour just under the surface by day, its own thickness', () => {
    const l = underwaterLook(0, { colour: UNDERWATER_DEFAULTS.colour, density: UNDERWATER_DEFAULTS.density, light: day });
    for (let k = 0; k < 3; k++) expect(l.colour[k]).toBeCloseTo(UNDERWATER_DEFAULTS.colour[k]!, 6);
    expect(l.density).toBe(UNDERWATER_DEFAULTS.density);
  });

  it('darkens as the eye goes deeper, the red going first, so it falls off toward blue-green', () => {
    const shallow = underwaterLook(1, { colour: UNDERWATER_DEFAULTS.colour, density: 0.08, light: day }).colour;
    const deep = underwaterLook(8, { colour: UNDERWATER_DEFAULTS.colour, density: 0.08, light: day }).colour;
    for (let k = 0; k < 3; k++) expect(deep[k]).toBeLessThan(shallow[k]!);
    expect(deep[0] / deep[2]).toBeLessThan(shallow[0] / shallow[2]);
    expect(deep[0] / deep[1]).toBeLessThan(shallow[0] / shallow[1]);
  });

  it('is lit by the day: dark at night, tinted by the light reaching the water', () => {
    const night = underwaterLook(1, { colour: UNDERWATER_DEFAULTS.colour, density: 0.08, light: [0.02, 0.02, 0.03] }).colour;
    const noon = underwaterLook(1, { colour: UNDERWATER_DEFAULTS.colour, density: 0.08, light: day }).colour;
    expect(Math.max(...night)).toBeLessThan(0.1 * Math.max(...noon));
  });
});
