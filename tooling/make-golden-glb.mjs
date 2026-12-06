// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Generate the checked-in golden-material GLB fixtures.
 *
 * Zero-dependency (Node built-ins only), modelled on tooling/make-test-glb.mjs
 * (the box.glb author). Emits into tests/fixtures/assets/:
 *
 *  - golden-materials.glb — a row of boxes, each with a NAMED material
 *    exercising every PBR case: base color, metal/rough (metallic +
 *    dielectric), a normal map, emissive (factor + texture), the three alpha
 *    modes (OPAQUE/MASK/BLEND), and a double-sided material. The material NAMES
 *    are the property-test keys (tests/unit/goldenMaterials.test.ts) — keep them
 *    stable.
 *  - embedded-light.glb — a single box PLUS a KHR_lights_punctual point light,
 *    the fixture proving embedded glb lights are stripped on import
 *    (the world's environment is the only light source).
 *
 * Kept a few KB so they check into the repo cheaply. These emitted .glb files
 * ARE the checked-in golden fixtures; this .mjs is authoring provenance.
 *
 * Run: `node tooling/make-golden-glb.mjs`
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
/** Encode a 2x2 RGBA PNG from four [r,g,b,a] pixels. */
function makePng2x2(px) {
  const w = 2;
  const h = 2;
  const raw = Buffer.alloc(h * (1 + w * 4));
  let o = 0;
  for (let y = 0; y < h; y++) {
    raw[o++] = 0; // filter byte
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
// A flat (tangent-space up) normal map, and a colored emissive map.
const NORMAL_PNG = makePng2x2([
  [128, 128, 255, 255],
  [128, 128, 255, 255],
  [130, 126, 254, 255],
  [126, 130, 254, 255],
]);
const EMISSIVE_PNG = makePng2x2([
  [30, 230, 60, 255],
  [40, 200, 90, 255],
  [20, 240, 50, 255],
  [50, 210, 70, 255],
]);

// --- Box geometry (24 verts, per-face normals + UVs) -----------------------
function makeBoxGeometry() {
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

/** A binary packer: 4-byte-aligned bufferViews into one BIN chunk. */
function makePacker() {
  const parts = [];
  const views = [];
  let offset = 0;
  const align = () => {
    while (offset % 4 !== 0) {
      parts.push(Buffer.from([0]));
      offset += 1;
    }
  };
  return {
    push(buf) {
      align();
      const byteOffset = offset;
      parts.push(buf);
      offset += buf.length;
      views.push({ byteOffset, byteLength: buf.length });
      return views.length - 1;
    },
    views,
    bin: () => Buffer.concat(parts),
  };
}

/** Assemble a GLB container from a glTF JSON object + its BIN buffer. */
function assembleGlb(gltf, bin) {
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

/** Push the shared box geometry accessors into a packer; returns accessor refs. */
function pushBoxGeometry(packer) {
  const geo = makeBoxGeometry();
  const pos = new Float32Array(geo.positions);
  const nrm = new Float32Array(geo.normals);
  const uv = new Float32Array(geo.uvs);
  const idx = new Uint16Array(geo.indices);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < geo.positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], geo.positions[i + k]);
      max[k] = Math.max(max[k], geo.positions[i + k]);
    }
  }
  const posView = packer.push(Buffer.from(pos.buffer));
  const nrmView = packer.push(Buffer.from(nrm.buffer));
  const uvView = packer.push(Buffer.from(uv.buffer));
  const idxView = packer.push(Buffer.from(idx.buffer));
  return {
    accessors: [
      { bufferView: posView, componentType: 5126, count: pos.length / 3, type: 'VEC3', min, max },
      { bufferView: nrmView, componentType: 5126, count: nrm.length / 3, type: 'VEC3' },
      { bufferView: uvView, componentType: 5126, count: uv.length / 2, type: 'VEC2' },
      { bufferView: idxView, componentType: 5123, count: idx.length, type: 'SCALAR' },
    ],
    bufferViews: [
      { view: posView, target: 34962 },
      { view: nrmView, target: 34962 },
      { view: uvView, target: 34962 },
      { view: idxView, target: 34963 },
    ],
    attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
    indicesAccessor: 3,
  };
}

// ---------------------------------------------------------------------------
// golden-materials.glb — one named material per PBR case.
// ---------------------------------------------------------------------------
function makeGoldenGlb() {
  const packer = makePacker();
  const geo = pushBoxGeometry(packer);
  const normalImgView = packer.push(NORMAL_PNG);
  const emissiveImgView = packer.push(EMISSIVE_PNG);
  const bin = packer.bin();

  // Material list — NAMES are the property-test keys (do not rename).
  const materials = [
    { name: 'base-color', pbrMetallicRoughness: { baseColorFactor: [0.8, 0.1, 0.1, 1], metallicFactor: 0, roughnessFactor: 1 } },
    { name: 'metal-rough-metallic', pbrMetallicRoughness: { baseColorFactor: [0.9, 0.9, 0.95, 1], metallicFactor: 1, roughnessFactor: 0.15 } },
    { name: 'metal-rough-dielectric', pbrMetallicRoughness: { baseColorFactor: [0.2, 0.5, 0.8, 1], metallicFactor: 0, roughnessFactor: 0.9 } },
    { name: 'normal-mapped', pbrMetallicRoughness: { baseColorFactor: [0.7, 0.7, 0.7, 1], metallicFactor: 0.2, roughnessFactor: 0.6 }, normalTexture: { index: 0 } },
    { name: 'emissive', pbrMetallicRoughness: { baseColorFactor: [0.1, 0.1, 0.1, 1], metallicFactor: 0, roughnessFactor: 1 }, emissiveFactor: [0.1, 0.9, 0.2], emissiveTexture: { index: 1 } },
    { name: 'alpha-opaque', alphaMode: 'OPAQUE', pbrMetallicRoughness: { baseColorFactor: [0.3, 0.7, 0.3, 1], metallicFactor: 0, roughnessFactor: 1 } },
    { name: 'alpha-mask', alphaMode: 'MASK', alphaCutoff: 0.5, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 0.5], metallicFactor: 0, roughnessFactor: 1 } },
    { name: 'alpha-blend', alphaMode: 'BLEND', pbrMetallicRoughness: { baseColorFactor: [0.2, 0.4, 1, 0.5], metallicFactor: 0, roughnessFactor: 1 } },
    { name: 'double-sided', doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [0.6, 0.6, 0.2, 1], metallicFactor: 0, roughnessFactor: 1 } },
  ];

  // One mesh + one node per material, sharing the box accessors, translated
  // apart along X so the row is visible in the reviewed capture.
  const meshes = materials.map((m, i) => ({
    name: `mesh-${m.name}`,
    primitives: [{ attributes: geo.attributes, indices: geo.indicesAccessor, material: i }],
  }));
  const nodes = materials.map((m, i) => ({
    name: `node-${m.name}`,
    mesh: i,
    translation: [(i - (materials.length - 1) / 2) * 1.6, 0, 0],
  }));

  const gltf = {
    asset: { version: '2.0', generator: 'webverse-v4 make-golden-glb' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    materials,
    textures: [{ source: 0 }, { source: 1 }],
    images: [
      { bufferView: normalImgView, mimeType: 'image/png' },
      { bufferView: emissiveImgView, mimeType: 'image/png' },
    ],
    accessors: geo.accessors,
    bufferViews: geo.bufferViews
      .map((b) => ({ buffer: 0, byteOffset: packer.views[b.view].byteOffset, byteLength: packer.views[b.view].byteLength, target: b.target }))
      .concat([
        { buffer: 0, byteOffset: packer.views[normalImgView].byteOffset, byteLength: packer.views[normalImgView].byteLength },
        { buffer: 0, byteOffset: packer.views[emissiveImgView].byteOffset, byteLength: packer.views[emissiveImgView].byteLength },
      ]),
    buffers: [{ byteLength: bin.length }],
  };
  return assembleGlb(gltf, bin);
}

// ---------------------------------------------------------------------------
// embedded-light.glb — one box + a KHR_lights_punctual point light.
// ---------------------------------------------------------------------------
function makeEmbeddedLightGlb() {
  const packer = makePacker();
  const geo = pushBoxGeometry(packer);
  const bin = packer.bin();

  const gltf = {
    asset: { version: '2.0', generator: 'webverse-v4 make-golden-glb' },
    extensionsUsed: ['KHR_lights_punctual'],
    extensions: {
      KHR_lights_punctual: {
        lights: [{ type: 'point', name: 'EmbeddedGlbLight', color: [1, 1, 1], intensity: 50 }],
      },
    },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [
      { name: 'LitBox', mesh: 0 },
      {
        name: 'EmbeddedLightNode',
        translation: [0, 2, 0],
        extensions: { KHR_lights_punctual: { light: 0 } },
      },
    ],
    meshes: [
      { name: 'LitBox', primitives: [{ attributes: geo.attributes, indices: geo.indicesAccessor, material: 0 }] },
    ],
    materials: [
      { name: 'lit-box', pbrMetallicRoughness: { baseColorFactor: [0.8, 0.8, 0.8, 1], metallicFactor: 0, roughnessFactor: 0.7 } },
    ],
    accessors: geo.accessors,
    bufferViews: geo.bufferViews.map((b) => ({
      buffer: 0,
      byteOffset: packer.views[b.view].byteOffset,
      byteLength: packer.views[b.view].byteLength,
      target: b.target,
    })),
    buffers: [{ byteLength: bin.length }],
  };
  return assembleGlb(gltf, bin);
}

const assetsDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'fixtures', 'assets');
mkdirSync(assetsDir, { recursive: true });

const golden = makeGoldenGlb();
const goldenPath = resolve(assetsDir, 'golden-materials.glb');
writeFileSync(goldenPath, golden);
console.log(`[make-golden-glb] wrote ${goldenPath} (${golden.length} bytes)`);

const embedded = makeEmbeddedLightGlb();
const embeddedPath = resolve(assetsDir, 'embedded-light.glb');
writeFileSync(embeddedPath, embedded);
console.log(`[make-golden-glb] wrote ${embeddedPath} (${embedded.length} bytes)`);
