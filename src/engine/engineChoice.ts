// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Engine-path vocabulary and the boot log-line contract. The capability probe
 * and the actual decision live in `bootstrap.ts` (they are inherently async
 * and failure-driven); this module owns the strings both tiers assert on.
 */

export type EngineKind = 'webgpu' | 'webgl2';

/**
 * The boot log line contract: the e2e tier asserts this exact shape, so keep
 * it stable ("[webverse] engine: webgpu" | "[webverse] engine: webgl2").
 */
export function engineBootLogLine(kind: EngineKind): string {
  return `[webverse] engine: ${kind}`;
}

/**
 * Asked of every engine the page makes: matrices kept in doubles. A world may
 * put things hundreds of thousands of kilometres from its origin, where a
 * single-precision matrix places them to the nearest tens of metres. The
 * first engine on a page fixes how matrices are stored for the page's whole
 * life, so no engine may be made without it.
 */
export const ENGINE_PRECISION_OPTIONS = { useHighPrecisionMatrix: true } as const;

/**
 * Asked of every world's scene: drawn about the eye. As each camera draws,
 * its own place is taken from every position on the way to the graphics card,
 * in doubles, so what reaches single precision is the small distance from the
 * eye and not the large one from the world's origin (draft 4.2, Precision).
 * Positions in the scene stay the world's own: nothing is moved.
 */
export const WORLD_SCENE_OPTIONS = { useFloatingOrigin: true } as const;

/**
 * The WebGPU engine's options. Under the GPU profile the device also asks for
 * `timestamp-query`, the feature that lets the profiler time each render pass
 * on the graphics card (Babylon drops it again if the adapter lacks it);
 * otherwise the device asks for no optional feature, as always.
 */
export function webgpuEngineOptions(gpuTiming: boolean): { antialias: true; useHighPrecisionMatrix: true; deviceDescriptor?: { requiredFeatures: ['timestamp-query'] } } {
  const base = { antialias: true, ...ENGINE_PRECISION_OPTIONS } as const;
  return gpuTiming ? { ...base, deviceDescriptor: { requiredFeatures: ['timestamp-query'] } } : { ...base };
}

/** The WebGL2 engine's options: the fallback, and the engine a page loaded again to enter VR starts with. */
export function webgl2EngineOptions(): { useHighPrecisionMatrix: true } {
  return { ...ENGINE_PRECISION_OPTIONS };
}
