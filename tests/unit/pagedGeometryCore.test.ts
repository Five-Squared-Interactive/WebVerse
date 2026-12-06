// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The part of paged geometry that needs no engine: what is fetched, held, let go and laid out for drawing, from
// files the ingest wrote. Section numbers are those of specs/asset-pipeline/paged-geometry-v0.md.

import { beforeAll, describe, expect, it } from 'vitest';
import { buildHierarchy, ready, uniformCut, writePaged, type Hierarchy, type PagedFiles } from '@fivesqd/ingest/paged/build';
import { decodeIndex } from '@fivesqd/ingest/paged';
import { createPagedCore, type PagedCore } from '../../src/scene/pagedGeometry/core';

type Eye = [number, number, number];

/** A closed ring with a little relief and a texture coordinate. */
function ring(around: number, across: number) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= around; i++)
    for (let j = 0; j <= across; j++) {
      const a = ((i % around) / around) * Math.PI * 2;
      const b = ((j % across) / across) * Math.PI * 2;
      const r = 1 + 0.02 * Math.sin(a * 9) * Math.cos(b * 7);
      positions.push((3 + r * Math.cos(b)) * Math.cos(a), r * Math.sin(b), (3 + r * Math.cos(b)) * Math.sin(a));
      uvs.push(i / around, j / across);
    }
  const at = (i: number, j: number) => i * (across + 1) + j;
  for (let i = 0; i < around; i++)
    for (let j = 0; j < across; j++) indices.push(at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1));
  return { positions: new Float32Array(positions), uvs: new Float32Array(uvs), indices: new Uint32Array(indices) };
}

const SCALE = 1080 / (2 * Math.tan(Math.PI / 6));
const NEAR: Eye = [4.6, 0.3, 0];
const FAR: Eye = [60, 10, 0];
const SIZES = { first: 8 << 10, least: 16 << 10, most: 64 << 10 };

describe('paged geometry, without an engine', () => {
  let h: Hierarchy;
  let files: PagedFiles;
  let embeddedError: number;

  beforeAll(async () => {
    await ready();
    h = buildHierarchy(ring(160, 64));
    files = await writePaged(h, SIZES);
    toGrid();
    embeddedError = uniformCut(h, 2500).error;
  });

  const freshIndex = () => decodeIndex(files.index.slice().buffer);
  /** The hierarchy's positions as pages give them: each on the index's grid (§5.2). */
  let onGrid: Float32Array;
  const toGrid = () => {
    const { origin, step } = freshIndex().grid;
    onGrid = Float32Array.from(h.positions, (p, i) => origin[i % 3]! + Math.round((p - origin[i % 3]!) / step) * step);
  };
  /** A group's error on screen (§7.1), worked out here. */
  const errorFrom = (eye: Eye, g: number) => {
    const o = g * 5;
    const d = Math.hypot(h.groups[o]! - eye[0], h.groups[o + 1]! - eye[1], h.groups[o + 2]! - eye[2]) - h.groups[o + 3]!;
    return (h.groups[o + 4]! * SCALE) / Math.max(d, 1e-6);
  };
  /** The triangles the whole hierarchy draws from an eye, each as its three positions, sorted. */
  const expected = (eye: Eye, threshold: number) => {
    const out: string[] = [];
    for (let c = 0; c < h.clusterCount; c++) {
      const own = h.made[c]! < 0 ? 0 : errorFrom(eye, h.made[c]!);
      const next = h.replaced[c]! < 0 ? Infinity : errorFrom(eye, h.replaced[c]!);
      if (!(own <= threshold && next > threshold)) continue;
      for (let i = h.start[c]!; i < h.start[c + 1]!; i += 3) out.push([0, 1, 2].map((k) => [...onGrid.subarray(h.indices[i + k]! * 3, h.indices[i + k]! * 3 + 3)].join(',')).join(' '));
    }
    return out.sort();
  };
  /** The triangles a core's arrays draw, the same way, leaving out the ones of no area that fill a slot. */
  const drawn = (core: PagedCore) => {
    const { position, indices } = core.arrays;
    const out: string[] = [];
    for (let i = 0; i < core.drawCount; i += 3) {
      const [a, b, c] = [indices[i]!, indices[i + 1]!, indices[i + 2]!];
      if (a === b && b === c) continue;
      out.push([a, b, c].map((v) => [...position.subarray(v * 3, v * 3 + 3)].join(',')).join(' '));
    }
    return out.sort();
  };
  /** A server for the pages: each answer waits until `release` lets it go, in the order asked or another. */
  const server = (options: { fail?: Set<number>; garble?: Set<number> } = {}) => {
    const waiting: { page: number; go: () => void }[] = [];
    const asked: number[] = [];
    return {
      asked,
      waiting,
      fetchPage: (page: number) =>
        new Promise<Uint8Array>((resolve, reject) => {
          asked.push(page);
          waiting.push({
            page,
            go: () => {
              if (options.fail?.has(page)) reject(new Error('gone'));
              else if (options.garble?.has(page)) resolve(files.pages[page]!.bytes.slice(0, 12));
              else resolve(files.pages[page]!.bytes.slice());
            },
          });
        }),
      /** Lets every waiting answer go, last asked first, and waits for them to land. */
      async release() {
        const now = waiting.splice(0).reverse();
        for (const w of now) w.go();
        await new Promise((r) => setTimeout(r, 0));
      },
    };
  };
  /** Steps and releases until nothing is waiting, and nothing is wanted that there is room for. */
  const settle = async (core: PagedCore, s: ReturnType<typeof server>, eye: Eye, threshold = 1) => {
    for (let rounds = 0; rounds < 200; rounds++) {
      const step = core.step(eye, SCALE, threshold);
      if (!s.waiting.length && (!step.wanted || step.full)) return step;
      await s.release();
    }
    throw new Error('never settled');
  };

  it('draws nothing until page 0 has come, then the surface from the coarsest clusters, then the same triangles as the whole hierarchy', async () => {
    const s = server();
    const core = createPagedCore({ index: freshIndex(), embeddedError, fetchPage: s.fetchPage, limit: 64 << 20 });
    expect(core.step(NEAR, SCALE, 1).ready).toBe(false);
    expect(core.drawCount).toBe(0);
    expect(s.asked).toEqual([0]);
    await s.release();
    const first = core.step(NEAR, SCALE, 1);
    expect(core.drawCount).toBeGreaterThan(0);
    // Not yet as fine as the model in the glb: the caller keeps that on screen (§7.4).
    expect(first.ready).toBe(false);
    expect(first.wanted).toBeGreaterThan(0);
    const settled = await settle(core, s, NEAR);
    expect(settled.ready).toBe(true);
    expect(drawn(core)).toEqual(expected(NEAR, 1));
    // No page was asked for twice.
    expect(new Set(s.asked).size).toBe(s.asked.length);
  });

  it('says which slots changed, and none when nothing did', async () => {
    const s = server();
    const core = createPagedCore({ index: freshIndex(), embeddedError, fetchPage: s.fetchPage, limit: 64 << 20 });
    await settle(core, s, NEAR);
    const still = core.step(NEAR, SCALE, 1);
    expect(still.changed.length).toBe(0);
    expect(still.whole).toBe(false);
    // Out a little way and back, with every page already held: some slots are rewritten, and not all of them.
    await settle(core, s, [8, 2, 1]);
    const back = core.step(NEAR, SCALE, 1);
    expect(back.whole).toBe(false);
    expect(back.changed.length).toBeGreaterThan(0);
    expect(back.changed.length).toBeLessThan(core.drawCount / core.cornerRoom);
    expect(drawn(core)).toEqual(expected(NEAR, 1));
  });

  it('holds no more than its limit, the buffers it draws from counted with the pages, and still draws the surface once', async () => {
    const s = server();
    // Room for the coarse pages every view needs and some of the fine ones, not all: the model whole takes about
    // 1.3 MB of pages and 1.8 MB of buffers.
    const limit = 2 << 20;
    const core = createPagedCore({ index: freshIndex(), embeddedError, fetchPage: s.fetchPage, limit });
    for (const eye of [NEAR, [-4.6, 0.3, 0] as Eye, [0, 0.3, 4.6] as Eye, NEAR]) {
      const step = await settle(core, s, eye);
      expect(core.stats.heldBytes + core.stats.bufferBytes).toBeLessThanOrEqual(limit);
      expect(core.drawCount).toBeGreaterThan(0);
      expect(step.full).toBe(true);
    }
    expect(core.stats.letGoBytes).toBeGreaterThan(0);
    // With room for everything the same core goes on to the whole hierarchy's cut.
    const roomy = createPagedCore({ index: freshIndex(), embeddedError, fetchPage: s.fetchPage, limit: 64 << 20 });
    await settle(roomy, s, NEAR);
    expect(drawn(core).length).toBeLessThan(drawn(roomy).length);
  });

  it('lets go what the view has no use for when the camera leaves, and fetches it again on coming back', async () => {
    const s = server();
    const core = createPagedCore({ index: freshIndex(), embeddedError, fetchPage: s.fetchPage, limit: 16 << 20 });
    await settle(core, s, NEAR);
    const near = core.stats.heldBytes;
    await settle(core, s, FAR);
    expect(drawn(core)).toEqual(expected(FAR, 1));
    core.trim();
    expect(core.stats.heldBytes).toBeLessThan(near / 2);
    expect(drawn(core)).toEqual(expected(FAR, 1));
    const before = s.asked.length;
    await settle(core, s, NEAR);
    expect(s.asked.length).toBeGreaterThan(before);
    expect(drawn(core)).toEqual(expected(NEAR, 1));
  });

  it('goes without a page that does not come or does not parse, never asks for it again, and draws what it has', async () => {
    const probe = server();
    const all = createPagedCore({ index: freshIndex(), embeddedError, fetchPage: probe.fetchPage, limit: 64 << 20 });
    await settle(all, probe, NEAR);
    const [lost, garbled] = probe.asked.filter((p) => p !== 0).slice(2, 4) as [number, number];
    const s = server({ fail: new Set([lost]), garble: new Set([garbled]) });
    const core = createPagedCore({ index: freshIndex(), embeddedError, fetchPage: s.fetchPage, limit: 64 << 20 });
    for (let rounds = 0; rounds < 200; rounds++) {
      core.step(NEAR, SCALE, 1);
      if (!s.waiting.length) break;
      await s.release();
    }
    expect(s.asked.filter((p) => p === lost).length).toBe(1);
    expect(s.asked.filter((p) => p === garbled).length).toBe(1);
    expect(core.drawCount).toBeGreaterThan(0);
    // Coarser than with everything, and every triangle drawn is one the hierarchy has.
    expect(drawn(core).length).toBeLessThan(drawn(all).length);
    expect(core.stats.lostPages).toBe(2);
  });

  it('asks for no more than a few pages at once', async () => {
    const s = server();
    const core = createPagedCore({ index: freshIndex(), embeddedError, fetchPage: s.fetchPage, limit: 64 << 20, requests: 3 });
    core.step(NEAR, SCALE, 1);
    await s.release();
    for (let rounds = 0; rounds < 50; rounds++) {
      core.step(NEAR, SCALE, 1);
      expect(s.waiting.length).toBeLessThanOrEqual(3);
      if (!s.waiting.length) break;
      await s.release();
    }
  });
});

describe('a primitive with tangents, a second texture coordinate and colours', () => {
  it('gives the mesh an array for each, filled for every vertex drawn', async () => {
    await ready();
    const source = ring(120, 48);
    const V = source.positions.length / 3;
    const tangents = new Float32Array(V * 4);
    const uv2 = new Float32Array(V * 2);
    const colors = new Float32Array(V * 4);
    for (let v = 0; v < V; v++) {
      // The colour says where the vertex is, so that a vertex drawn can be found again from its colour alone.
      tangents.set([0, 1, 0, v % 2 ? 1 : -1], v * 4);
      uv2.set([source.uvs[v * 2]! * 5, source.uvs[v * 2 + 1]! * 5], v * 2);
      colors.set([source.uvs[v * 2]!, source.uvs[v * 2 + 1]!, 0.25, 1], v * 4);
    }
    const h = buildHierarchy({ ...source, tangents, uv2, colors });
    const files = await writePaged(h, SIZES);
    const index = decodeIndex(files.index.slice().buffer);
    const core = createPagedCore({ index, embeddedError: uniformCut(h, 2000).error, fetchPage: async (page) => files.pages[page]!.bytes, limit: 64 << 20 });
    let step = core.step(NEAR, SCALE, 1);
    for (let rounds = 0; rounds < 200 && (!step.ready || step.wanted); rounds++) {
      await new Promise((r) => setTimeout(r, 0));
      step = core.step(NEAR, SCALE, 1);
    }
    expect(step.ready).toBe(true);
    const { uv, uv2: uv2Out, tangent, color, indices } = core.arrays;
    expect(uv2Out).not.toBeNull();
    expect(tangent).not.toBeNull();
    expect(color).not.toBeNull();
    let checked = 0;
    for (let i = 0; i < core.drawCount; i += 3) {
      if (indices[i] === indices[i + 1] && indices[i + 1] === indices[i + 2]) continue;
      const v = indices[i]!;
      // The second coordinate is five times the first; the colour is the first, to a 255th; the tangent points up.
      for (let k = 0; k < 2; k++) {
        expect(Math.abs(uv2Out![v * 2 + k]! - uv![v * 2 + k]! * 5)).toBeLessThan(1e-4);
        expect(Math.abs(color![v * 4 + k]! - uv![v * 2 + k]!)).toBeLessThan(1 / 255);
      }
      expect(color![v * 4 + 2]).toBeCloseTo(0.25, 2);
      expect(color![v * 4 + 3]).toBe(1);
      expect(tangent![v * 4 + 1]).toBeGreaterThan(0.999);
      expect(Math.abs(tangent![v * 4 + 3]!)).toBe(1);
      checked++;
    }
    expect(checked).toBeGreaterThan(1000);
  });
});
