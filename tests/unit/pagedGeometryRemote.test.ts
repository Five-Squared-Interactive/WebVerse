// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Paged geometry chosen on another thread: what crosses between the page and the worker, and what the page is
// left to draw from. The worker's code runs here over a channel that clones and hands over as a real one does.

import { beforeAll, describe, expect, it } from 'vitest';
import { buildHierarchy, ready, uniformCut, writePaged, type Hierarchy, type PagedFiles } from '@fivesqd/ingest/paged/build';
import { decodeIndex } from '@fivesqd/ingest/paged';
import type { PagedArrays } from '../../src/scene/pagedGeometry/core';
import { createPagedDriver, type PagedDriver, type PagedUpdate, type PagedView } from '../../src/scene/pagedGeometry/driver';
import { pagedLoopback, type Loopback } from '../helpers/pagedLoopback';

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
const view = (eye: Eye, threshold = 1): PagedView => ({ eye, scale: SCALE, threshold });
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('paged geometry, chosen on another thread', () => {
  let h: Hierarchy;
  let files: PagedFiles;
  let embeddedError: number;
  let onGrid: Float32Array;

  beforeAll(async () => {
    await ready();
    h = buildHierarchy(ring(160, 64));
    files = await writePaged(h, { first: 8 << 10, least: 16 << 10, most: 64 << 10 });
    embeddedError = uniformCut(h, 2500).error;
    const { origin, step } = decodeIndex(files.index.slice().buffer).grid;
    onGrid = Float32Array.from(h.positions, (p, i) => origin[i % 3]! + Math.round((p - origin[i % 3]!) / step) * step);
  });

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

  /**
   * What a page does with a driver: keeps arrays of its own, replaced by a whole update and written into, slot by
   * slot, by the others. `drawn` is the triangles those arrays then draw.
   */
  const page = (options: { loopback?: Loopback | 'none' | 'throws'; fail?: Set<number>; limit?: number } = {}) => {
    const loopback = options.loopback ?? pagedLoopback();
    const updates: PagedUpdate[] = [];
    const given: Uint8Array[] = [];
    const asked: number[] = [];
    let mine: PagedArrays | undefined;
    let last: PagedUpdate | undefined;
    const apply = (u: PagedUpdate) => {
      updates.push(u);
      last = u;
      if (u.whole) mine = u.arrays!;
      else if (u.runs.length && u.arrays !== mine) {
        const put = (to: Float32Array | Uint32Array | null, from: Float32Array | Uint32Array | null | undefined, room: number) => {
          if (!to || !from) return;
          for (const run of u.runs) to.set(from.subarray(run.at * room, (run.at + run.count) * room), run.first * room);
        };
        put(mine!.position, u.arrays!.position, u.vertexRoom * 3);
        put(mine!.normal, u.arrays!.normal, u.vertexRoom * 3);
        put(mine!.uv, u.arrays!.uv, u.vertexRoom * 2);
        put(mine!.indices, u.arrays!.indices, u.cornerRoom);
      }
    };
    const indexBytes = files.index.slice().buffer;
    const made = createPagedDriver({
      index: decodeIndex(indexBytes),
      indexBytes,
      embeddedError,
      limit: options.limit ?? 64 << 20,
      fetchPage: async (p) => {
        asked.push(p);
        if (options.fail?.has(p)) throw new Error('gone');
        const bytes = files.pages[p]!.bytes.slice();
        given.push(bytes);
        return bytes;
      },
      apply,
      worker:
        loopback === 'none'
          ? undefined
          : loopback === 'throws'
            ? () => Promise.reject(new Error('no workers here'))
            : () => Promise.resolve(loopback.worker),
    });
    const drawn = () => {
      const out: string[] = [];
      if (!mine || !last) return out;
      const { position, indices } = mine;
      for (let i = 0; i < last.drawCount; i += 3) {
        const [a, b, c] = [indices[i]!, indices[i + 1]!, indices[i + 2]!];
        if (a === b && b === c) continue;
        out.push([a, b, c].map((v) => [...position.subarray(v * 3, v * 3 + 3)].join(',')).join(' '));
      }
      return out.sort();
    };
    /** Looks from an eye until nothing more is wanted and two looks running change nothing. */
    const settle = async (driver: PagedDriver, v: PagedView) => {
      let quiet = 0;
      for (let i = 0; i < 2000 && quiet < 3; i++) {
        const before = updates.length;
        driver.step(v);
        await tick();
        await tick();
        const u = updates.length > before ? updates[updates.length - 1]! : undefined;
        quiet = u && u.ready && u.wanted === 0 && !u.whole && u.runs.length === 0 ? quiet + 1 : 0;
      }
      expect(quiet).toBe(3);
    };
    return { made, loopback, updates, given, asked, drawn, settle, last: () => last };
  };

  it('draws from the page’s own arrays exactly what the hierarchy says, near, far and near again', async () => {
    const p = page();
    const driver = await p.made;
    await p.settle(driver, view(NEAR));
    expect(p.drawn()).toEqual(expected(NEAR, 1));
    await p.settle(driver, view(FAR));
    expect(p.drawn()).toEqual(expected(FAR, 1));
    await p.settle(driver, view(NEAR));
    expect(p.drawn()).toEqual(expected(NEAR, 1));
    // A step to one side changes a little of what is drawn: that comes as the slots it rewrote, not as everything.
    await p.settle(driver, view([7, 1, 0], 3));
    await p.settle(driver, view([6.8, 1, 0.9], 3));
    expect(p.drawn()).toEqual(expected([6.8, 1, 0.9], 3));
    const before = p.updates.length;
    await p.settle(driver, view([7, 1, 0], 3));
    expect(p.drawn()).toEqual(expected([7, 1, 0], 3));
    expect(p.drawn()).not.toEqual(expected([6.8, 1, 0.9], 3));
    const since = p.updates.slice(before).filter((u) => u.arrays);
    expect(since.some((u) => !u.whole && u.runs.length > 0)).toBe(true);
    // The first arrays came whole.
    expect(p.updates.find((u) => u.arrays)!.whole).toBe(true);
    driver.dispose();
  });

  it('keeps the page’s arrays right through a walk round the model, sent slot by slot', async () => {
    const p = page();
    const driver = await p.made;
    // Round it and nearer and farther at once: the ring's pieces are few, and only both together change them often.
    const at = (a: number): Eye => {
      const r = 5.5 + 2 * Math.sin(a * 3);
      return [r * Math.cos(a), 1, r * Math.sin(a)];
    };
    await p.settle(driver, view(at(0), 2));
    const before = p.updates.length;
    const seen = new Set<string>();
    for (let a = 0.15; a < 4; a += 0.15) {
      await p.settle(driver, view(at(a), 2));
      expect(p.drawn()).toEqual(expected(at(a), 2));
      seen.add(p.drawn().join('|'));
    }
    // What is drawn changed along the way: this is not one picture checked over and over.
    expect(seen.size).toBeGreaterThan(8);
    // The walk was sent as slots, some of them not the first, and found elsewhere in what was sent than where
    // they go: arrays that hold only the slots sent.
    const partial = p.updates.slice(before).filter((u) => !u.whole && u.runs.length > 0);
    expect(partial.length).toBeGreaterThan(3);
    expect(partial.some((u) => u.runs.some((run) => run.first > 0 && run.at !== run.first))).toBe(true);
    expect(partial.some((u) => u.runs.length > 1)).toBe(true);
    for (const u of partial) expect(u.arrays!.indices.length).toBe(u.runs.reduce((n, run) => n + run.count, 0) * u.cornerRoom);
    driver.dispose();
  });

  it('gives the same triangles as choosing in the page’s own thread', async () => {
    const [far, here] = [page(), page({ loopback: 'none' })];
    const [a, b] = [await far.made, await here.made];
    for (const eye of [NEAR, FAR, [8, 3, 2] as Eye]) {
      await far.settle(a, view(eye, 2));
      await here.settle(b, view(eye, 2));
      expect(far.drawn()).toEqual(here.drawn());
      expect(far.drawn().length).toBeGreaterThan(0);
    }
    a.dispose();
    b.dispose();
  });

  it('hands pages over to the worker and keeps no copy, and the page fetches them, not the worker', async () => {
    const p = page();
    const driver = await p.made;
    await p.settle(driver, view(NEAR));
    expect(p.asked.length).toBeGreaterThan(5);
    expect(p.asked[0]).toBe(0);
    // Handed over: the bytes the page fetched are no longer the page's.
    expect(p.given.every((bytes) => bytes.byteLength === 0)).toBe(true);
    driver.dispose();
  });

  it('asks for one choice at a time: a look while the last is unanswered is dropped', async () => {
    const p = page();
    const driver = await p.made;
    const loopback = p.loopback as Loopback;
    await tick();
    const steps = () => loopback.toWorker.filter((m) => m.t === 'step').length;
    const before = steps();
    driver.step(view(NEAR));
    driver.step(view(FAR));
    driver.step(view(NEAR));
    expect(steps()).toBe(before + 1);
    await tick();
    await tick();
    driver.step(view(FAR));
    expect(steps()).toBe(before + 2);
    driver.dispose();
  });

  it('draws what is coarser where a page never comes', async () => {
    const lostPages = new Set([3, 4]);
    const p = page({ fail: lostPages });
    const driver = await p.made;
    await p.settle(driver, view(NEAR));
    expect(p.last()!.ready).toBe(true);
    expect(p.drawn().length).toBeGreaterThan(0);
    expect(p.drawn()).not.toEqual(expected(NEAR, 1));
    // Asked for once each, and not again.
    for (const lost of lostPages) expect(p.asked.filter((a) => a === lost).length).toBe(1);
    driver.dispose();
  });

  it('chooses in the page’s own thread where no worker can be made', async () => {
    const p = page({ loopback: 'throws' });
    const driver = await p.made;
    await p.settle(driver, view(NEAR));
    expect(p.drawn()).toEqual(expected(NEAR, 1));
    driver.dispose();
  });

  it('carries on in the page’s own thread when the worker breaks, starting from whole arrays', async () => {
    const p = page();
    const driver = await p.made;
    const loopback = p.loopback as Loopback;
    await p.settle(driver, view(NEAR));
    const before = p.updates.length;
    loopback.fail();
    expect(loopback.terminated).toBe(true);
    await p.settle(driver, view(FAR));
    expect(p.drawn()).toEqual(expected(FAR, 1));
    expect(p.updates.slice(before).find((u) => u.arrays)!.whole).toBe(true);
    driver.dispose();
  });

  it('stops the worker when it is disposed of, and applies nothing after', async () => {
    const p = page();
    const driver = await p.made;
    const loopback = p.loopback as Loopback;
    await tick();
    driver.step(view(NEAR));
    driver.dispose();
    expect(loopback.terminated).toBe(true);
    const before = p.updates.length;
    await tick();
    await tick();
    driver.step(view(FAR));
    await tick();
    expect(p.updates.length).toBe(before);
  });

  it('counts the page’s copy of the arrays against the limit: less is held than in one thread', async () => {
    // A limit the near view does not fit in. The worker's arrays, the page's and the graphics card's are three
    // copies where one thread has two, so the same limit draws fewer triangles.
    const limit = 3 << 20;
    const [far, here] = [page({ limit }), page({ loopback: 'none', limit })];
    const [a, b] = [await far.made, await here.made];
    const until = async (p: ReturnType<typeof page>, driver: PagedDriver) => {
      for (let i = 0; i < 400; i++) {
        driver.step(view(NEAR, 0.25));
        await tick();
        await tick();
      }
      return p.drawn().length;
    };
    const [three, two] = [await until(far, a), await until(here, b)];
    expect(two).toBeGreaterThan(0);
    expect(three).toBeGreaterThan(0);
    expect(three).toBeLessThan(two);
    a.dispose();
    b.dispose();
  });
});
