// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The air's veil, on every lit material: what is the same for every point it
 * draws (the eye's altitude and up, the sun's bearing level with the eye's
 * ground) is made once a frame on the processor and handed to the shader,
 * not worked out again for each pixel; and with no fog there is nothing of
 * the fog's to work out. The terms made once give what the shader worked out
 * for itself before.
 */
import { describe, expect, it } from 'vitest';

type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V) => Math.sqrt(dot(a, a));
const unit = (a: V): V => [a[0] / len(a), a[1] / len(a), a[2] / len(a)];
const scale = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];

/** A repeatable sequence of numbers between -1 and 1. */
function numbers(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return (s / 4294967296) * 2 - 1;
  };
}

describe('the air’s veil, made once a frame', () => {
  it('gives the eye’s altitude and up, and the sun’s bearing level with the eye’s ground, as the shader worked them out for each pixel', async () => {
    const { airVeilTerms } = await import('../../src/scene/planet/atmosphereChunk');
    const r = numbers(7);
    const R = 25_000;
    for (let i = 0; i < 200; i++) {
      const centre: V = [r() * 1e4, -R + r() * 1e3, r() * 1e4];
      const eye: V = [r() * 300, r() * 3000, r() * 300];
      const sun = unit([r(), r(), r()]);
      const point: V = [eye[0] + r() * 5000, eye[1] + r() * 500, eye[2] + r() * 5000];
      const t = airVeilTerms(eye, centre, R, scale(sun, 3));
      // As the shader had them: ae = length(eye - centre) - radius; upE = normalize(eye - centre); the sun normalised.
      expect(t.eyeAltitude).toBeCloseTo(len(sub(eye, centre)) - R, 6);
      const upE = unit(sub(eye, centre));
      for (let k = 0; k < 3; k++) expect(t.eyeUp[k]).toBeCloseTo(upE[k]!, 9);
      for (let k = 0; k < 3; k++) expect(t.sun[k]).toBeCloseTo(sun[k]!, 9);
      // How far the look faces the sun's bearing: the old sum, and the new one from the term made once.
      const look = unit(sub(point, eye));
      const rise = dot(look, upE);
      const lookFlat = sub(look, scale(upE, rise));
      const sunFlat = sub(sun, scale(upE, dot(sun, upE)));
      const before = dot(lookFlat, lookFlat) > 1e-8 && dot(sunFlat, sunFlat) > 1e-8 ? dot(unit(lookFlat), unit(sunFlat)) : 0;
      const lookLevel = sub(look, scale(t.eyeUp, dot(look, t.eyeUp)));
      const ll = dot(lookLevel, lookLevel);
      const after = ll > 1e-8 ? dot(lookLevel, t.sunLevel) / Math.sqrt(ll) : 0;
      expect(after).toBeCloseTo(before, 9);
    }
    // With the sun straight overhead it has no bearing, and the look faces neither toward it nor away.
    const overhead = airVeilTerms([0, 10, 0], [0, -R, 0], R, [0, 1, 0]);
    expect(overhead.sunLevel).toEqual([0, 0, 0]);
  });

  it('hands the shader those terms rather than working them out for each pixel, and looks for no fog where there is none', async () => {
    const { selectAirVeilCode, AIR_VEIL_UNIFORMS } = await import('../../src/scene/planet/atmosphereChunk');
    for (const u of ['airVeilEyeAltitude', 'airVeilEyeUp', 'airVeilSunLevel']) expect(AIR_VEIL_UNIFORMS).toContain(u);
    for (const kind of ['webgpu', 'webgl2']) {
      const d = selectAirVeilCode(kind).definitions;
      const at = d.search(/airVeil\((vec3 )?c\b/);
      expect(at, kind).toBeGreaterThan(0);
      const veil = d.slice(at);
      // Nothing of the eye's or the sun's alone is worked out per pixel.
      expect(veil, kind).not.toMatch(/airVeilEye - (uniforms\.)?airVeilCentre/);
      expect(veil, kind).not.toMatch(/normalize\((uniforms\.)?airVeilSun\)/);
      // The fog's time of day only where there is fog.
      expect(veil, kind).toMatch(/if \((uniforms\.)?airVeilFogDensity > 0\.0\) \{[\s\S]*smoothstep\(0\.1, 0\.55[\s\S]*tf = airVeilDepth[^\n]*\* wet;\n {2}\}\n {2}(let|float) th = /);
      // Its patches for each vertex, not each pixel, and none without fog.
      expect(d, kind).not.toContain('veilValueNoise');
      const v = selectAirVeilCode(kind).vertexDefinitions;
      expect(v, kind).toContain('veilValueNoise(q)');
      expect(v, kind).toMatch(/if \((uniforms\.)?airVeilFogDensity <= 0\.0 \|\| (uniforms\.)?airVeilPatchiness <= 0\.0\) (\{ )?return 1\.0;/);
    }
  });

  it('spreads the fog’s patches across the ground from its corners, as near the same as made at each pixel as the eye can tell', async () => {
    const { atmosphereOf } = await import('../../src/scene/planet/atmosphere');
    const { fogLayerOf, humidity, fogDepth } = await import('../../src/scene/planet/fog');
    // The shell's fog, as patchy as it comes.
    const fog = fogLayerOf(atmosphereOf(25_000), { patchiness: 1 });
    const r = numbers(11);
    const wets: number[] = [], seens: number[] = [];
    // Triangles up to about 300 metres across, as wide as the far terrain's near the eye, anywhere on the planet.
    for (let i = 0; i < 4000; i++) {
      const c = unit([r(), r(), r()]);
      const side = 150 / 25_000;
      const corner = (): V => unit([c[0] + r() * side, c[1] + r() * side, c[2] + r() * side]);
      const [a, b, e] = [corner(), corner(), corner()];
      const w = [Math.abs(r()), Math.abs(r()), Math.abs(r())];
      const s = w[0]! + w[1]! + w[2]!;
      const at = unit([(a[0] * w[0]! + b[0] * w[1]! + e[0] * w[2]!) / s, (a[1] * w[0]! + b[1] * w[1]! + e[1] * w[2]!) / s, (a[2] * w[0]! + b[2] * w[1]! + e[2] * w[2]!) / s]);
      const spread = (humidity(fog, a) * w[0]! + humidity(fog, b) * w[1]! + humidity(fog, e) * w[2]!) / s;
      const exact = humidity(fog, at);
      wets.push(Math.abs(spread - exact));
      // What it changes of what the eye sees: the fog at dawn, looked across a kilometre at its floor, in 255ths.
      const t = fogDepth(fog, 0, 0, 1000);
      seens.push(Math.abs(Math.exp(-t * spread) - Math.exp(-t * exact)) * 255);
    }
    const mean = (v: number[]) => v.reduce((x, y) => x + y, 0) / v.length;
    expect(Math.max(...wets)).toBeLessThan(0.02);
    expect(mean(wets)).toBeLessThan(0.002);
    // A patch's edge, where its fog fades over hundreds of metres, moves a few metres: on average under a 255th, nowhere more than a few.
    expect(Math.max(...seens)).toBeLessThan(10);
    expect(mean(seens)).toBeLessThan(0.3);
  });
});
