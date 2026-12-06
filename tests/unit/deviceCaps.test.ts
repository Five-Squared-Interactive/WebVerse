// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit: device-caps clamp resolution (pure logic, node env).
// The rule under test (src/engine/deviceCaps.ts):
//   effective = max(floor, min(configured, actual)); clamped ⇔ actual < configured
// Absent/non-finite/negative actuals resolve to the floor, unclamped, with
// actualKnown false ("n/a" display). Behavior-asserting only: every test
// drives resolveDeviceCaps and asserts outputs.
import { describe, expect, it } from 'vitest';
import {
  CONFIGURED_BUFFER_CEILINGS,
  DEVICE_LIMIT_KEYS,
  LOW_LIMITS_OVERRIDE,
  PORTABLE_FLOOR,
  resolveDeviceCaps,
} from '../../src/engine/deviceCaps';

describe('resolveDeviceCaps', () => {
  it('actual above configured → effective = configured, unclamped (roomy desktop)', () => {
    const actual = {
      maxTextureDimension2D: 32_768,
      maxBufferSize: 4_294_967_296,
      maxUniformBufferBindingSize: 1_048_576,
      maxStorageBufferBindingSize: 4_294_967_296,
    };
    const caps = resolveDeviceCaps(actual);
    for (const key of DEVICE_LIMIT_KEYS) {
      expect(caps.limits[key].effective).toBe(CONFIGURED_BUFFER_CEILINGS[key]);
      expect(caps.limits[key].clamped).toBe(false);
      expect(caps.limits[key].actualKnown).toBe(true);
      expect(caps.limits[key].actual).toBe(actual[key]);
    }
    expect(caps.anyClamped).toBe(false);
  });

  it('actual exactly at configured → honored, unclamped (strict less-than)', () => {
    const caps = resolveDeviceCaps({ ...CONFIGURED_BUFFER_CEILINGS });
    for (const key of DEVICE_LIMIT_KEYS) {
      expect(caps.limits[key].effective).toBe(CONFIGURED_BUFFER_CEILINGS[key]);
      expect(caps.limits[key].clamped).toBe(false);
    }
    expect(caps.anyClamped).toBe(false);
  });

  it('actual between floor and configured → effective = actual, clamped (mid device)', () => {
    const mid = {
      maxTextureDimension2D: 12_000,
      maxBufferSize: 300_000_000,
      maxUniformBufferBindingSize: 100_000,
      maxStorageBufferBindingSize: 200_000_000,
    };
    const caps = resolveDeviceCaps(mid);
    for (const key of DEVICE_LIMIT_KEYS) {
      expect(caps.limits[key].effective).toBe(mid[key]);
      expect(caps.limits[key].clamped).toBe(true);
      // Clamped-to-DEVICE, not raised-to-floor (review finding: the states
      // must be distinguishable — this one is benign).
      expect(caps.limits[key].belowFloor).toBe(false);
    }
    expect(caps.anyClamped).toBe(true);
    expect(caps.anyBelowFloor).toBe(false);
  });

  it('actual below floor → effective = EXACTLY the portable floor, clamped + belowFloor (the AC headline case)', () => {
    const caps = resolveDeviceCaps({ ...LOW_LIMITS_OVERRIDE });
    for (const key of DEVICE_LIMIT_KEYS) {
      expect(caps.limits[key].effective).toBe(PORTABLE_FLOOR[key]);
      expect(caps.limits[key].clamped).toBe(true);
      // Raised ABOVE the device report — the dangerous state, flagged.
      expect(caps.limits[key].belowFloor).toBe(true);
      expect(caps.limits[key].actual).toBe(LOW_LIMITS_OVERRIDE[key]);
    }
    expect(caps.anyClamped).toBe(true);
    expect(caps.anyBelowFloor).toBe(true);
  });

  it('absent key → effective = floor, unclamped, actualKnown false (WebGL2 buffer caps)', () => {
    // The WebGL2 shape: texture size known, buffer-size keys absent.
    const caps = resolveDeviceCaps({ maxTextureDimension2D: 16_384 });
    expect(caps.limits.maxTextureDimension2D.actualKnown).toBe(true);
    expect(caps.limits.maxTextureDimension2D.effective).toBe(16_384);
    for (const key of [
      'maxBufferSize',
      'maxUniformBufferBindingSize',
      'maxStorageBufferBindingSize',
    ] as const) {
      expect(caps.limits[key].actual).toBeNull();
      expect(caps.limits[key].actualKnown).toBe(false);
      expect(caps.limits[key].effective).toBe(PORTABLE_FLOOR[key]);
      expect(caps.limits[key].clamped).toBe(false);
      expect(caps.limits[key].belowFloor).toBe(false);
    }
    expect(caps.anyClamped).toBe(false);
    expect(caps.anyBelowFloor).toBe(false);
  });

  it('NaN / Infinity / negative actuals are treated as absent — never throw', () => {
    const caps = resolveDeviceCaps({
      maxTextureDimension2D: Number.NaN,
      maxBufferSize: Number.POSITIVE_INFINITY,
      maxUniformBufferBindingSize: -1,
    });
    for (const key of [
      'maxTextureDimension2D',
      'maxBufferSize',
      'maxUniformBufferBindingSize',
      'maxStorageBufferBindingSize',
    ] as const) {
      expect(caps.limits[key].actualKnown).toBe(false);
      expect(caps.limits[key].actual).toBeNull();
      expect(caps.limits[key].effective).toBe(PORTABLE_FLOOR[key]);
      expect(caps.limits[key].clamped).toBe(false);
    }
    expect(caps.anyClamped).toBe(false);
  });

  it('anyClamped aggregates: one clamped key flips it, all-unclamped keeps it false', () => {
    const oneLow = resolveDeviceCaps({
      maxTextureDimension2D: 4_096, // below floor → clamped
      maxBufferSize: CONFIGURED_BUFFER_CEILINGS.maxBufferSize,
    });
    expect(oneLow.limits.maxTextureDimension2D.clamped).toBe(true);
    expect(oneLow.limits.maxTextureDimension2D.belowFloor).toBe(true);
    expect(oneLow.limits.maxBufferSize.clamped).toBe(false);
    expect(oneLow.limits.maxBufferSize.belowFloor).toBe(false);
    expect(oneLow.anyClamped).toBe(true);
    expect(oneLow.anyBelowFloor).toBe(true);
  });

  it('self-consistency: every configured ceiling is strictly above its floor, every override strictly below', () => {
    // Guards the constants themselves: a ceiling at/below its floor makes the
    // clamp unobservable; an override at/above a floor breaks the e2e's
    // floor-exact assertion.
    for (const key of DEVICE_LIMIT_KEYS) {
      expect(CONFIGURED_BUFFER_CEILINGS[key]).toBeGreaterThan(PORTABLE_FLOOR[key]);
      expect(LOW_LIMITS_OVERRIDE[key]).toBeLessThan(PORTABLE_FLOOR[key]);
    }
  });
});
