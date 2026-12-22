// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A world's own cameras (script-interface §6.2): what each one is, and the
 * rules on making, moving and showing it.
 *
 * This module holds each camera as plain data and decides every call: the
 * limit of four, which entities a document may use, the ranges, and whether a
 * rectangle may be shown at all. Drawing is the code-split cameras chunk's,
 * loaded on the first `Camera.Create` and never before, so a world that makes
 * no camera fetches and draws nothing for them. The chunk reads the cameras
 * from here every frame.
 *
 * Nothing here hands a script a picture. A camera is a pose, a lens and where
 * it is shown; its output is pixels on the visitor's screen or on the world's
 * own surface, or, captured, a still picture the shell keeps for the visitor
 * to save.
 */
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { Scene } from '@babylonjs/core/scene';
import type { StandardMaterial } from '../../engine/shaderImports';
import type { EntityRegistry } from '../entityRegistry';
import { entityPoseOf, surfaceMeshesOf } from './entitySurfaces';
import type { WorldFrame } from '../worldFrame';

/** The most cameras a world may hold, made by any of its documents. */
export const WORLD_CAMERA_LIMIT = 4;
/** A picture's side on a surface, in texels. */
export const SURFACE_SIZE = { min: 64, max: 2048, default: 512 } as const;
/** How often a camera on a surface is drawn again, each second, unless its script says otherwise. */
export const DEFAULT_RATE = 30;
/** A camera's vertical field of view, in degrees. */
export const CAMERA_FOV = { min: 0.1, max: 170, default: 60 } as const;
/** A captured picture's sides, in pixels: the range, and the size of one whose camera is not shown on an entity. */
export const CAPTURE_SIZE = { min: 64, max: 2048, width: 1280, height: 720 } as const;
/** The planes' ranges, as `hints:view` gives them. */
export const CLIP_RANGE = { near: { min: 0.000001, max: 1000 }, far: { min: 0.01, max: 10_000_000_000 } } as const;
/** On the lowest quality setting a picture is drawn at most this many texels a side, this many times a second. */
export const LOW_QUALITY_DRAW = { side: 512, rate: 10 } as const;
/** In a headset, where every frame is drawn twice and a late one makes people unwell: at most this, this often. */
export const HEADSET_DRAW = { side: 1024, rate: 15 } as const;

/**
 * The size and rate a picture on a surface is actually drawn at: what the world asked, drawn smaller and less often
 * on the lowest quality setting and in a headset (the spec's "MAY draw at less"). The shape is kept, and a still
 * picture (rate 0) stays still.
 */
export function surfaceBudget(
  width: number,
  height: number,
  rate: number,
  o: { low: boolean; presenting: boolean },
): { width: number; height: number; rate: number } {
  const side = Math.min(o.low ? LOW_QUALITY_DRAW.side : SURFACE_SIZE.max, o.presenting ? HEADSET_DRAW.side : SURFACE_SIZE.max);
  const scale = Math.min(1, side / Math.max(width, height));
  const most = Math.min(o.low ? LOW_QUALITY_DRAW.rate : Infinity, o.presenting ? HEADSET_DRAW.rate : Infinity);
  return {
    width: Math.max(SURFACE_SIZE.min, Math.round(width * scale)),
    height: Math.max(SURFACE_SIZE.min, Math.round(height * scale)),
    rate: rate > 0 ? Math.min(rate, most) : 0,
  };
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}
export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export type CameraShown =
  | { kind: 'viewport'; x: number; y: number; width: number; height: number }
  | { kind: 'surface'; entityId: string; material?: string; width: number; height: number };

export interface WorldCameraState {
  readonly id: string;
  /** World coordinates, or the entity's own while attached. */
  position: Vec3;
  rotation: Quat;
  fovDeg: number;
  /** Its own planes; absent, the main view's in force. */
  near?: number;
  far?: number;
  attach: { entityId: string } | null;
  rate: number;
  shown: CameraShown | null;
  /** Bumped by every change, so a still picture (rate 0) is drawn again when what it shows has changed. */
  version: number;
}

/** What the drawing side needs; it disposes with the world. */
export interface WorldCamerasRealizer {
  /** A still picture of what camera `id` sees now, at this size, as an image of `type`; null where it cannot be taken. */
  capture?(id: string, width: number, height: number, type: string): Promise<Blob | null>;
  dispose(): void;
}

export interface WorldCamerasDeps {
  /** Whether `id` names a loaded entity of the calling document (not one an include brought). */
  ownsEntity(id: string): boolean;
  /** Whether the entity has a surface to show a picture on: any, or one whose material is named `material`. */
  hasSurface(id: string, material?: string): boolean;
  /** An entity's pose in world coordinates. */
  entityPose(id: string): { position: Vec3; rotation: Quat } | null;
  /** Whether the visitor is in a headset now. */
  presenting(): boolean;
  /** Whether the calling scripts are the root world's. Only the root world draws on the visitor's view; said every time, never assumed. */
  root: boolean;
  /** Loads the drawing side, handed the cameras to read each frame. */
  load(states: () => readonly WorldCameraState[]): Promise<WorldCamerasRealizer>;
  warn(message: string): void;
}

export type CameraValue = boolean | number | null | Vec3 | Quat;

export interface WorldCameras {
  /** A new camera's id, or null at the limit. */
  create(options: unknown): string | null;
  /** The ids of the cameras made and not removed. */
  all(): string[];
  /** One call on a camera, by name, with its arguments as plain data. */
  call(id: string, method: string, args: readonly unknown[]): CameraValue;
  /**
   * A still picture of what a camera sees now (script-interface §9.4), for the visitor to save. It stays on the
   * shell's side: the script that asked is handed an id for it, never its contents.
   */
  capture(id: string, options: unknown): Promise<{ picture: Blob; width: number; height: number } | null>;
  /** The cameras, as the drawing side reads them. */
  states(): readonly WorldCameraState[];
  /** Whether the drawing side was ever asked for. */
  loaded(): boolean;
  dispose(): void;
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const asVec3 = (v: unknown): Vec3 | null => {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  return finite(o.x) && finite(o.y) && finite(o.z) ? { x: o.x, y: o.y, z: o.z } : null;
};
const asQuat = (v: unknown): Quat | null => {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!(finite(o.x) && finite(o.y) && finite(o.z) && finite(o.w))) return null;
  const len = Math.hypot(o.x, o.y, o.z, o.w);
  return len > 1e-9 ? { x: o.x / len, y: o.y / len, z: o.z / len, w: o.w / len } : null;
};
const IDENTITY: Quat = { x: 0, y: 0, z: 0, w: 1 };

/** A camera's pose in world coordinates, given the pose of what it is attached to. */
export function worldPoseOf(
  state: Pick<WorldCameraState, 'position' | 'rotation' | 'attach'>,
  entityPose: (id: string) => { position: Vec3; rotation: Quat } | null,
): { position: Vec3; rotation: Quat } | null {
  if (!state.attach) return { position: { ...state.position }, rotation: { ...state.rotation } };
  const parent = entityPose(state.attach.entityId);
  if (!parent) return null;
  const parentRot = new Quaternion(parent.rotation.x, parent.rotation.y, parent.rotation.z, parent.rotation.w);
  const local = new Matrix();
  Matrix.ComposeToRef(Vector3.One(), new Quaternion(state.rotation.x, state.rotation.y, state.rotation.z, state.rotation.w), new Vector3(state.position.x, state.position.y, state.position.z), local);
  const world = new Matrix();
  Matrix.ComposeToRef(Vector3.One(), parentRot, new Vector3(parent.position.x, parent.position.y, parent.position.z), world);
  const composed = local.multiply(world);
  const scale = new Vector3();
  const rotation = new Quaternion();
  const position = new Vector3();
  composed.decompose(scale, rotation, position);
  return { position: { x: position.x, y: position.y, z: position.z }, rotation: { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w } };
}

/** What a world's session hands its cameras: the rest is worked out here, in this chunk, not in the session. */
export interface WorldCamerasWorld {
  registry: Pick<EntityRegistry, 'get'>;
  scene: Scene;
  camera: Camera;
  StandardMaterial: typeof StandardMaterial;
  root: boolean;
  presenting(): boolean;
  lowQuality(): boolean;
  depthRatioLimit(): number;
  warn(message: string): void;
  /** The node whose own axes are the world's, where the scene's are not (worldFrame.ts): a camera's pose is the world's. */
  worldFrame?: WorldFrame;
}

/**
 * A world's cameras over its entity registry: an entity is the calling document's when it is loaded and no include
 * brought it, and the drawing side is fetched on the first camera made.
 */
export function createWorldCamerasFor(w: WorldCamerasWorld): WorldCameras {
  return createWorldCameras({
    ownsEntity: (id) => {
      const e = w.registry.get(id);
      return !!e && !e.isDisposed() && e.status === 'loaded' && !e.included;
    },
    hasSurface: (id, material) => surfaceMeshesOf(w.registry, id, material).length > 0,
    entityPose: (id) => entityPoseOf(w.registry, id, w.worldFrame?.() ?? null),
    presenting: w.presenting,
    root: w.root,
    load: async (states) => {
      const m = await import('./worldCamerasChunk');
      return m.createWorldCamerasRealizer({
        scene: w.scene,
        camera: w.camera,
        StandardMaterial: w.StandardMaterial,
        states,
        entityPose: (id) => entityPoseOf(w.registry, id, w.worldFrame?.() ?? null),
        ...(w.worldFrame ? { worldFrame: w.worldFrame } : {}),
        surfaceMeshes: (id, material) => surfaceMeshesOf(w.registry, id, material),
        presenting: w.presenting,
        lowQuality: w.lowQuality,
        depthRatioLimit: w.depthRatioLimit,
        warn: w.warn,
      });
    },
    warn: w.warn,
  });
}

export function createWorldCameras(deps: WorldCamerasDeps): WorldCameras {
  const cameras = new Map<string, WorldCameraState>();
  let next = 1;
  let realizer: Promise<WorldCamerasRealizer | undefined> | undefined;
  let disposed = false;
  const list = (): WorldCameraState[] => [...cameras.values()];

  const ensureLoaded = (): void => {
    if (realizer || disposed) return;
    realizer = deps.load(list).catch((err: unknown) => {
      deps.warn(`[webverse] cameras: the drawing code failed to load, so the world's cameras are not drawn (${err instanceof Error ? err.message : String(err)})`);
      return undefined;
    });
  };
  const changed = (s: WorldCameraState): void => {
    s.version += 1;
  };

  const lookAt = (s: WorldCameraState, target: Vec3): boolean => {
    const pose = worldPoseOf(s, deps.entityPose);
    if (!pose) return false;
    let dir = new Vector3(target.x - pose.position.x, target.y - pose.position.y, target.z - pose.position.z);
    if (dir.lengthSquared() < 1e-24) return false;
    let up = Vector3.Up();
    if (s.attach) {
      const parent = deps.entityPose(s.attach.entityId);
      if (!parent) return false;
      // Into the entity's own frame: the inverse of its rotation, which for a rotation is its transpose.
      const inv = new Matrix();
      new Quaternion(parent.rotation.x, parent.rotation.y, parent.rotation.z, parent.rotation.w).toRotationMatrix(inv);
      inv.transposeToRef(inv);
      dir = Vector3.TransformNormal(dir, inv);
      up = Vector3.TransformNormal(up, inv);
    }
    dir.normalize();
    up.normalize();
    // Looking straight up or down: any top will do.
    if (Math.abs(Vector3.Dot(dir, up)) > 0.999999) up = Math.abs(dir.z) < 0.9 ? new Vector3(0, 0, 1) : new Vector3(1, 0, 0);
    // The camera's own axes, left-handed: right from up and forward, then its true top from forward and right.
    const right = Vector3.Cross(up, dir).normalize();
    const top = Vector3.Cross(dir, right);
    const q = Quaternion.RotationQuaternionFromAxis(right, top, dir);
    s.rotation = { x: q.x, y: q.y, z: q.z, w: q.w };
    return true;
  };

  const surfaceSize = (v: unknown): number => (finite(v) ? Math.round(clamp(v, SURFACE_SIZE.min, SURFACE_SIZE.max)) : SURFACE_SIZE.default);

  const methods: Record<string, (s: WorldCameraState, args: readonly unknown[]) => CameraValue> = {
    setPosition(s, [v]) {
      const p = asVec3(v);
      if (!p) return false;
      s.position = p;
      return true;
    },
    getPosition(s) {
      return { ...s.position };
    },
    setRotation(s, [q]) {
      const r = asQuat(q);
      if (!r) return false;
      s.rotation = r;
      return true;
    },
    getRotation(s) {
      return { ...s.rotation };
    },
    lookAt(s, [v]) {
      const p = asVec3(v);
      return p ? lookAt(s, p) : false;
    },
    attachToEntity(s, [entity, offset, rotation]) {
      if (entity === null || entity === undefined) {
        if (!s.attach) return true;
        const pose = worldPoseOf(s, deps.entityPose);
        s.attach = null;
        if (pose) {
          s.position = pose.position;
          s.rotation = pose.rotation;
        }
        return true;
      }
      const id = String(entity);
      if (!deps.ownsEntity(id)) return false;
      s.attach = { entityId: id };
      s.position = asVec3(offset) ?? { x: 0, y: 0, z: 0 };
      s.rotation = asQuat(rotation) ?? { ...IDENTITY };
      return true;
    },
    setFieldOfView(s, [deg]) {
      if (!finite(deg)) return false;
      if (deg < CAMERA_FOV.min || deg > CAMERA_FOV.max) deps.warn(`[webverse] camera: field of view ${deg} clamped to ${CAMERA_FOV.min}–${CAMERA_FOV.max} degrees`);
      s.fovDeg = clamp(deg, CAMERA_FOV.min, CAMERA_FOV.max);
      return true;
    },
    getFieldOfView(s) {
      return s.fovDeg;
    },
    setClipPlanes(s, [near, far]) {
      if (!finite(near) || !finite(far)) return false;
      const n = clamp(near, CLIP_RANGE.near.min, CLIP_RANGE.near.max);
      const f = clamp(far, CLIP_RANGE.far.min, CLIP_RANGE.far.max);
      if (f <= n) {
        deps.warn(`[webverse] camera: far (${far}) is not past near (${near}); its planes are unchanged`);
        return false;
      }
      s.near = n;
      s.far = f;
      return true;
    },
    setRate(s, [rate]) {
      if (!finite(rate) || rate < 0) return false;
      s.rate = rate;
      return true;
    },
    showInViewport(s, [x, y, w, h]) {
      if (deps.root !== true || deps.presenting()) return false;
      if (!finite(x) || !finite(y) || !finite(w) || !finite(h)) return false;
      const rx = clamp(x, 0, 1);
      const ry = clamp(y, 0, 1);
      const rw = clamp(w, 0, 1 - rx);
      const rh = clamp(h, 0, 1 - ry);
      if (rw <= 0 || rh <= 0) return false;
      s.shown = { kind: 'viewport', x: rx, y: ry, width: rw, height: rh };
      return true;
    },
    showOnEntity(s, [entity, options]) {
      if (entity === null || entity === undefined) return false;
      const id = String(entity);
      if (!deps.ownsEntity(id)) return false;
      const o = (options && typeof options === 'object' ? options : {}) as Record<string, unknown>;
      const material = typeof o.material === 'string' && o.material.length > 0 ? o.material : undefined;
      if (!deps.hasSurface(id, material)) return false;
      s.shown = { kind: 'surface', entityId: id, ...(material ? { material } : {}), width: surfaceSize(o.width), height: surfaceSize(o.height) };
      return true;
    },
    hide(s) {
      s.shown = null;
      return true;
    },
  };

  return {
    create(options) {
      if (disposed) return null;
      if (cameras.size >= WORLD_CAMERA_LIMIT) {
        deps.warn(`[webverse] veml:9:camera-limit: a world holds at most ${WORLD_CAMERA_LIMIT} cameras; Camera.Create answers null`);
        return null;
      }
      const o = (options && typeof options === 'object' ? options : {}) as Record<string, unknown>;
      const id = `camera-${next++}`;
      const state: WorldCameraState = {
        id,
        position: asVec3(o.position) ?? { x: 0, y: 0, z: 0 },
        rotation: asQuat(o.rotation) ?? { ...IDENTITY },
        fovDeg: finite(o.fov) ? clamp(o.fov, CAMERA_FOV.min, CAMERA_FOV.max) : CAMERA_FOV.default,
        attach: null,
        rate: DEFAULT_RATE,
        shown: null,
        version: 0,
      };
      cameras.set(id, state);
      if (finite(o.fov) && (o.fov < CAMERA_FOV.min || o.fov > CAMERA_FOV.max)) {
        deps.warn(`[webverse] camera: field of view ${o.fov} clamped to ${CAMERA_FOV.min}–${CAMERA_FOV.max} degrees`);
      }
      // A plane left out is the main view's in force, read as the camera is drawn.
      if (finite(o.near)) state.near = clamp(o.near, CLIP_RANGE.near.min, CLIP_RANGE.near.max);
      if (finite(o.far)) state.far = clamp(o.far, CLIP_RANGE.far.min, CLIP_RANGE.far.max);
      if (state.near !== undefined && state.far !== undefined && state.far <= state.near) {
        deps.warn(`[webverse] camera: far (${o.far}) is not past near (${o.near}); the main view's planes are used`);
        delete state.near;
        delete state.far;
      }
      ensureLoaded();
      return id;
    },
    // One document's cameras: this host serves one document's scripts, the root world's, since an included
    // document's scripts never run here.
    all() {
      return [...cameras.keys()];
    },
    call(id, method, args) {
      const s = cameras.get(String(id));
      if (!s || disposed) return method.startsWith('get') ? null : false;
      if (method === 'remove') {
        cameras.delete(s.id);
        return true;
      }
      const m = Object.prototype.hasOwnProperty.call(methods, method) ? methods[method] : undefined;
      if (!m) return null;
      const out = m(s, args);
      if (out === true) changed(s);
      return out;
    },
    async capture(id, options) {
      const notTaken = (why: string): null => {
        deps.warn(`[webverse] camera: a picture was not taken: ${why}`);
        return null;
      };
      const s = cameras.get(String(id));
      if (disposed) return notTaken('the world has gone');
      if (!s) return notTaken(`there is no such camera (${String(id)})`);
      const o = (options && typeof options === 'object' ? options : {}) as Record<string, unknown>;
      const type = o.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
      const shown = s.shown?.kind === 'surface' ? s.shown : null;
      const side = (v: unknown, otherwise: number): number => (finite(v) ? Math.round(clamp(v, CAPTURE_SIZE.min, CAPTURE_SIZE.max)) : otherwise);
      const width = side(o.width, shown?.width ?? CAPTURE_SIZE.width);
      const height = side(o.height, shown?.height ?? CAPTURE_SIZE.height);
      ensureLoaded();
      const r = await realizer;
      // The camera may have been removed, or the world left, while the drawing side was arriving.
      if (disposed) return notTaken('the world has gone');
      if (!cameras.has(s.id)) return notTaken('the camera was removed');
      if (!r?.capture) return notTaken('the drawing code is not loaded');
      const picture = await r.capture(s.id, width, height, type);
      if (disposed) return picture ? notTaken('the world has gone') : null;
      return picture ? { picture, width, height } : null;
    },
    states: list,
    loaded: () => realizer !== undefined,
    dispose() {
      if (disposed) return;
      disposed = true;
      cameras.clear();
      void realizer?.then((r) => r?.dispose());
    },
  };
}
