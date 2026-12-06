// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Pointing at a block: the outlined block, and the face a placed block
 * attaches to, against a reference that tests the ray against every block's
 * box in turn. A block spans its node position ± 0.5, as Luanti's does.
 */
import { describe, expect, it } from 'vitest';
import { pickBlock, type Picked } from '../../src/scene/planet/editPick';

type V = [number, number, number];

/** The reference: of every solid block's box the ray passes through for a length, the nearest within reach; its face is the last of the box's slabs the ray enters, y before x before z where they tie. */
function reference(solid: (x: number, y: number, z: number) => boolean, eye: V, dir: V, reach: number): Picked | null {
  const len = Math.hypot(...dir);
  const d = dir.map((v) => v / len) as V;
  let best: { t: number; p: Picked } | null = null;
  const lo = eye.map((e) => Math.floor(e - reach - 1)), hi = eye.map((e) => Math.ceil(e + reach + 1));
  for (let x = lo[0]!; x <= hi[0]!; x++)
    for (let y = lo[1]!; y <= hi[1]!; y++)
      for (let z = lo[2]!; z <= hi[2]!; z++) {
        if (!solid(x, y, z)) continue;
        const c = [x, y, z];
        let enter = -Infinity, exit = Infinity, axis = -1;
        const order = [1, 0, 2];
        const enters: number[] = [];
        let ok = true;
        for (let k = 0; k < 3; k++) {
          if (d[k] === 0) {
            if (eye[k]! < c[k]! - 0.5 || eye[k]! > c[k]! + 0.5) ok = false;
            enters[k] = -Infinity;
            continue;
          }
          const a = (c[k]! - 0.5 - eye[k]!) / d[k]!, b = (c[k]! + 0.5 - eye[k]!) / d[k]!;
          enters[k] = Math.min(a, b);
          exit = Math.min(exit, Math.max(a, b));
        }
        if (!ok) continue;
        for (const k of order) if (enters[k]! > enter + 1e-12) {
          enter = enters[k]!;
          axis = k;
        }
        if (exit - enter <= 1e-9 || exit < 0 || enter > reach || enter < 0) continue;
        if (best && best.t <= enter) continue;
        const face: V = [0, 0, 0];
        face[axis] = d[axis]! > 0 ? -1 : 1;
        best = { t: enter, p: { block: [x, y, z], face, place: [x + face[0], y + face[1], z + face[2]] } };
      }
  return best?.p ?? null;
}

/** A small random world: about a third of the blocks solid, decided by a hash of their position. */
const hashSolid = (seed: number) => (x: number, y: number, z: number) => {
  let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791) ^ seed;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) % 3 === 0;
};

describe('pointing at a block', () => {
  it('outlines the block the ray first passes through, and the face it entered by, within reach', () => {
    const solid = (x: number, y: number, z: number) => y <= 0;
    // Looking down at the ground from 1.6 m above block (0, 1, 0).
    expect(pickBlock({ solid }, [0, 2.1, 0], [0, -1, 0.0001], 5)).toEqual({ block: [0, 0, 0], face: [0, 1, 0], place: [0, 1, 0] });
    // Looking ahead along the ground, 3 blocks away: past reach 2 there is nothing.
    const wall = (x: number, y: number, z: number) => x === 3;
    expect(pickBlock({ solid: wall }, [0, 0, 0], [1, 0, 0], 5)).toEqual({ block: [3, 0, 0], face: [-1, 0, 0], place: [2, 0, 0] });
    expect(pickBlock({ solid: wall }, [0, 0, 0], [1, 0, 0], 2)).toBeNull();
    // Into the sky: nothing.
    expect(pickBlock({ solid }, [0, 2.1, 0], [0, 1, 0], 5)).toBeNull();
  });

  it('agrees with the reference along a thousand rays through a random world', () => {
    let s = 12345;
    const rnd = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 2 ** 32);
    for (let seed = 0; seed < 10; seed++) {
      const solid = hashSolid(seed);
      for (let i = 0; i < 100; i++) {
        const eye: V = [rnd() * 8 - 4, rnd() * 8 - 4, rnd() * 8 - 4];
        // Start in air, as a visitor's eye is.
        if (solid(Math.round(eye[0]), Math.round(eye[1]), Math.round(eye[2]))) continue;
        const dir: V = [rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1];
        expect(pickBlock({ solid }, eye, dir, 6)).toEqual(reference(solid, eye, dir, 6));
      }
    }
  });

  it('agrees with the reference along rays through blocks’ edges and corners', () => {
    const solid = hashSolid(7);
    // Eyes inside a block, never on a face, with rays that pass exactly through edges and corners on their way.
    const eyes: V[] = [[0, 0, 0], [0.25, 0.25, 0], [-1, 2, 1], [1, 0.25, -1.25]];
    const dirs: V[] = [[1, 1, 0], [1, 1, 1], [0, 1, 1], [-1, 1, 0], [2, 1, 0], [1, -1, -1], [0.5, -1, 0.5]];
    for (const eye of eyes) {
      if (solid(Math.round(eye[0]), Math.round(eye[1]), Math.round(eye[2]))) continue;
      for (const dir of dirs) expect(pickBlock({ solid }, eye, dir, 6)).toEqual(reference(solid, eye, dir, 6));
    }
  });

  it('stops at a block it knows nothing of yet, outlining nothing past it', () => {
    const known = (x: number) => x < 2;
    expect(pickBlock({ solid: (x) => x === 4, known: (x) => known(x) }, [0, 0, 0], [1, 0, 0], 6)).toBeNull();
  });
});
