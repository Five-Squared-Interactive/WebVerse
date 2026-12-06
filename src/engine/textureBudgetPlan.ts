// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A model's size on the graphics card, read from its file before anything is
 * decoded, and the plan that keeps the world within its budget: the model's
 * largest textures halved first until it fits (textureBudget.ts applies the
 * plan as each texture decodes). Fetched with the first model a world loads.
 *
 * A model's linked pictures (files beside it, often shared by several models)
 * are read from their first bytes before the model loads, so the plan covers
 * them too, and each is counted once for the world.
 */
import { imageHeaderSize, underCeiling, type TextureBudgetHandle } from './textureBudget';

const MB = 1024 * 1024;
/** A texture's bytes on the card: RGBA, one byte each, and a third more for its mipmaps. */
const texBytes = (w: number, h: number): number => w * h * 4 * (4 / 3);
/** A compressed (KTX2) texture stays about a byte a pixel on the card, with mipmaps. */
const ktx2Bytes = (w: number, h: number): number => w * h * (4 / 3);
/** No texture is halved below this side. */
const FLOOR = 256;

export interface ModelRead {
  /** Its decodable images' sizes, in order. */
  images: Array<{ w: number; h: number }>;
  textureBytes: number;
  geometryBytes: number;
  /** Its linked pictures' addresses, as written in the file. */
  linked: string[];
}

const SIZE: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

/** A glb's images and its estimated size on the card; empty for anything that is not a glb. Never throws. */
export function readGlbImages(bytes: Uint8Array): ModelRead {
  const empty: ModelRead = { images: [], textureBytes: 0, geometryBytes: 0, linked: [] };
  try {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 20 || dv.getUint32(0, true) !== 0x46546c67) return empty;
    const jsonLen = dv.getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen))) as {
      images?: Array<{ bufferView?: number; mimeType?: string; uri?: string }>;
      bufferViews?: Array<{ byteOffset?: number; byteLength: number }>;
      accessors?: Array<{ count: number; type: string; componentType: number }>;
      meshes?: Array<{ primitives?: Array<{ attributes?: Record<string, number>; indices?: number }> }>;
    };
    const bin = 20 + jsonLen + 8;
    const out: ModelRead = { images: [], textureBytes: 0, geometryBytes: 0, linked: [] };
    for (const img of json.images ?? []) {
      if (img.bufferView === undefined && typeof img.uri === 'string') {
        out.linked.push(img.uri);
        continue;
      }
      const view = img.bufferView === undefined ? undefined : json.bufferViews?.[img.bufferView];
      if (!view) continue;
      const start = bin + (view.byteOffset ?? 0);
      const head = bytes.subarray(start, Math.min(start + view.byteLength, start + 65536));
      if (img.mimeType === 'image/ktx2') {
        const kv = new DataView(head.buffer, head.byteOffset, head.byteLength);
        if (head.length >= 28) out.textureBytes += ktx2Bytes(kv.getUint32(20, true), kv.getUint32(24, true));
        continue;
      }
      const size = imageHeaderSize(head);
      if (!size) continue;
      out.images.push(size);
      out.textureBytes += texBytes(size.w, size.h);
    }
    const used = new Set<number>();
    for (const m of json.meshes ?? [])
      for (const p of m.primitives ?? []) {
        for (const a of Object.values(p.attributes ?? {})) used.add(a);
        if (p.indices !== undefined) used.add(p.indices);
      }
    for (const i of used) {
      const a = json.accessors?.[i];
      if (a) out.geometryBytes += a.count * (SIZE[a.type] ?? 1) * (BYTES[a.componentType] ?? 4);
    }
    return out;
  } catch {
    return empty;
  }
}

export interface ModelPlan {
  /** Each image's size as drawn, in the order read. */
  drawn: Array<{ w: number; h: number }>;
  /** The textures' bytes as drawn. */
  bytes: number;
}

/**
 * The sizes a model's images are drawn at: first under the ceiling, then, while the world so far (`used`) and this
 * model would pass `budgetBytes`, the largest halved first, never below 256 px a side.
 */
export function planModel(images: ReadonlyArray<{ w: number; h: number }>, used: number, budgetBytes: number, ceiling: number): ModelPlan {
  const drawn = images.map((s) => underCeiling(s.w, s.h, ceiling));
  const total = (): number => drawn.reduce((sum, d) => sum + texBytes(d.w, d.h), 0);
  let bytes = total();
  while (used + bytes > budgetBytes) {
    let largest = -1;
    for (let i = 0; i < drawn.length; i++) {
      const d = drawn[i]!;
      if (Math.max(d.w, d.h) <= FLOOR) continue;
      if (largest < 0 || d.w * d.h > drawn[largest]!.w * drawn[largest]!.h) largest = i;
    }
    if (largest < 0) break;
    const d = drawn[largest]!;
    drawn[largest] = { w: Math.max(1, Math.round(d.w / 2)), h: Math.max(1, Math.round(d.h / 2)) };
    bytes = total();
  }
  return { drawn, bytes };
}

/** How much of a linked picture is read for its size. */
const HEAD_BYTES = 65536;

/** A linked picture's size from its first bytes, the rest never read; undefined when it cannot be had. */
async function headOf(url: string, fetchImpl: typeof fetch): Promise<{ w: number; h: number; ktx2: boolean } | undefined> {
  try {
    const res = await fetchImpl(url);
    if (!res.ok || !res.body) return undefined;
    const reader = res.body.getReader();
    const head = new Uint8Array(HEAD_BYTES);
    let got = 0;
    while (got < HEAD_BYTES) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      head.set(value.subarray(0, HEAD_BYTES - got), got);
      got += Math.min(value.length, HEAD_BYTES - got);
    }
    void reader.cancel().catch(() => undefined);
    const b = head.subarray(0, got);
    // KTX2: «KTX 20», its size at 20 and 24.
    if (b.length >= 28 && b[0] === 0xab && b[1] === 0x4b && b[2] === 0x54 && b[3] === 0x58) {
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
      return { w: dv.getUint32(20, true), h: dv.getUint32(24, true), ktx2: true };
    }
    const size = imageHeaderSize(b);
    return size ? { ...size, ktx2: false } : undefined;
  } catch {
    return undefined;
  }
}

/** What the world being built holds on the card so far, and the linked pictures already counted in it. */
export interface WorldTextures {
  bytes: number;
  counted: Set<string>;
}

/**
 * Plans one model against the world's budget before its textures decode: its own images and its linked pictures not
 * yet counted, the largest halved first; puts the plan in force and adds the model to the world. Null for a file
 * with nothing to count.
 */
export async function budgetModel(o: {
  bytes: Uint8Array;
  url: string;
  world: WorldTextures;
  budget: TextureBudgetHandle;
  fetchImpl: typeof fetch;
}): Promise<{ line: string; stepped: boolean } | null> {
  const read = readGlbImages(o.bytes);
  const fresh: string[] = [];
  for (const u of read.linked) {
    let href: string;
    try {
      href = new URL(u, o.url).href;
    } catch {
      continue;
    }
    // Marked before the read, so two models loading together count a shared picture once.
    if (o.world.counted.has(href)) continue;
    o.world.counted.add(href);
    fresh.push(href);
  }
  const heads = await Promise.all(fresh.map((u) => headOf(u, o.fetchImpl)));
  const linkedImages: Array<{ w: number; h: number }> = [];
  let linkedKtx2 = 0;
  for (const h of heads) {
    if (!h) continue;
    if (h.ktx2) linkedKtx2 += ktx2Bytes(h.w, h.h);
    else linkedImages.push({ w: h.w, h: h.h });
  }
  const images = [...read.images, ...linkedImages];
  if (images.length === 0 && read.geometryBytes === 0 && read.textureBytes === 0 && linkedKtx2 === 0) return null;
  const profile = o.budget.profile();
  const decodable = read.images.reduce((s, i) => s + texBytes(i.w, i.h), 0);
  // Geometry, and compressed textures as they are: neither is stepped down.
  const fixed = read.geometryBytes + (read.textureBytes - decodable) + linkedKtx2;
  const plan = planModel(images, o.world.bytes + fixed, profile.budgetBytes, profile.ceiling);
  const sizes = new Map<string, { w: number; h: number }>();
  images.forEach((s, i) => {
    const d = plan.drawn[i]!;
    if (d.w !== s.w || d.h !== s.h) sizes.set(`${s.w}x${s.h}`, d);
  });
  o.budget.plan(sizes);
  o.world.bytes += plan.bytes + fixed;
  const all: ModelRead = {
    images,
    textureBytes: read.textureBytes + linkedImages.reduce((s, i) => s + texBytes(i.w, i.h), 0) + linkedKtx2,
    geometryBytes: read.geometryBytes,
    linked: read.linked,
  };
  const name = o.url.split(/[?#]/)[0]!.split('/').pop() || o.url;
  return { line: describeModel(name, all, plan, o.world.bytes, profile.budgetBytes), stepped: sizes.size > 0 };
}

const mb = (n: number): string => `${Math.round(n / MB)} MB`;

/** The console's line for a model: its size on the card, the world's, and any texture drawn smaller, named. */
export function describeModel(name: string, read: ModelRead, plan: ModelPlan, worldBytes: number, budgetBytes: number): string {
  const stepped = new Map<string, number>();
  read.images.forEach((s, i) => {
    const d = plan.drawn[i];
    if (d && (d.w < s.w || d.h < s.h)) {
      const k = `${Math.max(s.w, s.h)} → ${Math.max(d.w, d.h)} px`;
      stepped.set(k, (stepped.get(k) ?? 0) + 1);
    }
  });
  const largest = read.images.reduce((m, s) => Math.max(m, s.w, s.h), 0);
  let line = `[webverse] memory: '${name}' asks the graphics card for ${mb(read.textureBytes)} of textures (${read.images.length} images, largest ${largest} px) and ${mb(read.geometryBytes)} of geometry; the world now holds ${mb(worldBytes)} of its ${mb(budgetBytes)} budget`;
  if (stepped.size > 0) {
    const what = [...stepped].map(([k, n]) => `${n} × ${k}`).join(', ');
    line += `. Drawn smaller to fit: ${what}. Textures stored as KTX2 (Basis) stay four to eight times smaller on the card and would not need it`;
  }
  return line;
}
