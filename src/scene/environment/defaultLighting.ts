// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Default lighting profile, a shell affordance.
 *
 * A world that declares no light of its own (the minimal-ingest case) still has to be lit. The shell adds a
 * hemispheric fill and a directional key, in one of two styles:
 *
 * - `look`, part of the default look (defaultLook.ts), for a world that declares no look at all: a cool sky fill
 *   over a darker warm ground, with no highlight of its own (sheen is the environment's job), and a warm sun part
 *   way up the sky that gives shapes their form; the session hands that sun to the world's shadow rig unless the
 *   visitor arrives under cover. Its intensities are tuned for the tone curve (toneCurve.ts).
 * - `plain`, for a world that declares a look of its own but no light: the lights such a world has always had.
 *
 * A world with a sky of its own declares its look, so the default look's sun never has a sky to follow. This creates
 * ONLY the lights. The neutral environment (scene.environmentTexture) is applied by applyEnvironment, which also
 * decides, after buildWorld, whether the profile applies at all (zero declared lights).
 *
 * Both Light classes are deep-imported and already in the main bundle (worldSession/lightEntity).
 */
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import type { Scene } from '@babylonjs/core/scene';
import { sunDirectionOf } from '../../veml/parse40';

/** Distinct names so the session and tests can find both (a no-lights world) or neither (a lit world). */
export const DEFAULT_HEMISPHERIC_NAME = 'defaultLightingHemispheric';
export const DEFAULT_KEY_NAME = 'defaultLightingKey';

/**
 * Where the default look's sun stands when the world does not say: 38 degrees up, at a bearing of 145 degrees in
 * the `sky` profile's terms. A visitor arriving at a world's usual entry point, facing -Z, has it behind them and
 * to one side, so what they see first is lit and its shadow falls away from them.
 */
export const DEFAULT_SUN_ELEVATION_DEG = 38;
export const DEFAULT_SUN_AZIMUTH_DEG = 145;

/** The two styles: the default look's, and the lights a world with a look of its own has always had. */
const STYLES = {
  look: { fill: 0.6, sky: [0.86, 0.92, 1.0], ground: [0.36, 0.32, 0.28], quietFill: true, key: 1.4, color: [1.0, 0.93, 0.82] },
  plain: { fill: 0.7, sky: [1, 1, 1], ground: [0.3, 0.3, 0.35], quietFill: false, key: 0.8, color: [1, 1, 1] },
} as const;
const PLAIN_KEY_TRAVEL = new Vector3(-0.5, -1, -0.6);

export interface DefaultLightingHandle {
  /** The key, for the session to hand to the shadow rig (the default look's sun). */
  readonly sun: DirectionalLight;
  dispose(): void;
}

export interface DefaultLightingOptions {
  /** `look` for a world with the default look, `plain` otherwise (the default). */
  style?: 'look' | 'plain';
}

/**
 * Create the default lighting profile: the fill and the key. Returns a handle whose `dispose()` removes them (a
 * reused scene returns to baseline).
 */
export function createDefaultLightingProfile(scene: Scene, options: DefaultLightingOptions = {}): DefaultLightingHandle {
  const style = STYLES[options.style ?? 'plain'];
  const hemi = new HemisphericLight(DEFAULT_HEMISPHERIC_NAME, new Vector3(0, 1, 0), scene);
  hemi.intensity = style.fill;
  hemi.diffuse = new Color3(...style.sky);
  hemi.groundColor = new Color3(...style.ground);
  if (style.quietFill) hemi.specular = new Color3(0, 0, 0);

  let travel = PLAIN_KEY_TRAVEL.clone();
  if (options.style === 'look') {
    const toward = sunDirectionOf({ sunElevation: DEFAULT_SUN_ELEVATION_DEG, sunAzimuth: DEFAULT_SUN_AZIMUTH_DEG });
    travel = new Vector3(-toward.x, -toward.y, -toward.z).normalize();
  }
  const sun = new DirectionalLight(DEFAULT_KEY_NAME, travel, scene);
  sun.intensity = style.key;
  sun.diffuse = new Color3(...style.color);

  return {
    sun,
    dispose(): void {
      hemi.dispose();
      sun.dispose();
    },
  };
}
