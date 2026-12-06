// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet's clouds as volumes: each layer a shell of air between its height
 * and its height plus its thickness, where heaped cloud rises from its
 * base (each cloud's own, rising and falling from cloud to cloud), thickest
 * where the layer's cover is, and thin high cloud lies in a
 * thin shell over it. Lower in the air than the layers were, with the air
 * (its height and colours) left as it is. The same sums, worked out here on
 * the processor, are what the clouds' marching shader follows.
 */
import { describe, expect, it } from 'vitest';
import { atmosphereOf } from '../../src/scene/planet/atmosphere';
import { CLOUD_DEFAULTS, CLOUD_MARCH_MAX_STEPS, cloudBaseOf, cloudDensity, cloudLayerOf, cloudLayersOf, cloudMarch, cloudUnderside, cloudVolumeDensity, type CloudLayer } from '../../src/scene/planet/clouds';

type V = [number, number, number];
const R = 25000;
const air = atmosphereOf(R);

const directions = (n: number): V[] => {
  const out: V[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    out.push([Math.cos(golden * i) * r, y, Math.sin(golden * i) * r]);
  }
  return out;
};
/** A point over the unit direction `d`, `h` of the way up the layer's shell. */
const at = (l: CloudLayer, d: V, h: number): V => {
  const r = l.radius + h * l.thickness;
  return [d[0] * r, d[1] * r, d[2] * r];
};

describe('a planet’s clouds, lower in its air', () => {
  it('float lower by default: heaped cloud about a tenth of the air’s height up, thin cloud near a third, the air itself unchanged', () => {
    const [low, high] = cloudLayersOf(air, [{}, {}]);
    expect(low!.altitude).toBeGreaterThan(0.08 * air.top);
    expect(low!.altitude).toBeLessThanOrEqual(Math.min(800, 0.11 * air.top));
    expect(high!.altitude).toBeGreaterThan(low!.altitude + low!.thickness);
    expect(high!.altitude).toBeLessThanOrEqual(Math.min(4500, 0.36 * air.top));
    // On a planet with taller air, still no higher than the caps.
    const tall = atmosphereOf(65_000);
    const [tl, th] = cloudLayersOf(tall, [{}, {}]);
    expect(tl!.altitude).toBeLessThanOrEqual(800);
    expect(th!.altitude).toBeLessThanOrEqual(4500);
    // The air is the air: its height is as it was.
    expect(air.top).toBeCloseTo(0.24 * R, 9);
  });

  it('are as thick as the world says, heaped cloud thick and high cloud thin by default, and stay in the air', () => {
    const [low, high] = cloudLayersOf(air, [{}, {}]);
    expect(low!.thickness).toBe(CLOUD_DEFAULTS.thickness);
    expect(low!.thickness).toBeGreaterThanOrEqual(500);
    expect(high!.thickness).toBeLessThan(low!.thickness / 2);
    expect(cloudLayerOf(air, { cover: 0.5, thickness: 300 }).thickness).toBe(300);
    // However thick it is asked to be, its top stays in the air.
    const deep = cloudLayerOf(air, { cover: 0.5, altitude: 0.8 * air.top, thickness: 5000 });
    expect(deep.altitude + deep.thickness).toBeLessThanOrEqual(0.9 * air.top + 1e-9);
  });
});

describe('a cloud’s volume', () => {
  const low = cloudLayerOf(air, { cover: 0.5 });
  const ds = directions(3000);

  it('holds nothing outside its shell, and nothing where the layer’s cover is none', () => {
    const d = ds[7]!;
    expect(cloudVolumeDensity(low, at(low, d, -0.2), 0)).toBe(0);
    expect(cloudVolumeDensity(low, at(low, d, 1.2), 0)).toBe(0);
    const clear = cloudLayerOf(air, { cover: 0 });
    expect(ds.every((x) => cloudVolumeDensity(clear, at(clear, x, 0.3), 0) === 0)).toBe(true);
  });

  it('heaps up from its base: denser low in the shell than at its top, and cloud only over the layer’s cloud', () => {
    // Where the layer's cloud is thick, the volume is thick near its base and thins toward its top.
    const thick = ds.filter((d) => cloudDensity(low, d, 0) > 0.95);
    expect(thick.length).toBeGreaterThan(100);
    const lowSum = thick.reduce((s, d) => s + cloudVolumeDensity(low, at(low, d, 0.25), 0), 0);
    const topSum = thick.reduce((s, d) => s + cloudVolumeDensity(low, at(low, d, 0.97), 0), 0);
    expect(lowSum).toBeGreaterThan(topSum * 2);
    // Where the layer is clear, so is the volume over it.
    const clear = ds.filter((d) => cloudDensity(low, d, 0) === 0);
    expect(clear.every((d) => cloudVolumeDensity(low, at(low, d, 0.25), 0) === 0)).toBe(true);
  });

  it('covers about as much of the sky as the layer does, however much its bases vary', () => {
    // A column covers the sky if it holds cloud at any height: its base may be lifted over any one height.
    const holds = (l: CloudLayer, d: V) => {
      for (let h = 0; h <= 1; h += 0.02) if (cloudVolumeDensity(l, at(l, d, h), 0) > 0.05) return true;
      return false;
    };
    for (const baseVariety of [0, CLOUD_DEFAULTS.baseVariety, 1]) {
      const l = cloudLayerOf(air, { cover: 0.5, baseVariety });
      const share = ds.filter((d) => holds(l, d)).length / ds.length;
      expect(Math.abs(share - 0.5), `variety ${baseVariety}`).toBeLessThan(0.12);
    }
  });

  it('has finer, torn edges: its density is not just the layer’s cover', () => {
    let differs = 0;
    for (const d of ds) {
      const v = cloudVolumeDensity(low, at(low, d, 0.2), 0);
      if (v > 0 && Math.abs(v - cloudDensity(low, d, 0)) > 0.05) differs++;
    }
    expect(differs).toBeGreaterThan(200);
  });
});

describe('a cloud’s base', () => {
  const ds = directions(3000);
  const layer = (baseVariety?: number) => cloudLayerOf(air, { cover: 0.5, ...(baseVariety === undefined ? {} : { baseVariety }) });
  /** How far up its shell a column's cloud begins, as a share of it: the lowest height where the volume holds cloud, or 1 if it holds none. */
  const baseOfColumn = (l: CloudLayer, d: V) => {
    for (let h = 0; h <= 1; h += 0.005) if (cloudVolumeDensity(l, at(l, d, h), 0) > 0.05) return h;
    return 1;
  };
  /** Columns in the thick of a cloud, where the volume holds cloud. */
  const cores = (l: CloudLayer) => ds.filter((d) => cloudDensity(l, d, 0) > 0.97 && baseOfColumn(l, d) < 1).slice(0, 300);
  const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
  const unit = (v: V): V => {
    const n = Math.hypot(...v);
    return [v[0] / n, v[1] / n, v[2] / n];
  };

  it('is the world’s to vary, 0 to 1 a layer, and varies by default', () => {
    expect(CLOUD_DEFAULTS.baseVariety).toBeGreaterThan(0);
    expect(CLOUD_DEFAULTS.baseVariety).toBeLessThanOrEqual(1);
    expect(layer().baseVariety).toBe(CLOUD_DEFAULTS.baseVariety);
    expect(layer(0.2).baseVariety).toBe(0.2);
    expect(layer(5).baseVariety).toBe(1);
    expect(layer(-1).baseVariety).toBe(0);
    expect(cloudLayersOf(air, [{}, { baseVariety: 0.3 }])[1]!.baseVariety).toBe(0.3);
  });

  it('rises and falls from cloud to cloud, not one plane across the sky; with no variety it is the one plane', () => {
    const l = layer();
    const bases = cores(l).map((d) => baseOfColumn(l, d));
    expect(bases.length).toBeGreaterThan(100);
    expect(spread(bases)).toBeGreaterThan(0.12);
    const flat = layer(0);
    expect(spread(cores(flat).map((d) => baseOfColumn(flat, d)))).toBeLessThan(0.04);
    // More variety, more spread.
    const most = layer(1);
    expect(spread(cores(most).map((d) => baseOfColumn(most, d)))).toBeGreaterThan(spread(bases));
  });

  it('is about level within one cloud: a few tens of metres along, the base barely moves, though it differs between clouds', () => {
    const l = layer();
    const cs = cores(l);
    const step = 40 / l.radius;
    const near = cs.reduce((s, d) => s + Math.abs(baseOfColumn(l, d) - baseOfColumn(l, unit([d[0] + step, d[1], d[2] - step]))), 0) / cs.length;
    const apart = cs.reduce((s, d, i) => s + Math.abs(baseOfColumn(l, d) - baseOfColumn(l, cs[(i * 7 + 13) % cs.length]!)), 0) / cs.length;
    expect(near).toBeLessThan(0.02);
    expect(apart).toBeGreaterThan(near * 3);
  });

  it('droops at a cloud’s thick middle and lifts toward its edge, as the reference’s base says', () => {
    const l = layer();
    const middle = ds.filter((d) => cloudDensity(l, d, 0) > 0.97);
    const edge = ds.filter((d) => { const c = cloudDensity(l, d, 0); return c > 0.15 && c < 0.6; });
    const mean = (xs: V[]) => xs.reduce((s, d) => s + cloudBaseOf(l, d, 0), 0) / xs.length;
    expect(edge.length).toBeGreaterThan(50);
    expect(mean(middle)).toBeLessThan(mean(edge));
    // The volume's cloud begins at the reference's base, give or take its soft edge.
    for (const d of cores(l).slice(0, 40)) expect(Math.abs(baseOfColumn(l, d) - cloudBaseOf(l, d, 0))).toBeLessThan(0.06);
  });

  it('shows under a flat layer too: clouds as thick as each other are not all as dark beneath, the lower-based darker', () => {
    const l = layer();
    const cs = ds.filter((d) => cloudDensity(l, d, 0) > 0.97);
    const shades = cs.map((d) => cloudUnderside(l, d, 0));
    expect(spread(shades)).toBeGreaterThan(0.1);
    const byBase = [...cs].sort((a, b) => cloudBaseOf(l, a, 0) - cloudBaseOf(l, b, 0));
    const half = Math.floor(byBase.length / 2);
    const meanShade = (xs: V[]) => xs.reduce((s, d) => s + cloudUnderside(l, d, 0), 0) / xs.length;
    expect(meanShade(byBase.slice(0, half))).toBeLessThan(meanShade(byBase.slice(half)));
    // With no variety, the flat layer's underside is as it was: darker only as the cloud is thicker.
    const flat = layer(0);
    for (const d of ds.slice(0, 200)) {
      const c = cloudDensity(flat, d, 0);
      expect(cloudUnderside(flat, d, 0)).toBeCloseTo(1 - 0.3 * c * c, 9);
    }
  });
});

describe('a cloud’s volume, marched along the eye’s line', () => {
  /** A cloud along the line from `a` to `b` metres, clear air either side: thicker than the longest stride, so no stride steps over it. */
  const slab = (a: number, b: number) => (t: number) => (t >= a && t <= b ? 0.6 : 0);
  /** The high tier's march through the low layer's shell, as the shader takes it from inside the shell. */
  const opts = (jitter: number, steps = 32, thickness = CLOUD_DEFAULTS.thickness) => ({ steps, thickness, jitter, budget: Math.min(steps * 3, CLOUD_MARCH_MAX_STEPS) });
  const fineOf = (steps: number, thickness: number) => Math.min(200, Math.max(15, (thickness * 1.2) / steps));

  it('finds a cloud ahead whatever the length of its strides, never stalling at its edge', () => {
    // Every stride length the march takes, finely, through those that are a whole number of the short steps it gives up after.
    for (const [steps, thickness] of [[32, CLOUD_DEFAULTS.thickness], [56, CLOUD_DEFAULTS.thickness], [32, 150]] as const) {
      const fine = fineOf(steps, thickness);
      const stalled: string[] = [];
      for (let span = 1600; span <= 20000; span += 7) {
        for (let k = 0; k < 8; k++) {
          const jitter = k / 8;
          const a = 600 + ((span * 0.37 + k * 113) % (span * 0.5));
          const { firstHit } = cloudMarch(0, span, opts(jitter, steps, thickness), slab(a, a + 900));
          if (firstHit < 0 || Math.abs(firstHit - a) > fine + 1e-6) stalled.push(`span ${span} jitter ${jitter} cloud at ${a.toFixed(0)}: ${firstHit.toFixed(0)}`);
        }
      }
      expect(stalled.slice(0, 5), `${stalled.length} stalled, ${steps} steps through ${thickness} m`).toEqual([]);
    }
  });

  it('finds it as the shader did not: level, 830 m up inside the low layer, where the strides were five short steps long', () => {
    // The ray of the dotted line, measured: 4235 m of the shell ahead, a cloud's edge a few strides along it.
    for (let k = 0; k < 64; k++) {
      const jitter = k / 64;
      const a = 1500 + k * 9.7;
      const { firstHit, used } = cloudMarch(0, 4235, opts(jitter), slab(a, a + 800));
      expect(firstHit, `jitter ${jitter}`).toBeGreaterThan(0);
      expect(used, `jitter ${jitter}`).toBeLessThan(40);
    }
  });

  it('never strides over a cloud four short steps deep near the eye, the strides growing with distance, so a grazed thin cloud top is found by every pixel', () => {
    // A stride longer than a cloud's top is deep steps over it for some pixels' starts and not others: those that
    // miss it find the shaded cloud behind, and the outline is dotted dark. A stride is four short steps at the eye,
    // longer by a twentieth of the way gone, so the far shell is still crossed within the steps a tier pays for.
    for (const [steps, thickness] of [[32, CLOUD_DEFAULTS.thickness], [56, CLOUD_DEFAULTS.thickness], [32, 150]] as const) {
      const fine = fineOf(steps, thickness);
      const missed: string[] = [];
      for (const span of [6000, 12000, 20000]) {
        for (let k = 0; k < 64; k++) {
          const a = 300 + k * 37.3;
          const deep = 4 * fine + 0.05 * a;
          const { firstHit } = cloudMarch(0, span, opts(k / 64, steps, thickness), slab(a, a + deep));
          if (firstHit < 0) missed.push(`span ${span}, cloud at ${a.toFixed(1)}, ${deep.toFixed(0)} m deep`);
        }
      }
      expect(missed.slice(0, 5), `${missed.length} missed, ${steps} steps through ${thickness} m`).toEqual([]);
    }
  });

  it('is the march both shaders take: short steps go past where the stride found cloud before giving up on it', async () => {
    const { selectCloudShaderSources } = await import('../../src/scene/planet/cloudChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const s = selectCloudShaderSources(kind, true).fragmentSource;
      expect(s, kind).toContain(`i < ${CLOUD_MARCH_MAX_STEPS}`);
      expect(s, kind).toContain('found = t;');
      expect(s, kind).toContain('if (t > found)');
      // A stride four short steps at the eye, longer by a twentieth of the way gone.
      expect(s, kind).toMatch(/fine \* 4\.0 \+ \(t - t0\) \* 0\.05/);
    }
  });
});

describe('a planet’s cloud volumes, tier by tier', () => {
  it('take every step a tier pays for: the shader’s cap holds the whole of the longest march a tier asks for', async () => {
    const { qualityProfile } = await import('../../src/settings/quality');
    for (const tier of ['low', 'medium', 'high', 'ultra'] as const) {
      const sky = qualityProfile(tier).planet.sky;
      if (!sky.cloudVolume) continue;
      expect(sky.cloudSteps * 3, tier).toBeLessThanOrEqual(CLOUD_MARCH_MAX_STEPS);
    }
  });
});
