// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Device capability floors, ceilings, and clamp resolution.
 *
 * MAIN-BUNDLE module, deliberately tiny and dependency-free (ZERO imports —
 * pinned by the requirements tier): it is consumed at engine init
 * (src/engine/bootstrap.ts), so it cannot be code-split, and every byte here
 * counts against the main-bundle budget.
 *
 * "Key adapter limits" (browser policy): the four WebGPU limits that govern
 * buffer/texture sizing, so buffers can be sized to the portable floor.
 * PORTABLE_FLOOR values are
 * the WebGPU-spec GUARANTEED MINIMUMS (base limit values every conformant
 * WebGPU implementation supports): maxTextureDimension2D 8192, maxBufferSize
 * 256 MiB, maxUniformBufferBindingSize 64 KiB, maxStorageBufferBindingSize
 * 128 MiB.
 *
 * THE CLAMP RULE (per key):
 *
 *   effective = max(PORTABLE_FLOOR[key], min(CONFIGURED_BUFFER_CEILINGS[key], actual[key]))
 *   clamped  ⇔  actual[key] < CONFIGURED_BUFFER_CEILINGS[key]
 *
 * Consequences: a roomy device runs at the configured ceilings unclamped; a
 * mid device between floor and configured runs at its actual value, flagged;
 * a device reporting BELOW the floor still gets effective = floor — the app
 * never sizes buffers below the portable floor (a
 * sub-floor device is out-of-spec and worlds may fail later, but buffer
 * sizing stays portable). A key ABSENT from `actual` (WebGL2 exposes no
 * buffer-size caps) resolves to effective = floor, unclamped, and is marked
 * actualKnown: false so the HUD prints "n/a" instead of a fake number.
 * Non-finite or negative actuals are treated as absent — never throw.
 *
 * Nothing sizes buffers from `effective` yet; the resolved caps exist at
 * engine init and are surfaced and flagged by the debug HUD.
 */

export const DEVICE_LIMIT_KEYS = [
  'maxTextureDimension2D',
  'maxBufferSize',
  'maxUniformBufferBindingSize',
  'maxStorageBufferBindingSize',
] as const;

export type DeviceLimitKey = (typeof DEVICE_LIMIT_KEYS)[number];

/** Actual limits as reported by the device (any subset of the key set). */
export type DeviceLimitValues = Partial<Record<DeviceLimitKey, number>>;

/** WebGPU-spec guaranteed minimums — THE portable floor. */
export const PORTABLE_FLOOR: Readonly<Record<DeviceLimitKey, number>> = {
  maxTextureDimension2D: 8192,
  maxBufferSize: 268_435_456, // 256 MiB
  maxUniformBufferBindingSize: 65_536, // 64 KiB
  maxStorageBufferBindingSize: 134_217_728, // 128 MiB
};

/**
 * What v4 would LIKE to use when the device allows it. Every value is
 * strictly above its floor so the clamp is observable (self-consistency
 * pinned by the requirements tier). v4 browser policy; tune per-story when
 * real worlds need more.
 */
export const CONFIGURED_BUFFER_CEILINGS: Readonly<Record<DeviceLimitKey, number>> = {
  maxTextureDimension2D: 16_384,
  maxBufferSize: 536_870_912, // 512 MiB
  maxUniformBufferBindingSize: 262_144, // 256 KiB
  maxStorageBufferBindingSize: 268_435_456, // 256 MiB
};

/**
 * The `?limits=low` synthetic constrained device: every key present and strictly BELOW its portable
 * floor, so resolution lands every effective value EXACTLY on the floor with
 * every key clamped — on BOTH engine paths (bootstrap substitutes this object
 * for whatever the real device reports). Shared by production and the
 * requirements tier so the test pins the very object bootstrap uses (no
 * copy-paste drift between the test and the code).
 */
export const LOW_LIMITS_OVERRIDE: Readonly<Record<DeviceLimitKey, number>> = {
  maxTextureDimension2D: 2_048,
  maxBufferSize: 33_554_432, // 32 MiB
  maxUniformBufferBindingSize: 16_384, // 16 KiB
  maxStorageBufferBindingSize: 33_554_432, // 32 MiB
};

export interface ResolvedLimit {
  /** Device-reported value, or null when unknown on this engine path. */
  readonly actual: number | null;
  /** False when the engine path cannot report this limit (HUD shows "n/a"). */
  readonly actualKnown: boolean;
  readonly configured: number;
  readonly floor: number;
  /** max(floor, min(configured, actual)); floor when actual is unknown. */
  readonly effective: number;
  /** True when the device forced us below the configured ceiling. */
  readonly clamped: boolean;
  /**
   * True when the device reported BELOW the portable floor: effective was
   * RAISED to the floor, above the device-reported capability (the
   * out-of-spec-device posture — buffer sizing stays portable, worlds may
   * fail later). Distinct from the benign clamped case where effective =
   * actual; consumers and the HUD must be able to tell them apart.
   */
  readonly belowFloor: boolean;
}

export interface ResolvedDeviceCaps {
  readonly limits: Readonly<Record<DeviceLimitKey, ResolvedLimit>>;
  /** True when ANY key is clamped — drives the HUD banner + flag attribute. */
  readonly anyClamped: boolean;
  /** True when ANY key resolved to a floor ABOVE the device-reported value. */
  readonly anyBelowFloor: boolean;
}

/**
 * Resolve device-reported limits against the configured ceilings and the
 * portable floor. Pure; runs ONCE at engine init. Never throws.
 */
export function resolveDeviceCaps(actual: DeviceLimitValues): ResolvedDeviceCaps {
  const limits = {} as Record<DeviceLimitKey, ResolvedLimit>;
  let anyClamped = false;
  let anyBelowFloor = false;
  for (const key of DEVICE_LIMIT_KEYS) {
    const configured = CONFIGURED_BUFFER_CEILINGS[key];
    const floor = PORTABLE_FLOOR[key];
    const raw = actual[key];
    // NaN/Infinity/negative are treated as absent (misreporting device).
    const known = typeof raw === 'number' && Number.isFinite(raw) && raw >= 0;
    const clamped = known && (raw as number) < configured;
    const belowFloor = known && (raw as number) < floor;
    const effective = known
      ? Math.max(floor, Math.min(configured, raw as number))
      : floor;
    if (clamped) anyClamped = true;
    if (belowFloor) anyBelowFloor = true;
    limits[key] = {
      actual: known ? (raw as number) : null,
      actualKnown: known,
      configured,
      floor,
      effective,
      clamped,
      belowFloor,
    };
  }
  return { limits, anyClamped, anyBelowFloor };
}
