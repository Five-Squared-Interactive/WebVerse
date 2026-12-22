// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Shadow chunk — CODE-SPLIT.
 *
 * A registered chunk manifest module (see MANIFEST_MODULES in
 * tooling/check-shader-imports.mjs): the one place the shadow-map shaders are
 * imported, and the one legal import site for the shadow generators. Loaded
 * only through `import()` from the shadow rig, the first time a light in the
 * world asks to cast shadows — a world without one never fetches it, and the
 * main bundle stays flat.
 *
 * The GLSL shaders ride in the chunk (WebGL2 is the floor); the WGSL pair is
 * loaded only when the WebGPU engine is in use, like the other chunks. Each
 * specifier here is mirrored in `optimizeDeps.include` in vite.config.ts.
 */
import '@babylonjs/core/Shaders/shadowMap.vertex';
import '@babylonjs/core/Shaders/shadowMap.fragment';
import '@babylonjs/core/Shaders/depthBoxBlur.fragment';
import '@babylonjs/core/Shaders/ShadersInclude/shadowMapFragmentSoftTransparentShadow';

export { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
export { CascadedShadowGenerator } from '@babylonjs/core/Lights/Shadows/cascadedShadowGenerator';

/** The WGSL shadow shaders, for the WebGPU engine only. */
export async function loadWebGPUShadowShaders(): Promise<void> {
  await Promise.all([
    import('@babylonjs/core/ShadersWGSL/shadowMap.vertex'),
    import('@babylonjs/core/ShadersWGSL/shadowMap.fragment'),
    import('@babylonjs/core/ShadersWGSL/depthBoxBlur.fragment'),
    import('@babylonjs/core/ShadersWGSL/ShadersInclude/shadowMapFragmentSoftTransparentShadow'),
  ]);
}

/** A spot light's shadow depth starts this far in front of its lamp, in meters. */
export const SPOT_SHADOW_NEAR_M = 0.1;
/** How far behind its caster a spot light's shadow may start, out to `SPOT_SHADOW_GAP_AT_M` from the lamp. */
export const SPOT_SHADOW_GAP_M = 0.02;
export const SPOT_SHADOW_GAP_AT_M = 10;

/**
 * Fit a spot light's shadow to its reach. Its map is a perspective one, where a fixed depth bias pushes the shadow
 * back by a distance that grows with the square of the distance from the lamp and shrinks as the near plane moves
 * out. So the depth runs from just in front of the lamp to the light's range (or `maxReach`, where it states none
 * or a longer one), and the bias is worked out from those to hold the shadow within `SPOT_SHADOW_GAP_M` of its
 * caster out to `SPOT_SHADOW_GAP_AT_M`; nearer the lamp the gap is smaller still.
 */
export function fitSpotShadow(
  light: { range: number; shadowMinZ: number; shadowMaxZ: number },
  generator: { bias: number },
  maxReach: number,
): void {
  const reach = Number.isFinite(light.range) && light.range > 0 && light.range < maxReach ? light.range : maxReach;
  const near = SPOT_SHADOW_NEAR_M;
  const far = Math.max(reach, near * 2);
  light.shadowMinZ = near;
  light.shadowMaxZ = far;
  const at = Math.min(SPOT_SHADOW_GAP_AT_M, far);
  const k = 1 / at - 1 / (at + SPOT_SHADOW_GAP_M);
  generator.bias = (k * 2 * far * near) / (far - near);
}

/**
 * How far behind its caster a perspective map's shadow starts, `distance` from the lamp, for a bias over a depth
 * range: the receiver is shadowed once its stored depth passes the caster's plus the bias.
 */
export function spotShadowGap(bias: number, near: number, far: number, distance: number): number {
  const k = (bias * (far - near)) / (2 * far * near);
  const inverse = 1 / distance - k;
  return inverse <= 0 ? Infinity : 1 / inverse - distance;
}

export type ShadowChunkModule = {
  ShadowGenerator: typeof import('@babylonjs/core/Lights/Shadows/shadowGenerator').ShadowGenerator;
  CascadedShadowGenerator: typeof import('@babylonjs/core/Lights/Shadows/cascadedShadowGenerator').CascadedShadowGenerator;
  loadWebGPUShadowShaders: typeof loadWebGPUShadowShaders;
  fitSpotShadow: typeof fitSpotShadow;
};
