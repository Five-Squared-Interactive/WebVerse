// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The `?gpu-profile` page flag: opens the GPU profile, a developer
 * diagnostic that times what each of a planet's effects costs the graphics
 * card. `?gpu-profile` profiles at the visitor's own quality tier;
 * `?gpu-profile=ultra` (or low, medium, high) sets the tier for this visit
 * first, without saving it. `0`, `off` and `false` leave it off.
 *
 * In the main bundle, so it imports nothing but the tier names; the profiler
 * itself is code-split (src/debug/gpuProfile.ts) and only fetched when this
 * says so. A plain query parameter, not a world's: nothing a world sees.
 */

import { QUALITY_TIERS, type QualityTier } from '../settings/quality';

export const GPU_PROFILE_PARAM = 'gpu-profile';

export interface GpuProfileFlag {
  /** The tier to profile at; null keeps the visitor's. */
  tier: QualityTier | null;
}

export function parseGpuProfileFlag(search: string): GpuProfileFlag | null {
  let raw: string | null;
  try {
    raw = new URLSearchParams(search).get(GPU_PROFILE_PARAM);
  } catch {
    return null;
  }
  if (raw === null) return null;
  const value = raw.trim().toLowerCase();
  if (value === '0' || value === 'off' || value === 'false') return null;
  const tier = QUALITY_TIERS.find((t) => t === value);
  return { tier: tier ?? null };
}
