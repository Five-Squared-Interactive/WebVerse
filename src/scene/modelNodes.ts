// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The nodes of an entity's model, found and moved by name (script interface
 * §2.3).
 *
 * A model's file names its nodes. A script moves one by that name, in the
 * node's parent's terms, as the file itself gives a node's translation and
 * rotation, so the numbers a script sets are the numbers a model's author
 * reads in their own tool.
 *
 * Which nodes are an entity's is decided here, by where they sit: under the
 * entity's own node, and not under the node of another entity carried on
 * it. The entity's own node is not one (the entity's position and rotation
 * move that), and neither is the wrapper a loader puts a model in, which
 * turns the model to the scene's axes and must stay as it was made.
 *
 * The same nodes are shown, hidden and given a glow by name. A glow is set
 * on the node's own surface and on no other node's, so a material the
 * model shares between nodes is copied for the node before it is changed.
 *
 * This loads with the script engine, never before: a world whose scripts
 * move no nodes pays nothing for it, and the scene's own code only says
 * which node is an entity's and which nodes are other entities'.
 */
import type { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';

/**
 * The most nodes of one model a script reaches by name, how far from its parent one may be put, and the
 * greatest strength a node's glow is given.
 */
export const MODEL_NODE_LIMITS = { nodes: 1024, reach: 1_000_000, glow: 1000 } as const;
/** The loader's wrapper around a model. */
const WRAPPER = '__root__';
/** The least time between two walks of a model for a name it did not have. */
const REREAD_MS = 250;

/** As much of a scene's node as is read and set here. */
export interface ModelNode {
  name: string;
  position: Vector3;
  rotation: Vector3;
  rotationQuaternion: Quaternion | null;
  getChildren(): unknown[];
  isDisposed(): boolean;
  /** Whether the node itself is switched on (`false`: whatever its parents are), and the switch. */
  isEnabled(checkAncestors?: boolean): boolean;
  setEnabled(on: boolean): void;
}

/** A colour's three parts, each 0 to 1. */
export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** A node's glow: the colour its surface gives off, and how many times over. */
export interface NodeEmissive {
  color: Rgb;
  strength: number;
}

/** As much of a material as a glow reads and sets. One without `emissiveIntensity` has no strength of its own. */
interface GlowMaterial {
  name: string;
  emissiveColor: Rgb & { set(r: number, g: number, b: number): unknown };
  emissiveIntensity?: number;
  clone(name: string): GlowMaterial | null;
  dispose(forceDisposeEffect?: boolean, forceDisposeTextures?: boolean): void;
}

/** A node drawn with a material: a mesh. */
interface Surface {
  name: string;
  material: GlowMaterial | null;
  onDisposeObservable: { add(fn: () => void): unknown };
}

/** An entity's own node, and the nodes that are entities' own: what the scene says of a model. */
export interface EntityModel {
  root: unknown;
  entityRoots(): Iterable<unknown>;
}

export interface NodeTransform {
  position: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number; w: number };
}

export interface ModelNodes {
  /** The names of the nodes of the entity's own model, each once, in the model's order. */
  names(id: string): string[];
  /** A node's place and turn in its parent's terms; null for no such node. */
  get(id: string, name: unknown): NodeTransform | null;
  /**
   * Places and turns a node; null leaves that half as it was. False, with nothing changed, for no such node,
   * numbers that are not finite, a place past the bound, a turn of no length, or nothing to set.
   */
  set(id: string, name: unknown, position: unknown, rotation: unknown): boolean;
  /** Whether the node itself is shown, whatever is hidden above it; null for no such node. */
  visible(id: string, name: unknown): boolean | null;
  /** Shows or hides a node and what hangs from it. False, with nothing changed, for no such node or an `on` that is not a boolean. */
  show(id: string, name: unknown, on: unknown): boolean;
  /** The glow of the node's own surface; null for no such node, or one with no surface of its own. */
  emissive(id: string, name: unknown): NodeEmissive | null;
  /**
   * Sets the glow of the node's own surface, and of no other node's; null leaves that half as it was. False,
   * with nothing changed, for no such node, one with no surface of its own, a colour part outside 0 to 1, a
   * strength below 0 or past the bound, or nothing to set.
   */
  setEmissive(id: string, name: unknown, color: unknown, strength: unknown): boolean;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** A node that can be placed and turned. */
const placeable = (n: unknown): n is ModelNode => !!n && typeof n === 'object' && 'position' in n && 'rotationQuaternion' in n && 'getChildren' in n;

/**
 * The nodes under `root`, by name: the first of each name in the order the model holds them, at most the
 * bound. Nothing under another entity's own node is among them.
 */
export function modelNodesOf(model: EntityModel): Map<string, ModelNode> {
  const others = new Set(model.entityRoots());
  const found = new Map<string, ModelNode>();
  const walk = (parent: { getChildren(): unknown[] }): void => {
    for (const child of parent.getChildren()) {
      if (found.size >= MODEL_NODE_LIMITS.nodes) return;
      if (others.has(child) || !child || typeof child !== 'object' || !('getChildren' in child)) continue;
      if (placeable(child) && child.name !== '' && child.name !== WRAPPER && !found.has(child.name)) found.set(child.name, child);
      walk(child as { getChildren(): unknown[] });
    }
  };
  if (placeable(model.root)) walk(model.root);
  return found;
}

export function createModelNodes(modelOf: (id: string) => EntityModel | null, now: () => number = () => Date.now()): ModelNodes {
  // Each model's nodes as last read. A name not found is looked for again, since a model's file may have been
  // replaced, but no more often than REREAD_MS: a script that asks every frame for a node that is not there
  // does not walk the model every frame.
  const read = new WeakMap<object, { nodes: Map<string, ModelNode>; at: number }>();
  /** Each surface whose glow was set, with the copy of its material made for it. */
  const copies = new WeakMap<object, GlowMaterial>();
  const walk = (model: EntityModel): Map<string, ModelNode> => {
    const nodes = modelNodesOf(model);
    if (model.root && typeof model.root === 'object') read.set(model.root, { nodes, at: now() });
    return nodes;
  };
  const find = (id: string, name: unknown): ModelNode | undefined => {
    const model = modelOf(id);
    if (!model || typeof name !== 'string' || !model.root || typeof model.root !== 'object') return undefined;
    const last = read.get(model.root);
    let node = last?.nodes.get(name);
    if (node?.isDisposed() || (!node && (!last || now() - last.at >= REREAD_MS))) node = walk(model).get(name);
    return node && !node.isDisposed() ? node : undefined;
  };

  return {
    names(id) {
      const model = modelOf(id);
      return model ? [...walk(model).keys()] : [];
    },
    get(id, name) {
      const node = find(id, name);
      if (!node) return null;
      const q = node.rotationQuaternion ?? node.rotation.toQuaternion();
      return { position: { x: node.position.x, y: node.position.y, z: node.position.z }, rotation: { x: q.x, y: q.y, z: q.z, w: q.w } };
    },
    set(id, name, position, rotation) {
      const p = position === null || position === undefined ? null : (position as Record<string, unknown>);
      const r = rotation === null || rotation === undefined ? null : (rotation as Record<string, unknown>);
      if (!p && !r) return false;
      if (p && !(typeof p === 'object' && [p.x, p.y, p.z].every((v) => finite(v) && Math.abs(v) <= MODEL_NODE_LIMITS.reach))) return false;
      let length = 0;
      if (r) {
        if (!(typeof r === 'object' && finite(r.x) && finite(r.y) && finite(r.z) && finite(r.w))) return false;
        length = Math.hypot(r.x, r.y, r.z, r.w);
        if (!(length > 1e-9) || !Number.isFinite(length)) return false;
      }
      const node = find(id, name);
      if (!node) return false;
      if (p) node.position.set(p.x as number, p.y as number, p.z as number);
      if (r) {
        const q = node.rotationQuaternion ?? (node.rotationQuaternion = node.rotation.toQuaternion());
        q.set((r.x as number) / length, (r.y as number) / length, (r.z as number) / length, (r.w as number) / length);
      }
      return true;
    },
    visible(id, name) {
      const node = find(id, name);
      return node ? node.isEnabled(false) : null;
    },
    show(id, name, on) {
      const node = typeof on === 'boolean' ? find(id, name) : undefined;
      if (!node) return false;
      node.setEnabled(on as boolean);
      return true;
    },
    emissive(id, name) {
      const material = surfacesOf(id, name)[0]?.material;
      if (!material) return null;
      const { r, g, b } = material.emissiveColor;
      return { color: { r, g, b }, strength: material.emissiveIntensity ?? 1 };
    },
    setEmissive(id, name, color, strength) {
      const c = color === null || color === undefined ? null : (color as Record<string, unknown>);
      const s = strength === null || strength === undefined ? null : strength;
      if (!c && s === null) return false;
      if (c && !(typeof c === 'object' && [c.r, c.g, c.b].every((v) => finite(v) && v >= 0 && v <= 1))) return false;
      if (s !== null && !(finite(s) && s >= 0 && s <= MODEL_NODE_LIMITS.glow)) return false;
      const surfaces = surfacesOf(id, name);
      for (const surface of surfaces) {
        const material = ownMaterial(surface);
        if (material.emissiveIntensity !== undefined) {
          if (c) material.emissiveColor.set(c.r as number, c.g as number, c.b as number);
          if (s !== null) material.emissiveIntensity = s;
        } else {
          // No strength of its own: the colour carries it.
          const base = (c ?? material.emissiveColor) as Rgb;
          const times = s ?? 1;
          material.emissiveColor.set(base.r * times, base.g * times, base.b * times);
        }
      }
      return surfaces.length > 0;
    },
  };

  /**
   * The node's own surfaces: the node itself where it is a mesh, and the primitives a loader hangs from a node
   * whose mesh has several (named after the node). Nothing else under the node is one, and no other entity's
   * own node is, whatever it is named.
   */
  function surfacesOf(id: string, name: unknown): Array<Surface & { material: GlowMaterial }> {
    const node = find(id, name);
    if (!node) return [];
    const others = new Set(modelOf(id)?.entityRoots() ?? []);
    const primitive = `${node.name}_primitive`;
    const mine = [node as unknown, ...node.getChildren().filter((child) => !others.has(child) && String((child as { name?: unknown } | null)?.name).startsWith(primitive))];
    return mine.filter((n): n is Surface & { material: GlowMaterial } => {
      const material = (n as Partial<Surface> | null)?.material;
      return !!material && typeof material === 'object' && 'emissiveColor' in material && typeof material.clone === 'function';
    });
  }

  /**
   * The surface's material, as a copy that is this surface's alone: a model shares one material between the
   * nodes that look alike, and a glow set on one of them is not the others'. Copied once, and let go with the
   * surface.
   */
  function ownMaterial(surface: Surface & { material: GlowMaterial }): GlowMaterial {
    if (copies.get(surface) === surface.material) return surface.material;
    const copy = surface.material.clone(`${surface.material.name}:${surface.name}`);
    if (!copy) return surface.material;
    copies.set(surface, copy);
    surface.material = copy;
    surface.onDisposeObservable.add(() => copy.dispose(false, true));
    return copy;
  }
}
