// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Whether a visitor arrives under cover, which decides whether the default sun casts shadows
 * (profiles/lighting.md: a covered arrival is not shadowed by a default sun).
 *
 *  1  Open ground, with nothing overhead, is not cover.
 *  2  A ceiling over the eye is cover.
 *  3  A post or a tree's crown straight overhead is not: the tipped rays pass beside it.
 *  4  A ceiling drawn unlit is not cover: its light is painted in, and it casts no live shadow.
 *  5  A roof past the reach does not count, nor one that has been disposed.
 *  6  Three of the four tipped rays must meet something: a roof open on one side is cover, open on two is not.
 *  7  Only what is seen is cover: not a hidden collider, nor glass drawn see-through.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial } from '../../src/engine/shaderImports';
import { COVER_REACH_M, underCover } from '../../src/scene/environment/cover';

const EYE = { x: 0, y: 1.75, z: 0 };

function world(): Scene {
  return new Scene(new NullEngine());
}

function slab(scene: Scene, name: string, opts: { y: number; width?: number; depth?: number; height?: number; x?: number; z?: number }) {
  const mesh = CreateBox(name, { width: opts.width ?? 20, height: opts.height ?? 0.3, depth: opts.depth ?? 20 }, scene);
  mesh.position.set(opts.x ?? 0, opts.y, opts.z ?? 0);
  mesh.computeWorldMatrix(true);
  return mesh;
}

describe('a visitor under cover', () => {
  it('1 — open ground with nothing overhead is not cover', () => {
    const scene = world();
    const floor = slab(scene, 'floor', { y: 0 });
    expect(underCover(EYE, [floor])).toBe(false);
    expect(underCover(EYE, [])).toBe(false);
  });

  it('2 — a ceiling over the eye is cover', () => {
    const scene = world();
    const ceiling = slab(scene, 'ceiling', { y: 4.5 });
    expect(underCover(EYE, [slab(scene, 'floor', { y: 0 }), ceiling])).toBe(true);
  });

  it("3 — a post or a tree's crown overhead is not: the tipped rays pass beside it", () => {
    const scene = world();
    const crown = slab(scene, 'crown', { y: 5, width: 1.5, depth: 1.5, height: 1.5 });
    expect(underCover(EYE, [crown])).toBe(false);
    // Off to one side, only one tipped ray meets an awning.
    const awning = slab(scene, 'awning', { y: 3, width: 6, depth: 6, x: 3.5 });
    expect(underCover(EYE, [awning])).toBe(false);
  });

  it('4 — a ceiling drawn unlit is not cover', () => {
    const scene = world();
    const ceiling = slab(scene, 'painted-ceiling', { y: 4.5 });
    const material = new StandardMaterial('painted', scene);
    material.disableLighting = true;
    ceiling.material = material;
    expect(underCover(EYE, [ceiling])).toBe(false);
  });

  it('5 — a roof past the reach, or one disposed, does not count', () => {
    const scene = world();
    const high = slab(scene, 'high', { y: EYE.y + COVER_REACH_M + 10, width: 2000, depth: 2000 });
    expect(underCover(EYE, [high])).toBe(false);
    const gone = slab(scene, 'gone', { y: 4.5 });
    gone.dispose();
    expect(underCover(EYE, [gone])).toBe(false);
  });

  it('6 — three of the four tipped rays must meet something', () => {
    const scene = world();
    // Overhead and on three sides; open toward -z only.
    const openOneSide = slab(scene, 'open-one-side', { y: 4.5, width: 20, depth: 9, z: 3.5 });
    expect(underCover(EYE, [openOneSide])).toBe(true);
    // Overhead, toward +x and +z; open toward -x and -z.
    const openTwoSides = slab(scene, 'open-two-sides', { y: 4.5, width: 10, depth: 10, x: 4, z: 4 });
    expect(underCover(EYE, [openTwoSides])).toBe(false);
  });

  it('7 — only what is seen is cover: not a hidden collider, nor see-through glass', () => {
    const scene = world();
    const collider = slab(scene, 'collider', { y: 4.5 });
    collider.isVisible = false;
    expect(underCover(EYE, [collider])).toBe(false);
    const glass = slab(scene, 'glass', { y: 4.5 });
    const pane = new StandardMaterial('pane', scene);
    pane.alpha = 0.3;
    glass.material = pane;
    expect(underCover(EYE, [glass])).toBe(false);
    const roof = slab(scene, 'roof', { y: 4.5 });
    roof.material = new StandardMaterial('tiles', scene);
    expect(underCover(EYE, [roof])).toBe(true);
  });
});
