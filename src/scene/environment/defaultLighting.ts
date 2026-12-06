// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Default lighting profile, a shell affordance.
 *
 * A world lit only by its skybox/ambient leaves StandardMaterial primitives
 * dark, so the shell ADDS a hemispheric + directional key light: a world with
 * NO declared lights (the minimal-ingest case) still looks good without
 * hand-tuned lighting. This is a shell default, not a VEML requirement.
 *
 * This creates ONLY the two lights. The neutral IBL (scene.environmentTexture)
 * is applied SEPARATELY by the color/neutral background branch of
 * applyEnvironment (neutralEnvironment.ts) and is REUSED — it is not
 * created or touched here. Applied only when the world declares zero `light`
 * entities (the count is checked by applyEnvironment after buildWorld).
 *
 * Both Light classes are deep-imported (keeping the bundle lean) and are
 * already in the main bundle (worldSession/lightEntity), so this costs ~0 KB.
 * Light intensities are design choices tuned for plain visibility, not a
 * contract.
 */
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import type { Scene } from '@babylonjs/core/scene';

/** Distinct names so the e2e can assert both presence (a no-lights world) and
 * ABSENCE (a lights-declaring world). */
export const DEFAULT_HEMISPHERIC_NAME = 'defaultLightingHemispheric';
export const DEFAULT_KEY_NAME = 'defaultLightingKey';

export interface DefaultLightingHandle {
  dispose(): void;
}

/**
 * Create the default lighting profile: a hemispheric ambient fill + a
 * directional key light. Returns a handle whose `dispose()` removes both lights
 * (churn-critical — a reused scene returns to baseline).
 */
export function createDefaultLightingProfile(scene: Scene): DefaultLightingHandle {
  const hemi = new HemisphericLight(DEFAULT_HEMISPHERIC_NAME, new Vector3(0, 1, 0), scene);
  hemi.intensity = 0.7;
  // A subtly darker ground term gives primitives shape without a second rig.
  hemi.groundColor = new Color3(0.3, 0.3, 0.35);

  const key = new DirectionalLight(DEFAULT_KEY_NAME, new Vector3(-0.5, -1, -0.6), scene);
  key.intensity = 0.8;

  return {
    dispose(): void {
      hemi.dispose();
      key.dispose();
    },
  };
}
