// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What a world may hold on the graphics card.
 *
 *  1  Each tier has a texture ceiling and a budget; a device not known to have
 *     its own graphics card (integrated: it shares the computer's memory) gets
 *     no more than the medium tier's, whatever it draws at.
 *  2  A model's images are read from its file before they are decoded, and its
 *     size on the card is estimated (textures decoded, with mipmaps; geometry).
 *  3  A model that would take the world past its budget has its largest
 *     textures halved first until it fits; the warning names the model and
 *     what was done.
 *  4  As each texture is decoded it is drawn no larger than the ceiling, or
 *     than the plan says, and the decoder is asked for that size directly.
 *  5  A model's linked pictures (images that are files beside it) are read from
 *     their headers before the model loads, at most 64 KB of each; a picture
 *     two models share is read and counted once.
 *  6  Linked pictures step down with the rest: the plan is in force before
 *     they decode.
 *  7  A plan is never raised by a later model: a picture planned smaller stays
 *     at the smaller size.
 */
import { describe, expect, it } from 'vitest';
import { memoryProfile, installTextureBudget } from '../../src/engine/textureBudget';
import { planModel, readGlbImages, describeModel, budgetModel, type WorldTextures } from '../../src/engine/textureBudgetPlan';

const MB = 1024 * 1024;

/** A PNG header of the given size: enough for a reader of headers. */
function png(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
}

/** A glb whose images are the given PNG headers, and one mesh of `vertices` positions. */
function glb(images: Array<[number, number]>, vertices = 1000): Uint8Array {
  const pieces = images.map(([w, h]) => png(w, h));
  const posBytes = vertices * 12;
  const views: Array<{ buffer: number; byteOffset: number; byteLength: number }> = [];
  let at = 0;
  for (const p of pieces) {
    views.push({ buffer: 0, byteOffset: at, byteLength: p.length });
    at += p.length;
  }
  views.push({ buffer: 0, byteOffset: at, byteLength: posBytes });
  const bin = new Uint8Array(at + posBytes);
  let o = 0;
  for (const p of pieces) {
    bin.set(p, o);
    o += p.length;
  }
  const json = {
    asset: { version: '2.0' },
    images: pieces.map((_, i) => ({ bufferView: i, mimeType: 'image/png' })),
    bufferViews: views,
    accessors: [{ bufferView: pieces.length, componentType: 5126, count: vertices, type: 'VEC3' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: bin.length }],
  };
  let text = new TextEncoder().encode(JSON.stringify(json));
  const pad = (n: number) => (4 - (n % 4)) % 4;
  text = new Uint8Array([...text, ...new Array(pad(text.length)).fill(0x20)]);
  const binPadded = new Uint8Array([...bin, ...new Array(pad(bin.length)).fill(0)]);
  const out = new Uint8Array(12 + 8 + text.length + 8 + binPadded.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, out.length, true);
  dv.setUint32(12, text.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  dv.setUint32(20 + text.length, binPadded.length, true);
  dv.setUint32(24 + text.length, 0x004e4942, true);
  out.set(binPadded, 28 + text.length);
  return out;
}

describe('tiers (test 1)', () => {
  it('each has a ceiling and a budget; an integrated device gets no more than medium’s', () => {
    expect(memoryProfile('low', true)).toEqual({ ceiling: 1024, budgetBytes: 256 * MB });
    expect(memoryProfile('medium', true)).toEqual({ ceiling: 2048, budgetBytes: 1024 * MB });
    expect(memoryProfile('high', true)).toEqual({ ceiling: 0, budgetBytes: 2048 * MB });
    expect(memoryProfile('ultra', true)).toEqual({ ceiling: 0, budgetBytes: 2048 * MB });
    expect(memoryProfile('high', false)).toEqual({ ceiling: 2048, budgetBytes: 1024 * MB });
    expect(memoryProfile('high', false, false, true)).toEqual({ ceiling: 2048, budgetBytes: 512 * MB });
    expect(memoryProfile('low', false)).toEqual({ ceiling: 1024, budgetBytes: 256 * MB });
  });
});

describe('reading a model (test 2)', () => {
  it('its images’ sizes, from the file, and its estimate on the card', () => {
    const read = readGlbImages(glb([[4096, 4096], [1024, 512]], 1000));
    expect(read.images).toEqual([
      { w: 4096, h: 4096 },
      { w: 1024, h: 512 },
    ]);
    expect(read.textureBytes).toBeCloseTo((4096 * 4096 + 1024 * 512) * 4 * (4 / 3), -3);
    expect(read.geometryBytes).toBe(12_000);
  });
});

describe('the budget (test 3)', () => {
  it('halves the largest textures first until the world fits, and names what it did', () => {
    // Three 4096² textures (about 89 MB each on the card) and a 1024², against 100 MB left in the budget.
    const plan = planModel([{ w: 4096, h: 4096 }, { w: 4096, h: 4096 }, { w: 4096, h: 4096 }, { w: 1024, h: 1024 }], 0, 100 * MB, 0);
    const bytes = plan.drawn.reduce((s, d) => s + d.w * d.h * 4 * (4 / 3), 0);
    expect(bytes).toBeLessThanOrEqual(100 * MB);
    // The 1024 is left alone while the 4096s step down.
    expect(plan.drawn[3]).toEqual({ w: 1024, h: 1024 });
    expect(plan.drawn.slice(0, 3).every((d) => d.w === 2048)).toBe(true);
    const said = describeModel(
      'street-block.glb',
      { images: [{ w: 4096, h: 4096 }, { w: 4096, h: 4096 }, { w: 4096, h: 4096 }, { w: 1024, h: 1024 }], textureBytes: 274 * MB, geometryBytes: 12 * MB, linked: [] },
      plan,
      900 * MB,
      1024 * MB,
    );
    expect(said).toContain('street-block.glb');
    expect(said).toMatch(/4096.*2048/);
    expect(said).toMatch(/KTX2/);
  });

  it('with the ceiling first: nothing over it is planned larger', () => {
    const plan = planModel([{ w: 8192, h: 4096 }], 0, 2048 * MB, 2048);
    expect(plan.drawn[0]).toEqual({ w: 2048, h: 1024 });
  });
});

describe('decoding (test 4)', () => {
  it('asks the decoder for the planned size directly, and leaves small ones alone', async () => {
    const calls: Array<Record<string, unknown> | undefined> = [];
    const engine = {
      createImageBitmap: async (_img: unknown, options?: Record<string, unknown>) => {
        calls.push(options);
        return {} as ImageBitmap;
      },
      caps: { maxTextureSize: 16384 },
      getCaps() {
        return this.caps;
      },
    };
    const budget = installTextureBudget(engine, () => ({ ceiling: 2048, budgetBytes: 1024 * MB }));
    await engine.createImageBitmap(new Blob([png(4096, 2048) as BlobPart]), { premultiplyAlpha: 'none' });
    await engine.createImageBitmap(new Blob([png(512, 512) as BlobPart]));
    budget.plan(new Map([['8192x8192', { w: 1024, h: 1024 }]]));
    await engine.createImageBitmap(new Blob([png(8192, 8192) as BlobPart]));
    expect(calls[0]).toMatchObject({ premultiplyAlpha: 'none', resizeWidth: 2048, resizeHeight: 1024, resizeQuality: 'high' });
    expect(calls[1]?.['resizeWidth']).toBeUndefined();
    expect(calls[2]).toMatchObject({ resizeWidth: 1024, resizeHeight: 1024 });
    // The engine's own largest size follows the ceiling, for a path that resizes by it.
    expect(engine.getCaps().maxTextureSize).toBe(2048);
  });
});

/** A glb whose images are files beside it, and one mesh of `vertices` positions. */
function glbLinked(uris: string[], vertices = 1000): Uint8Array {
  const json = {
    asset: { version: '2.0' },
    images: uris.map((uri) => ({ uri })),
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: vertices * 12 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: vertices, type: 'VEC3' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: vertices * 12 }],
  };
  let text = new TextEncoder().encode(JSON.stringify(json));
  text = new Uint8Array([...text, ...new Array((4 - (text.length % 4)) % 4).fill(0x20)]);
  const out = new Uint8Array(20 + text.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, out.length, true);
  dv.setUint32(12, text.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  return out;
}

/** A server of PNGs by address, each a header and then a megabyte; it counts what is asked and what is read. */
function pictures(sizes: Record<string, [number, number]>) {
  const asked: string[] = [];
  const read: Record<string, number> = {};
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    asked.push(url);
    const size = sizes[url];
    if (!size) return new Response(null, { status: 404 });
    read[url] = 0;
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        const chunk = sent === 0 ? (() => { const b = new Uint8Array(16384); b.set(png(size[0], size[1])); return b; })() : new Uint8Array(16384);
        sent += chunk.length;
        read[url] = sent;
        c.enqueue(chunk);
        if (sent >= 1024 * 1024) c.close();
      },
    });
    return new Response(body, { status: 200 });
  }) as typeof fetch;
  return { fetchImpl, asked, read };
}

function fakeEngine() {
  const calls: Array<Record<string, unknown> | undefined> = [];
  const engine = {
    createImageBitmap: async (_img: unknown, options?: Record<string, unknown>) => {
      calls.push(options);
      return {} as ImageBitmap;
    },
    caps: { maxTextureSize: 16384 },
    getCaps() {
      return this.caps;
    },
  };
  return { engine, calls };
}

const card = (w: number, h: number): number => w * h * 4 * (4 / 3);

describe('linked pictures (test 5)', () => {
  it('are read from their headers before the model loads, and a shared one is counted once', async () => {
    const server = pictures({
      'http://w.example/city/tex/a.png': [4096, 4096],
      'http://w.example/city/tex/b.png': [1024, 1024],
      'http://w.example/city/tex/c.png': [2048, 2048],
    });
    const { engine } = fakeEngine();
    const budget = installTextureBudget(engine, () => ({ ceiling: 0, budgetBytes: 2048 * MB }));
    const world: WorldTextures = { bytes: 0, counted: new Set() };
    const one = await budgetModel({ bytes: glbLinked(['tex/a.png', 'tex/b.png'], 1000), url: 'http://w.example/city/a.glb', world, budget, fetchImpl: server.fetchImpl });
    const two = await budgetModel({ bytes: glbLinked(['tex/a.png', 'tex/c.png'], 1000), url: 'http://w.example/city/b.glb', world, budget, fetchImpl: server.fetchImpl });
    expect(world.bytes).toBeCloseTo(card(4096, 4096) + card(1024, 1024) + card(2048, 2048) + 24_000, -3);
    expect(server.asked.filter((u) => u.endsWith('/a.png'))).toHaveLength(1);
    for (const n of Object.values(server.read)) expect(n).toBeLessThanOrEqual(65536 + 16384);
    expect(one?.line).toContain('a.glb');
    expect(one?.line).toMatch(/2 images/);
    expect(two?.line).toMatch(/1 images|1 image/);
  });

  it('a picture that cannot be fetched is not counted, and the model still loads', async () => {
    const server = pictures({ 'http://w.example/city/tex/a.png': [512, 512] });
    const { engine } = fakeEngine();
    const budget = installTextureBudget(engine, () => ({ ceiling: 0, budgetBytes: 2048 * MB }));
    const world: WorldTextures = { bytes: 0, counted: new Set() };
    await budgetModel({ bytes: glbLinked(['tex/a.png', 'tex/missing.png'], 0), url: 'http://w.example/city/a.glb', world, budget, fetchImpl: server.fetchImpl });
    expect(world.bytes).toBeCloseTo(card(512, 512), -2);
  });
});

describe('linked pictures step down (test 6)', () => {
  it('the largest first, planned before they decode', async () => {
    const server = pictures({
      'http://w.example/city/tex/a.png': [4096, 4096],
      'http://w.example/city/tex/b.png': [4096, 4096],
      'http://w.example/city/tex/c.png': [4096, 4096],
      'http://w.example/city/tex/d.png': [1024, 1024],
    });
    const { engine, calls } = fakeEngine();
    const budget = installTextureBudget(engine, () => ({ ceiling: 0, budgetBytes: 100 * MB }));
    const world: WorldTextures = { bytes: 0, counted: new Set() };
    const said = await budgetModel({ bytes: glbLinked(['tex/a.png', 'tex/b.png', 'tex/c.png', 'tex/d.png'], 0), url: 'http://w.example/city/block.glb', world, budget, fetchImpl: server.fetchImpl });
    expect(said?.stepped).toBe(true);
    expect(said?.line).toContain('block.glb');
    expect(said?.line).toMatch(/4096 → 2048/);
    expect(world.bytes).toBeLessThanOrEqual(100 * MB);
    await engine.createImageBitmap(new Blob([png(4096, 4096) as BlobPart]));
    await engine.createImageBitmap(new Blob([png(1024, 1024) as BlobPart]));
    expect(calls[0]).toMatchObject({ resizeWidth: 2048, resizeHeight: 2048 });
    expect(calls[1]?.['resizeWidth']).toBeUndefined();
  });
});

describe('a plan is never raised (test 7)', () => {
  it('a later, roomier plan leaves a picture at the smaller size', async () => {
    const { engine, calls } = fakeEngine();
    const budget = installTextureBudget(engine, () => ({ ceiling: 0, budgetBytes: 2048 * MB }));
    budget.plan(new Map([['4096x4096', { w: 1024, h: 1024 }]]));
    budget.plan(new Map([['4096x4096', { w: 2048, h: 2048 }]]));
    await engine.createImageBitmap(new Blob([png(4096, 4096) as BlobPart]));
    expect(calls[0]).toMatchObject({ resizeWidth: 1024, resizeHeight: 1024 });
  });
});
