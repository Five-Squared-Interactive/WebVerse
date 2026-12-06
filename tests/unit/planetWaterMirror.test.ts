// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The water mirrors what stands over it, from the picture already drawn: a
 * bright wall by the water shows in the water under it from a low view, the
 * sky still shows where nothing stands, the mirror fades out before the
 * screen's edge so the sky takes over without a seam, and the world and the
 * visitor's tier can turn it off.
 */
import { describe, expect, it } from 'vitest';
import { MIRROR, mirrorAskOf, mirrorEdge, mirrorMarch, mirrorOf, mirrorRay, mirrorReach, mirrorTrace, type MirrorScreen } from '../../src/scene/planet/waterMirror';
import { qualityProfile } from '../../src/settings/quality';

type V = [number, number, number];

/**
 * A lake seen from an eye 1.5 m over it, looking north and a little down: a
 * wall 30 m off standing over the water's edge (12 m wide, 8 m high), the
 * lake's bed 3 m under its surface, and the sky everywhere else. The depth
 * map leaves the water out, as the scene's does.
 */
const EYE_H = 1.5;
const PITCH = (6 * Math.PI) / 180;
const TAN_Y = Math.tan((35 * Math.PI) / 180);
const TAN_X = TAN_Y * (16 / 9);
const fwd: V = [0, -Math.sin(PITCH), Math.cos(PITCH)];
const upV: V = [0, Math.cos(PITCH), Math.sin(PITCH)];
const right: V = [1, 0, 0];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V): V => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Eye-relative points: the eye stands at the origin, the water's surface at y = -1.5. */
const screen: MirrorScreen & { castAt(uv: [number, number]): V } = {
  project(q) {
    const z = dot(q, fwd);
    if (z <= 1e-6) return null;
    return { ndc: [dot(q, right) / (z * TAN_X), dot(q, upV) / (z * TAN_Y)], z };
  },
  castAt(uv) {
    const x = (uv[0] * 2 - 1) * TAN_X;
    const y = (uv[1] * 2 - 1) * TAN_Y;
    return [fwd[0] + right[0] * x + upV[0] * y, fwd[1] + right[1] * x + upV[1] * y, fwd[2] + right[2] * x + upV[2] * y];
  },
  depthAt(uv) {
    const d = this.castAt(uv);
    // The wall, facing the eye.
    if (d[2] > 0) {
      const t = 30 / d[2];
      const x = d[0] * t;
      const y = d[1] * t + EYE_H;
      if (Math.abs(x) <= 6 && y >= -3 && y <= 8) return t * dot(d, fwd);
    }
    // The lake's bed, seen through the water (left out of the map).
    if (d[1] < 0) {
      const t = (-3 - EYE_H) / d[1];
      return t * dot(d, fwd);
    }
    return 0;
  },
};

/** The water at (x, z) on the surface, its place on the screen, and the view reflected there off still water. */
const waterAt = (x: number, z: number) => {
  const p: V = [x, -EYE_H, z];
  const s = screen.project(p)!;
  const v = unit([-p[0], -p[1], -p[2]]);
  const r: V = [-v[0], v[1], -v[2]];
  return { p, r, uv: [s.ndc[0] * 0.5 + 0.5, s.ndc[1] * 0.5 + 0.5] as [number, number] };
};
const up: V = [0, 1, 0];

describe('the water’s mirror of what stands over it', () => {
  it('shows a bright wall by the water in the water under it, from a low view', () => {
    for (const detail of [1, 0.5]) {
      const w = waterAt(0, 18);
      expect(w.uv[1], 'the water is on the screen, under the middle').toBeGreaterThan(0);
      const hit = mirrorTrace(w.p, w.r, up, w.uv, screen, detail);
      expect(hit, `detail ${detail}`).not.toBeNull();
      // What it met is the wall: 30 m off, standing over the water, and drawn at that place on the screen.
      expect(hit!.q[2], `detail ${detail}`).toBeCloseTo(30, 0);
      expect(hit!.q[1], `detail ${detail}`).toBeGreaterThan(-EYE_H);
      expect(screen.depthAt(hit!.uv), `detail ${detail}`).toBeGreaterThan(0);
      expect(hit!.weight, `detail ${detail}`).toBeGreaterThan(0.9);
    }
  });

  it('keeps the sky where nothing stands over the water', () => {
    for (const detail of [1, 0.5]) {
      // Beside the wall: the reflected ray passes by it and meets only sky.
      const beside = waterAt(-14, 18);
      expect(mirrorTrace(beside.p, beside.r, up, beside.uv, screen, detail), `detail ${detail}`).toBeNull();
      // Close to: the ray goes up past the wall's top.
      const near = waterAt(0, 4);
      expect(mirrorTrace(near.p, near.r, up, near.uv, screen, detail), `detail ${detail}`).toBeNull();
    }
    // A ray turned down, into the water, is never followed (the bed it would meet is under the water).
    const w = waterAt(0, 18);
    expect(mirrorTrace(w.p, [w.r[0], -w.r[1], w.r[2]], up, w.uv, screen, 1)).toBeNull();
  });

  it('meets nothing past the depth map’s reach, and follows the ray no further', () => {
    // A cliff across the water, as far off as asked, the water left out and the sky over it.
    const cliffAt = (far: number): MirrorScreen => ({
      project: screen.project,
      depthAt(uv) {
        const d = screen.castAt(uv);
        if (d[2] <= 0) return 0;
        const t = far / d[2];
        return d[1] * t + EYE_H >= -3 && d[1] * t + EYE_H <= 200 ? t * dot(d, fwd) : 0;
      },
    });
    const w = waterAt(0, 100);
    expect(mirrorTrace(w.p, w.r, up, w.uv, cliffAt(MIRROR.reachM - 60), 1)).not.toBeNull();
    expect(mirrorTrace(w.p, w.r, up, w.uv, cliffAt(MIRROR.reachM + 60), 1)).toBeNull();
  });

  it('is broken up by the waves’ lean, by a share of it, so a low view’s rays are not all turned into the water', () => {
    const v = unit([0, 0.05, -1]);
    // Still water: the view reflected.
    const still = mirrorRay(v, up, up);
    expect(still[0]).toBeCloseTo(-v[0], 9);
    expect(still[1]).toBeCloseTo(v[1], 9);
    expect(still[2]).toBeCloseTo(-v[2], 9);
    // A ripple leaning the surface 4° away from the eye would turn the whole reflection down into the water; a share of it does not.
    const lean = (4 * Math.PI) / 180;
    const n: V = [0, Math.cos(lean), Math.sin(lean)];
    const whole = [2 * dot(v, n) * n[0] - v[0], 2 * dot(v, n) * n[1] - v[1], 2 * dot(v, n) * n[2] - v[2]];
    expect(whole[1]).toBeLessThan(0);
    const traced = mirrorRay(v, n, up);
    expect(traced[1]).toBeGreaterThan(0);
    expect(traced[1]).toBeLessThan(still[1]);
    expect(Math.hypot(...traced)).toBeCloseTo(1, 9);
  });

  it('fades out toward the screen’s edges, reaching none at the edge, so the sky takes over without a seam', () => {
    expect(mirrorEdge([0.5, 0.5])).toBe(1);
    for (const uv of [[0, 0.5], [1, 0.5], [0.5, 0], [0.5, 1]] as [number, number][]) expect(mirrorEdge(uv)).toBe(0);
    // Continuous: no step anywhere across the band, however finely it is walked.
    let last = mirrorEdge([0, 0.5]);
    for (let u = 0; u <= 0.5; u += 0.001) {
      const now = mirrorEdge([u, 0.5]);
      expect(Math.abs(now - last)).toBeLessThan(0.05);
      expect(now).toBeGreaterThanOrEqual(last);
      last = now;
    }
    expect(mirrorEdge([MIRROR.edge, 0.5])).toBe(1);
    // A hit right by the edge keeps little of the mirror.
    expect(mirrorEdge([0.005, 0.5])).toBeLessThan(0.05);
    // ...and toward the depth map's reach, the same.
    expect(mirrorReach(10)).toBe(1);
    expect(mirrorReach(MIRROR.fadeToM)).toBe(0);
    expect(mirrorReach((MIRROR.fadeFromM + MIRROR.fadeToM) / 2)).toBeCloseTo(0.5, 5);
  });

  it('marches half the steps at half detail, each as long as the two it stands for, reaching as far', () => {
    const reach = (d: number) => {
      const m = mirrorMarch(d);
      let t = 0;
      let step = m.firstScale;
      for (let i = 0; i < m.steps; i++) {
        t += step;
        step *= m.growth;
      }
      return { t, steps: m.steps };
    };
    expect(reach(1).steps).toBe(MIRROR.steps);
    expect(reach(0.5).steps).toBe(MIRROR.steps / 2);
    expect(reach(0.5).t).toBeCloseTo(reach(1).t, 6);
    expect(mirrorMarch(0).steps).toBe(0);
  });

  it('is the world’s to turn down or off, and the visitor’s tier’s: none on low and medium, half detail on high, full on ultra', () => {
    expect(mirrorAskOf('none')).toBe(0);
    expect(mirrorAskOf('auto')).toBe(1);
    expect(mirrorAskOf(undefined)).toBe(1);
    expect(mirrorAskOf('0.4')).toBe(0.4);
    expect(mirrorAskOf('3')).toBe(1);
    expect(mirrorAskOf('-1')).toBe(0);
    expect(qualityProfile('low').planet.waterMirror).toBe(0);
    expect(qualityProfile('medium').planet.waterMirror).toBe(0);
    expect(qualityProfile('high').planet.waterMirror).toBe(0.5);
    expect(qualityProfile('ultra').planet.waterMirror).toBe(1);
    // Off where the tier traces none, or does not measure the water's depth (it is traced across the depth map).
    expect(mirrorOf({ ask: 1, detail: qualityProfile('low').planet.waterMirror, depth: qualityProfile('low').planet.waterDepth }).strength).toBe(0);
    expect(mirrorOf({ ask: 1, detail: qualityProfile('medium').planet.waterMirror, depth: qualityProfile('medium').planet.waterDepth }).strength).toBe(0);
    expect(mirrorOf({ ask: 1, detail: 1, depth: false }).strength).toBe(0);
    expect(mirrorOf({ ask: 0, detail: 1, depth: true }).strength).toBe(0);
    expect(mirrorOf({ ask: 1, detail: qualityProfile('high').planet.waterMirror, depth: true })).toEqual({ strength: 1, detail: 0.5 });
  });
});
