// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The cube-sphere surface scheme (specs/veml/profiles/planet-cube-sphere.md):
 * reading the description's `surface`, the mapping between a face's grid and
 * the sphere in both directions, an area's blocks, its chunk addresses, and
 * the map that draws an area's blocks near the viewer.
 */
import { describe, expect, it } from 'vitest';
import {
  areaMap,
  areaToPlanet,
  chunkUrl,
  gridDirection,
  gridOfDirection,
  planetToArea,
  readCubeSphere,
  slotOfGrid,
  type Face,
} from '../../src/scene/planet/cubeSphere';
import { geoDirection, type Vec3 } from '../../src/scene/planet/planetFrame';

const SCHEME = 'https://www.fivesqd.com/schemas/veml/4.0/profiles/planet/schemes/cube-sphere/1';
const DESC = 'https://x.example/planet/planet.json';
const surface = (over: Record<string, unknown> = {}) => ({
  scheme: SCHEME,
  tilesPerFaceEdge: 32,
  tileBlocks: 1227,
  areasPerFaceEdge: 2,
  altitudeZeroY: -0.5,
  areas: [{ slot: 'pz,0,1', chunks: 'area/pz-0-1/chunk/{x}_{y}_{z}.glb' }],
  ...over,
});
const FACE_BLOCKS = 32 * 1227;

describe('reading the surface', () => {
  it('reads the grid, the areas and their chunk templates', () => {
    const r = readCubeSphere(surface(), DESC);
    expect(r.warnings).toEqual([]);
    expect(r.surface?.faceBlocks).toBe(FACE_BLOCKS);
    expect(r.surface?.areaBlocks).toBe(16 * 1227);
    expect(r.surface?.altitudeZeroY).toBe(-0.5);
    const slot = slotOfGrid(r.surface!, 'pz', 9816.5, 29448.5)!;
    expect(slot.key).toBe('pz,0,1');
    expect(chunkUrl(r.surface!, slot, -16, 128, 32)).toBe('https://x.example/planet/area/pz-0-1/chunk/-16_128_32.glb');
    expect(chunkUrl(r.surface!, slotOfGrid(r.surface!, 'px', 10, 10)!, 0, 0, 0)).toBeUndefined();
  });

  it('ignores an invalid surface with a warning', () => {
    for (const bad of [{ tilesPerFaceEdge: 30 }, { areasPerFaceEdge: 3 }, { tileBlocks: 0 }, { tileBlocks: 1.5 }, { tilesPerFaceEdge: 2 ** 15, tileBlocks: 1024 }, { altitudeZeroY: 'low' }]) {
      const r = readCubeSphere(surface(bad), DESC);
      expect(r.surface, JSON.stringify(bad)).toBeUndefined();
      expect(r.warnings).toEqual(['veml:planet:cube-sphere-invalid']);
    }
    const slotBad = readCubeSphere(surface({ areas: [{ slot: 'pz,2,0', chunks: 'a/{x}_{y}_{z}.glb' }] }), DESC);
    expect(slotBad.surface).toBeUndefined();
    expect(slotBad.warnings).toEqual(['veml:planet:cube-sphere-invalid']);
  });

  it('ignores a bad template with a warning, and keeps the first entry for a slot named twice', () => {
    const r = readCubeSphere(
      surface({
        areas: [
          { slot: 'pz,0,1', chunks: 'first/{x}_{y}_{z}.glb' },
          { slot: 'pz,0,1', chunks: 'second/{x}_{y}_{z}.glb' },
          { slot: 'px,0,0', chunks: 'no-y/{x}_{z}.glb' },
          { slot: 'px,1,0', chunks: 'https://elsewhere.example/{x}_{y}_{z}.glb' },
        ],
      }),
      DESC,
    );
    expect(r.warnings).toEqual(['veml:planet:cube-sphere-invalid', 'veml:planet:cube-sphere-invalid']);
    expect(chunkUrl(r.surface!, slotOfGrid(r.surface!, 'pz', 10, 29000)!, 0, 0, 0)).toBe('https://x.example/planet/first/0_0_0.glb');
    expect(chunkUrl(r.surface!, slotOfGrid(r.surface!, 'px', 10, 10)!, 0, 0, 0)).toBeUndefined();
    expect(chunkUrl(r.surface!, slotOfGrid(r.surface!, 'px', 30000, 10)!, 0, 0, 0)).toBeUndefined();
  });
});

describe('the mapping', () => {
  // Reference values from an independent implementation of the scheme, in the planet frame.
  const reference: [Face, number, number, Vec3][] = [
    ['px', 1000.25, 30000.5, [0.7028013712756545, 0.31240173282899714, -0.6391207944187856]],
    ['nx', 5, 39000, [-0.5812702399320984, 0.5696589093152287, 0.5810452953144573]],
    ['py', 1000.25, 30000.5, [-0.6391207944187856, 0.7028013712756545, 0.31240173282899714]],
    ['ny', 5, 39000, [-0.5810452953144573, -0.5812702399320984, -0.5696589093152287]],
    ['pz', 1000.25, 30000.5, [-0.6391207944187856, 0.31240173282899714, -0.7028013712756545]],
    ['pz', 19632, 19632, [0, 0, -1]],
    ['nz', 5, 39000, [0.5810452953144573, 0.5696589093152287, 0.5812702399320984]],
  ];

  it('sends a grid position to the direction the scheme names', () => {
    for (const [face, gx, gz, d] of reference) {
      const got = gridDirection(FACE_BLOCKS, face, gx, gz);
      for (let i = 0; i < 3; i++) expect(Math.abs(got[i]! - d[i]!), `${face} ${gx} ${gz} [${i}]`).toBeLessThan(1e-12);
    }
  });

  it('finds a direction’s grid position to within 1e-4 of a block, on every face, near its edges and corners', () => {
    const faces: Face[] = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];
    for (const face of faces) {
      for (const [gx, gz] of [[0.3, 0.3], [19632, 19632], [39263.7, 12.5], [1000.25, 30000.5], [20000, 39263.9]] as const) {
        const g = gridOfDirection(FACE_BLOCKS, gridDirection(FACE_BLOCKS, face, gx, gz));
        expect(g.face).toBe(face);
        expect(Math.abs(g.gx - gx)).toBeLessThan(1e-4);
        expect(Math.abs(g.gz - gz)).toBeLessThan(1e-4);
      }
    }
  });

  it('puts the test planet’s spawn at the middle of the area in slot pz,0,1', () => {
    const cs = readCubeSphere(surface(), DESC).surface!;
    const d = geoDirection(19.786755, -111.083067);
    const g = gridOfDirection(FACE_BLOCKS, d);
    expect(g.face).toBe('pz');
    expect(g.gx).toBeCloseTo(9816.4998, 3);
    expect(g.gz).toBeCloseTo(29448.49998, 3);
    const slot = slotOfGrid(cs, g.face, g.gx, g.gz)!;
    expect(slot.key).toBe('pz,0,1');
    const a = planetToArea(cs, 25000, slot, [d[0] * 25130, d[1] * 25130, d[2] * 25130])!;
    expect(Math.abs(a[0])).toBeLessThan(1e-3);
    expect(a[1]).toBeCloseTo(130 - 0.5, 6);
    expect(Math.abs(a[2])).toBeLessThan(1e-3);
  });

  it('places an area’s block where the scheme says, and reads it back', () => {
    const cs = readCubeSphere(surface(), DESC).surface!;
    const slot = slotOfGrid(cs, 'pz', 9816.5, 29448.5)!;
    // Block (0, y, 0) is centred on grid (9816 + ½, 29448 + ½) at altitude y + ½.
    const p = areaToPlanet(cs, 25000, slot, [0, 10, 0]);
    const d = gridDirection(FACE_BLOCKS, 'pz', 9816.5, 29448.5);
    for (let i = 0; i < 3; i++) expect(p[i]).toBeCloseTo(d[i]! * (25000 + 10.5), 6);
    const back = planetToArea(cs, 25000, slot, areaToPlanet(cs, 25000, slot, [-37.25, 140, 52.5]))!;
    for (let i = 0; i < 3; i++) expect(back[i]).toBeCloseTo([-37.25, 140, 52.5][i]!, 4);
    // A point on another face is not in this area at all.
    expect(planetToArea(cs, 25000, slot, [25000, 0, 0])).toBeUndefined();
  });
});

describe('drawing an area near the viewer', () => {
  const cs = readCubeSphere(surface(), DESC).surface!;
  const slot = slotOfGrid(cs, 'pz', 9816.5, 29448.5)!;
  const R = 25000;
  // A scene whose origin is the viewer's spot on the ground, turned arbitrarily.
  const origin = areaToPlanet(cs, R, slot, [3, 129.5, -4]);
  const toScene = (p: Vec3): Vec3 => [p[1] - origin[1], p[2] - origin[2], p[0] - origin[0]];
  const apply = (m: number[], a: Vec3): Vec3 => [0, 1, 2].map((c) => a[0] * m[c]! + a[1] * m[4 + c]! + a[2] * m[8 + c]! + m[12 + c]!) as Vec3;

  it('puts the viewer’s own block exactly where the planet has it', () => {
    const m = areaMap(cs, R, slot, [3, 129.5, -4], toScene);
    const at = apply(m, [3, 129.5, -4]);
    for (const c of at) expect(Math.abs(c)).toBeLessThan(1e-9);
  });

  it('keeps blocks within a few metres of the planet’s own places, a hundred blocks out', () => {
    const m = areaMap(cs, R, slot, [3, 129.5, -4], toScene);
    for (const a of [[103, 129.5, -4], [3, 129.5, 96], [-80, 150, -70]] as Vec3[]) {
      const drawn = apply(m, a);
      const exact = toScene(areaToPlanet(cs, R, slot, a));
      expect(Math.hypot(drawn[0] - exact[0], drawn[1] - exact[1], drawn[2] - exact[2]), JSON.stringify(a)).toBeLessThan(0.6);
    }
  });

  it('keeps the area’s handedness, with its +y along the local up', () => {
    const m = areaMap(cs, R, slot, [3, 129.5, -4], toScene);
    const det =
      m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) - m[1]! * (m[4]! * m[10]! - m[6]! * m[8]!) + m[2]! * (m[4]! * m[9]! - m[5]! * m[8]!);
    expect(det).toBeGreaterThan(0);
    // One block up is one metre along the planet's up there.
    const up = [m[4]!, m[5]!, m[6]!];
    expect(Math.hypot(up[0]!, up[1]!, up[2]!)).toBeCloseTo(1, 6);
    const o = toScene([0, 0, 0]);
    const here = toScene(origin);
    const radial = [here[0] - o[0], here[1] - o[1], here[2] - o[2]];
    const n = Math.hypot(radial[0]!, radial[1]!, radial[2]!);
    expect((up[0]! * radial[0]! + up[1]! * radial[1]! + up[2]! * radial[2]!) / n).toBeCloseTo(1, 6);
  });
});
