// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Many copies of one model (script interface §2.7): `SetCopies`,
 * `SetCopiesFrom`.
 *
 * A script gives one array, eleven numbers a copy: where it stands, how it
 * is turned, how large it is, and a tint. The entity's model is then drawn
 * once for each copy, in the entity's own frame, and the array is given
 * again whenever the copies move: a field of rocks that follows the view.
 * One draw serves all of a mesh's copies, so twenty thousand small rocks
 * cost what one does to send.
 *
 * The copies are placed in the entity's frame, not each mesh's: a model's
 * file often wraps its meshes in nodes of its own, turned or moved, and a
 * copy's numbers must mean the same whatever the file did. So each mesh is
 * handed, for every copy, the copy's transform carried into that mesh's own
 * terms.
 *
 * Copies are drawn, and nothing else: nothing stands on them or is stopped
 * by them. The entity's own solid shape stays where the entity is.
 *
 * This loads with the script engine. The engine's part (its instancing) is
 * fetched with the first copies a world asks for.
 */
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { EntityModel } from './modelNodes';

/** The numbers a copy is given as: x, y, z; a quaternion's x, y, z, w; one size for all three axes; red, green, blue. */
export const COPY_FLOATS = 11;
/** The same with a size for each axis in place of the one: thirteen numbers a copy. */
export const COPY_FLOATS_WIDE = 13;
/** The most copies one entity is drawn as, and the most all of a world's entities are together. */
export const COPY_LIMITS = { entity: 32_768, world: 131_072 } as const;

export interface ModelCopies {
  /**
   * Draws the entity's model once for each copy `bytes` holds (32-bit floats, `floats` a copy: eleven, or thirteen
   * with a size for each axis), in place of whatever copies it had; null gives the one model back. False, with
   * what was drawn left as it was, for an entity that draws nothing, bytes that are not a whole number of copies
   * within the bounds, a number that is not finite, a turn of no length, or a size that is not more than 0.
   */
  set(id: string, bytes: Uint8Array | null, floats?: number): boolean;
  /** How many copies the entity is drawn as; 0 for none, which is the one model as it was made. */
  count(id: string): number;
  /** Each copy's tint as the engine is given it: red, green, blue and 1. Null for an entity with no copies. */
  tintsOf(id: string): Float32Array | null;
  /** Resolves once everything asked for so far is drawn. */
  settled(): Promise<void>;
}

interface Copied {
  count: number;
  /** The array as it arrived, kept so that a mesh that comes later is given the same copies. */
  given: Float32Array;
  /** How many numbers a copy is in `given`. */
  floats: number;
  tints: Float32Array;
  /** Each mesh drawn as copies, with the matrices it was handed. */
  meshes: Map<Mesh, Float32Array>;
}

const hasChildren = (n: unknown): n is { getChildren(): unknown[] } => !!n && typeof n === 'object' && 'getChildren' in n;
/** A mesh with something to draw. */
const draws = (n: unknown): n is Mesh => !!n && typeof n === 'object' && 'getTotalVertices' in n && (n as Mesh).getTotalVertices() > 0;

/** `a` times `b` into `out` at `at`: 4 by 4, sixteen numbers in rows, as the engine keeps them. */
function multiplyInto(a: ArrayLike<number>, b: ArrayLike<number>, out: Float32Array, at: number): void {
  for (let r = 0; r < 4; r++) {
    const a0 = a[r * 4]!;
    const a1 = a[r * 4 + 1]!;
    const a2 = a[r * 4 + 2]!;
    const a3 = a[r * 4 + 3]!;
    for (let c = 0; c < 4; c++) out[at + r * 4 + c] = a0 * b[c]! + a1 * b[4 + c]! + a2 * b[8 + c]! + a3 * b[12 + c]!;
  }
}

/**
 * A copy's own transform into `out`: sized, then turned, then placed. A turn of any length is the turn it points
 * to. `wide` reads a size for each axis where there is otherwise one for all three.
 */
function copyMatrix(given: Float32Array, at: number, out: Float32Array, wide: boolean): void {
  let x = given[at + 3]!;
  let y = given[at + 4]!;
  let z = given[at + 5]!;
  let w = given[at + 6]!;
  const length = Math.hypot(x, y, z, w);
  x /= length;
  y /= length;
  z /= length;
  w /= length;
  const sx = given[at + 7]!;
  const sy = wide ? given[at + 8]! : sx;
  const sz = wide ? given[at + 9]! : sx;
  out[0] = (1 - 2 * (y * y + z * z)) * sx;
  out[1] = 2 * (x * y + z * w) * sx;
  out[2] = 2 * (x * z - y * w) * sx;
  out[3] = 0;
  out[4] = 2 * (x * y - z * w) * sy;
  out[5] = (1 - 2 * (x * x + z * z)) * sy;
  out[6] = 2 * (y * z + x * w) * sy;
  out[7] = 0;
  out[8] = 2 * (x * z + y * w) * sz;
  out[9] = 2 * (y * z - x * w) * sz;
  out[10] = (1 - 2 * (x * x + y * y)) * sz;
  out[11] = 0;
  out[12] = given[at]!;
  out[13] = given[at + 1]!;
  out[14] = given[at + 2]!;
  out[15] = 1;
}

export function createModelCopies(
  modelOf: (id: string) => EntityModel | null,
  warn: (message: string) => void = () => {},
  /** The engine's instancing, fetched once. */
  load: () => Promise<unknown> = () => import('./gridLookChunk'),
): ModelCopies {
  const copied = new Map<string, Copied>();
  let worldCopies = 0;
  /** The entities already told of a refusal, so a script that sends a bad array every frame is told once. */
  const told = new Set<string>();
  const refuse = (id: string, why: string): false => {
    if (!told.has(id)) warn(`[webverse] copies: '${id}' was not changed: ${why}. Further refusals for this entity are not shown`);
    told.add(id);
    return false;
  };
  let loaded = false;
  let loading: Promise<void> | undefined;
  const whenLoaded = (run: () => void): void => {
    if (loaded) return run();
    loading ??= load().then(
      () => void (loaded = true),
      (err: unknown) => warn(`[webverse] copies: the code that draws them did not load, so none are drawn (${err instanceof Error ? err.message : String(err)})`),
    );
    loading = loading.then(() => {
      if (loaded) run();
    });
  };

  /** Everything the entity itself draws: under its own node, and not under another entity's. */
  const meshesOf = (id: string): Mesh[] => {
    const model = modelOf(id);
    if (!model) return [];
    const others = new Set<unknown>(model.entityRoots());
    const out: Mesh[] = [];
    const walk = (node: unknown): void => {
      if (draws(node)) out.push(node);
      if (hasChildren(node)) for (const child of node.getChildren()) if (!others.has(child)) walk(child);
    };
    walk(model.root);
    return out;
  };

  /** Hands a mesh its copies: each copy's transform, carried from the entity's frame into the mesh's own. */
  const draw = (id: string, state: Copied, mesh: Mesh): void => {
    const root = modelOf(id)?.root as Mesh | undefined;
    if (!root || mesh.isDisposed()) return;
    mesh.computeWorldMatrix(true);
    // The mesh's place in the entity's frame, and the way back. For the entity's own mesh both are no change.
    const within = mesh === root ? null : mesh.getWorldMatrix().multiply(root.computeWorldMatrix(true).clone().invert());
    const back = within?.clone().invert();
    let matrices = state.meshes.get(mesh);
    const fresh = !matrices || matrices.length !== state.count * 16;
    if (fresh) matrices = new Float32Array(state.count * 16);
    const one = new Float32Array(16);
    const carried = new Float32Array(16);
    const wide = state.floats === COPY_FLOATS_WIDE;
    for (let i = 0; i < state.count; i++) {
      if (!within || !back) {
        copyMatrix(state.given, i * state.floats, matrices!.subarray(i * 16, i * 16 + 16), wide);
        continue;
      }
      copyMatrix(state.given, i * state.floats, one, wide);
      multiplyInto(within.m, one, carried, 0);
      multiplyInto(carried, back.m, matrices!, i * 16);
    }
    if (fresh) {
      state.meshes.set(mesh, matrices!);
      mesh.thinInstanceSetBuffer('matrix', matrices!, 16, false);
      mesh.thinInstanceSetBuffer('color', state.tints, 4, false);
      // Copies stand wherever their numbers put them, so the model's own place says nothing of what is in view.
      mesh.alwaysSelectAsActiveMesh = true;
    } else {
      mesh.thinInstanceBufferUpdated('matrix');
      mesh.thinInstanceBufferUpdated('color');
    }
  };

  const clear = (id: string): void => {
    const state = copied.get(id);
    if (!state) return;
    copied.delete(id);
    worldCopies -= state.count;
    for (const mesh of state.meshes.keys()) {
      if (mesh.isDisposed()) continue;
      mesh.thinInstanceSetBuffer('matrix', null, 16, false);
      mesh.thinInstanceSetBuffer('color', null, 4, false);
      mesh.alwaysSelectAsActiveMesh = false;
    }
  };
  /** An entity that has gone takes its copies with it: its count comes back to the world's. */
  const live = (id: string): Copied | undefined => {
    const state = copied.get(id);
    if (state && !modelOf(id)) {
      copied.delete(id);
      worldCopies -= state.count;
      return undefined;
    }
    return state;
  };
  const sweep = (): void => {
    for (const id of [...copied.keys()]) live(id);
  };

  return {
    set(id, bytes, floats = COPY_FLOATS) {
      if (!modelOf(id)) {
        live(id);
        return false;
      }
      if (bytes === null) {
        whenLoaded(() => clear(id));
        if (!loaded) clear(id);
        return true;
      }
      const state = live(id);
      if (floats !== COPY_FLOATS && floats !== COPY_FLOATS_WIDE) return refuse(id, `a copy is ${COPY_FLOATS} numbers, or ${COPY_FLOATS_WIDE} with a size for each axis`);
      if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0 || bytes.byteLength % (floats * 4) !== 0) {
        return refuse(id, `copies are a Float32Array of ${floats} numbers each: a place, a turn, ${floats === COPY_FLOATS ? 'a size' : 'three sizes'} and a tint`);
      }
      const count = bytes.byteLength / (floats * 4);
      if (count > COPY_LIMITS.entity) return refuse(id, `an entity is drawn as at most ${COPY_LIMITS.entity} copies, not ${count}`);
      sweep();
      if (worldCopies - (state?.count ?? 0) + count > COPY_LIMITS.world) return refuse(id, `its ${count} copies would take this world past ${COPY_LIMITS.world} copies in all`);
      if (meshesOf(id).length === 0) return refuse(id, 'this entity draws nothing to copy');
      const given = new Float32Array(count * floats);
      new Uint8Array(given.buffer).set(bytes);
      let sum = 0;
      for (let i = 0; i < given.length; i++) sum += given[i]! * 0;
      if (sum !== 0) return refuse(id, 'a number is not finite');
      const sizes = floats - 10;
      for (let at = 3; at < given.length; at += floats) {
        if (given[at]! === 0 && given[at + 1]! === 0 && given[at + 2]! === 0 && given[at + 3]! === 0) return refuse(id, 'a turn has no length');
        for (let k = 0; k < sizes; k++) if (!(given[at + 4 + k]! > 0)) return refuse(id, 'a size is not more than 0');
      }
      const next: Copied = state && state.count === count ? state : { count, given, floats, tints: new Float32Array(count * 4).fill(1), meshes: new Map() };
      if (next !== state) {
        // Another count is other buffers: the meshes are handed them afresh.
        if (state) worldCopies -= state.count;
        worldCopies += count;
        copied.set(id, next);
      }
      next.given = given;
      next.floats = floats;
      for (let i = 0; i < count; i++) {
        const at = i * floats + floats - 3;
        next.tints[i * 4] = Math.min(1, Math.max(0, given[at]!));
        next.tints[i * 4 + 1] = Math.min(1, Math.max(0, given[at + 1]!));
        next.tints[i * 4 + 2] = Math.min(1, Math.max(0, given[at + 2]!));
      }
      whenLoaded(() => {
        if (copied.get(id) !== next || next.given !== given) return;
        for (const mesh of meshesOf(id)) draw(id, next, mesh);
      });
      return true;
    },
    count: (id) => live(id)?.count ?? 0,
    tintsOf: (id) => live(id)?.tints ?? null,
    settled: () => (loading ?? Promise.resolve()).then(() => undefined),
  };
}
