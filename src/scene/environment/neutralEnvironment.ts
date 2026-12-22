// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Neutral IBL environment texture. IN-CORE.
 *
 * `background/color` → solid clear color + a NEUTRAL procedural
 * environment. This builds a small cube (`RawCubeTexture`, 16 texels a side)
 * to serve as `scene.environmentTexture`, so PBR materials (glb) get ambient
 * light and reflections and are never rendered black. It is neutral in color
 * (grey in every channel, never derived from the background color, which only
 * drives the clear color). Under the default look (defaultLook.ts) it is graded:
 * bright overhead, a soft horizon, a darker ground below, so a shiny surface
 * shows a horizon and a rough one is lighter on top than underneath. Otherwise
 * it is the flat mid-grey every world had before. StandardMaterial primitives
 * are lit by the default lighting profile (defaultLighting.ts).
 *
 * Lightweight + in-core: every world has an environment, so this is main-bundle
 * (unlike the panorama PhotoDome, which is code-split). It deliberately does
 * NOT use `EnvironmentHelper`/`createDefaultEnvironment` — those add skybox +
 * ground MESHES, which would be pickable/walkable.
 *
 * The `RawCubeTexture` class is imported ONLY via the shader-manifest re-export
 * (which keeps every shader-bearing import in one checked place); it carries
 * no new shader.
 */
import { RawCubeTexture } from '../../engine/shaderImports';
import { Constants } from '@babylonjs/core/Engines/constants';
import type { Scene } from '@babylonjs/core/scene';
import { log } from '../../logging/runtimeLog';

/** Small face size: enough for a smooth gradient, tiny in memory. */
const FACE_SIZE = 16;

/** The grey (0..255) seen straight up, at the horizon, and straight down. */
const ZENITH = 240;
const HORIZON = 150;
const GROUND = 55;
/** The flat grey of every face, outside the default look. */
const FLAT = 128;

export interface NeutralEnvironmentHandle {
  /** null when the engine could not build a raw cube texture (headless NullEngine). */
  texture: RawCubeTexture | null;
  /** Grade it, or make it flat again (the default look standing down). */
  setGraded?(graded: boolean): void;
  dispose(): void;
}

/** The six faces of the flat neutral environment, RGBA8. */
export function flatFaces(size: number = FACE_SIZE): Uint8Array[] {
  return Array.from({ length: 6 }, () => {
    const buf = new Uint8Array(size * size * 4).fill(FLAT);
    for (let i = 3; i < buf.length; i += 4) buf[i] = 255;
    return buf;
  });
}

/** The grey seen along a direction whose height is `y` (-1 straight down, 1 straight up). */
export function neutralShade(y: number): number {
  if (y >= 0) return HORIZON + (ZENITH - HORIZON) * Math.pow(y, 0.6);
  // Below the horizon the ground darkens quickly, as the ground's own shade does.
  return HORIZON - (HORIZON - GROUND) * Math.pow(-y, 0.35);
}

/**
 * The six faces (+X, -X, +Y, -Y, +Z, -Z) of the graded neutral environment, RGBA8. A side face's first row is its
 * top, as a cube map's rows run.
 */
export function neutralFaces(size: number = FACE_SIZE): Uint8Array[] {
  const face = (heightAt: (row: number, col: number) => number): Uint8Array => {
    const buf = new Uint8Array(size * size * 4);
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        const v = Math.round(neutralShade(heightAt(row, col)));
        const i = (row * size + col) * 4;
        buf[i] = v;
        buf[i + 1] = v;
        buf[i + 2] = v;
        buf[i + 3] = 255;
      }
    }
    return buf;
  };
  const t = (i: number): number => (2 * (i + 0.5)) / size - 1;
  const side = (row: number, col: number): number => -t(row) / Math.hypot(1, t(row), t(col));
  return [face(side), face(side), face(() => 1), face(() => -1), face(side), face(side)];
}

/**
 * Build the neutral IBL cube and set it as `scene.environmentTexture`. Returns
 * a handle whose `dispose()` disposes the texture AND clears the scene binding
 * (so a REUSED scene — the unit churn test — returns to baseline).
 */
export function createNeutralEnvironmentTexture(scene: Scene, graded = false): NeutralEnvironmentHandle {
  const faces = graded ? neutralFaces(FACE_SIZE) : flatFaces(FACE_SIZE);
  let texture: RawCubeTexture;
  try {
    texture = new RawCubeTexture(
      scene,
      faces,
      FACE_SIZE,
      Constants.TEXTUREFORMAT_RGBA,
      Constants.TEXTURETYPE_UNSIGNED_BYTE,
      false, // no mipmaps (a smooth gradient reads the same at every roughness)
      false, // not inverted Y
      Constants.TEXTURE_TRILINEAR_SAMPLINGMODE,
    );
  } catch (err) {
    // Best-effort IBL: a raw cube texture needs a real GL/WebGPU engine (Babylon
    // NullEngine cannot build one — the WebGL texture-type lookup throws). A
    // failed IBL must NOT blank the world — degrade to no environment texture.
    log.warn('[webverse] neutral environment texture unavailable — skipping IBL:', err);
    return { texture: null, dispose(): void {} };
  }
  scene.environmentTexture = texture;
  return {
    texture,
    setGraded(on: boolean): void {
      texture.update(on ? neutralFaces(FACE_SIZE) : flatFaces(FACE_SIZE), Constants.TEXTUREFORMAT_RGBA, Constants.TEXTURETYPE_UNSIGNED_BYTE, false);
    },
    dispose(): void {
      if (scene.environmentTexture === texture) scene.environmentTexture = null;
      texture.dispose();
    },
  };
}
