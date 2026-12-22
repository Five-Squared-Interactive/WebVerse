// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests for the 11 primitive builders + VEML color parsing.
// NullEngine: real meshes, so bounds and geometry are asserted.
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import type { VemlPrimitiveType } from '../../src/veml/documentModel';
import { VEML_PRIMITIVE_TYPES } from '../../src/veml/documentModel';
import { setDefaultLook } from '../../src/scene/environment/defaultLook';
import {
  createPrimitiveMaterial,
  createPrimitiveMesh,
  parseVemlColor,
} from '../../src/scene/primitives';

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

describe('createPrimitiveMesh (Story 2.3 AC1)', () => {
  it('builds all 11 primitive types with finite, roughly-unit bounds', () => {
    const w = makeScene();
    for (const type of VEML_PRIMITIVE_TYPES) {
      const mesh = createPrimitiveMesh(type as VemlPrimitiveType, `x:${type}`, w.scene);
      mesh.computeWorldMatrix(true);
      const box = mesh.getBoundingInfo().boundingBox;
      const size = box.maximum.subtract(box.minimum);
      // Every axis must be finite and non-degenerate on at least 2 axes
      // (a flat planemesh is legitimately ~0 on y).
      expect(Number.isFinite(size.x)).toBe(true);
      expect(Number.isFinite(size.y)).toBe(true);
      expect(Number.isFinite(size.z)).toBe(true);
      const nonZero = [size.x, size.y, size.z].filter((s) => s > 0.01).length;
      expect(nonZero).toBeGreaterThanOrEqual(2);
      // ~unit bounds: no axis larger than ~1.2 m for a unit primitive.
      expect(Math.max(size.x, size.y, size.z)).toBeLessThanOrEqual(1.2);
    }
    w.dispose();
  });

  it('hand-rolled shapes have geometry (positions + indices present)', () => {
    const w = makeScene();
    for (const type of ['tetrahedronmesh', 'rectangularpyramidmesh', 'prismmesh', 'archmesh', 'cylindermesh', 'conemesh', 'capsulemesh', 'torusmesh'] as VemlPrimitiveType[]) {
      const mesh = createPrimitiveMesh(type, `g:${type}`, w.scene);
      expect(mesh.getTotalVertices()).toBeGreaterThan(0);
      expect(mesh.getTotalIndices()).toBeGreaterThan(0);
    }
    w.dispose();
  });

  it('planemesh is an XZ-lying quad (thin on Y) — floor-capable', () => {
    const w = makeScene();
    const plane = createPrimitiveMesh('planemesh', 'floor', w.scene);
    plane.computeWorldMatrix(true);
    const box = plane.getBoundingInfo().boundingBox;
    const size = box.maximum.subtract(box.minimum);
    expect(size.y).toBeLessThan(0.01);
    expect(size.x).toBeGreaterThan(0.5);
    expect(size.z).toBeGreaterThan(0.5);
    w.dispose();
  });
});

describe('parseVemlColor (Story 2.3 AC1)', () => {
  it('parses #rrggbb', () => {
    const { color, alpha } = parseVemlColor('#ff8000');
    expect(color.r).toBeCloseTo(1, 3);
    expect(color.g).toBeCloseTo(0.502, 2);
    expect(color.b).toBeCloseTo(0, 3);
    expect(alpha).toBe(1);
  });

  it('parses #rrggbbaa with alpha', () => {
    const { color, alpha } = parseVemlColor('#3a5f3a80');
    expect(color.r).toBeCloseTo(0.227, 2);
    expect(alpha).toBeCloseTo(0.502, 2);
  });

  it('parses #rgb shorthand', () => {
    const { color } = parseVemlColor('#f00');
    expect(color.r).toBeCloseTo(1, 3);
    expect(color.g).toBeCloseTo(0, 3);
    expect(color.b).toBeCloseTo(0, 3);
  });

  it('parses named colors case-insensitively', () => {
    const { color } = parseVemlColor('Blue');
    expect(color.b).toBeCloseTo(1, 3);
  });

  it('falls back to gray with a warning on unknown/absent color', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const bad = parseVemlColor('not-a-color');
    expect(bad.color.r).toBeCloseTo(0.5, 3);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    const absent = parseVemlColor(undefined);
    expect(absent.color.r).toBeCloseTo(0.5, 3); // no warning for absent
  });
});

describe('createPrimitiveMaterial (Story 2.3 AC1)', () => {
  it('applies color to diffuse and sets alpha only when < 1', () => {
    const w = makeScene();
    const opaque = createPrimitiveMaterial('m1', '#ff0000', w.scene);
    expect(opaque.diffuseColor.r).toBeCloseTo(1, 3);
    expect(opaque.alpha).toBe(1);
    const translucent = createPrimitiveMaterial('m2', '#ff000080', w.scene);
    expect(translucent.alpha).toBeCloseTo(0.502, 2);
    w.dispose();
  });

  it('under the default look gives a dim, broad highlight, so a shape reads by its light and shade and not a hot white spot', () => {
    const w = makeScene();
    setDefaultLook(w.scene, true);
    const m = createPrimitiveMaterial('m3', '#e8e4dc', w.scene);
    const { r, g, b } = m.specularColor;
    expect(Math.max(r, g, b)).toBeLessThanOrEqual(0.2);
    expect(Math.min(r, g, b)).toBeGreaterThan(0);
    expect(m.specularPower).toBeLessThanOrEqual(48);
    // The default look stands down (a light arrived): the highlight is the material's own again.
    setDefaultLook(w.scene, false);
    expect([m.specularColor.r, m.specularColor.g, m.specularColor.b]).toEqual([1, 1, 1]);
    expect(m.specularPower).toBe(64);
    w.dispose();
  });

  it('in a world with a look of its own keeps the full white highlight every primitive had', () => {
    const w = makeScene();
    const m = createPrimitiveMaterial('m4', '#e8e4dc', w.scene);
    expect([m.specularColor.r, m.specularColor.g, m.specularColor.b]).toEqual([1, 1, 1]);
    expect(m.specularPower).toBe(64);
    w.dispose();
  });
});
