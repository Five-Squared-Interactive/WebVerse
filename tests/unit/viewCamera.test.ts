// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The main view as `hints:view` asks for it (profiles/client-hints.md,
 * "Clipping, field of view and shadow reach"): near, far, fov and shadow reach.
 *
 *  - Nothing asked leaves today's camera exactly: 5 cm, the engine's far and
 *    field of view, no reversed depth, the tier's shadow distance.
 *  - Numbers are taken; a far not past near drops both, with a warning.
 *  - A ratio wider than the engine keeps raises near, saying so.
 *  - Shadow reach replaces the tier's distance, and never turns shadows on.
 *  - A planet's shadow reach at auto is the view's.
 *  - The field of view in force in a headset comes from the eye's projection.
 */
import { describe, expect, it } from 'vitest';
import { Matrix } from '@babylonjs/core/Maths/math.vector';
import {
  applyViewCamera,
  DEFAULT_FAR,
  DEFAULT_FOV_RAD,
  DEPTH_RATIO_LIMIT,
  fieldOfViewDegrees,
  reversedDepthFor,
  shadowReachOf,
  viewCameraOf,
} from '../../src/scene/view/viewCamera';
import { createClientHints } from '../../src/hints/clientHints';
import { lookHint } from '../../src/veml/clientHintsVocabulary';

const DEFAULTS = { near: 0.05, far: DEFAULT_FAR, fovRad: DEFAULT_FOV_RAD };
const hintsOf = (world: Record<string, string>) => {
  const h = createClientHints({ world });
  return (n: string) => h.get(n);
};

describe('a field of view narrowed for an instrument', () => {
  const f = Math.fround;
  /** A point in the eye's own axes through a projection as the graphics card holds it: every term a single. */
  const project = (m: ArrayLike<number>, p: [number, number, number]): { x: number; y: number; z: number } => {
    const [x, y, z] = p.map(f) as [number, number, number];
    const at = (r: number) => f(f(f(f(x * f(m[r]!)) + f(y * f(m[4 + r]!))) + f(z * f(m[8 + r]!))) + f(m[12 + r]!));
    const w = at(3);
    return { x: at(0) / w, y: at(1) / w, z: at(2) / w };
  };
  const projection = (fovDeg: number, near: number, far: number, reversed: boolean): Float32Array => {
    const out = new Matrix();
    Matrix.PerspectiveFovLHToRef((fovDeg * Math.PI) / 180, 16 / 9, near, far, out, true, true, 0, reversed);
    return Float32Array.from(out.m);
  };

  it('is taken down to a fifth of a degree, and held there below it', () => {
    const h = createClientHints();
    expect(h.set('view.fov', '0.2')).toBe(true);
    expect(h.get('view.fov')).toBe('0.2');
    expect(h.set('view.fov', '1.2')).toBe(true);
    expect(h.get('view.fov')).toBe('1.2');
    expect(h.set('view.fov', '0.01')).toBe(true);
    expect(h.get('view.fov')).toBe('0.2');
    expect(h.set('view.fov', '0')).toBe(true);
    expect(h.get('view.fov')).toBe('0.2');
    expect(h.set('view.fov', '-4')).toBe(true);
    expect(h.get('view.fov')).toBe('0.2');
    const v = viewCameraOf(hintsOf({ 'view.fov': '0.2' }), DEFAULTS, false);
    expect(v.fovRad).toBeCloseTo((0.2 * Math.PI) / 180, 15);
    expect(v.near).toBe(DEFAULTS.near);
    expect(v.far).toBe(DEFAULTS.far);
    expect(v.warning).toBeUndefined();
  });

  it('puts the edge of the view at the edge of the picture in single precision, with the widest planes a world may ask', () => {
    for (const reversed of [true, false]) {
      const m = projection(0.2, reversed ? 0.00001 : 0.05, 10000, reversed);
      for (const term of m) expect(Number.isFinite(term)).toBe(true);
      for (const distance of [0.5, 400, 9000]) {
        const top = project(m, [0, distance * Math.tan((0.1 * Math.PI) / 180), distance]);
        expect(top.y).toBeCloseTo(1, 4);
        const side = project(m, [distance * Math.tan((0.1 * Math.PI) / 180) * (16 / 9), 0, distance]);
        expect(side.x).toBeCloseTo(1, 4);
      }
    }
  });

  it('keeps two things a pixel and a half apart on a 1080-line screen that far apart', () => {
    const m = projection(0.2, 0.00001, 10000, true);
    // 1/720 of the height of the view: an arcsecond, at a fifth of a degree.
    const step = ((0.2 / 720) * Math.PI) / 180;
    const distance = 4000;
    const a = project(m, [0, 0, distance]);
    const b = project(m, [0, distance * Math.tan(step), distance]);
    expect(((b.y - a.y) * 1080) / 2).toBeCloseTo(1.5, 2);
  });

  it('does not change what depth keeps in order: the planes decide that, as at any field of view', () => {
    // The depth a thing is given is the same single, bit for bit, at a fifth of a degree as at sixty.
    for (const reversed of [true, false]) {
      const narrow = projection(0.2, 0.00001, 10000, reversed);
      const wide = projection(60, 0.00001, 10000, reversed);
      for (const z of [0.001, 1, 100, 100.01, 9000]) expect(project(narrow, [0, 0, z]).z).toBe(project(wide, [0, 0, z]).z);
    }
  });
});

describe('the main view as hints:view asks for it', () => {
  it('asks for nothing when the world says nothing: the camera is as it was built', () => {
    const v = viewCameraOf(hintsOf({}), DEFAULTS, false);
    expect(v).toEqual({ near: 0.05, far: DEFAULT_FAR, fovRad: DEFAULT_FOV_RAD });
    const camera = { minZ: 0.05, maxZ: DEFAULT_FAR, fov: DEFAULT_FOV_RAD };
    applyViewCamera(camera, v);
    expect(camera).toEqual({ minZ: 0.05, maxZ: DEFAULT_FAR, fov: DEFAULT_FOV_RAD });
  });

  it('takes the planes and the field of view a world gives', () => {
    const get = hintsOf({ 'view.near': '0.001', 'view.far': '50000', 'view.fov': '30' });
    const v = viewCameraOf(get, DEFAULTS, true);
    expect(v.near).toBe(0.001);
    expect(v.far).toBe(50000);
    expect(v.fovRad).toBeCloseTo(Math.PI / 6, 12);
    expect(v.warning).toBeUndefined();
  });

  it("reverses depth for a world whose document sets a plane, on WebGPU only, and never for one that does not", () => {
    expect(reversedDepthFor({ 'view.near': '0.001' }, 'webgpu')).toBe(true);
    expect(reversedDepthFor({ 'view.far': '50000' }, 'webgpu')).toBe(true);
    expect(reversedDepthFor({ 'view.near': '0.001' }, 'webgl2')).toBe(false);
    expect(reversedDepthFor({ 'view.near': 'auto', 'view.fov': '30' }, 'webgpu')).toBe(false);
    expect(reversedDepthFor(undefined, 'webgpu')).toBe(false);
  });

  it('ignores both planes when far is not past near, with an out-of-range warning', () => {
    const v = viewCameraOf(hintsOf({ 'view.near': '10', 'view.far': '5' }), DEFAULTS, true);
    expect(v.near).toBe(0.05);
    expect(v.far).toBe(DEFAULT_FAR);
    expect(v.warning).toMatch(/^veml:client-hints:out-of-range/);
  });

  it('raises near to keep the depth order a device can hold, with clip-adjusted', () => {
    const get = hintsOf({ 'view.near': '0.00001', 'view.far': '10000' });
    // Reversed floating-point depth holds the BoneStar ratio of 10^9.
    const gpu = viewCameraOf(get, DEFAULTS, true);
    expect(gpu.near).toBe(0.00001);
    expect(gpu.warning).toBeUndefined();
    // A fixed-point buffer does not: near rises to far over the ratio it holds.
    const gl = viewCameraOf(get, DEFAULTS, false);
    expect(gl.near).toBeCloseTo(10000 / DEPTH_RATIO_LIMIT.standard, 12);
    expect(gl.warning).toMatch(/^veml:client-hints:clip-adjusted/);
  });

  it('clamps an out-of-range number as the attribute is clamped', () => {
    const h = createClientHints();
    expect(h.set('view.fov', '400')).toBe(true);
    expect(h.get('view.fov')).toBe('150');
    expect(h.set('view.near', '0')).toBe(true);
    expect(h.get('view.near')).toBe('0.000001');
    expect(h.set('view.shadow-reach', 'far')).toBe(false);
  });
});

describe('shadow reach', () => {
  it('replaces the tier distance where the world gives one', () => {
    expect(shadowReachOf(hintsOf({}), 100)).toBe(100);
    expect(shadowReachOf(hintsOf({ 'view.shadow-reach': '0.02' }), 100)).toBe(0.02);
    expect(shadowReachOf(hintsOf({ 'view.shadow-reach': '5000' }), 150)).toBe(5000);
  });

  it('never turns on shadows a tier draws none of', () => {
    expect(shadowReachOf(hintsOf({ 'view.shadow-reach': '500' }), 0)).toBe(0);
  });

  it("is a planet's shadow reach where the planet's own is auto, and the planet's own wins where set", () => {
    const view = createClientHints({ world: { 'view.shadow-reach': '800' } });
    expect(lookHint((n) => view.get(n), 'planet.shadow-reach')).toBe('800');
    const both = createClientHints({ world: { 'view.shadow-reach': '800', 'planet.shadow-reach': '300' } });
    expect(lookHint((n) => both.get(n), 'planet.shadow-reach')).toBe('300');
  });
});

describe('the field of view in force', () => {
  it("is the camera's on a screen, and the eye's in a headset", () => {
    expect(fieldOfViewDegrees({ fov: Math.PI / 4 })).toBeCloseTo(45, 9);
    // A projection whose second diagonal term is cot(45°): a 90° eye.
    const eye = { getProjectionMatrix: () => ({ m: [0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }) };
    expect(fieldOfViewDegrees({ fov: Math.PI / 4 }, eye)).toBeCloseTo(90, 9);
  });
});
