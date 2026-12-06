// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit test for the REAL code-split glTF chunk. Loads the
// checked-in box.glb (tooling/make-test-glb.mjs) through the actual chunk
// under NullEngine — proving the chunk's PBR shader side-effect imports and
// scoped loader registration are correct (the known-geometry glb assert;
// headless WebGL cannot render-check the shaders, so the manifest IS the
// guard, but this at least proves the specifiers RESOLVE and the loader
// materializes the mesh).
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
// Dynamic import ONLY — the gltfChunk is a code-split manifest module
// (lint rule 3: static import would pull the loader + PBR shaders into the
// bundle). The test loads it exactly the way production buildWorld does.
const importGltfChunk = () => import('../../src/engine/gltfChunk');

const projectRoot = process.cwd();

describe('gltfChunk (Story 2.3 AC1)', () => {
  it('loads the checked-in box.glb into a real AssetContainer with a mesh', async () => {
    const { loadGlbContainer } = await importGltfChunk();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const bytes = readFileSync(join(projectRoot, 'tests', 'fixtures', 'assets', 'box.glb'));
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const container = await loadGlbContainer(ab, scene, 'box.glb');
    // A renderable mesh (the box) plus glTF's __root__ transform.
    const renderable = container.meshes.filter((m) => m.getTotalVertices() > 0);
    expect(renderable.length).toBeGreaterThan(0);
    expect(renderable[0]!.getTotalVertices()).toBe(24); // 6 faces x 4 verts
    // Known geometry: the unit box's local bounds are ~1x1x1 (RH->LH is the
    // loader's job; the entity transform sits ABOVE __root__).
    const box = renderable[0]!;
    box.computeWorldMatrix(true);
    const b = box.getBoundingInfo().boundingBox;
    const size = b.maximumWorld.subtract(b.minimumWorld);
    expect(size.x).toBeCloseTo(1, 1);
    expect(size.y).toBeCloseTo(1, 1);
    expect(size.z).toBeCloseTo(1, 1);
    engine.dispose();
  });

  /** A glb of JSON alone: an image linked by a relative uri, and one carried as a data URI. */
  const linkingGlb = (): ArrayBuffer => {
    const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, images: [{ uri: '../../pictures/grass.png' }, { uri: 'data:image/png;base64,AAAA' }] }));
    const padded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
    const head = Buffer.alloc(20);
    head.write('glTF', 0, 'ascii');
    head.writeUInt32LE(2, 4);
    head.writeUInt32LE(20 + padded.length, 8);
    head.writeUInt32LE(padded.length, 12);
    head.writeUInt32LE(0x4e4f534a, 16);
    const b = Buffer.concat([head, padded]);
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  };

  it('resolves a glb’s linked files against the URL its bytes came from, so a picture two tiles in different folders link is one URL', async () => {
    const { loadGlbContainer } = await importGltfChunk();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const seen: string[][] = [];
    for (const tile of ['http://host/terrain/px/5/3_4.glb', 'http://host/terrain/nz/9/100_7.glb']) {
      await loadGlbContainer(linkingGlb(), scene, tile, undefined, {
        baseUrl: tile,
        onGltfJson: (json) => seen.push((json as { images: { uri: string }[] }).images.map((im) => im.uri)),
      });
    }
    expect(seen).toEqual([
      ['http://host/terrain/pictures/grass.png', 'data:image/png;base64,AAAA'],
      ['http://host/terrain/pictures/grass.png', 'data:image/png;base64,AAAA'],
    ]);
    // Without a base, the glb's uris are left as they are.
    let plain: string[] = [];
    await loadGlbContainer(linkingGlb(), scene, 'x.glb', undefined, { onGltfJson: (json) => (plain = (json as { images: { uri: string }[] }).images.map((im) => im.uri)) });
    expect(plain[0]).toBe('../../pictures/grass.png');
    engine.dispose();
  });

  /** A glb holding one textured triangle whose picture is linked by `uri`. */
  const texturedGlb = (uri: string): ArrayBuffer => {
    const bin = Buffer.alloc(60);
    [0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((v, i) => bin.writeFloatLE(v, i * 4));
    [0, 0, 1, 0, 0, 1].forEach((v, i) => bin.writeFloatLE(v, 36 + i * 4));
    const json = Buffer.from(
      JSON.stringify({
        asset: { version: '2.0' },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0 }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
        materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
        textures: [{ source: 0, sampler: 0 }],
        samplers: [{ magFilter: 9728, minFilter: 9728 }],
        images: [{ uri }],
        buffers: [{ byteLength: 60 }],
        bufferViews: [
          { buffer: 0, byteOffset: 0, byteLength: 36 },
          { buffer: 0, byteOffset: 36, byteLength: 24 },
        ],
        accessors: [
          { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
          { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
        ],
      }),
    );
    const padded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
    const head = Buffer.alloc(20);
    head.write('glTF', 0, 'ascii');
    head.writeUInt32LE(2, 4);
    head.writeUInt32LE(20 + padded.length + 8 + bin.length, 8);
    head.writeUInt32LE(padded.length, 12);
    head.writeUInt32LE(0x4e4f534a, 16);
    const binHead = Buffer.alloc(8);
    binHead.writeUInt32LE(bin.length, 0);
    binHead.writeUInt32LE(0x004e4942, 4);
    const b = Buffer.concat([head, padded, binHead, bin]);
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  };
  const PICTURE = 'http://host/terrain/pictures/grass-1a2b.png';
  const pictureBytes = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

  it('fetches a picture two tiles link once, and both tiles draw it from one texture', async () => {
    const { loadGlbContainer, createLinkedPictures } = await importGltfChunk();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const fetched: string[] = [];
    const pictures = createLinkedPictures(async (url) => {
      fetched.push(url);
      return pictureBytes();
    });
    const created = vi.spyOn(engine, 'createTexture');
    const tiles = ['http://host/terrain/px/5/3_4.glb', 'http://host/terrain/nz/9/100_7.glb'];
    const containers = [];
    for (const tile of tiles) {
      containers.push(await loadGlbContainer(texturedGlb('../../pictures/grass-1a2b.png'), scene, tile, undefined, { baseUrl: tile, pictures }));
    }
    expect(fetched).toEqual([PICTURE]);
    // One texture made from the picture (the material's own lookup table is not a picture).
    expect(created.mock.calls.filter((c) => String(c[0]).includes(PICTURE))).toHaveLength(1);
    const [a, b] = containers.map((c) => c.textures[0]!.getInternalTexture());
    expect(a).toBeTruthy();
    expect(a).toBe(b);
    engine.dispose();
  });

  it('keeps a shared picture alive for the tiles still loaded, and loads it again without a fetch once none are', async () => {
    const { loadGlbContainer, createLinkedPictures } = await importGltfChunk();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    let fetches = 0;
    const pictures = createLinkedPictures(async () => {
      fetches++;
      return pictureBytes();
    });
    const load = (tile: string) => loadGlbContainer(texturedGlb('../../pictures/grass-1a2b.png'), scene, tile, undefined, { baseUrl: tile, pictures });
    const first = await load('http://host/terrain/px/5/3_4.glb');
    const second = await load('http://host/terrain/px/5/3_5.glb');
    first.addAllToScene();
    second.addAllToScene();
    const shared = second.textures[0]!.getInternalTexture()!;
    expect(first.textures[0]!.getInternalTexture()).toBe(shared);
    // The engine frees a texture's GPU side when its last user lets go.
    const released = vi.spyOn(engine, '_releaseTexture');
    const freed = () => released.mock.calls.filter(([t]) => t === shared).length;
    first.dispose();
    expect(freed()).toBe(0);
    expect(second.textures[0]!.getInternalTexture()).toBe(shared);
    second.dispose();
    expect(freed()).toBe(1);
    const third = await load('http://host/terrain/px/5/3_6.glb');
    expect(third.textures[0]!.getInternalTexture()).toBeTruthy();
    expect(fetches).toBe(1);
    engine.dispose();
  });

  it('asks again for a picture whose fetch failed', async () => {
    const { loadGlbContainer, createLinkedPictures } = await importGltfChunk();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    let fetches = 0;
    const pictures = createLinkedPictures(async () => {
      fetches++;
      if (fetches === 1) throw new Error('offline');
      return pictureBytes();
    });
    const load = (tile: string) => loadGlbContainer(texturedGlb('../../pictures/grass-1a2b.png'), scene, tile, undefined, { baseUrl: tile, pictures });
    await expect(load('http://host/terrain/px/5/3_4.glb')).rejects.toThrow();
    const again = await load('http://host/terrain/px/5/3_5.glb');
    expect(again.textures[0]!.getInternalTexture()).toBeTruthy();
    expect(fetches).toBe(2);
    engine.dispose();
  });

  it('a file a glb links is asked for as the scene\'s world may ask, whoever the glb belongs to', async () => {
    const { loadGlbContainer } = await importGltfChunk();
    const { ANY_ORIGIN, createWorldRules, setWorldAccess } = await import('../../src/net/worldRequests');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const calls: Array<{ url: string; credentials: RequestCredentials | undefined }> = [];
    setWorldAccess(
      scene,
      createWorldRules({ pageOrigin: 'https://client.example', worldOrigins: [ANY_ORIGIN] }).accessFor('https://evil.example/w.veml', (async (
        input: RequestInfo | URL,
        init?: RequestInit,
      ) => {
        calls.push({ url: String(input), credentials: init?.credentials });
        return new Response(pictureBytes() as unknown as BodyInit, { status: 200 });
      }) as typeof fetch),
    );

    // No shared pictures given: the loader would otherwise fetch the link itself, with the page's cookies.
    const container = await loadGlbContainer(texturedGlb(PICTURE), scene, 'model.glb');

    expect(calls).toEqual([{ url: PICTURE, credentials: 'omit' }]);
    expect(container.textures[0]!.getInternalTexture()).toBeTruthy();

    // A link to the page's own origin is refused, and the model with it.
    await expect(loadGlbContainer(texturedGlb('https://client.example/account/photo.png'), scene, 'thief.glb')).rejects.toThrow();
    expect(calls).toHaveLength(1);
    engine.dispose();
  });
});
