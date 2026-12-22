// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A light limited to chosen entities (`SetLitEntities`, `GetLitEntities`).
 *
 * A light lights whatever is in its reach. A script may name the entities
 * one of its lights is for: the light then lights those entities and the
 * entities under them, and nothing else. A lamp on a spacecraft lights the
 * craft and leaves the planet behind it as the sun has it.
 *
 * The limit is kept as entity ids and turned into meshes here, again a few
 * times a second, because what an entity draws changes: a model arrives,
 * a part is added, an entity is put under another. A limit that names
 * nothing drawn yet lights nothing, never everything.
 *
 * Only a light a script made is limited: its entity carries the light under
 * its own node. A light a document declares has no such node and is left
 * alone.
 *
 * This loads with the script engine, never before. The scene's own code
 * only says which node is an entity's.
 */
import type { EntityModel } from './modelNodes';

/** The most entities one light is limited to. */
export const LIGHT_REACH_LIMITS = { entities: 64 } as const;
/** The least time between two readings of what the listed entities draw. */
const REREAD_MS = 250;

/** As much of a scene's light as is read and set here. */
interface ReachLight {
  /** The only meshes the light affects; empty for no limit. */
  includedOnlyMeshes: unknown[];
  setEnabled(on: boolean): void;
}

export interface LightReach {
  /**
   * Limits the light of entity `id` to the entities `ids` names and those under them; null takes the limit off.
   * False, with nothing changed, for an entity that is not a light a script made, or a list that is not one of
   * at most the bound of entity ids.
   */
  set(id: string, ids: unknown): boolean;
  /** The ids the light is limited to; null for no limit, or no such light. */
  get(id: string): string[] | null;
  /**
   * Reads again what the listed entities draw, when it was last read long enough ago, or at once when `now` is
   * true. Called every frame.
   */
  refresh(now?: boolean): void;
}

const isLight = (n: unknown): n is ReachLight => !!n && typeof n === 'object' && 'includedOnlyMeshes' in n && 'setEnabled' in n;
const hasChildren = (n: unknown): n is { getChildren(): unknown[] } => !!n && typeof n === 'object' && 'getChildren' in n;
/** A node that is drawn: lights are limited to these. */
const isMesh = (n: unknown): boolean => !!n && typeof n === 'object' && 'getBoundingInfo' in n;

export function createLightReach(modelOf: (id: string) => EntityModel | null, now: () => number = () => Date.now()): LightReach {
  /** Each limited light's entity id, with the entity ids it is limited to. */
  const limits = new Map<string, string[]>();
  let readAt = -Infinity;

  /** The light the entity carries under its own node. */
  const lightOf = (id: string): ReachLight | undefined => {
    const root = modelOf(id)?.root;
    return hasChildren(root) ? root.getChildren().find(isLight) : undefined;
  };
  /** Everything drawn that is the entity's or under it. */
  const meshesOf = (id: string, into: Set<unknown>): void => {
    const walk = (node: unknown): void => {
      if (isMesh(node)) into.add(node);
      if (hasChildren(node)) for (const child of node.getChildren()) walk(child);
    };
    walk(modelOf(id)?.root);
  };
  /** Puts the light's limit into effect; false when the entity no longer carries a light. */
  const apply = (id: string, ids: readonly string[]): boolean => {
    const light = lightOf(id);
    if (!light) return false;
    const meshes = new Set<unknown>();
    for (const target of ids) meshesOf(target, meshes);
    const held = light.includedOnlyMeshes;
    // Set only on a change: the engine works out again which lights reach which mesh each time it is.
    if (held.length !== meshes.size || held.some((mesh) => !meshes.has(mesh))) light.includedOnlyMeshes = [...meshes];
    // With no mesh the engine would read "no limit": the light is switched off instead, under its entity's own
    // switch, which a script's SetVisibility still turns.
    light.setEnabled(meshes.size > 0);
    return true;
  };

  return {
    set(id, ids) {
      const light = lightOf(id);
      if (!light) return false;
      if (ids === null) {
        if (limits.delete(id)) {
          light.includedOnlyMeshes = [];
          light.setEnabled(true);
        }
        return true;
      }
      if (!Array.isArray(ids) || ids.length > LIGHT_REACH_LIMITS.entities || !ids.every((v) => typeof v === 'string' && v.length > 0 && v.length <= 256)) return false;
      const list = [...new Set(ids as string[])];
      limits.set(id, list);
      readAt = now();
      return apply(id, list);
    },
    get(id) {
      const list = limits.get(id);
      return list && lightOf(id) ? [...list] : null;
    },
    refresh(atOnce = false) {
      if (limits.size === 0 || (!atOnce && now() - readAt < REREAD_MS)) return;
      readAt = now();
      for (const [id, ids] of limits) if (!apply(id, ids)) limits.delete(id);
    },
  };
}
