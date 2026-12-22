// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A glTF 2.0 file holding points, built in memory for tests: one mesh whose
 * primitive has mode 0 (POINTS), with positions and, where asked, a colour
 * and a size for each point. Written as a binary file or as JSON with its
 * buffer in a data URI.
 */

export interface PointsGlbSpec {
  /** Three numbers a point, right-handed as glTF is. */
  positions: number[];
  /** Three numbers a point, as floats. */
  colors?: number[];
  /** Four bytes a point, normalized. */
  colorBytes?: number[];
  sizes?: number[];
  /** A second POINTS primitive in the same mesh, with positions only. */
  second?: number[];
  /** Adds a triangle primitive to the mesh, which a reader of points ignores. */
  extraTriangles?: boolean;
  nodes?: Record<string, unknown>[];
  roots?: number[];
  required?: string[];
}

function build(spec: PointsGlbSpec): { json: Record<string, unknown>; bin: Uint8Array } {
  const chunks: Uint8Array[] = [];
  const bufferViews: Record<string, unknown>[] = [];
  const accessors: Record<string, unknown>[] = [];
  let offset = 0;
  const add = (bytes: Uint8Array, accessor: Record<string, unknown>): number => {
    const padded = new Uint8Array(Math.ceil(bytes.length / 4) * 4);
    padded.set(bytes);
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length });
    accessors.push({ bufferView: bufferViews.length - 1, ...accessor });
    chunks.push(padded);
    offset += padded.length;
    return accessors.length - 1;
  };
  const floats = (values: number[]): Uint8Array => new Uint8Array(Float32Array.from(values).buffer);

  const count = spec.positions.length / 3;
  const attributes: Record<string, number> = { POSITION: add(floats(spec.positions), { componentType: 5126, count, type: 'VEC3' }) };
  if (spec.colors) attributes['COLOR_0'] = add(floats(spec.colors), { componentType: 5126, count, type: 'VEC3' });
  if (spec.colorBytes) attributes['COLOR_0'] = add(Uint8Array.from(spec.colorBytes), { componentType: 5121, normalized: true, count, type: 'VEC4' });
  if (spec.sizes) attributes['_SIZE'] = add(floats(spec.sizes), { componentType: 5126, count, type: 'SCALAR' });
  const primitives: Record<string, unknown>[] = [{ mode: 0, attributes }];
  if (spec.second) primitives.push({ mode: 0, attributes: { POSITION: add(floats(spec.second), { componentType: 5126, count: spec.second.length / 3, type: 'VEC3' }) } });
  if (spec.extraTriangles) primitives.push({ mode: 4, attributes: { POSITION: add(floats([0, 0, 0, 9, 0, 0, 0, 9, 0]), { componentType: 5126, count: 3, type: 'VEC3' }) } });

  const bin = new Uint8Array(offset);
  let at = 0;
  for (const c of chunks) {
    bin.set(c, at);
    at += c.length;
  }
  const json: Record<string, unknown> = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: spec.roots ?? [0] }],
    nodes: spec.nodes ?? [{ mesh: 0 }],
    meshes: [{ primitives }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: bin.length }],
    ...(spec.required ? { extensionsRequired: spec.required, extensionsUsed: spec.required } : {}),
  };
  return { json, bin };
}

/** The file as a .glb. */
export function pointsGlb(spec: PointsGlbSpec): Uint8Array {
  const { json, bin } = build(spec);
  let text = new TextEncoder().encode(JSON.stringify(json));
  // Chunks are 4-byte aligned, and the JSON chunk pads with spaces.
  if (text.length % 4 !== 0) {
    const padded = new Uint8Array(Math.ceil(text.length / 4) * 4).fill(0x20);
    padded.set(text);
    text = padded;
  }
  const out = new Uint8Array(12 + 8 + text.length + 8 + bin.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, out.length, true);
  view.setUint32(12, text.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  view.setUint32(20 + text.length, bin.length, true);
  view.setUint32(24 + text.length, 0x004e4942, true);
  out.set(bin, 28 + text.length);
  return out;
}

/** The file as .gltf JSON, its buffer in a data URI, or named as another file when `uri` is given. */
export function pointsGltf(spec: PointsGlbSpec, uri?: string): Uint8Array {
  const { json, bin } = build(spec);
  let binary = '';
  for (const b of bin) binary += String.fromCharCode(b);
  (json['buffers'] as Record<string, unknown>[])[0]!['uri'] = uri ?? `data:application/octet-stream;base64,${btoa(binary)}`;
  return new TextEncoder().encode(JSON.stringify(json));
}
