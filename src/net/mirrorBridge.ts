// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The mirror bridge — how a sync session draws the other people in a world.
 *
 * A remote visitor is a MIRROR: an entity created through the same factory a
 * script's `CharacterEntity.Create` uses, registry-identical, moved only by
 * the session that created it. The bridge is the plain-data seam between the
 * session (main bundle, Babylon-free) and the scene's entity API: an entity id
 * and a `{x,y,z}` / `{x,y,z,w}` cross, never a node.
 *
 * The isolation that matters: the peer-facing mutators (`moveMirror`,
 * `rotateMirror`, `deleteMirror`, `animateMirror`) apply only to ids the
 * registry marks as mirrors. A locally authored entity is unreachable through
 * this bridge whatever a peer sends — a peer can move only what a peer created.
 */

/** A minimal leveled log sink (the runtime logger; absent → silent). */
export interface NetLog {
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
  debug(...args: unknown[]): void;
}

/**
 * Plain-data value types that cross the sandbox boundary and the wire as
 * own-property-guarded JSON. Structurally compatible with the sandbox
 * `Vec3Like`/`QuatLike` (which carry an index signature), so a pose can flow
 * straight into the entity API.
 */
export interface NetVec3 {
  x: number;
  y: number;
  z: number;
  [key: string]: number;
}
export interface NetQuat {
  x: number;
  y: number;
  z: number;
  w: number;
  [key: string]: number;
}

/** The entity types a mirror may be — the ones worlds use for avatars. */
export type NetEntityType = 'character' | 'mesh' | 'container';

/**
 * The plain-data spec for creating a mirror (registry-identical,
 * spawn-then-visible). Only plain strings and finite numbers — no live node.
 */
export interface NetMirrorSpec {
  type: NetEntityType;
  id: string;
  tag: string;
  position: NetVec3;
  rotation: NetQuat;
  /**
   * The avatar to draw this mirror as: a glb URL, loaded through the same
   * path a script's `CharacterEntity.Create(mesh, …)` takes. Absent → a
   * capsule.
   */
  url?: string;
  /** A name over the head. Presentation only, never an identity. */
  label?: string;
  /** The colour the avatar is drawn in (0..1 channels). Presentation only. */
  tint?: { r: number; g: number; b: number };
  /** The world's `people.label-height` (metres above the feet); absent → just above the head. */
  labelHeight?: number;
  /** Drawn instead when `url` (a world's avatar) cannot be fetched or parsed. */
  fallbackUrl?: string;
  /** Further fallbacks, tried in order after `fallbackUrl`. */
  fallbackUrls?: readonly string[];
}

/**
 * The bridge from a sync session (main bundle, Babylon-free) into the scene's
 * entity API. Built in `worldSession` from the live `entityApi`; absent →
 * presence only, nobody drawn. `describe`/`readTransform` read a LOCAL
 * entity's type and pose (what this visitor announces); the rest is the
 * inbound mirror lifecycle plus the collision guard.
 */
export interface NetEntityBridge {
  /** The local entity's type/tag + LOCAL transform. Null if gone or not an avatar type. */
  describe(entityId: string): { type: NetEntityType; tag: string; position: NetVec3; rotation: NetQuat } | null;
  /** The local entity's CURRENT WORLD transform. Null if gone. */
  readTransform(entityId: string): { position: NetVec3; rotation: NetQuat } | null;
  /** Create a mirror (entity factory, spawn-then-visible). False on collision, duplicate or unsupported type. */
  createMirror(spec: NetMirrorSpec): boolean;
  /** Move a mirror (world position). False for anything that is not a mirror. */
  moveMirror(entityId: string, position: NetVec3): boolean;
  /** Rotate a mirror (world rotation). False for anything that is not a mirror. */
  rotateMirror(entityId: string, rotation: NetQuat): boolean;
  /** Delete a mirror (delete-cascade). False for anything that is not a mirror. */
  deleteMirror(entityId: string): boolean;
  /**
   * Play one of the avatar's clips by name (`idle`, `walk`), stopping the
   * others. False for a mirror with no such clip, a capsule, or a LOCAL
   * entity — a peer never animates what a peer did not create.
   */
  animateMirror(entityId: string, clip: string): boolean;
  /** Whether an id is a live LOCAL entity (registry hit) — the create-collision guard. */
  entityExists(entityId: string): boolean;
}
