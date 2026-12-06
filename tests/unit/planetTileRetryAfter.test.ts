// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A far tile the planet's host is still making. The host answers at once
 * with what it has, and says with `Retry-After` when to ask again; the
 * finished tile comes without it. A host busy saving answers 503 with
 * `Retry-After`. The page draws what it is given, keeps what it draws while
 * it asks again, and stops asking once an answer has no `Retry-After`, or
 * after a bounded number of tries.
 *
 * And the glass a finished far tile carries: per-point opacity in its colours
 * (COLOR_0 with four parts) under a blended material, which the glTF loader
 * must load as see-through.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { StandardMaterial } from '../../src/engine/shaderImports';
import type { VemlPlanet } from '../../src/veml/documentModel';
import { MAX_ASKS_WAITING, MAX_TILE_ASKS_AGAIN, retryAfterMs } from '../../src/scene/planet/retryAfter';

vi.mock('../../src/engine/compileAhead', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/engine/compileAhead')>();
  return { ...real, pipelineWaiting: (_mesh: AbstractMesh) => false };
});
const { createPlanetView } = await import('../../src/scene/planet/planetView');

const R = 25000;
/** Taken before any test sets the clock, so a frame can yield with it either way. */
const realSetTimeout = globalThis.setTimeout;

describe('reading Retry-After', () => {
  const at = (v: string | null) => retryAfterMs({ headers: { get: (n: string) => (n.toLowerCase() === 'retry-after' ? v : null) } });
  it('is whole seconds, as milliseconds', () => {
    expect(at('0')).toBe(0);
    expect(at('5')).toBe(5000);
  });
  it('is nothing when absent, not a whole number, negative, or a date', () => {
    expect(at(null)).toBeNull();
    expect(at('soon')).toBeNull();
    expect(at('-1')).toBeNull();
    expect(at('1.5')).toBeNull();
    expect(at('Wed, 21 Oct 2026 07:28:00 GMT')).toBeNull();
  });
  it('is held to at most fifteen minutes, so a host can pace a cut that is far off', () => {
    expect(at('600')).toBe(600_000);
    expect(at('86400')).toBe(900_000);
  });
});

type Answer = { status: number; retryAfter?: string; etag?: string };

/** A planet of one tile, its answers given by `answer` for each time it is asked. */
async function onePlanet(answer: (n: number) => Answer) {
  return planetOf(1, (_tile, n) => answer(n));
}

/** A planet of `count` far tiles side by side, each answered by `answer(tile, nth time it is asked)`. */
async function planetOf(count: number, answer: (tile: number, n: number) => Answer, given: { tileAnswerMs?: number; holdParses?: number } = {}) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('c', new Vector3(0, 2, 0), scene);
  const leaf = (uri: string) => ({ boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 0, refine: 'REPLACE', content: { uri } });
  const tileset = {
    asset: { version: '1.1' },
    geometricError: 1000,
    root:
      count === 1
        ? leaf('far-0.glb')
        : { boundingVolume: { sphere: [0, 0, 0, R + 100] }, geometricError: 1000, refine: 'REPLACE', children: Array.from({ length: count }, (_, i) => leaf(`far-${i}.glb`)) },
  };
  let asked = 0;
  const askedOf = new Map<number, number>();
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    if (url.endsWith('p.json')) return new Response(JSON.stringify({ format: 'planet/1', terrain: 'terrain/tileset.json' }), { status: 200 });
    if (url.endsWith('tileset.json')) return new Response(JSON.stringify(tileset), { status: 200 });
    asked++;
    const tile = Number(/far-(\d+)\.glb/.exec(url)![1]);
    const n = (askedOf.get(tile) ?? 0) + 1;
    askedOf.set(tile, n);
    const a = answer(tile, n);
    // A host that never answers: the ask ends only when the page lets it go.
    if (a.status === 0) return new Promise<Response>((_, no) => init?.signal?.addEventListener('abort', () => no(new DOMException('let go', 'AbortError'))));
    const headers: Record<string, string> = {};
    if (a.retryAfter !== undefined) headers['Retry-After'] = a.retryAfter;
    if (a.etag !== undefined) headers.ETag = a.etag;
    return new Response(a.status === 200 ? new Uint8Array([1, 2, 3]) : null, { status: a.status, headers });
  };
  let made = 0;
  let parses = 0;
  const { holdParses = 0, ...options } = given;
  const loadGlb = async () => {
    // A tile still being read on the page: its bytes are in, the read never ends.
    if (++parses <= holdParses) await new Promise<never>(() => {});
    const c = new AssetContainer(scene);
    const m = CreateBox(`far-${++made}`, { size: 10 }, scene);
    scene.removeMesh(m);
    const mat = new StandardMaterial('ground', scene);
    scene.removeMaterial(mat);
    m.material = mat;
    m.isReady = () => true;
    c.meshes.push(m);
    c.materials.push(mat);
    return c;
  };
  const planet: VemlPlanet = { src: { raw: 'p.json', resolved: 'https://x.example/p.json' }, radius: R, reach: R, spawn: [0, 0], entries: [], sites: [] };
  const view = await createPlanetView({ scene, camera, planet, fragment: '', fetchImpl, loadGlb, warn: () => {}, ...options });
  const shown = () => view.walkableMeshes().map((m) => m.name);
  const everShownEmptyAfterFirst = { value: false };
  let seenOne = false;
  const frames = async (n: number) => {
    for (let i = 0; i < n; i++) {
      view.tick(16);
      // The real timer, even where a test sets the clock itself: the frame still yields to fetches.
      await new Promise((r) => realSetTimeout(r, 0));
      if (shown().length > 0) seenOne = true;
      else if (seenOne) everShownEmptyAfterFirst.value = true;
    }
  };
  return { view, shown, frames, asked: () => asked, made: () => made, gapped: () => everShownEmptyAfterFirst.value, dispose: () => engine.dispose() };
}

describe('a far tile still being made', () => {
  it('is drawn as given, asked for again, and replaced by the finished tile, which is not asked for again', async () => {
    const p = await onePlanet((n) => (n === 1 ? { status: 200, retryAfter: '0' } : { status: 200 }));
    await p.frames(60);
    expect(p.asked()).toBe(2);
    expect(p.shown()).toEqual(['far-2']);
    expect(p.gapped()).toBe(false);
    await p.frames(60);
    expect(p.asked()).toBe(2);
    p.dispose();
  });

  it('stays drawn while a busy host answers 503 with Retry-After, and is asked for again', async () => {
    const p = await onePlanet((n) => (n === 1 ? { status: 200, retryAfter: '0' } : n === 2 ? { status: 503, retryAfter: '0' } : { status: 200 }));
    await p.frames(90);
    expect(p.asked()).toBe(3);
    expect(p.shown()).toEqual(['far-2']);
    expect(p.gapped()).toBe(false);
    p.dispose();
  });

  it('is treated the same when the host answers 429 with Retry-After, as the planet profile has it: kept drawn, and asked for again when it says', async () => {
    // Drawn, then a 429 to the ask again: what is drawn stays, and it is asked again on the host's word.
    const drawn = await onePlanet((n) => (n === 1 ? { status: 200, retryAfter: '0' } : n === 2 ? { status: 429, retryAfter: '0' } : { status: 200 }));
    await drawn.frames(90);
    expect(drawn.asked()).toBe(3);
    expect(drawn.shown()).toEqual(['far-2']);
    expect(drawn.gapped()).toBe(false);
    drawn.dispose();
    // Not drawn yet, a 429 to the first ask: asked again on the host's word, not after the failed tile's wait.
    const first = await onePlanet((n) => (n === 1 ? { status: 429, retryAfter: '0' } : { status: 200 }));
    await first.frames(10);
    expect(first.asked()).toBe(2);
    expect(first.shown()).toEqual(['far-1']);
    first.dispose();
  });

  it('is asked for again a bounded number of times, however often the host says to', async () => {
    const p = await onePlanet(() => ({ status: 200, retryAfter: '0' }));
    await p.frames(200);
    expect(p.asked()).toBe(1 + MAX_TILE_ASKS_AGAIN);
    expect(p.gapped()).toBe(false);
    p.dispose();
  });

  it('is not asked for again when the answer says nothing of when to', async () => {
    const p = await onePlanet(() => ({ status: 200 }));
    await p.frames(60);
    expect(p.asked()).toBe(1);
    p.dispose();
  });

  it('is not loaded again when the host answers with the same tile, and is still asked for again', async () => {
    const p = await onePlanet((n) => (n < 3 ? { status: 200, retryAfter: '0', etag: '"a"' } : { status: 200, etag: '"b"' }));
    await p.frames(90);
    expect(p.asked()).toBe(3);
    // The first answer and the finished one are loaded; the same tile answered again is not.
    expect(p.made()).toBe(2);
    expect(p.shown()).toEqual(['far-2']);
    expect(p.gapped()).toBe(false);
    p.dispose();
  });

  it('stays drawn through a 304 that says to ask again', async () => {
    const p = await onePlanet((n) => (n === 1 ? { status: 200, retryAfter: '0', etag: '"a"' } : n === 2 ? { status: 304, retryAfter: '0', etag: '"a"' } : { status: 200, etag: '"b"' }));
    await p.frames(90);
    expect(p.asked()).toBe(3);
    expect(p.made()).toBe(2);
    expect(p.shown()).toEqual(['far-2']);
    expect(p.gapped()).toBe(false);
    p.dispose();
  });
});

describe('a host that never answers', () => {
  it('does not keep finer tiles from being asked for: an ask with no answer is let go, and asked again later', async () => {
    // Twenty tiles, the first sixteen asked never answered: as many as are fetched at once.
    let hung = 0;
    const p = await planetOf(20, (_tile, n) => (n === 1 && hung++ < 16 ? { status: 0 } : { status: 200 }), { tileAnswerMs: 30 });
    await p.frames(20);
    await new Promise((r) => setTimeout(r, 120));
    await p.frames(400);
    // Every tile is asked for, and each of the sixteen again once let go.
    expect(p.asked()).toBe(20 + 16);
    expect(p.shown().length).toBe(20);
    p.dispose();
  });
});

describe('a far tile being read on the page', () => {
  it('gives up its place once its bytes are in, so the next tiles are asked for while it is read', async () => {
    // Twenty tiles, the first sixteen read slowly: as many as are fetched at once.
    const p = await planetOf(20, () => ({ status: 200 }), { holdParses: 16 });
    await p.frames(40);
    expect(p.asked()).toBe(20);
    p.dispose();
  });
});

describe('asking again across a planet', () => {
  // The waits are the host's seconds, so these tests set the clock themselves: on a slow machine the frames
  // before the first look would otherwise outlast a one-second wait, and the asks again would already be in.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it(`gives the ${MAX_ASKS_WAITING} places to the shortest waits: a tile due soon is never kept waiting behind ones due in fifteen minutes`, async () => {
    const count = MAX_ASKS_WAITING + 8;
    // The first tiles answered fill every place with fifteen-minute waits; the last say a second.
    const p = await planetOf(count, (tile, n) => (n === 1 ? { status: 200, retryAfter: tile < MAX_ASKS_WAITING ? '900' : '1' } : { status: 200 }));
    await p.frames(40);
    expect(p.asked()).toBe(count);
    await vi.advanceTimersByTimeAsync(1400);
    await p.frames(5);
    expect(p.asked()).toBe(count + 8);
    p.dispose();
  });

  it('asks again for a tile that found no room once room frees, so none is left as first given', async () => {
    const count = MAX_ASKS_WAITING + 8;
    const p = await planetOf(count, (_tile, n) => (n === 1 ? { status: 200, retryAfter: '1' } : { status: 200 }));
    await p.frames(40);
    expect(p.asked()).toBe(count);
    // The first to find room are asked again a second later; those that waited for room, a second after that.
    await vi.advanceTimersByTimeAsync(2400);
    await p.frames(5);
    expect(p.asked()).toBe(2 * count);
    p.dispose();
  });
});

/** A glb of one triangle wearing `glass`, blended, with four-part colours: the last its opacity. */
function glassGlb(): ArrayBuffer {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const colours = new Float32Array([0.5, 0.6, 0.7, 0.25, 0.5, 0.6, 0.7, 0.25, 0.5, 0.6, 0.7, 0.25]);
  const bin = new Uint8Array(positions.byteLength + colours.byteLength);
  bin.set(new Uint8Array(positions.buffer), 0);
  bin.set(new Uint8Array(colours.buffer), positions.byteLength);
  const gltf = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, COLOR_0: 1 }, material: 0 }] }],
    materials: [{ name: 'glass', alphaMode: 'BLEND', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 } }],
    buffers: [{ byteLength: bin.byteLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positions.byteLength },
      { buffer: 0, byteOffset: positions.byteLength, byteLength: colours.byteLength },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC4' },
    ],
  };
  let json = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPad = (4 - (json.length % 4)) % 4;
  json = Uint8Array.from([...json, ...new Array(jsonPad).fill(0x20)]);
  const total = 12 + 8 + json.length + 8 + bin.length;
  const out = new ArrayBuffer(total);
  const v = new DataView(out);
  v.setUint32(0, 0x46546c67, true);
  v.setUint32(4, 2, true);
  v.setUint32(8, total, true);
  v.setUint32(12, json.length, true);
  v.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(out, 20, json.length).set(json);
  v.setUint32(20 + json.length, bin.length, true);
  v.setUint32(24 + json.length, 0x004e4942, true);
  new Uint8Array(out, 28 + json.length, bin.length).set(bin);
  return out;
}

describe('glass on a far tile', () => {
  it('loads see-through: its points’ opacity is used, under a blended material', async () => {
    const { loadGlbContainer } = await import('../../src/engine/gltfChunk');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const container = await loadGlbContainer(glassGlb(), scene, 'glass.glb');
    const glass = container.meshes.find((m) => m.material?.name === 'glass' && m.getTotalVertices() > 0)!;
    expect(glass).toBeDefined();
    expect(glass.hasVertexAlpha).toBe(true);
    expect(glass.material!.needAlphaBlending()).toBe(true);
    const colours = glass.getVerticesData('color')!;
    expect(colours.length).toBe(12);
    expect(colours[3]).toBeCloseTo(0.25);
    engine.dispose();
  });
});
