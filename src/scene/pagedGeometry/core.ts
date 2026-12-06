// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Paged geometry without an engine: which pages are fetched, held and let go,
 * and the arrays a mesh is drawn from. The index and pages are those of
 * paged-geometry v0; section numbers are that document's.
 *
 * The arrays are a row of equal slots, one per cluster drawn, each with room
 * for the largest cluster's vertices and triangles. A cluster that goes
 * leaves a place any other fits, so a change of what is drawn rewrites only
 * the slots of the clusters that came or went, and only those are sent to the
 * graphics card. A slot's unused triangles have no area.
 *
 * Nothing here touches the engine or the network: pages come through
 * `fetchPage`, and the caller sends `arrays` to its mesh.
 */

import { decodePage, letGo, selectLoaded, trade, type PagedCluster, type PagedIndex } from '@fivesqd/ingest/paged';

export interface PagedCoreOptions {
  index: PagedIndex;
  /** The error of the geometry the glb itself holds (§3.2). */
  embeddedError: number;
  /** A page's bytes by its number. A rejection or bytes that do not parse leave the page out for good (§5.2). */
  fetchPage(page: number): Promise<Uint8Array>;
  /**
   * The most bytes held (§6): the pages, and the arrays drawn from, counted
   * twice over since the graphics card holds a copy. A view that needs more
   * is drawn as fine as this allows, the pages that show most first.
   */
  limit: number;
  /** Pages asked for at once; 6 unless given. */
  requests?: number;
  /**
   * How many copies of the arrays there are to count against the limit: 2
   * unless given, these and the graphics card's. Where this runs on another
   * thread than the one that draws, that thread keeps a copy as well.
   */
  copies?: number;
}

export interface PagedStep {
  /** Whether the clusters are no coarser than the glb's own geometry (§7.4): until then that is what to draw. */
  ready: boolean;
  /** Pages the view wants and does not have, not counting ones that will never come. */
  wanted: number;
  /** Whether something wanted was not fetched because no more may be held. */
  full: boolean;
  /** The slots rewritten since the last step, in rising order. Valid until the next step. */
  changed: Uint32Array;
  /** Whether the arrays are new ones, to be sent whole. */
  whole: boolean;
}

/** What a mesh is drawn from: an array for each attribute the primitive has. */
export interface PagedArrays {
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array | null;
  uv2: Float32Array | null;
  /** Four floats a vertex: the direction, then which way the third axis of its frame runs. */
  tangent: Float32Array | null;
  /** Four floats a vertex, each 0 to 1. */
  color: Float32Array | null;
  indices: Uint32Array;
}

export interface PagedCore {
  /** What a mesh is drawn from. Replaced, not grown, when more slots or larger slots are needed. */
  readonly arrays: PagedArrays;
  /** How many of `arrays.indices` to draw. */
  readonly drawCount: number;
  /** A slot's room, in vertices and in indices. */
  readonly vertexRoom: number;
  readonly cornerRoom: number;
  readonly stats: {
    triangles: number;
    clusters: number;
    heldBytes: number;
    bufferBytes: number;
    fetchedBytes: number;
    letGoBytes: number;
    requests: number;
    lostPages: number;
  };
  /**
   * Chooses for a view and lays out what it chose. `eye` is in the
   * primitive's own space; `scale` is the pixels a length of one unit covers
   * at a distance of one unit (§7.1); `threshold` is the error allowed, in
   * pixels. Cheap when neither the view nor what is held has changed.
   */
  step(eye: readonly [number, number, number], scale: number, threshold: number): PagedStep;
  /** Lets go every page the last view had no use for. */
  trim(): void;
  dispose(): void;
}

// Letting go starts when this share of the limit is held, and stops at the lower share, so that it is done now
// and then and not a page at a time.
const FULL = 0.9;
const ROOM = 0.8;
/** Slots are made for a little more than is drawn, and made again smaller when under this share is used. */
const SPARE = 1.125;
const SLACK = 0.6;
const NONE = new Uint32Array(0);

export function createPagedCore(options: PagedCoreOptions): PagedCore {
  const { index, fetchPage, limit } = options;
  const requests = options.requests ?? 6;
  index.embeddedError = options.embeddedError;
  const P = index.pageCount;
  const C = index.clusterCount;
  const has = index.attributes;
  const floats = 6 + (has.uv ? 2 : 0) + (has.uv2 ? 2 : 0) + (has.tangent ? 4 : 0) + (has.color ? 4 : 0);
  /** Arrays of `slots` slots: one for each attribute the primitive has. */
  const arraysOf = (slots: number): PagedArrays => ({
    position: new Float32Array(slots * vertexRoom * 3),
    normal: new Float32Array(slots * vertexRoom * 3),
    uv: has.uv ? new Float32Array(slots * vertexRoom * 2) : null,
    uv2: has.uv2 ? new Float32Array(slots * vertexRoom * 2) : null,
    tangent: has.tangent ? new Float32Array(slots * vertexRoom * 4) : null,
    color: has.color ? new Float32Array(slots * vertexRoom * 4) : null,
    indices: new Uint32Array(slots * cornerRoom),
  });

  const held = new Uint8Array(P);
  const coming = new Uint8Array(P);
  const lost = new Uint8Array(P);
  const resident: (PagedCluster | undefined)[] = new Array(C);
  const clustersOf: (number[] | undefined)[] = new Array(P);
  // How many clusters each page holds, known from the index before the page is fetched.
  const clustersIn = new Uint32Array(P);
  for (let c = 0; c < C; c++) clustersIn[index.pageOf(c)]!++;
  const chosen = new Uint32Array(C);
  const wanted = new Uint32Array(P);
  let flying = 0;
  let flyingBytes = 0;
  let news = false;
  let disposed = false;

  const stats = { triangles: 0, clusters: 0, heldBytes: 0, bufferBytes: 0, fetchedBytes: 0, letGoBytes: 0, requests: 0, lostPages: 0 };

  // The slots. `where` is each cluster's slot or -1; `holds` each slot's cluster.
  let vertexRoom = 64;
  let cornerRoom = 192;
  let capacity = 0;
  let count = 0;
  let holds = new Uint32Array(0);
  const where = new Int32Array(C).fill(-1);
  const mark = new Uint8Array(C);
  let arrays = arraysOf(0);
  let changed = new Uint32Array(16);

  const slotBytes = () => vertexRoom * floats * 4 + cornerRoom * 4;
  const roomFor = (n: number) => Math.max(4, Math.ceil(n * SPARE));
  /** The bytes `slots` slots take, in every copy there is of them. */
  const copies = options.copies ?? 2;
  const bytesOf = (slots: number) => slots * slotBytes() * copies;

  /** New arrays of `slots` slots, empty: every cluster drawn is then laid out afresh. */
  const remake = (slots: number) => {
    for (let s = 0; s < count; s++) where[holds[s]!] = -1;
    capacity = slots;
    count = 0;
    holds = new Uint32Array(slots);
    arrays = arraysOf(slots);
    stats.bufferBytes = bytesOf(slots);
  };

  const write = (c: number, s: number) => {
    const cluster = resident[c]!;
    const base = s * vertexRoom;
    cluster.fill(arrays, base, s * cornerRoom);
    const at = s * cornerRoom;
    arrays.indices.fill(0, at + cluster.indexCount, at + cornerRoom);
    holds[s] = c;
    where[c] = s;
  };

  /**
   * Makes the slots hold the first `n` of `chosen`. Clusters already in a
   * slot stay there; one that came takes a slot one that went left, or a new
   * one at the end; slots still empty are filled from the end, so that what
   * is drawn is the first slots with none empty between. Returns how many
   * slots were written; their numbers are the first of `changed`.
   */
  const lay = (n: number): number => {
    if (changed.length < count + n) changed = new Uint32Array((count + n) * 2);
    for (let i = 0; i < n; i++) mark[chosen[i]!] = 1;
    let w = 0;
    for (let s = 0; s < count; s++) {
      const c = holds[s]!;
      if (mark[c]) continue;
      where[c] = -1;
      changed[w++] = s;
    }
    const emptied = w;
    let next = 0;
    let end = count;
    for (let i = 0; i < n; i++) {
      const c = chosen[i]!;
      mark[c] = 0;
      if (where[c]! >= 0) continue;
      let s: number;
      if (next < emptied) s = changed[next++]!;
      else {
        s = end++;
        changed[w++] = s;
      }
      write(c, s);
    }
    let last = emptied - 1;
    while (next <= last) {
      end--;
      if (changed[last] === end) {
        last--;
        continue;
      }
      write(holds[end]!, changed[next++]!);
    }
    count = end;
    // An emptied slot past the new end holds nothing that is drawn: it was not written.
    let written = 0;
    for (let i = 0; i < w; i++) if (changed[i]! < end) changed[written++] = changed[i]!;
    return written;
  };

  const forget = (pages: number[]) => {
    for (const page of pages) {
      for (const c of clustersOf[page] ?? []) resident[c] = undefined;
      clustersOf[page] = undefined;
      stats.heldBytes -= index.pageLength[page]!;
      stats.letGoBytes += index.pageLength[page]!;
    }
  };

  const ask = (page: number) => {
    coming[page] = 1;
    flying++;
    flyingBytes += index.pageLength[page]!;
    stats.requests++;
    fetchPage(page)
      .then((bytes) => {
        if (disposed) return;
        const clusters = decodePage(index, page, bytes);
        for (const cluster of clusters) resident[cluster.cluster] = cluster;
        clustersOf[page] = clusters.map((cluster) => cluster.cluster);
        held[page] = 1;
        stats.heldBytes += index.pageLength[page]!;
        stats.fetchedBytes += bytes.byteLength;
      })
      .catch(() => {
        // A page that does not come, or does not parse, never arrived (§5.2, §6): what is coarser stands in.
        lost[page] = 1;
        stats.lostPages++;
      })
      .finally(() => {
        coming[page] = 0;
        flying--;
        flyingBytes -= index.pageLength[page]!;
        news = true;
      });
  };
  ask(0);

  let view = '';
  let idle: PagedStep = { ready: false, wanted: 0, full: false, changed: NONE, whole: false };

  const step: PagedCore['step'] = (eye, scale, threshold) => {
    const now = `${eye[0]},${eye[1]},${eye[2]},${scale},${threshold}`;
    if (disposed || !held[0] || (!news && now === view)) return idle;
    news = false;
    view = now;

    let choice = selectLoaded(index, held, eye, scale, threshold, chosen, wanted);
    const gone: number[] = [];
    const drop = (pages: number[]) => {
      if (!pages.length) return;
      gone.push(...pages);
      choice = selectLoaded(index, held, eye, scale, threshold, chosen, wanted);
    };
    // What the view has no use for goes first; then, with no room left for what is wanted, held pages that show
    // less give way to wanted ones that show more.
    const heldNow = () => stats.heldBytes - gone.reduce((n, p) => n + index.pageLength[p]!, 0);
    if (heldNow() + stats.bufferBytes > limit * FULL) drop(letGo(index, held, heldNow() + stats.bufferBytes - limit * ROOM));
    if (choice.asked) drop(trade(index, held, wanted, choice.asked, limit * FULL - heldNow() - stats.bufferBytes));

    // A cluster larger than a slot: every slot is made that large.
    let whole = false;
    let vertices = vertexRoom;
    let corners = cornerRoom;
    for (let i = 0; i < choice.count; i++) {
      const cluster = resident[chosen[i]!]!;
      if (cluster.vertexCount > vertices) vertices = Math.ceil(cluster.vertexCount / 32) * 32;
      if (cluster.indexCount > corners) corners = cluster.indexCount;
    }
    if (vertices !== vertexRoom || corners !== cornerRoom) {
      vertexRoom = vertices;
      cornerRoom = corners;
      remake(capacity);
      whole = true;
    }
    // Slots for what is drawn. Past the limit they are made to fit exactly, and if that is still too much, the
    // held pages showing least go until it is not.
    for (let rounds = 0; rounds < 16; rounds++) {
      const pressed = heldNow() + bytesOf(Math.max(capacity, roomFor(choice.count))) > limit;
      const planned = choice.count > capacity || pressed || roomFor(choice.count) < capacity * SLACK ? roomFor(choice.count) : capacity;
      const over = heldNow() + bytesOf(planned) - limit;
      if (over <= 0) {
        if (planned !== capacity) {
          remake(planned);
          whole = true;
        }
        break;
      }
      const mine: number[] = [];
      for (let p = 1; p < P; p++) if (held[p]) mine.push(p);
      if (!mine.length) {
        if (planned !== capacity) {
          remake(planned);
          whole = true;
        }
        break;
      }
      mine.sort((a, b) => index.shows[a]! - index.shows[b]!);
      const out: number[] = [];
      let freed = 0;
      for (const p of mine) {
        if (freed >= over) break;
        held[p] = 0;
        freed += index.pageLength[p]! + bytesOf(clustersIn[p]!);
        out.push(p);
      }
      drop(out);
    }

    const written = lay(choice.count);
    forget(gone);

    let corners3 = 0;
    for (let i = 0; i < choice.count; i++) corners3 += resident[chosen[i]!]!.indexCount;
    stats.triangles = corners3 / 3;
    stats.clusters = choice.count;

    // Fetch what is wanted, the page that shows most first, as far as there are requests and room to spare.
    let full = false;
    let still = 0;
    for (let i = 0; i < choice.asked; i++) {
      const page = wanted[i]!;
      if (lost[page]) continue;
      still++;
      if (coming[page] || full || flying >= requests) continue;
      if (stats.heldBytes + flyingBytes + index.pageLength[page]! + bytesOf(roomFor(count + clustersIn[page]!)) > limit) {
        full = true;
        continue;
      }
      ask(page);
    }
    const sorted = whole ? NONE : changed.subarray(0, written).sort();
    idle = { ready: choice.ready, wanted: still, full, changed: NONE, whole: false };
    return { ready: choice.ready, wanted: still, full, changed: sorted, whole };
  };

  return {
    get arrays() {
      return arrays;
    },
    get drawCount() {
      return count * cornerRoom;
    },
    get vertexRoom() {
      return vertexRoom;
    },
    get cornerRoom() {
      return cornerRoom;
    },
    stats,
    step,
    trim() {
      forget(letGo(index, held, Infinity));
    },
    dispose() {
      disposed = true;
    },
  };
}
