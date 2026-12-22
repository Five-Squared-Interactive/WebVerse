// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Drawing a world's own cameras: the code-split side of `worldCameras.ts`,
 * fetched on a world's first `Camera.Create` and never otherwise.
 *
 * Each frame it reads the cameras and brings the engine into line:
 *
 * - A camera shown in a rectangle joins the scene's camera list after the
 *   main view, with its own viewport, so it is drawn over the main view every
 *   frame. In a headset there is no such rectangle, so the list is emptied
 *   while the visitor is in one and restored when they leave. Where the world
 *   has no sky mesh, a backdrop of the world's background color stands behind
 *   what the camera sees, seen by that camera alone, so the main view does not
 *   show through.
 * - A camera shown on a surface draws into a render target at its own size
 *   and rate, and the surface's meshes wear that picture, unlit, in place of
 *   their own material until it is hidden or removed.
 *
 * A captured picture is drawn once, on request, into a target of its own at
 * the size asked, through the same camera: what it shows is what the camera
 * would draw on a surface. It is drawn the way a surface's picture is, as one
 * more of the scene's targets in a frame the page draws anyway, so the main
 * view, its size and its active camera are never touched, and read back once
 * that frame has ended (on WebGPU the frame's work is sent only then). A
 * picture that cannot be taken in time is given up, so a caller never waits
 * for good, and each picture not taken says why in a warning.
 *
 * A world camera looks only at `WORLD_CAMERA_LAYER`: the shell's interface
 * meshes and the surface the camera is shown on leave that bit, so neither is
 * ever in its picture. The main view keeps its own place as the scene's
 * active camera between frames, so code that reads the active camera reads
 * the visitor's view.
 */
import { TargetCamera } from '@babylonjs/core/Cameras/targetCamera';
import { Viewport } from '@babylonjs/core/Maths/math.viewport';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Frustum } from '@babylonjs/core/Maths/math.frustum';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { RenderTargetTexture } from '@babylonjs/core/Materials/Textures/renderTargetTexture';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { Material } from '@babylonjs/core/Materials/material';
import type { Observer } from '@babylonjs/core/Misc/observable';
import type { Scene } from '@babylonjs/core/scene';
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine';
import type { StandardMaterial } from '../../engine/shaderImports';
import { WORLD_CAMERA_LAYER } from './cameraLayers';
import { surfaceBudget, worldPoseOf, type Quat, type Vec3, type WorldCameraState, type WorldCamerasRealizer } from './worldCameras';
import { fitSkiesFor } from '../environment/skyRange';
import type { WorldFrame } from '../worldFrame';

/** The bits only a rectangle's own backdrop and its camera share: outside the main view's mask, one per camera. */
const BACKDROP_LAYERS = [0x10000000, 0x20000000, 0x40000000, 0x80000000 | 0] as const;

export interface WorldCamerasChunkDeps {
  scene: Scene;
  /** The visitor's main view. */
  camera: Camera;
  /**
   * The material class the pictures and backdrops are drawn with, handed over from the main bundle, which already
   * carries it and its shaders: imported here, it would split those shaders out of the first paint into files of
   * their own.
   */
  StandardMaterial: typeof StandardMaterial;
  states: () => readonly WorldCameraState[];
  /** An entity's pose in world coordinates. */
  entityPose(id: string): { position: Vec3; rotation: Quat } | null;
  /**
   * The node whose own axes are the world's, where the scene's are not (worldFrame.ts). A camera's pose is the
   * world's, so each camera hangs under it and goes where the scene puts the world.
   */
  worldFrame?: WorldFrame;
  /** The meshes of an entity to show a picture on: all of them, or those wearing the named material. */
  surfaceMeshes(id: string, material?: string): readonly AbstractMesh[];
  presenting(): boolean;
  /** Whether the visitor's quality setting is the lowest, under which pictures are drawn smaller and less often. */
  lowQuality?: () => boolean;
  /** The widest far-to-near ratio the depth buffer keeps in order now; a camera asking for more has its near raised. */
  depthRatioLimit?: () => number;
  warn?: (message: string) => void;
  /** Milliseconds, for the rates. */
  now?: () => number;
  /**
   * Writes a picture's pixels, top row first and opaque, as an image of `type`; absent, a 2D canvas does. A test,
   * where no canvas draws, hands in its own.
   */
  encode?: (pixels: Uint8Array, width: number, height: number, type: string) => Promise<Blob | null>;
  /** How long a picture may take, in milliseconds, before it is given up. */
  captureWithinMs?: number;
}

/** The quality a JPEG picture is written at. */
const JPEG_QUALITY = 0.92;
/** A page that draws no frame for this long (hidden, or too small to draw) takes no picture. */
const CAPTURE_WITHIN_MS = 10_000;
/** How long a picture waits for what its camera sees to be ready to draw; past it, it is drawn as it is. */
const CAPTURE_READY_MS = 2_000;

/** A 2D canvas's writing of a picture: no second graphics context, and nothing of the engine's. */
async function encodeOnCanvas(pixels: Uint8Array, width: number, height: number, type: string): Promise<Blob | null> {
  const image = new ImageData(new Uint8ClampedArray(pixels.buffer as ArrayBuffer, pixels.byteOffset, width * height * 4), width, height);
  const quality = type === 'image/jpeg' ? JPEG_QUALITY : undefined;
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const g = canvas.getContext('2d');
    if (!g) return null;
    g.putImageData(image, 0, 0);
    return canvas.convertToBlob({ type, ...(quality !== undefined ? { quality } : {}) });
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.putImageData(image, 0, 0);
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * A target's pixels as a picture's: a render target reads back bottom row first on both engines (Babylon draws a
 * WebGPU target upside down to match WebGL), and a picture has no see-through parts.
 */
function uprightOpaque(read: Uint8Array, width: number, height: number): Uint8Array {
  const row = width * 4;
  const out = new Uint8Array(row * height);
  for (let y = 0; y < height; y += 1) out.set(read.subarray((height - 1 - y) * row, (height - y) * row), y * row);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  return out;
}

interface Held {
  camera: TargetCamera;
  /** A camera's own bit for its rectangle's backdrop. */
  layer: number;
  backdrop?: Mesh;
  target?: RenderTargetTexture;
  screen?: StandardMaterial;
  /** The meshes wearing this camera's picture. */
  dressed: Set<AbstractMesh>;
  shownKey: string;
  drawnVersion: number;
  drawnAt: number;
  /** Whether this camera was already told its near plane was raised. */
  adjustedSaid: boolean;
}

const keyOf = (s: WorldCameraState, budget?: { width: number; height: number }): string => {
  const v = s.shown;
  if (!v) return '';
  return v.kind === 'viewport'
    ? `v:${v.x},${v.y},${v.width},${v.height}`
    : `s:${v.entityId}:${v.material ?? ''}:${budget?.width ?? v.width}x${budget?.height ?? v.height}`;
};

export function createWorldCamerasRealizer(deps: WorldCamerasChunkDeps): WorldCamerasRealizer {
  const { scene, camera: main, StandardMaterial } = deps;
  const now = deps.now ?? (() => performance.now());
  const held = new Map<string, Held>();
  const freeLayers: number[] = [...BACKDROP_LAYERS];
  const pointersBefore = scene.cameraToUseForPointers;
  let disposed = false;
  /**
   * What each dressed mesh wore before any camera's picture, and the cameras showing on it in the order they came.
   * One original per mesh, given back only when the last camera leaves it; meanwhile it wears the latest picture.
   */
  const worn = new Map<AbstractMesh, { material: Material | null; layerMask: number; by: Held[] }>();

  const undress = (h: Held): void => {
    for (const mesh of h.dressed) {
      const w = worn.get(mesh);
      if (!w) continue;
      w.by = w.by.filter((o) => o !== h);
      if (w.by.length === 0) worn.delete(mesh);
      if (mesh.isDisposed()) continue;
      if (w.by.length === 0) {
        mesh.material = w.material;
        mesh.layerMask = w.layerMask;
      } else {
        mesh.material = w.by[w.by.length - 1]!.screen ?? w.material;
      }
    }
    h.dressed.clear();
  };
  const dropTarget = (h: Held): void => {
    undress(h);
    if (h.target) {
      const at = scene.customRenderTargets.indexOf(h.target);
      if (at >= 0) scene.customRenderTargets.splice(at, 1);
      h.target.dispose();
      delete h.target;
    }
    h.screen?.dispose();
    delete h.screen;
  };
  const dropBackdrop = (h: Held): void => {
    h.backdrop?.material?.dispose();
    h.backdrop?.dispose();
    delete h.backdrop;
  };
  const release = (h: Held): void => {
    dropTarget(h);
    dropBackdrop(h);
    h.camera.dispose();
    freeLayers.push(h.layer);
  };

  /** The engine camera kept for a world camera, made the first time it is needed. */
  const hold = (s: WorldCameraState): Held => {
    const cam = new TargetCamera(`worldCamera:${s.id}`, Vector3.Zero(), scene, false);
    cam.rotationQuaternion = new Quaternion();
    const layer = freeLayers.shift() ?? 0;
    cam.layerMask = WORLD_CAMERA_LAYER | layer;
    const h: Held = { camera: cam, layer, dressed: new Set(), shownKey: '', drawnVersion: -1, drawnAt: -Infinity, adjustedSaid: false };
    held.set(s.id, h);
    return h;
  };

  /** Puts the engine camera where the world camera is, with its lens and planes; false where it has no place now. */
  const aim = (h: Held, s: WorldCameraState): boolean => {
    const pose = worldPoseOf(s, deps.entityPose);
    if (!pose) return false;
    const cam = h.camera;
    const frame = deps.worldFrame?.() ?? null;
    if (cam.parent !== frame) cam.parent = frame;
    cam.position.set(pose.position.x, pose.position.y, pose.position.z);
    cam.rotationQuaternion!.set(pose.rotation.x, pose.rotation.y, pose.rotation.z, pose.rotation.w);
    cam.fov = (s.fovDeg * Math.PI) / 180;
    const far = s.far ?? main.maxZ;
    let near = s.near ?? main.minZ;
    // The same depth rule as the main view: a ratio wider than the depth buffer keeps in order raises near.
    const limit = deps.depthRatioLimit?.() ?? Infinity;
    if (far > 0 && far / near > limit) {
      near = far / limit;
      if (!h.adjustedSaid) deps.warn?.(`[webverse] veml:client-hints:clip-adjusted: a world camera's near plane raised to ${near}, the nearest this device keeps in depth order with far at ${far}`);
      h.adjustedSaid = true;
    }
    cam.minZ = near;
    cam.maxZ = far;
    return true;
  };

  const encode = deps.encode ?? encodeOnCanvas;
  const captureWithin = deps.captureWithinMs ?? CAPTURE_WITHIN_MS;
  /** Pictures being taken, each given up when the world goes. */
  const taking = new Set<(why: Error) => void>();

  /** What `cam` sees: the world's meshes in its frustum, as a surface's picture and a still picture both draw. */
  const seenBy = (cam: TargetCamera): AbstractMesh[] => {
    const planes = Frustum.GetPlanes(cam.getTransformationMatrix());
    return scene.meshes.filter((m) => m.isEnabled() && m.isVisible && m.isInFrustum(planes));
  };

  /**
   * One still picture through a held camera: a target of its own, drawn once as one of the scene's targets in the
   * next frame whose meshes are ready (or the first after `CAPTURE_READY_MS`), and read back when that frame ends.
   * Its pixels as read, bottom row first; rejected with the reason when it cannot be taken.
   */
  const drawOnce = (h: Held, state: () => WorldCameraState | undefined, width: number, height: number): Promise<Uint8Array> =>
    new Promise<Uint8Array>((resolve, reject) => {
      const engine = scene.getEngine();
      const cam = h.camera;
      const target = new RenderTargetTexture(`worldCamera:${cam.name}:capture`, { width, height }, scene, false, false);
      target.activeCamera = cam;
      target.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
      // The camera's layers are kept, so the shell's interface and the surface it is shown on stay out.
      target.forceLayerMaskCheck = true;
      target.getCustomRenderList = () => seenBy(cam);
      // The sky is kept between this camera's planes while it draws, as it is for a picture on a surface.
      target.onBeforeRenderObservable.add(() => fitSkiesFor(scene, cam));
      const started = now();
      let step: 'waiting' | 'queued' | 'drawn' | 'reading' = 'waiting';
      let settled = false;
      const unqueue = (): void => {
        const at = scene.customRenderTargets.indexOf(target);
        if (at >= 0) scene.customRenderTargets.splice(at, 1);
      };
      const finish = (err: Error | null, pixels?: Uint8Array): void => {
        if (settled) return;
        settled = true;
        taking.delete(finish);
        scene.onBeforeRenderObservable.remove(tick);
        engine.onEndFrameObservable.remove(ended);
        unqueue();
        target.dispose();
        if (err) reject(err);
        else resolve(pixels!);
      };
      taking.add(finish);
      const tick: Observer<Scene> | null = scene.onBeforeRenderObservable.add(() => {
        if (step !== 'waiting') return;
        if (now() - started > captureWithin) {
          finish(new Error(`no frame was drawn within ${captureWithin / 1000} seconds`));
          return;
        }
        const s = state();
        if (!s) return finish(new Error('the camera was removed'));
        // A camera shown nowhere is not aimed by the frame; it is aimed here, as it is now.
        if (!aim(h, s)) return finish(new Error('the entity it is attached to is not there'));
        if (!target.isReadyForRendering() && now() - started < CAPTURE_READY_MS) return;
        step = 'queued';
        // Watched from here: the readiness check above raises the same observable without drawing anything.
        target.onAfterRenderObservable.addOnce(() => {
          step = 'drawn';
        });
        scene.customRenderTargets.push(target);
      });
      const ended: Observer<AbstractEngine> | null = engine.onEndFrameObservable.add(() => {
        if (step !== 'drawn') return;
        step = 'reading';
        unqueue();
        const reading = target.readPixels(0, 0, null, true, false);
        if (!reading) {
          finish(new Error('the engine could not read it back'));
          return;
        }
        reading.then(
          (view) => {
            const bytes = view instanceof Uint8Array ? view : new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
            if (bytes.length < width * height * 4) finish(new Error(`the engine read back ${bytes.length} bytes, not ${width * height * 4}`));
            else finish(null, bytes);
          },
          (err: unknown) => finish(new Error(`the engine could not read it back (${err instanceof Error ? err.message : String(err)})`)),
        );
      });
    });

  const hasSky = (): boolean => scene.meshes.some((m) => m.infiniteDistance && m.isEnabled());

  /** The rectangle's backdrop: the world's background color at the far end of what the camera sees. */
  const placeBackdrop = (h: Held): void => {
    if (hasSky()) {
      dropBackdrop(h);
      return;
    }
    if (!h.backdrop) {
      const plane = CreatePlane(`worldCamera:${h.camera.name}:backdrop`, { size: 1 }, scene);
      const material = new StandardMaterial(`worldCamera:${h.camera.name}:backdropMat`, scene);
      material.disableLighting = true;
      material.backFaceCulling = false;
      plane.material = material;
      plane.isPickable = false;
      plane.layerMask = h.layer;
      plane.parent = h.camera;
      h.backdrop = plane;
    }
    const c = scene.clearColor;
    (h.backdrop.material as StandardMaterial).emissiveColor = new Color3(c.r, c.g, c.b);
    const d = h.camera.maxZ * 0.98;
    const tall = 2 * d * Math.tan(h.camera.fov / 2) * 1.05;
    h.backdrop.position.set(0, 0, d);
    h.backdrop.scaling.set(tall * 4, tall, 1);
  };

  const dress = (h: Held, meshes: readonly AbstractMesh[]): void => {
    if (!h.screen || !h.target) return;
    for (const mesh of meshes) {
      if (h.dressed.has(mesh) || mesh.isDisposed()) continue;
      let w = worn.get(mesh);
      if (!w) {
        w = { material: mesh.material, layerMask: mesh.layerMask, by: [] };
        worn.set(mesh, w);
      }
      w.by.push(h);
      h.dressed.add(mesh);
      mesh.material = h.screen;
      // The surface leaves the bit every world camera looks at, so no camera draws its own picture.
      mesh.layerMask = w.layerMask & ~WORLD_CAMERA_LAYER;
    }
  };

  const frame = scene.onBeforeRenderObservable.add(() => {
    if (disposed) return;
    const states = deps.states();
    const live = new Set(states.map((s) => s.id));
    for (const [id, h] of held) {
      if (!live.has(id)) {
        release(h);
        held.delete(id);
      }
    }
    const presenting = deps.presenting();
    const viewports: TargetCamera[] = [];
    for (const s of states) {
      const h = held.get(s.id) ?? hold(s);
      const cam = h.camera;
      const budget = s.shown?.kind === 'surface' ? surfaceBudget(s.shown.width, s.shown.height, s.rate, { low: deps.lowQuality?.() === true, presenting }) : undefined;
      const key = keyOf(s, budget);
      if (key !== h.shownKey) {
        dropTarget(h);
        if (!s.shown || s.shown.kind !== 'viewport') dropBackdrop(h);
        h.shownKey = key;
        h.drawnVersion = -1;
      }
      if (!s.shown || !aim(h, s)) continue;
      if (s.shown.kind === 'viewport') {
        if (presenting) continue;
        const v = s.shown;
        // The engine measures a viewport from the bottom left; the world gives it from the top left.
        cam.viewport = new Viewport(v.x, 1 - v.y - v.height, v.width, v.height);
        placeBackdrop(h);
        viewports.push(cam);
        continue;
      }
      const surface = s.shown;
      const meshes = deps.surfaceMeshes(surface.entityId, surface.material);
      if (meshes.length === 0 || !budget) continue;
      if (!h.target) {
        const target = new RenderTargetTexture(`worldCamera:${s.id}:picture`, { width: budget.width, height: budget.height }, scene, false, false);
        target.activeCamera = cam;
        // The sky is kept between this camera's planes while it draws, as it is for every camera of the view.
        target.onBeforeRenderObservable.add(() => fitSkiesFor(scene, cam));
        target.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
        target.forceLayerMaskCheck = true;
        // What this camera sees, not what the main view sees: the world's meshes in its own frustum.
        target.getCustomRenderList = () => seenBy(cam);
        const screen = new StandardMaterial(`worldCamera:${s.id}:screen`, scene);
        screen.disableLighting = true;
        screen.emissiveTexture = target;
        screen.diffuseColor = new Color3(0, 0, 0);
        screen.specularColor = new Color3(0, 0, 0);
        scene.customRenderTargets.push(target);
        h.target = target;
        h.screen = screen;
      }
      dress(h, meshes);
      // A still picture is drawn again only when the camera changed; a moving one at its rate.
      const t = now();
      const due = budget.rate > 0 ? t - h.drawnAt >= 1000 / budget.rate - 0.5 : h.drawnVersion !== s.version;
      if (due) {
        h.target.resetRefreshCounter();
        h.drawnAt = t;
        h.drawnVersion = s.version;
      }
    }
    // The world's pictures are drawn last among the scene's own targets. The engine hands a target with no camera of
    // its own the camera the target before it drew with, so one drawn after a world camera's picture would be drawn
    // from that camera's place.
    const mine = [...held.values()].flatMap((h) => (h.target ? [h.target] : []));
    if (mine.length > 0) {
      const list = scene.customRenderTargets;
      const atTail = mine.every((t, i) => list[list.length - mine.length + i] === t);
      if (!atTail) {
        for (const t of mine) {
          const at = list.indexOf(t);
          if (at >= 0) list.splice(at, 1);
        }
        list.push(...mine);
      }
    }
    const wanted = viewports.length > 0 ? [main, ...viewports] : [];
    const same = wanted.length === scene.activeCameras?.length && wanted.every((c, i) => scene.activeCameras![i] === c);
    if (!same) {
      if (wanted.length > 0) {
        scene.activeCameras = wanted;
        scene.cameraToUseForPointers = main;
      } else if (scene.activeCameras && scene.activeCameras.length > 0) {
        scene.activeCameras = [];
        scene.activeCamera = presenting ? scene.activeCamera : main;
        scene.cameraToUseForPointers = pointersBefore;
      }
    }
  });
  // The engine leaves the last camera it drew as the active one; the visitor's view is put back for whatever reads it.
  const after: Observer<Scene> | null = scene.onAfterRenderObservable.add(() => {
    if (!disposed && scene.activeCameras && scene.activeCameras.length > 0) scene.activeCamera = scene.activeCameras[0]!;
  });

  return {
    async capture(id, width, height, type) {
      const notTaken = (why: string): null => {
        deps.warn?.(`[webverse] camera: a picture was not taken: ${why}`);
        return null;
      };
      if (disposed) return notTaken('the world has gone');
      const state = (): WorldCameraState | undefined => deps.states().find((c) => c.id === id);
      const s = state();
      if (!s) return notTaken(`there is no such camera (${id})`);
      // A camera need not be shown, or yet drawn, to be captured.
      const h = held.get(id) ?? hold(s);
      if (!aim(h, s)) return notTaken('the entity it is attached to is not there');
      let read: Uint8Array;
      try {
        read = await drawOnce(h, state, width, height);
      } catch (err) {
        return notTaken(err instanceof Error ? err.message : String(err));
      }
      if (disposed) return notTaken('the world has gone');
      let picture: Blob | null;
      try {
        picture = await encode(uprightOpaque(read, width, height), width, height, type);
      } catch (err) {
        return notTaken(`it could not be written as an image (${err instanceof Error ? err.message : String(err)})`);
      }
      if (!picture) return notTaken('it could not be written as an image');
      return disposed ? notTaken('the world has gone') : picture;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const give of [...taking]) give(new Error('the world has gone'));
      scene.onBeforeRenderObservable.remove(frame);
      scene.onAfterRenderObservable.remove(after);
      if (scene.activeCameras && scene.activeCameras.length > 0) {
        scene.activeCameras = [];
        scene.activeCamera = main;
        scene.cameraToUseForPointers = pointersBefore;
      }
      for (const h of held.values()) release(h);
      held.clear();
    },
  };
}
