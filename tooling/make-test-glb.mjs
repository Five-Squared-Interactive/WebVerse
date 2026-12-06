// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Generate a tiny valid glTF-2.0 GLB fixture for the model-loading tests.
 *
 * Emits `tests/fixtures/assets/box.glb`: a single 1×1×1 textured box (24
 * vertices, 12 triangles) with an embedded 2×2 PNG baseColor texture, a
 * PBR-metallic-roughness material, and both the binary buffer and the image
 * packed into the GLB's single BIN chunk. Zero dependencies (Node built-ins
 * only). Kept a few KB so it checks into the repo cheaply.
 *
 * Run: `node tooling/make-test-glb.mjs`
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// --- Minimal PNG encoder (2x2 RGBA, no external deps) ----------------------
function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return (~c) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function makePng2x2() {
  const w = 2;
  const h = 2;
  const px = [
    [220, 90, 60, 255],
    [80, 160, 220, 255],
    [120, 200, 110, 255],
    [230, 210, 90, 255],
  ];
  // Raw scanlines: each row prefixed with filter byte 0.
  const raw = Buffer.alloc(h * (1 + w * 4));
  let o = 0;
  for (let y = 0; y < h; y++) {
    raw[o++] = 0;
    for (let x = 0; x < w; x++) {
      const c = px[y * w + x];
      raw[o++] = c[0];
      raw[o++] = c[1];
      raw[o++] = c[2];
      raw[o++] = c[3];
    }
  }
  const idat = deflateSync(raw);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// --- Box geometry (24 verts, per-face normals + UVs) -----------------------
function makeBoxGeometry() {
  // 6 faces × 4 verts. Face order: +X,-X,+Y,-Y,+Z,-Z. Unit cube [-0.5,0.5].
  const faces = [
    { n: [1, 0, 0], v: [[0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5], [0.5, -0.5, 0.5]] },
    { n: [-1, 0, 0], v: [[-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5], [-0.5, -0.5, -0.5]] },
    { n: [0, 1, 0], v: [[-0.5, 0.5, -0.5], [-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5]] },
    { n: [0, -1, 0], v: [[-0.5, -0.5, 0.5], [-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5]] },
    { n: [0, 0, 1], v: [[0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, -0.5, 0.5]] },
    { n: [0, 0, -1], v: [[-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5], [0.5, -0.5, -0.5]] },
  ];
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  faces.forEach((f, fi) => {
    for (const vert of f.v) {
      positions.push(...vert);
      normals.push(...f.n);
    }
    uvs.push(0, 0, 0, 1, 1, 1, 1, 0);
    const b = fi * 4;
    indices.push(b, b + 1, b + 2, b, b + 2, b + 3);
  });
  return { positions, normals, uvs, indices };
}

function makeGlb() {
  const geo = makeBoxGeometry();
  const png = makePng2x2();

  const pos = new Float32Array(geo.positions);
  const nrm = new Float32Array(geo.normals);
  const uv = new Float32Array(geo.uvs);
  const idx = new Uint16Array(geo.indices);

  // Bounds for the POSITION accessor min/max (required by the spec).
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < geo.positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], geo.positions[i + k]);
      max[k] = Math.max(max[k], geo.positions[i + k]);
    }
  }

  // Pack BIN: [positions][normals][uvs][indices][png], each 4-byte aligned.
  const parts = [];
  const views = [];
  let offset = 0;
  const align = () => {
    while (offset % 4 !== 0) {
      parts.push(Buffer.from([0]));
      offset += 1;
    }
  };
  const push = (buf) => {
    align();
    const byteOffset = offset;
    parts.push(buf);
    offset += buf.length;
    views.push({ byteOffset, byteLength: buf.length });
    return views.length - 1;
  };
  const posView = push(Buffer.from(pos.buffer));
  const nrmView = push(Buffer.from(nrm.buffer));
  const uvView = push(Buffer.from(uv.buffer));
  const idxView = push(Buffer.from(idx.buffer));
  const imgView = push(png);
  const bin = Buffer.concat(parts);

  const gltf = {
    asset: { version: '2.0', generator: 'webverse-v4 make-test-glb' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'TestBox' }],
    meshes: [
      {
        name: 'TestBox',
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
            indices: 3,
            material: 0,
          },
        ],
      },
    ],
    materials: [
      {
        name: 'BoxMat',
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicFactor: 0,
          roughnessFactor: 0.8,
        },
      },
    ],
    textures: [{ source: 0 }],
    images: [{ bufferView: imgView, mimeType: 'image/png' }],
    accessors: [
      { bufferView: posView, componentType: 5126, count: pos.length / 3, type: 'VEC3', min, max },
      { bufferView: nrmView, componentType: 5126, count: nrm.length / 3, type: 'VEC3' },
      { bufferView: uvView, componentType: 5126, count: uv.length / 2, type: 'VEC2' },
      { bufferView: idxView, componentType: 5123, count: idx.length, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: views[posView].byteOffset, byteLength: views[posView].byteLength, target: 34962 },
      { buffer: 0, byteOffset: views[nrmView].byteOffset, byteLength: views[nrmView].byteLength, target: 34962 },
      { buffer: 0, byteOffset: views[uvView].byteOffset, byteLength: views[uvView].byteLength, target: 34962 },
      { buffer: 0, byteOffset: views[idxView].byteOffset, byteLength: views[idxView].byteLength, target: 34963 },
      { buffer: 0, byteOffset: views[imgView].byteOffset, byteLength: views[imgView].byteLength },
    ],
    buffers: [{ byteLength: bin.length }],
  };

  // --- Assemble GLB container ---
  let json = Buffer.from(JSON.stringify(gltf), 'utf8');
  while (json.length % 4 !== 0) json = Buffer.concat([json, Buffer.from(' ')]);
  let binChunk = bin;
  while (binChunk.length % 4 !== 0) binChunk = Buffer.concat([binChunk, Buffer.from([0])]);

  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // 'glTF'
  header.writeUInt32LE(2, 4); // version
  header.writeUInt32LE(12 + 8 + json.length + 8 + binChunk.length, 8); // total

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(json.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4); // 'JSON'

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binChunk.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4); // 'BIN\0'

  return Buffer.concat([header, jsonHeader, json, binHeader, binChunk]);
}

const outPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'tests',
  'fixtures',
  'assets',
  'box.glb',
);
mkdirSync(dirname(outPath), { recursive: true });
const glb = makeGlb();
writeFileSync(outPath, glb);
console.log(`[make-test-glb] wrote ${outPath} (${glb.length} bytes)`);
