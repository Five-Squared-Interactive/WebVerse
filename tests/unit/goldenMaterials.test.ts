// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// PBR channel-fidelity PROPERTY layer. Loads the checked-in
// golden-materials.glb through the REAL code-split gltfChunk under NullEngine
// (the exact pattern in gltfChunk.test.ts) and asserts each imported
// PBRMaterial's channels map correctly from its glTF source (base color,
// metal/rough, normal, emissive, alpha OPAQUE/MASK/BLEND, double-sided). This is
// the deterministic guard — headless WebGL cannot pixel-check material
// correctness; the LIVE render (golden-materials.spec.ts)
// is the reviewer-eyeballed capture. The material-name lookup is own-property
// guarded against prototype pollution.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';

// Structural view of the PBRMaterial channels we assert. Declared locally rather
// than importing `@babylonjs/core/Materials/PBR/pbrMaterial` — the shader-import
// manifest lint bans material specifiers outside the registered chunk modules,
// test files included; the real materials come through the real chunk.
interface PbrLike {
  name: string;
  albedoColor: { r: number; g: number; b: number };
  metallic: number | null;
  roughness: number | null;
  bumpTexture: unknown;
  emissiveColor: { r: number; g: number; b: number };
  emissiveTexture: unknown;
  transparencyMode: number | null;
  backFaceCulling: boolean;
}

// Dynamic import ONLY — gltfChunk is a code-split manifest module (lint rule 3).
const importGltfChunk = () => import('../../src/engine/gltfChunk');
const projectRoot = process.cwd();

// Babylon Material alpha-mode constants (Materials/material): OPAQUE=0,
// ALPHATEST=1, ALPHABLEND=2. glTF alphaMode OPAQUE→(null|0), MASK→1, BLEND→2.
const MATERIAL_OPAQUE = 0;
const MATERIAL_ALPHATEST = 1;
const MATERIAL_ALPHABLEND = 2;

interface Expected {
  albedo?: [number, number, number];
  metallic?: number;
  roughness?: number;
  bump?: boolean;
  emissive?: [number, number, number];
  emissiveTexture?: boolean;
  transparency?: 'opaque' | 'mask' | 'blend';
  doubleSided?: boolean;
}

// Keyed by glb material NAME (authored in tooling/make-golden-glb.mjs).
const EXPECTED: Record<string, Expected> = {
  'base-color': { albedo: [0.8, 0.1, 0.1], metallic: 0, roughness: 1, transparency: 'opaque' },
  'metal-rough-metallic': { metallic: 1, roughness: 0.15 },
  'metal-rough-dielectric': { metallic: 0, roughness: 0.9 },
  'normal-mapped': { bump: true },
  emissive: { emissive: [0.1, 0.9, 0.2], emissiveTexture: true },
  'alpha-opaque': { transparency: 'opaque' },
  'alpha-mask': { transparency: 'mask' },
  'alpha-blend': { transparency: 'blend' },
  'double-sided': { doubleSided: true },
};

function expectedFor(name: string): Expected | undefined {
  // Own-property guard: a wire material named `__proto__`/`constructor` must not
  // resolve to an Object.prototype member (the prototype-pollution class).
  return Object.prototype.hasOwnProperty.call(EXPECTED, name) ? EXPECTED[name] : undefined;
}

describe('golden-materials.glb — PBR channel fidelity (Story 3.4 AC1)', () => {
  it('maps every AC1 material case onto a PBRMaterial with the correct channels', async () => {
    const { loadGlbContainer } = await importGltfChunk();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const bytes = readFileSync(join(projectRoot, 'tests', 'fixtures', 'assets', 'golden-materials.glb'));
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const container = await loadGlbContainer(ab, scene, 'golden-materials.glb');

    const byName = new Map<string, PbrLike>();
    for (const mat of container.materials) {
      if (mat.getClassName() === 'PBRMaterial') byName.set(mat.name, mat as unknown as PbrLike);
    }

    // Every authored case is present as a PBRMaterial.
    for (const name of Object.keys(EXPECTED)) {
      expect(byName.has(name), `material '${name}' materialized as a PBRMaterial`).toBe(true);
    }

    for (const [name, mat] of byName) {
      const exp = expectedFor(name);
      if (exp === undefined) continue;

      if (exp.albedo) {
        expect(mat.albedoColor.r, `${name} albedo.r`).toBeCloseTo(exp.albedo[0], 2);
        expect(mat.albedoColor.g, `${name} albedo.g`).toBeCloseTo(exp.albedo[1], 2);
        expect(mat.albedoColor.b, `${name} albedo.b`).toBeCloseTo(exp.albedo[2], 2);
      }
      if (exp.metallic !== undefined) {
        expect(mat.metallic, `${name} metallic`).toBeCloseTo(exp.metallic, 3);
      }
      if (exp.roughness !== undefined) {
        expect(mat.roughness, `${name} roughness`).toBeCloseTo(exp.roughness, 3);
      }
      if (exp.bump) {
        expect(mat.bumpTexture, `${name} normal→bumpTexture present`).not.toBeNull();
        expect(mat.bumpTexture).toBeDefined();
      }
      if (exp.emissive) {
        expect(mat.emissiveColor.r, `${name} emissive.r`).toBeCloseTo(exp.emissive[0], 2);
        expect(mat.emissiveColor.g, `${name} emissive.g`).toBeCloseTo(exp.emissive[1], 2);
        expect(mat.emissiveColor.b, `${name} emissive.b`).toBeCloseTo(exp.emissive[2], 2);
      }
      if (exp.emissiveTexture) {
        expect(mat.emissiveTexture, `${name} emissiveTexture present`).not.toBeNull();
        expect(mat.emissiveTexture).toBeDefined();
      }
      if (exp.transparency === 'opaque') {
        // glTF OPAQUE → Babylon leaves transparencyMode null or MATERIAL_OPAQUE.
        expect(
          mat.transparencyMode === null || mat.transparencyMode === MATERIAL_OPAQUE,
          `${name} transparencyMode OPAQUE`,
        ).toBe(true);
      }
      if (exp.transparency === 'mask') {
        expect(mat.transparencyMode, `${name} transparencyMode ALPHATEST`).toBe(MATERIAL_ALPHATEST);
      }
      if (exp.transparency === 'blend') {
        expect(mat.transparencyMode, `${name} transparencyMode ALPHABLEND`).toBe(MATERIAL_ALPHABLEND);
      }
      if (exp.doubleSided) {
        // glTF doubleSided:true → Babylon backFaceCulling=false (both faces render).
        expect(mat.backFaceCulling, `${name} double-sided → backFaceCulling false`).toBe(false);
      }
    }

    engine.dispose();
  });

  it('the material-name lookup guards against prototype pollution', () => {
    // A wire material named `__proto__`/`constructor` must not resolve to a
    // truthy Object.prototype member and be treated as a known case.
    expect(expectedFor('__proto__')).toBeUndefined();
    expect(expectedFor('constructor')).toBeUndefined();
    expect(expectedFor('hasOwnProperty')).toBeUndefined();
    // A real key still resolves.
    expect(expectedFor('base-color')).toBeDefined();
  });
});
