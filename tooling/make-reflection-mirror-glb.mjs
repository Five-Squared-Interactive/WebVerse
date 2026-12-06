// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Generate the checked-in reflection-probe e2e fixture.
 *
 * Zero-dependency (Node built-ins only), modelled on
 * tooling/make-golden-glb.mjs (duplicated helpers rather than importing it —
 * that script runs its emission as top-level side effects, not exports).
 *
 * Emits tests/fixtures/assets/reflection-mirror.glb: a single box with an
 * OPAQUE near-mirror PBR material (metallic=1, roughness=0.05 — chrome by
 * both the metallic AND the roughness path) plus a KHR_lights_punctual point
 * light, so a world declaring `<profile>lighting</profile>` around it
 * delivers exactly one asset light and one mirror-ish material for the
 * reflection probe to capture. The paired fixture (tests/fixtures/reflection-profile.veml)
 * encloses it in an all-one-color room so the probe's captured reflection is
 * unmistakable regardless of which face of the mirror the test samples.
 *
 * Run: `node tooling/make-reflection-mirror-glb.mjs`
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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
// reflection-mirror.glb — one opaque near-mirror box + a KHR point light.
// ---------------------------------------------------------------------------
function makeReflectionMirrorGlb() {
  const packer = makePacker();
  const geo = pushBoxGeometry(packer);
  const bin = packer.bin();

  // The room shell is EMISSIVE (self-lit, independent of the scene's single
  // point light) — deliberately decoupled from direct illumination: a
  // near-mirror-smooth PBR material (the mirror below) also renders a sharp
  // DIRECT specular highlight from any point light bright enough to light a
  // diffuse StandardMaterial wall at this range, which blows out the very
  // reflection this fixture exists to prove. Emissive walls stay reliably
  // red at any light intensity, so the point light only needs to be bright
  // enough to exist (deliver the profile's asset light), not to illuminate.
  const ROOM_MATERIAL = 0;
  const MIRROR_MATERIAL = 1;
  const ROOM_MESH = 0;
  const MIRROR_MESH = 1;

  // Six wall-panel nodes, all sharing the ROOM_MESH geometry (a unit box) via
  // per-node translation/scale — an 8x4x8 m enclosure, floor at local y=0.
  const wallNodes = [
    { name: 'floor', translation: [0, -0.1, 0], scale: [8, 0.2, 8] },
    { name: 'ceiling', translation: [0, 4, 0], scale: [8, 0.2, 8] },
    { name: 'wallNorth', translation: [0, 2, -4], scale: [8, 4, 0.2] },
    { name: 'wallSouth', translation: [0, 2, 4], scale: [8, 4, 0.2] },
    { name: 'wallWest', translation: [-4, 2, 0], scale: [0.2, 4, 8] },
    { name: 'wallEast', translation: [4, 2, 0], scale: [0.2, 4, 8] },
  ].map((n) => ({ ...n, mesh: ROOM_MESH }));

  const mirrorNodeIndex = wallNodes.length; // 6
  const lightNodeIndex = mirrorNodeIndex + 1; // 7

  const gltf = {
    asset: { version: '2.0', generator: 'webverse-v4 make-reflection-mirror-glb' },
    extensionsUsed: ['KHR_lights_punctual'],
    extensions: {
      KHR_lights_punctual: {
        // A modest candela: this light exists to satisfy the lighting
        // profile's ">=1 delivered asset light" gate, not to
        // illuminate — the room reads red from ITS OWN emissive materials
        // regardless. Kept bright enough to still cast a small, honest direct
        // specular glint on the mirror (proving it is a REAL PBR material),
        // without overexposing it.
        lights: [{ type: 'point', name: 'ReflectionRoomLight', color: [1, 1, 1], intensity: 80 }],
      },
    },
    scene: 0,
    scenes: [{ nodes: [...wallNodes.map((_, i) => i), mirrorNodeIndex, lightNodeIndex] }],
    nodes: [
      ...wallNodes,
      { name: 'MirrorBox', mesh: MIRROR_MESH, translation: [0, 1.4, 0], scale: [0.8, 0.8, 0.8] },
      {
        name: 'ReflectionRoomLightNode',
        // Tucked in a corner, away from the mirror's straight-on reflection
        // direction (a corner light is far less likely to land its direct
        // specular highlight square in the camera's view of the mirror).
        translation: [-3, 3.5, -3],
        extensions: { KHR_lights_punctual: { light: 0 } },
      },
    ],
    meshes: [
      { name: 'RoomPanel', primitives: [{ attributes: geo.attributes, indices: geo.indicesAccessor, material: ROOM_MATERIAL }] },
      { name: 'MirrorBox', primitives: [{ attributes: geo.attributes, indices: geo.indicesAccessor, material: MIRROR_MATERIAL }] },
    ],
    materials: [
      {
        name: 'room-red-emissive',
        pbrMetallicRoughness: { baseColorFactor: [0.05, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1 },
        emissiveFactor: [1, 0, 0],
      },
      // White base color: the reflected room color should pass through
      // undistorted rather than be tinted by the mirror's own albedo.
      // metallic=1 + roughness=0.05 reads as "chrome" on BOTH the metallic
      // and the near-smooth-roughness paths (reflectionProbeChunk.ts).
      {
        name: 'mirror',
        pbrMetallicRoughness: {
          baseColorFactor: [1, 1, 1, 1],
          metallicFactor: 1,
          roughnessFactor: 0.05,
        },
      },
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

const mirror = makeReflectionMirrorGlb();
const mirrorPath = resolve(assetsDir, 'reflection-mirror.glb');
writeFileSync(mirrorPath, mirror);
console.log(`[make-reflection-mirror-glb] wrote ${mirrorPath} (${mirror.length} bytes)`);
