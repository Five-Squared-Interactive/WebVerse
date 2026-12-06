// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet's clouds: a layer in its air, set by the world: how much of the
 * sky they cover, how high, how big, how the wind carries them and their
 * colour, with the shell's defaults for what it leaves unsaid. The same sums,
 * worked out here on the processor, are what the clouds' shader draws.
 */
import { describe, expect, it } from 'vitest';
import { atmosphereOf } from '../../src/scene/planet/atmosphere';
import { CLOUD_DEFAULTS, CLOUD_LAYER_COUNT, cloudDensity, cloudLayerOf, cloudLayersOf, cloudLight, cloudShadow, type CloudLayer } from '../../src/scene/planet/clouds';
import { geoPoint } from '../../src/scene/planet/planetFrame';

type V = [number, number, number];
const R = 25000;
const air = atmosphereOf(R);

/** Directions spread over the whole sphere, the same every run. */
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
const covered = (layer: CloudLayer, t = 0) => {
  const ds = directions(4000);
  return ds.filter((d) => cloudDensity(layer, d, t) > 0.5).length / ds.length;
};
const unit = (v: V): V => {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};
/** How much the clouds change, on average, for a step of `metres` along the layer. */
const roughness = (layer: CloudLayer, metres: number) => {
  const step = metres / layer.radius;
  const ds = directions(800);
  return ds.reduce((s, d) => s + Math.abs(cloudDensity(layer, d, 0) - cloudDensity(layer, unit([d[0] + step, d[1], d[2] - step]), 0)), 0) / ds.length;
};

describe('a planet’s clouds', () => {
  it('float where the world says, kept inside its air; by default low in it', () => {
    const auto = cloudLayerOf(air, { cover: 0.5 });
    expect(auto.altitude).toBeGreaterThan(500);
    expect(auto.altitude).toBeLessThan(air.top);
    expect(cloudLayerOf(air, { cover: 0.5, altitude: 900 }).altitude).toBe(900);
    expect(cloudLayerOf(air, { cover: 0.5, altitude: 900 }).radius).toBe(R + 900);
    // Asked for over the air's top, they stay in the air.
    expect(cloudLayerOf(air, { cover: 0.5, altitude: air.top * 3 }).altitude).toBeLessThan(air.top);
  });

  it('cover as much of the sky as the world asks: none, some, most, all', () => {
    expect(covered(cloudLayerOf(air, { cover: 0 }))).toBe(0);
    for (const cover of [0.2, 0.5, 0.8]) {
      // Within five hundredths: the noise falls differently with the layer's height, which moves where it is sampled.
      expect(Math.abs(covered(cloudLayerOf(air, { cover })) - cover), `cover ${cover}`).toBeLessThan(0.05);
    }
    expect(covered(cloudLayerOf(air, { cover: 1 }))).toBe(1);
  });

  it('come in clouds of the size the world asks, not speckle', () => {
    const small = cloudLayerOf(air, { cover: 0.5, size: 800 });
    const large = cloudLayerOf(air, { cover: 0.5, size: 6000 });
    // A step of a few metres barely changes them.
    expect(roughness(cloudLayerOf(air, { cover: 0.5 }), 5)).toBeLessThan(0.01);
    // Over the same hundred metres, small clouds change more than large ones.
    expect(roughness(small, 100)).toBeGreaterThan(roughness(large, 100) * 2);
    expect(cloudLayerOf(air, { cover: 0.5 }).size).toBe(CLOUD_DEFAULTS.size);
  });

  it('drift on the wind the world sets: eastward, westward or not at all, a little a second and a lot an hour', () => {
    const at = (lon: number): V => unit(geoPoint(1, 10, lon, 0));
    const east = cloudLayerOf(air, { cover: 0.5, wind: 20 });
    // The pattern turns as a whole: after an hour, the clouds over a place were over the place
    // west of it by the turn that carries them 72 km along the equator.
    const t = 3600, deg = ((20 * t) / east.radius) * (180 / Math.PI);
    for (const lon of [0, 33, 101, -60]) {
      expect(cloudDensity(east, at(lon), t)).toBeCloseTo(cloudDensity(east, at(lon - deg), 0), 6);
    }
    const west = cloudLayerOf(air, { cover: 0.5, wind: -20 });
    expect(cloudDensity(west, at(0), t)).toBeCloseTo(cloudDensity(west, at(deg), 0), 6);
    const still = cloudLayerOf(air, { cover: 0.5, wind: 0 });
    expect(directions(200).every((d) => cloudDensity(still, d, t) === cloudDensity(still, d, 0))).toBe(true);
    // The default wind moves them a little in a second and a lot in an hour.
    const auto = cloudLayerOf(air, { cover: 0.5 });
    const ds = directions(500);
    const change = (s: number) => ds.reduce((sum, d) => sum + Math.abs(cloudDensity(auto, d, s) - cloudDensity(auto, d, 0)), 0) / ds.length;
    expect(change(1)).toBeGreaterThan(0);
    expect(change(1)).toBeLessThan(0.02);
    expect(change(3600)).toBeGreaterThan(0.1);
  });

  it('wear the world’s colour by day, warm under a low sun, and are dark at night', () => {
    const [dr, dg, db] = cloudLight(0.8);
    expect(Math.min(dr, dg, db)).toBeGreaterThan(0.85);
    const [lr, , lb] = cloudLight(0.05);
    expect(lr).toBeGreaterThan(lb + 0.15);
    expect(Math.max(...cloudLight(-0.5))).toBeLessThan(0.35);
    // A world's own colour: a green planet's clouds are green by day.
    const [gr, gg, gb] = cloudLight(0.8, [0.4, 0.9, 0.5]);
    expect(gg).toBeCloseTo(0.9, 6);
    expect(gr).toBeCloseTo(0.4, 6);
    expect(gb).toBeCloseTo(0.5, 6);
    expect(cloudLayerOf(air, { cover: 0.5, color: [0.4, 0.9, 0.5] }).color).toEqual([0.4, 0.9, 0.5]);
  });
});

describe('a planet’s layers of clouds', () => {
  it('are two by default, as Earth’s are: heaped cloud low down, thin high cloud over it, both in the air', () => {
    const [low, high] = cloudLayersOf(air, [{}, {}]);
    expect(CLOUD_LAYER_COUNT).toBe(2);
    expect(high!.altitude).toBeGreaterThan(low!.altitude * 2);
    expect(high!.altitude).toBeLessThan(air.top);
    expect(high!.cover).toBeLessThan(low!.cover);
    expect(high!.opacity).toBeLessThan(low!.opacity);
    expect(high!.size).toBeGreaterThan(low!.size);
    expect(low).toEqual(cloudLayerOf(air, { cover: CLOUD_DEFAULTS.cover }));
  });

  it('take the world’s value for each layer at its place, the shell’s for the rest', () => {
    const [a, b] = cloudLayersOf(air, [{ cover: 0.6 }, { altitude: 4000, wind: -15 }]);
    expect(a).toMatchObject({ cover: 0.6, wind: CLOUD_DEFAULTS.wind });
    expect(b).toMatchObject({ altitude: 4000, wind: -15 });
    expect(b!.cover).toBe(cloudLayersOf(air, [{}, {}])[1]!.cover);
    // As many layers as the world lists: one, or four, each kept in the air.
    expect(cloudLayersOf(air, [{ cover: 0.3 }])).toHaveLength(1);
    const four = cloudLayersOf(air, [{}, {}, { altitude: 9e9 }, {}]);
    expect(four).toHaveLength(4);
    expect(four.every((l) => l.altitude < air.top)).toBe(true);
  });

  it('shade the ground from the sun by as much as the world says, along the sun’s light, not straight up', () => {
    const solid = cloudLayersOf(air, [{ cover: 1, shadow: 0.6 }]);
    const clear = cloudLayersOf(air, [{ cover: 0 }]);
    const ground: V = [0, R, 0];
    const overhead: V = [0, 1, 0];
    expect(cloudShadow(clear, ground, overhead, 0)).toBe(1);
    expect(cloudShadow(solid, ground, overhead, 0)).toBeCloseTo(0.4, 9);
    expect(cloudShadow(cloudLayersOf(air, [{ cover: 1, shadow: 0 }]), ground, overhead, 0)).toBe(1);
    // Over the clouds, nothing shades.
    expect(cloudShadow(solid, [0, R + solid[0]!.altitude + 100, 0], overhead, 0)).toBe(1);
    // Two layers: each keeps its share of what the other lets through.
    const both = cloudLayersOf(air, [{ cover: 1, shadow: 0.5 }, { cover: 1, shadow: 0.5 }]);
    expect(cloudShadow(both, ground, overhead, 0)).toBeCloseTo(0.25, 9);
    // Broken cloud: a low sun finds a gap where the cloud straight overhead is thick, or the other way about.
    const broken = cloudLayersOf(air, [{ cover: 0.5, shadow: 1 }]);
    let differs = 0;
    for (const d of directions(400)) {
      const p: V = [d[0] * R, d[1] * R, d[2] * R];
      const up = unit(p);
      const across = unit([up[1], -up[0] + 0.3, up[2]]);
      const slant = unit([up[0] + across[0] * 3, up[1] + across[1] * 3, up[2] + across[2] * 3]);
      if (Math.abs(cloudShadow(broken, p, up, 0) - cloudShadow(broken, p, slant, 0)) > 0.5) differs++;
    }
    expect(differs).toBeGreaterThan(40);
  });
});
