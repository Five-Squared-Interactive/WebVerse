// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A set of points read from a glTF 2.0 file (specs/veml/profiles/marks.md,
 * "From a file"): the POINTS primitives of the file's default scene, each
 * placed by its node's transforms, with each point's own colour (`COLOR_0`)
 * and size in pixels (`_SIZE`) where the file carries them.
 *
 * This reads accessors and nothing else: no materials, no textures, no
 * other primitive modes. It reads a binary file (.glb) and a JSON file
 * whose buffers are data URIs. A file that stores its points any other way
 * (a compression extension, sparse accessors, buffers in other files) is
 * refused with a reason, and the caller draws nothing for it.
 *
 * Positions are mirrored on x into the world's left-handed frame, as an
 * asset's are (draft §4.4).
 */

export interface PointsFile {
  /** Three numbers a point. */
  positions: Float64Array;
  /** Four numbers a point where any primitive carries colours, else null. A point without one has alpha -1. */
  colors: Float32Array | null;
  /** One number a point where any primitive carries sizes, else null. A point without one has 0. */
  sizes: Float32Array | null;
}

interface Accessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  normalized?: boolean;
  count: number;
  type: string;
  sparse?: unknown;
}
interface BufferView {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride?: number;
}
interface Node {
  mesh?: number;
  children?: number[];
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
}
interface Gltf {
  asset?: { version?: string };
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: Node[];
  meshes?: { primitives?: { mode?: number; attributes?: Record<string, number>; extensions?: Record<string, unknown> }[] }[];
  accessors?: Accessor[];
  bufferViews?: BufferView[];
  buffers?: { uri?: string; byteLength: number }[];
  extensionsRequired?: string[];
}

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const POINTS_MODE = 0;
/** The deepest a file's nodes may nest: a file that loops is refused, not followed. */
const MAX_DEPTH = 64;

class Refused extends Error {}
const refuse = (why: string): never => {
  throw new Refused(why);
};

function dataUri(uri: string): Uint8Array {
  const m = /^data:[^,]*;base64,(.*)$/s.exec(uri);
  if (!m) return refuse('a buffer in another file');
  const text = atob(m[1]!);
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

function parse(bytes: Uint8Array): { json: Gltf; bin: Uint8Array | null } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength >= 12 && view.getUint32(0, true) === GLB_MAGIC) {
    let json: Gltf | null = null;
    let bin: Uint8Array | null = null;
    let at = 12;
    while (at + 8 <= bytes.byteLength) {
      const length = view.getUint32(at, true);
      const type = view.getUint32(at + 4, true);
      const body = bytes.subarray(at + 8, at + 8 + length);
      if (body.byteLength < length) refuse('a chunk cut short');
      if (type === CHUNK_JSON && !json) json = JSON.parse(new TextDecoder().decode(body)) as Gltf;
      else if (type === CHUNK_BIN && !bin) bin = body;
      at += 8 + length;
    }
    return json ? { json, bin } : refuse('no JSON chunk');
  }
  return { json: JSON.parse(new TextDecoder().decode(bytes)) as Gltf, bin: null };
}

/** Column-major 4x4, as glTF writes a node's matrix. */
type Mat = number[];
const IDENTITY: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function multiply(a: Mat, b: Mat): Mat {
  const out = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  return out;
}

function local(node: Node): Mat {
  if (Array.isArray(node.matrix) && node.matrix.length === 16) return node.matrix;
  const [tx = 0, ty = 0, tz = 0] = node.translation ?? [];
  const [x = 0, y = 0, z = 0, w = 1] = node.rotation ?? [];
  const [sx = 1, sy = 1, sz = 1] = node.scale ?? [];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

/**
 * The points of a glTF file, or a refusal saying why it holds none this
 * reader can give. `most` bounds how many points are read.
 */
export function readPointsFile(bytes: Uint8Array, most: number): PointsFile | { refused: string } {
  try {
    const { json, bin } = parse(bytes);
    if (!json.asset?.version?.startsWith('2.')) refuse('not glTF 2.0');
    if (json.extensionsRequired?.length) refuse(`the extension ${json.extensionsRequired[0]}`);
    const buffers = (json.buffers ?? []).map((b, i) => (b.uri === undefined ? (i === 0 && bin ? bin : refuse('a buffer with no bytes')) : dataUri(b.uri)));

    const read = (index: number, components: number): { count: number; at: (i: number, k: number) => number } => {
      const a = json.accessors?.[index] ?? refuse('a missing accessor');
      if (a.sparse) refuse('a sparse accessor');
      if (COMPONENTS[a.type] === undefined || COMPONENTS[a.type]! < components) refuse(`an accessor of ${a.type}`);
      const bv = json.bufferViews?.[a.bufferView ?? -1] ?? refuse('an accessor with no buffer view');
      const buffer = buffers[bv.buffer] ?? refuse('a missing buffer');
      const size = a.componentType === 5126 ? 4 : a.componentType === 5123 ? 2 : a.componentType === 5121 ? 1 : refuse(`component type ${a.componentType}`);
      const width = COMPONENTS[a.type]!;
      const stride = bv.byteStride && bv.byteStride > 0 ? bv.byteStride : size * width;
      const start = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
      if (a.count > 0 && start + stride * (a.count - 1) + size * width > buffer.byteLength) refuse('an accessor past its buffer');
      const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
      const scale = a.normalized ? (size === 1 ? 1 / 255 : 1 / 65535) : 1;
      return {
        count: a.count,
        at: (i, k) => {
          const o = start + i * stride + k * size;
          return size === 4 ? view.getFloat32(o, true) : (size === 2 ? view.getUint16(o, true) : view.getUint8(o)) * scale;
        },
      };
    };

    const positions: number[] = [];
    const colors: number[] = [];
    const sizes: number[] = [];
    let anyColor = false;
    let anySize = false;

    const visit = (index: number, parent: Mat, depth: number): void => {
      if (depth > MAX_DEPTH) refuse('nodes nested too deep');
      const node = json.nodes?.[index];
      if (!node) return;
      const world = multiply(parent, local(node));
      for (const prim of json.meshes?.[node.mesh ?? -1]?.primitives ?? []) {
        if ((prim.mode ?? 4) !== POINTS_MODE) continue;
        if (prim.extensions && Object.keys(prim.extensions).length > 0) refuse(`the extension ${Object.keys(prim.extensions)[0]}`);
        const at = prim.attributes ?? {};
        if (at['POSITION'] === undefined) continue;
        const p = read(at['POSITION'], 3);
        const c = at['COLOR_0'] === undefined ? null : read(at['COLOR_0'], 3);
        const cWide = c !== null && json.accessors![at['COLOR_0']!]!.type === 'VEC4';
        const s = at['_SIZE'] === undefined ? null : read(at['_SIZE'], 1);
        if (positions.length / 3 + p.count > most) refuse(`more than ${most} points`);
        anyColor ||= c !== null;
        anySize ||= s !== null;
        for (let i = 0; i < p.count; i++) {
          const x = p.at(i, 0);
          const y = p.at(i, 1);
          const z = p.at(i, 2);
          // Placed by its node, then mirrored on x into the left-handed frame.
          positions.push(-(world[0]! * x + world[4]! * y + world[8]! * z + world[12]!), world[1]! * x + world[5]! * y + world[9]! * z + world[13]!, world[2]! * x + world[6]! * y + world[10]! * z + world[14]!);
          if (c && i < c.count) colors.push(c.at(i, 0), c.at(i, 1), c.at(i, 2), cWide ? c.at(i, 3) : 1);
          else colors.push(0, 0, 0, -1);
          sizes.push(s && i < s.count ? s.at(i, 0) : 0);
        }
      }
      for (const child of node.children ?? []) visit(child, world, depth + 1);
    };
    const scene = json.scenes?.[json.scene ?? 0];
    for (const root of scene?.nodes ?? []) visit(root, IDENTITY, 0);

    return { positions: Float64Array.from(positions), colors: anyColor ? Float32Array.from(colors) : null, sizes: anySize ? Float32Array.from(sizes) : null };
  } catch (err) {
    return { refused: err instanceof Refused ? err.message : `not a glTF file (${err instanceof Error ? err.message : String(err)})` };
  }
}
