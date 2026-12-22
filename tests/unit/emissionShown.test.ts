// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// A surface that gives off more light than the screen's white can show. A lamp made warm and strong came out
// flat white: each of its channels was over the top, and each was cut off there. The maker's own tool does not
// do that; it shows such a lamp bright and pale and still warm. The numbers here were measured from it.
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { shownEmission } from '../../src/engine/emissionShown';
import { applyToneCurve } from '../../src/scene/environment/toneCurve';

const srgb = (v: number): number => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055));
const LAMP = { r: 1, g: 0.78, b: 0.5 };

describe('what is shown for a surface that gives off light', () => {
  it('at a strength the screen can show, exactly what was made', () => {
    expect(shownEmission(LAMP, 1)).toEqual({ color: LAMP, intensity: 1 });
    expect(shownEmission({ r: 0.2, g: 0.9, b: 0.4 }, 0.5)).toEqual({ color: { r: 0.2, g: 0.9, b: 0.4 }, intensity: 0.5 });
    // Strong, but of a dim colour: the two together are still under the top.
    expect(shownEmission({ r: 0.2, g: 0.1, b: 0.05 }, 4)).toEqual({ color: { r: 0.2, g: 0.1, b: 0.05 }, intensity: 4 });
    expect(shownEmission({ r: 0, g: 0, b: 0 }, 50)).toEqual({ color: { r: 0, g: 0, b: 0 }, intensity: 50 });
  });

  it('over the top, it is as bright as the screen goes, still its own colour, and paler the stronger it is', () => {
    const at = (k: number) => shownEmission(LAMP, k);
    let before = at(1.01);
    for (const k of [1.5, 2.5, 5, 10, 100]) {
      const now = at(k);
      expect(now.intensity).toBe(1);
      // Nothing over the top, and its brightest channel at it.
      expect(Math.max(now.color.r, now.color.g, now.color.b)).toBeCloseTo(1, 6);
      // Warm still: red over green over blue, as made.
      expect(now.color.r).toBeGreaterThan(now.color.g);
      expect(now.color.g).toBeGreaterThan(now.color.b);
      // Paler than at the strength before.
      expect(now.color.b).toBeGreaterThan(before.color.b);
      before = now;
    }
    // Never quite white, however strong: a lamp keeps a little of its colour.
    expect(at(1000).color.b).toBeLessThan(0.9);
    // Just over the top is nearly just under it: nothing jumps at the line.
    expect(at(1.001).color.g).toBeCloseTo(0.78, 2);
    expect(at(1.001).color.b).toBeCloseTo(0.5, 2);
  });

  it('pales as Blender’s AgX view does above the top, measured in Blender 4.5 for this lamp', () => {
    // What AgX showed for (1, 0.78, 0.5) at each strength, as the green and blue it kept beside its red, in
    // sRGB (223, 216, 205 at 2.5, and so on), less what it had already paled at strength 1 (197, 186, 172),
    // since below the top this page shows a colour as made.
    const measured: Array<[number, number, number]> = [
      [1.5, 0.952, 0.895],
      [2.5, 0.969, 0.919],
      [5, 0.975, 0.941],
      [10, 0.98, 0.956],
    ];
    const atOne = [186 / 197, 172 / 197];
    for (const [k, g, b] of measured) {
      const shown = shownEmission(LAMP, k).color;
      // How much of the way to white each channel has gone, here and in Blender, from where each began.
      const lin = (s: number): number => Math.pow(s, 2.2);
      const wentG = (shown.g - 0.78) / (1 - 0.78);
      const wentB = (shown.b - 0.5) / (1 - 0.5);
      const blenderG = (lin(g) - lin(atOne[0]!)) / (1 - lin(atOne[0]!));
      const blenderB = (lin(b) - lin(atOne[1]!)) / (1 - lin(atOne[1]!));
      expect(Math.abs(wentG - blenderG), `green at ${k}`).toBeLessThan(0.1);
      expect(Math.abs(wentB - blenderB), `blue at ${k}`).toBeLessThan(0.1);
    }
    // The loft's lamp, as this page then paints it: pale and warm, not white.
    const loft = shownEmission(LAMP, 2.5).color;
    expect([srgb(loft.r), srgb(loft.g), srgb(loft.b)]).toEqual([255, expect.any(Number), expect.any(Number)]);
    expect(srgb(loft.g)).toBeGreaterThan(228);
    expect(srgb(loft.g)).toBeLessThan(250);
    expect(srgb(loft.b)).toBeGreaterThan(200);
    expect(srgb(loft.b)).toBeLessThan(232);
  });

  it('numbers that are not numbers change nothing', () => {
    expect(shownEmission(LAMP, Number.NaN)).toEqual({ color: LAMP, intensity: Number.NaN });
    expect(shownEmission({ r: Number.NaN, g: 1, b: 1 }, 3).intensity).toBe(3);
  });
});

/** A one-triangle model whose material gives off light of a colour, at a strength the glTF extension carries. */
function glbWith(emissive: [number, number, number], strength: number | null): ArrayBuffer {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const bin = Buffer.from(positions.buffer);
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'lamp' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    materials: [{ name: 'glow', emissiveFactor: emissive, ...(strength !== null ? { extensions: { KHR_materials_emissive_strength: { emissiveStrength: strength } } } : {}) }],
    ...(strength !== null ? { extensionsUsed: ['KHR_materials_emissive_strength'] } : {}),
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.length }],
    buffers: [{ byteLength: bin.length }],
  };
  let text = Buffer.from(JSON.stringify(json), 'utf8');
  if (text.length % 4) text = Buffer.concat([text, Buffer.alloc(4 - (text.length % 4), 0x20)]);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + 8 + text.length + 8 + bin.length, 8);
  const chunk = (type: number, data: Buffer): Buffer => {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(data.length, 0);
    h.writeUInt32LE(type, 4);
    return Buffer.concat([h, data]);
  };
  const all = Buffer.concat([head, chunk(0x4e4f534a, text), chunk(0x004e4942, bin)]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength);
}

describe('a model read into the scene', () => {
  const glow = async (emissive: [number, number, number], strength: number | null) => {
    const scene = new Scene(new NullEngine());
    // The model reader is fetched when a model is, never with the page: here too.
    const { loadGlbContainer } = await import('../../src/engine/gltfChunk');
    const container = await loadGlbContainer(glbWith(emissive, strength), scene, 'lamp.glb');
    const m = container.materials.find((x) => x.name === 'glow') as unknown as { emissiveColor: { r: number; g: number; b: number }; emissiveIntensity: number };
    return { r: m.emissiveColor.r * m.emissiveIntensity, g: m.emissiveColor.g * m.emissiveIntensity, b: m.emissiveColor.b * m.emissiveIntensity };
  };

  it('the loft’s lamp, warm at strength 2.5, is shown pale and warm, with no channel over the top', async () => {
    const lamp = await glow([1, 0.78, 0.5], 2.5);
    expect(lamp.r).toBeCloseTo(1, 5);
    expect(lamp.g).toBeGreaterThan(0.8);
    expect(lamp.g).toBeLessThan(0.95);
    expect(lamp.b).toBeGreaterThan(0.6);
    expect(lamp.b).toBeLessThan(0.8);
  });

  it('in a world drawn through a tone curve, the lamp is left as made: strength 2.5, warm, for the curve to pale', async () => {
    const scene = new Scene(new NullEngine());
    applyToneCurve(scene, 'neutral');
    const { loadGlbContainer } = await import('../../src/engine/gltfChunk');
    const container = await loadGlbContainer(glbWith([1, 0.78, 0.5], 2.5), scene, 'lamp.glb');
    const m = container.materials.find((x) => x.name === 'glow') as unknown as { emissiveColor: { r: number; g: number; b: number }; emissiveIntensity: number };
    expect(m.emissiveIntensity).toBeCloseTo(2.5, 5);
    expect([m.emissiveColor.r, m.emissiveColor.g, m.emissiveColor.b].map((c) => Number(c.toFixed(5)))).toEqual([1, 0.78, 0.5]);
  });

  it('a glow within what the screen shows is left exactly as made', async () => {
    const plain = await glow([0, 1, 0.5], null);
    expect(plain).toEqual({ r: 0, g: 1, b: 0.5 });
    const dimStrong = await glow([0.2, 0.1, 0.05], 3);
    expect(dimStrong.r).toBeCloseTo(0.6, 5);
    expect(dimStrong.b).toBeCloseTo(0.15, 5);
  });
});
