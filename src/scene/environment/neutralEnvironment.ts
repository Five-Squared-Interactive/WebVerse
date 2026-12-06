// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Neutral IBL environment texture. IN-CORE.
 *
 * `background/color` → solid clear color + a NEUTRAL procedural
 * environment. This builds a small neutral cube (`RawCubeTexture`, 6 mid-gray
 * faces) to serve as `scene.environmentTexture` so PBR materials (glb) get
 * uniform ambient IBL and are never rendered black. It is neutral (a
 * fixed gray), NOT derived from the background color — the color
 * drives the clear color; the IBL is a constant neutral. StandardMaterial
 * primitives are lit by the default lighting profile (defaultLighting.ts).
 *
 * Lightweight + in-core: every world has an environment, so this is main-bundle
 * (unlike the panorama PhotoDome, which is code-split). It deliberately does
 * NOT use `EnvironmentHelper`/`createDefaultEnvironment` — those add skybox +
 * ground MESHES, which would be pickable/walkable. A prefiltered HDR neutral
 * (directional highlights) would be a refinement; a flat neutral cube is
 * enough to keep PBR materials lit rather than black.
 *
 * The `RawCubeTexture` class is imported ONLY via the shader-manifest re-export
 * (which keeps every shader-bearing import in one checked place); it carries
 * no new shader.
 */
import { RawCubeTexture } from '../../engine/shaderImports';
import { Constants } from '@babylonjs/core/Engines/constants';
import type { Scene } from '@babylonjs/core/scene';
import { log } from '../../logging/runtimeLog';

/** A neutral, mid-gray value for every face texel (linear-ish ambient). */
const NEUTRAL = 128; // 0..255 per channel

/** Small face size — enough to be a valid cube, tiny in memory. */
const FACE_SIZE = 16;

export interface NeutralEnvironmentHandle {
  /** null when the engine could not build a raw cube texture (headless NullEngine). */
  texture: RawCubeTexture | null;
  dispose(): void;
}

/** One face buffer of solid neutral gray (RGBA8). */
function neutralFace(size: number): Uint8Array {
  const buf = new Uint8Array(size * size * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = NEUTRAL;
    buf[i + 1] = NEUTRAL;
    buf[i + 2] = NEUTRAL;
    buf[i + 3] = 255;
  }
  return buf;
}

/**
 * Build the neutral IBL cube and set it as `scene.environmentTexture`. Returns
 * a handle whose `dispose()` disposes the texture AND clears the scene binding
 * (so a REUSED scene — the unit churn test — returns to baseline).
 */
export function createNeutralEnvironmentTexture(scene: Scene): NeutralEnvironmentHandle {
  const faces = [
    neutralFace(FACE_SIZE), // +X
    neutralFace(FACE_SIZE), // -X
    neutralFace(FACE_SIZE), // +Y
    neutralFace(FACE_SIZE), // -Y
    neutralFace(FACE_SIZE), // +Z
    neutralFace(FACE_SIZE), // -Z
  ];
  let texture: RawCubeTexture;
  try {
    texture = new RawCubeTexture(
      scene,
      faces,
      FACE_SIZE,
      Constants.TEXTUREFORMAT_RGBA,
      Constants.TEXTURETYPE_UNSIGNED_BYTE,
      false, // no mipmaps (flat ambient — no roughness LODs needed)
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
    dispose(): void {
      if (scene.environmentTexture === texture) scene.environmentTexture = null;
      texture.dispose();
    },
  };
}
