// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A hole in what an entity draws (script interface §2.8): `SetHole`,
 * `ClearHole`.
 *
 * A script names a box in an entity's own frame, and nothing of the
 * entity's own models is drawn inside it. It is for one thing drawn over
 * another of the same place: a globe opened where finer ground is laid on
 * it, so the globe's coarse triangles do not poke through.
 *
 * The box is a few numbers. Each material the entity's meshes are drawn
 * with is given a part (gridLookChunk.ts) that asks, for every mesh it
 * draws, which hole that mesh is in, and is answered here by walking up
 * from the mesh to the first entity above it. So moving the hole changes
 * numbers and nothing else; a model that arrives later is found on the next
 * look; and a material two entities share holes only the meshes of the
 * entity whose hole it is.
 *
 * A hole may be set before its entity's model has arrived: a script makes
 * an entity and opens it in the same breath, and the model lands later. The
 * hole is kept for it and opened as it lands.
 *
 * Only what is drawn changes. What is solid, and what a pointer finds, are
 * as they were.
 *
 * This loads with the script engine. The material's part is fetched with
 * the first hole a world asks for.
 */
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { GridLookModule, HoleState } from './gridLookChunk';
import type { EntityModel } from './modelNodes';

/** The greatest half width, half height or depth of a hole, and how far from the entity's origin its middle may be. */
export const HOLE_LIMITS = { half: 100_000_000, reach: 1_000_000_000 } as const;
/** The least time between two looks for meshes that arrived after a hole was set. */
const RELOOK_MS = 250;

export interface ModelHoles {
  /**
   * Opens a hole in what entity `id` draws, in place of any it had: a box about `center`, turned by `rotation`,
   * `halfX` and `halfY` to each side across it and `depth` to each side through it. A null rotation is no turn; a
   * null depth is the greater of the two halves. A `shape` of 'round' makes it the ellipse that fits the box across
   * it, as deep; 'box', or none, the box. False, with the hole it had kept, for no such entity, numbers that are
   * not a box, or any other shape.
   */
  set(id: string, center: unknown, rotation: unknown, halfX: unknown, halfY: unknown, depth: unknown, shape?: unknown): boolean;
  /** Takes the entity's hole away. False for no such entity. */
  clear(id: string): boolean;
  /** The hole a mesh is drawn with: that of the first entity at or above it. Null for none. */
  holeFor(mesh: AbstractMesh): HoleState | null;
  /** Finds meshes that arrived since the last look, when it was long enough ago, or at once when `now` is true. Called every frame. */
  refresh(now?: boolean): void;
  /** Resolves once every hole asked for so far is in place. */
  settled(): Promise<void>;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const hasChildren = (n: unknown): n is { getChildren(): unknown[] } => !!n && typeof n === 'object' && 'getChildren' in n;
const drawn = (n: unknown): n is AbstractMesh => !!n && typeof n === 'object' && 'getBoundingInfo' in n && 'material' in n;

export function createModelHoles(
  modelOf: (id: string) => EntityModel | null,
  warn: (message: string) => void = () => {},
  /** The material's part, fetched once. */
  load: () => Promise<GridLookModule> = () => import('./gridLookChunk'),
  now: () => number = () => Date.now(),
  /** Whether an entity has been made whose model has not arrived yet. */
  awaited: (id: string) => boolean = () => false,
): ModelHoles {
  /** The holes set for entities whose models are still on their way, opened as each lands. */
  const waiting = new Map<string, Omit<HoleState, 'root'>>();
  /** Each holed entity's own node, with its hole. The shader's part reads the hole's numbers as a mesh is drawn. */
  const holes = new Map<unknown, HoleState>();
  const ids = new Map<string, unknown>();
  /** The materials already given the part. */
  const parted = new WeakSet<object>();
  /** Every entity's own node, as last read: where a walk up from a mesh stops. */
  let roots = new Set<unknown>();
  let look: GridLookModule | undefined;
  let loading: Promise<void> | undefined;
  let lookedAt = -Infinity;
  const told = new Set<string>();

  const holeFor = (mesh: AbstractMesh): HoleState | null => {
    for (let node: unknown = mesh; node; node = (node as { parent?: unknown }).parent) {
      const hole = holes.get(node);
      if (hole) return hole;
      // Another entity's own node: what hangs from it is that entity's, whatever is above.
      if (roots.has(node)) return null;
    }
    return null;
  };

  /** Gives the part to every material the entity's own meshes are drawn with that has not got it. */
  const part = (id: string): void => {
    const model = modelOf(id);
    if (!model || !look) return;
    roots = new Set(model.entityRoots());
    const walk = (node: unknown): void => {
      if (drawn(node) && node.material && !parted.has(node.material)) {
        parted.add(node.material);
        look!.attachHole(node.material, holeFor);
      }
      if (hasChildren(node)) for (const child of node.getChildren()) if (!roots.has(child)) walk(child);
    };
    walk(model.root);
  };
  const withLook = (run: () => void): void => {
    if (look) return run();
    loading ??= load().then(
      (m) => void (look = m),
      (err: unknown) => warn(`[webverse] hole: the code that draws one did not load, so none is drawn (${err instanceof Error ? err.message : String(err)})`),
    );
    loading = loading.then(() => {
      if (look) run();
    });
  };
  /** Opens the hole of each entity that has landed since it was set, and forgets those whose models never came. */
  const land = (): void => {
    for (const [id, hole] of [...waiting]) {
      const model = modelOf(id);
      if (!model && awaited(id)) continue;
      waiting.delete(id);
      if (!model) continue;
      holes.set(model.root, { root: model.root as TransformNode, ...hole });
      ids.set(id, model.root);
      withLook(() => part(id));
    }
  };
  /** Forgets the holes of entities that have gone. */
  const sweep = (): void => {
    for (const [id, root] of [...ids]) {
      if (modelOf(id)?.root === root) continue;
      ids.delete(id);
      holes.delete(root);
    }
  };

  return {
    set(id, center, rotation, halfX, halfY, depth, shape) {
      const model = modelOf(id);
      if (!model && !awaited(id)) return false;
      const refuse = (why: string): false => {
        if (!told.has(id)) warn(`[webverse] hole: '${id}' was not changed: ${why}. Further refusals for this entity are not shown`);
        told.add(id);
        return false;
      };
      const c = (center && typeof center === 'object' ? center : {}) as Record<string, unknown>;
      if (!finite(c.x) || !finite(c.y) || !finite(c.z) || Math.max(Math.abs(c.x), Math.abs(c.y), Math.abs(c.z)) > HOLE_LIMITS.reach) return refuse('its center is a Vector3 of finite numbers');
      let q: [number, number, number, number] = [0, 0, 0, 1];
      if (rotation !== null && rotation !== undefined) {
        const r = (typeof rotation === 'object' ? rotation : {}) as Record<string, unknown>;
        if (!finite(r.x) || !finite(r.y) || !finite(r.z) || !finite(r.w)) return refuse('its rotation is a Quaternion');
        const length = Math.hypot(r.x, r.y, r.z, r.w);
        if (!(length > 0)) return refuse('its rotation has no length');
        q = [r.x / length, r.y / length, r.z / length, r.w / length];
      }
      const size = (v: unknown): v is number => finite(v) && v > 0 && v <= HOLE_LIMITS.half;
      if (!size(halfX) || !size(halfY)) return refuse(`its half width and half height are each more than 0 and at most ${HOLE_LIMITS.half}`);
      const deep = depth === null || depth === undefined ? Math.max(halfX, halfY) : depth;
      if (!size(deep)) return refuse(`its depth is more than 0 and at most ${HOLE_LIMITS.half}`);
      if (shape !== null && shape !== undefined && shape !== 'box' && shape !== 'round') return refuse("its shape is 'box' or 'round'");
      sweep();
      const hole = { center: [c.x, c.y, c.z] as [number, number, number], rotation: q, half: [halfX, halfY, deep] as [number, number, number], round: shape === 'round' };
      if (!model) {
        // Its model is on its way: kept, and opened as the model lands.
        waiting.set(id, hole);
        return true;
      }
      const root = model.root as TransformNode;
      // Looked up again by the shader's part as each mesh is drawn, so this is all a move is.
      holes.set(root, { root, ...hole });
      ids.set(id, root);
      lookedAt = now();
      withLook(() => part(id));
      return true;
    },
    clear(id) {
      const model = modelOf(id);
      sweep();
      if (!model) return waiting.delete(id) || awaited(id);
      waiting.delete(id);
      holes.delete(model.root);
      ids.delete(id);
      return true;
    },
    holeFor,
    refresh(atOnce = false) {
      if ((ids.size === 0 && waiting.size === 0) || (!atOnce && now() - lookedAt < RELOOK_MS)) return;
      lookedAt = now();
      land();
      if (!look) return;
      sweep();
      for (const id of ids.keys()) part(id);
    },
    settled: () => (loading ?? Promise.resolve()).then(() => undefined),
  };
}
