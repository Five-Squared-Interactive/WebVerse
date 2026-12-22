// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * How the main view is drawn, as a world asks for it in `hints:view`: its near
 * and far planes, its vertical field of view, and how far shadows reach
 * (profiles/client-hints.md, "Clipping, field of view and shadow reach").
 *
 * Every value is `auto` unless the world gives a number, and `auto` is what
 * this client did before the world could say: a 5 cm near plane, the engine's
 * own far plane and field of view, and the quality tier's shadow distance. A
 * world that says nothing is drawn exactly as before.
 *
 * Depth order: the ratio of far to near decides how finely depth is held. A
 * world whose document sets either plane is drawn with a reversed depth buffer
 * on WebGPU, whose depth is held as floating point there and keeps order
 * across a ratio of 10^9. That is decided once, as the world's scene is made
 * and before anything that keeps its own depth (fog volumes, clouds, water)
 * exists, and never switched while the world runs: a script that sets a plane
 * later gets the depth buffer the world started with. Where the ratio asked is
 * wider than that buffer holds, near is raised until it fits and the world is
 * told (`clip-adjusted`).
 */

/** Babylon's own vertical field of view, in radians. */
export const DEFAULT_FOV_RAD = 0.8;
/** Babylon's own far plane, in world units. */
export const DEFAULT_FAR = 10_000;
/** The widest far-to-near ratio each engine keeps in order: floating-point reversed depth, and a fixed-point buffer. */
export const DEPTH_RATIO_LIMIT = { reversed: 1e9, standard: 1e6 } as const;

export interface ViewCameraDefaults {
  near: number;
  far: number;
  fovRad: number;
}

export interface ViewCamera {
  near: number;
  far: number;
  fovRad: number;
  /** The warning to give, if any: near and far unusable together, or near raised to keep the depth order. */
  warning?: string;
}

const numberOf = (raw: string | null | undefined): number | undefined => {
  if (raw === null || raw === undefined || raw === 'auto') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

/** Whether this engine holds depth as floating point once reversed. WebGL's depth stays fixed point, so it gains nothing. */
export const engineReversesDepth = (engineKind: string | undefined): boolean => engineKind === 'webgpu';

/**
 * Whether a world is drawn with a reversed depth buffer: its document gives a near or far plane, on an engine whose
 * reversed depth is floating point. Read from the document, once, as the world's scene is made.
 */
export function reversedDepthFor(worldHints: Readonly<Partial<Record<string, string>>> | undefined, engineKind: string | undefined): boolean {
  if (!engineReversesDepth(engineKind) || !worldHints) return false;
  return numberOf(worldHints['view.near']) !== undefined || numberOf(worldHints['view.far']) !== undefined;
}

/** The widest far-to-near ratio a depth buffer keeps in order, reversed or not. */
export const depthRatioLimit = (reversed: boolean): number => (reversed ? DEPTH_RATIO_LIMIT.reversed : DEPTH_RATIO_LIMIT.standard);

/**
 * The main view the world's hints ask for. `get` reads a hint in force (`view.near` and so on); `defaults` are what
 * `auto` means here; `reversed` is the depth buffer the world was started with.
 */
export function viewCameraOf(
  get: (name: string) => string | null | undefined,
  defaults: ViewCameraDefaults,
  reversed: boolean,
): ViewCamera {
  const askedNear = numberOf(get('view.near'));
  const askedFar = numberOf(get('view.far'));
  const fovDeg = numberOf(get('view.fov'));
  const fovRad = fovDeg !== undefined ? (fovDeg * Math.PI) / 180 : defaults.fovRad;
  let near = askedNear ?? defaults.near;
  let far = askedFar ?? defaults.far;
  if ((askedNear !== undefined || askedFar !== undefined) && far <= near) {
    return {
      near: defaults.near,
      far: defaults.far,
      fovRad,
      warning: `veml:client-hints:out-of-range: view.far (${far}) is not past view.near (${near}); both are ignored`,
    };
  }
  const limit = depthRatioLimit(reversed);
  let warning: string | undefined;
  if ((askedNear !== undefined || askedFar !== undefined) && far / near > limit) {
    const raised = far / limit;
    warning = `veml:client-hints:clip-adjusted: view.near raised from ${near} to ${raised}, the nearest this device keeps in depth order with view.far at ${far}`;
    near = raised;
  }
  return { near, far, fovRad, ...(warning ? { warning } : {}) };
}

/**
 * How far shadows reach: the world's `view.shadow-reach` where it gives one, else the tier's own. A tier that draws no
 * shadows (distance 0) stays without them: the hint sets how far, never whether.
 */
export function shadowReachOf(get: (name: string) => string | null | undefined, tierDistance: number): number {
  if (!(tierDistance > 0)) return tierDistance;
  return numberOf(get('view.shadow-reach')) ?? tierDistance;
}

/** What the view camera is drawn with. The depth buffer is not here: it is the world's from the start. */
export interface ClipTarget {
  minZ: number;
  maxZ: number;
  fov: number;
}

export function applyViewCamera(camera: ClipTarget, view: ViewCamera): void {
  camera.minZ = view.near;
  camera.maxZ = view.far;
  camera.fov = view.fovRad;
}

/**
 * The vertical field of view in force, in degrees: the camera's, or in a headset the eye's, read from its projection
 * (whose second diagonal term is the cotangent of half the vertical angle).
 */
export function fieldOfViewDegrees(camera: { fov: number }, headsetEye?: { getProjectionMatrix(): { m: ArrayLike<number> } } | null): number {
  if (headsetEye) {
    const m5 = headsetEye.getProjectionMatrix().m[5];
    if (typeof m5 === 'number' && Number.isFinite(m5) && m5 > 0) return (2 * Math.atan(1 / m5) * 180) / Math.PI;
  }
  return (camera.fov * 180) / Math.PI;
}
