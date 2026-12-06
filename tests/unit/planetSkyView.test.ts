// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The sky as a small picture around the eye, which the sky's shader looks up
 * instead of summing the air's light for every pixel: the picture made on the
 * processor, read as a graphics card reads it, against the reference's sums
 * for each direction (atmosphere.ts), from the ground to above the air, by
 * day, at sunset and in the night.
 */
import { describe, expect, it } from 'vitest';
import { atmosphereOf, skyColour, skyLight, sunGlow, type Vec3 } from '../../src/scene/planet/atmosphere';
import { SKY_VIEW_BEARINGS, SKY_VIEW_HEIGHT, SKY_VIEW_WIDTH, bakeSkyView, skyViewColour, skyViewDirection, skyViewFrame, skyViewUnit } from '../../src/scene/planet/skyView';

const R = 25_000;
const atm = atmosphereOf(R);
const DEG = Math.PI / 180;
const norm = (v: Vec3): Vec3 => {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const dot = (u: Vec3, v: Vec3) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
const sunAt = (elevationDeg: number): Vec3 => [Math.cos(elevationDeg * DEG), Math.sin(elevationDeg * DEG), 0];
/** A look at an elevation and a bearing, in degrees, from an eye on the +y axis. */
const look = (el: number, az: number): Vec3 => norm([Math.cos(el * DEG) * Math.cos(az * DEG), Math.sin(el * DEG), Math.cos(el * DEG) * Math.sin(az * DEG)]);

/** The sky as the shader that sums each pixel draws it: the reference's light, the sun in its glow through the air, tone-mapped. */
function summed(eye: Vec3, d: Vec3, sun: Vec3, steps: number, lightSteps: number): Vec3 {
  const l = skyLight(atm, eye, d, sun, steps, lightSteps);
  const g = sunGlow(dot(d, sun));
  return l.scatter.map((c, k) => 1 - Math.exp(-(c + g * l.through[k]!))) as Vec3;
}

describe('the sky’s picture', () => {
  it('keeps the light the reference sums, its sums untone-mapped', () => {
    const eye: Vec3 = [0, R + 2, 0];
    const sun = sunAt(30);
    for (const d of [look(90, 0), look(10, 0), look(10, 180), look(-30, 90)]) {
      const l = skyLight(atm, eye, d, sun);
      const c = skyColour(atm, eye, d, sun);
      for (let k = 0; k < 3; k++) expect(c[k]).toBeCloseTo(1 - Math.exp(-l.scatter[k]!), 12);
    }
    // Out past the air nothing is scattered and everything let through.
    const out = skyLight(atm, [0, R + atm.top * 3, 0], [0, 1, 0], sun);
    expect(out.scatter).toEqual([0, 0, 0]);
    expect(out.through).toEqual([1, 1, 1]);
  });

  it('lays the sky out by the angle from straight up and the bearing from the sun’s, finest about the horizon and toward the sun', () => {
    const eye: Vec3 = [0, R + 300, 0];
    const f = skyViewFrame(atm, eye, sunAt(20));
    expect(skyViewUnit(f, [0, 1, 0])[1]).toBeCloseTo(0, 9);
    expect(skyViewUnit(f, [0, -1, 0])[1]).toBeCloseTo(1, 9);
    // The horizon, where a line grazes the ground, is the middle.
    const dip = Math.acos(R / (R + 300));
    expect(skyViewUnit(f, [Math.cos(dip), -Math.sin(dip), 0])[1]).toBeCloseTo(0.5, 6);
    // Toward the sun's bearing is the first column, away from it the last, either side the same.
    expect(skyViewUnit(f, look(5, 0))[0]).toBeCloseTo(0, 9);
    expect(skyViewUnit(f, look(5, 180))[0]).toBeCloseTo(1, 9);
    expect(skyViewUnit(f, look(5, 70))[0]).toBeCloseTo(skyViewUnit(f, look(5, -70))[0], 9);
    // A degree about the horizon spans more of the picture than a degree overhead.
    const span = (a: number, b: number) => Math.abs(skyViewUnit(f, look(a, 90))[1] - skyViewUnit(f, look(b, 90))[1]);
    expect(span(-dip / DEG + 1, -dip / DEG + 2)).toBeGreaterThan(3 * span(80, 81));
    // And a place in the picture is the direction it came from.
    for (const d of [look(40, 30), look(-2, 150), look(-60, 100), look(3, 90)]) {
      const [u, v] = skyViewUnit(f, d);
      const back = skyViewDirection(f, u, v);
      expect(dot(back, f.up)).toBeCloseTo(dot(d, f.up), 6);
      expect(dot(back, f.forward)).toBeCloseTo(dot(d, f.forward), 6);
      expect(Math.abs(dot(back, f.side))).toBeCloseTo(Math.abs(dot(d, f.side)), 6);
    }
  });

  it('is small: a few thousandths of a screen’s pixels to sum each frame', () => {
    expect(SKY_VIEW_WIDTH).toBe(SKY_VIEW_BEARINGS + 2);
    expect(SKY_VIEW_WIDTH * SKY_VIEW_HEIGHT).toBeLessThan(0.02 * 1280 * 720);
  });

  it('looked up, draws the sky the reference sums, from the ground to above the air, by day, at dusk and by night', () => {
    const errors: number[] = [];
    let worst = 0;
    for (const [steps, lightSteps] of [
      [16, 4],
      [24, 6],
    ] as const) {
      for (const alt of [2, 300, 3000, 20_000]) {
        const eye: Vec3 = [0, R + alt, 0];
        const horizonDeg = -Math.acos(R / (R + alt)) / DEG;
        for (const sunEl of [80, 40, 10, 2, -2, -8, -30]) {
          const sun = sunAt(sunEl);
          const picture = bakeSkyView(atm, eye, sun, steps, lightSteps);
          for (let el = -60; el <= 90; el += 1.37) {
            // Within a texel of the horizon the ground's edge is drawn by the ground.
            if (Math.abs(el - horizonDeg) < 2) continue;
            for (let az = 0; az < 360; az += 7.3) {
              const d = look(el, az);
              const want = summed(eye, d, sun, steps, lightSteps);
              const got = skyViewColour(picture, d, sun);
              for (let k = 0; k < 3; k++) {
                const e = Math.abs(got[k]! - want[k]!) * 255;
                errors.push(e);
                worst = Math.max(worst, e);
              }
            }
          }
        }
      }
    }
    errors.sort((a, b) => a - b);
    const mean = errors.reduce((a, b) => a + b, 0) / errors.length;
    const p99 = errors[Math.floor(errors.length * 0.99)]!;
    // In steps of a 255th of full brightness: on average far below one, nearly everywhere under one, and nowhere much more than
    // the steps the reference's own few samples make where the planet's shadow falls across the sky at dusk.
    expect(mean).toBeLessThan(0.1);
    expect(p99).toBeLessThan(1);
    expect(worst).toBeLessThan(16);
  });
});

describe('the sky’s shader', () => {
  it('looks the sky up in its picture, which sums the reference’s light, in both languages', async () => {
    const { selectAtmosphereShaderSources, SKY_VIEW_UNIFORMS, ATMOSPHERE_UNIFORMS } = await import('../../src/scene/planet/atmosphereChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const s = selectAtmosphereShaderSources(kind);
      expect(s.lookupFragmentSource, kind).toContain('skyView');
      expect(s.lookupFragmentSource, kind).toContain('skyViewUnit');
      expect(s.lookupFragmentSource, kind).not.toContain('airLight(');
      // The picture's size, as the processor's picture has it.
      for (const n of [SKY_VIEW_BEARINGS - 1, SKY_VIEW_HEIGHT - 1, SKY_VIEW_WIDTH]) expect(s.lookupFragmentSource, `${kind} ${n}`).toContain(`${n}.0`);
      expect(s.pictureSource, kind).toContain('skyViewDirection');
      expect(s.pictureSource, kind).toContain(`${SKY_VIEW_BEARINGS}.0`);
      // The reference's constants: the haze's forward scattering and the sun's brightness.
      for (const c of ['0.76', '20.0']) expect(s.pictureSource, `${kind} ${c}`).toContain(c);
      for (const u of SKY_VIEW_UNIFORMS) expect(s.pictureSource, `${kind} ${u}`).toContain(u);
      for (const u of ATMOSPHERE_UNIFORMS.filter((n) => n !== 'world' && n !== 'worldViewProjection')) expect(s.lookupFragmentSource + s.fragmentSource, `${kind} ${u}`).toContain(u);
    }
  });

  it('looks for stars only where the sky is dark enough to show them, so a daylit sky does not pay for them', async () => {
    const { selectAtmosphereShaderSources } = await import('../../src/scene/planet/atmosphereChunk');
    for (const kind of ['webgpu', 'webgl2']) {
      const s = selectAtmosphereShaderSources(kind);
      for (const src of [s.lookupFragmentSource, s.fragmentSource]) {
        const calls = src.split('\n').filter((l) => l.includes('starLight(') && !/^\s*(vec3|fn) starLight/.test(l));
        expect(calls.length, kind).toBe(1);
        expect(calls[0], kind).toMatch(/if \(dark > 0\.0 && (uniforms\.)?starDensity > 0\.0\)/);
      }
    }
  });
});

describe('the sky the atmosphere draws', () => {
  const make = async (halfFloat: boolean) => {
    const { NullEngine } = await import('@babylonjs/core/Engines/nullEngine');
    const { Scene } = await import('@babylonjs/core/scene');
    const { createAtmosphere } = await import('../../src/scene/planet/atmosphereChunk');
    const engine = new NullEngine();
    engine.getCaps().textureHalfFloatRender = halfFloat;
    const scene = new Scene(engine);
    const sky = createAtmosphere(scene, atm, { steps: 16, lightSteps: 4 });
    return { engine, scene, sky };
  };

  it('is drawn after the ground, so a pixel the ground hides is never shaded for it, and hides nothing itself', async () => {
    const { engine, scene, sky } = await make(true);
    const mesh = scene.getMeshByName('atmosphere')!;
    const m = mesh.material!;
    // Babylon draws its opaque queue first, then the alpha-tested one, then the blended one.
    expect(m.needAlphaBlendingForMesh(mesh)).toBe(false);
    expect(m.needAlphaTestingForMesh(mesh)).toBe(true);
    expect(m.disableDepthWrite).toBe(true);
    sky.dispose();
    scene.dispose();
    engine.dispose();
  });

  it('draws its picture each frame where the engine can draw it in floating point, and sums each pixel where it cannot', async () => {
    const withPicture = await make(true);
    const p = withPicture.scene.proceduralTextures.find((t) => t.name === 'skyView');
    expect(p).toBeDefined();
    expect(p!.getSize()).toEqual({ width: SKY_VIEW_WIDTH, height: SKY_VIEW_HEIGHT });
    expect(p!.refreshRate).toBe(1);
    withPicture.sky.dispose();
    expect(withPicture.scene.proceduralTextures.find((t) => t.name === 'skyView')).toBeUndefined();
    withPicture.scene.dispose();
    withPicture.engine.dispose();
    const without = await make(false);
    expect(without.scene.proceduralTextures.find((t) => t.name === 'skyView')).toBeUndefined();
    without.sky.dispose();
    without.scene.dispose();
    without.engine.dispose();
  });
});
