// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// A glb with a chosen KHR_lights_punctual light, built from the point-light
// fixture by rewriting only its JSON chunk: a glb is a 12-byte header, then
// length-prefixed JSON and BIN chunks, and the BIN payload is untouched so
// the mesh still loads. Tests use it for the exact shapes an exporter emits.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function readGlbBytes(name: string): Uint8Array {
  return readFileSync(join(process.cwd(), 'tests', 'fixtures', 'assets', name));
}

export function glbWithLight(light: Record<string, unknown>): ArrayBuffer {
  const bytes = readGlbBytes('embedded-light.glb');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength))) as {
    extensions: { KHR_lights_punctual: { lights: unknown[] } };
  };
  json.extensions.KHR_lights_punctual.lights = [light];

  const rest = bytes.subarray(20 + jsonLength);
  let encoded = new TextEncoder().encode(JSON.stringify(json));
  // Chunks are 4-byte aligned, and the JSON chunk pads with spaces.
  while (encoded.length % 4 !== 0) {
    encoded = Uint8Array.from([...encoded, 0x20]);
  }
  const out = new Uint8Array(20 + encoded.length + rest.length);
  out.set(bytes.subarray(0, 20));
  out.set(encoded, 20);
  out.set(rest, 20 + encoded.length);
  const outView = new DataView(out.buffer);
  outView.setUint32(8, out.length, true);
  outView.setUint32(12, encoded.length, true);
  return out.buffer.slice(0, out.length);
}

/** A glb with its JSON chunk changed by `edit`, its binary chunk untouched. */
export function rewriteGlbJson(bytes: Uint8Array, edit: (json: Record<string, unknown>) => void): ArrayBuffer {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength))) as Record<string, unknown>;
  edit(json);
  const rest = bytes.subarray(20 + jsonLength);
  let encoded = new TextEncoder().encode(JSON.stringify(json));
  while (encoded.length % 4 !== 0) {
    encoded = Uint8Array.from([...encoded, 0x20]);
  }
  const out = new Uint8Array(20 + encoded.length + rest.length);
  out.set(bytes.subarray(0, 20));
  out.set(encoded, 20);
  out.set(rest, 20 + encoded.length);
  const outView = new DataView(out.buffer);
  outView.setUint32(8, out.length, true);
  outView.setUint32(12, encoded.length, true);
  return out.buffer.slice(0, out.length);
}

/**
 * The same fixture carrying several lights, each on a node of its own (with a rotation, where given), as an
 * exporter writes a sun and a fill, or a spot and its neighbour.
 */
export function glbWithLights(lights: Array<{ light: Record<string, unknown>; rotation?: [number, number, number, number]; translation?: [number, number, number] }>): ArrayBuffer {
  return rewriteGlbJson(readGlbBytes('embedded-light.glb'), (json) => {
    const nodes = json['nodes'] as Array<Record<string, unknown>>;
    (json['extensions'] as { KHR_lights_punctual: { lights: unknown[] } }).KHR_lights_punctual.lights = lights.map((l) => l.light);
    // The fixture's mesh node stays; its one light node is replaced by one node per light.
    json['nodes'] = [
      nodes[0]!,
      ...lights.map((l, i) => ({
        name: `LightNode${i}`,
        ...(l.rotation ? { rotation: l.rotation } : {}),
        translation: l.translation ?? [0, 2, 0],
        extensions: { KHR_lights_punctual: { light: i } },
      })),
    ];
    json['scenes'] = [{ nodes: (json['nodes'] as unknown[]).map((_, i) => i) }];
  });
}

/**
 * A .glb of one closed ring of 20,480 triangles, about eight units across,
 * with normals and a texture coordinate and one plain material: a model
 * heavy enough to be given paged geometry, small enough to build in a test.
 *
 * `placed` stands a ring at each place given, each a node and a mesh of its
 * own over the one set of vertices; left out, there is one ring at the origin.
 */
export function ringGlb(placed: Array<{ translation?: [number, number, number]; scale?: [number, number, number] }> = [{}]): Uint8Array {
  const [around, across] = [160, 64];
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= around; i++)
    for (let j = 0; j <= across; j++) {
      const a = ((i % around) / around) * Math.PI * 2;
      const b = ((j % across) / across) * Math.PI * 2;
      const r = 1 + 0.02 * Math.sin(a * 9) * Math.cos(b * 7);
      positions.push((3 + r * Math.cos(b)) * Math.cos(a), r * Math.sin(b), (3 + r * Math.cos(b)) * Math.sin(a));
      normals.push(Math.cos(b) * Math.cos(a), Math.sin(b), Math.cos(b) * Math.sin(a));
      uvs.push(i / around, j / across);
    }
  const at = (i: number, j: number): number => i * (across + 1) + j;
  for (let i = 0; i < around; i++)
    for (let j = 0; j < across; j++) indices.push(at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1));
  const arrays: [Float32Array | Uint32Array, string, number, number][] = [
    [new Float32Array(positions), 'VEC3', 5126, 34962],
    [new Float32Array(normals), 'VEC3', 5126, 34962],
    [new Float32Array(uvs), 'VEC2', 5126, 34962],
    [new Uint32Array(indices), 'SCALAR', 5125, 34963],
  ];
  let length = 0;
  const bufferViews = arrays.map(([array, , , target]) => {
    const view = { buffer: 0, byteOffset: length, byteLength: array.byteLength, target };
    length += array.byteLength;
    return view;
  });
  const width: Record<string, number> = { VEC3: 3, VEC2: 2, SCALAR: 1 };
  const accessors = arrays.map(([array, type, componentType], i) => ({
    bufferView: i,
    componentType,
    count: array.length / width[type]!,
    type,
    ...(i === 0 ? { min: [-4.1, -1.1, -4.1], max: [4.1, 1.1, 4.1] } : {}),
  }));
  const json = Buffer.from(
    JSON.stringify({
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: placed.map((_, i) => i) }],
      nodes: placed.map((place, i) => ({ mesh: i, name: i ? `ring${i}` : 'ring', ...place })),
      meshes: placed.map((_, i) => ({
        name: i ? `ring${i}` : 'ring',
        primitives: [{ mode: 4, attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }],
      })),
      materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.5, 0.6, 0.7, 1], metallicFactor: 0, roughnessFactor: 0.8 } }],
      accessors,
      bufferViews,
      buffers: [{ byteLength: length }],
    }),
  );
  const padded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(20);
  head.write('glTF', 0, 'ascii');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(28 + padded.length + length, 8);
  head.writeUInt32LE(padded.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  const binHead = Buffer.alloc(8);
  binHead.writeUInt32LE(length, 0);
  binHead.writeUInt32LE(0x004e4942, 4);
  return new Uint8Array(Buffer.concat([head, padded, binHead, ...arrays.map(([a]) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))]));
}
