// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// lite-procedural-sky config resolution, PURE (node, no
// Babylon). resolveSkyConfig turns the parsed 57-attribute bag into the render
// struct: colors via parseVemlColorValue (reused), range-gated numerics
// validated (out-of-range → XSD default + warn, NEVER fail), own-property guard
// against prototype pollution.
import { describe, expect, it, vi } from 'vitest';
import { resolveSkyConfig } from '../../src/scene/environment/skyConfig';
import type { VemlLiteProceduralSky } from '../../src/veml/documentModel';

describe('resolveSkyConfig — colors (AC1, reuses parseVemlColorValue)', () => {
  it('resolves day-sky / day-horizon / sun-zenith / ground colors from their strings', () => {
    const sky: VemlLiteProceduralSky = {
      daySkyColor: '#08124100', // 8-hex, alpha dropped
      dayHorizonColor: '#448bc5ff',
      sunZenithColor: 'color(158 129 58 0)', // color() ints — HDR (>1) preserved
      groundColor: '#07070700',
    };
    const c = resolveSkyConfig(sky);
    expect(c.skyColor.r).toBeCloseTo(0x08 / 255, 5);
    expect(c.skyColor.b).toBeCloseTo(0x41 / 255, 5);
    expect(c.horizonColor.r).toBeCloseTo(0x44 / 255, 5);
    expect(c.sunColor.r).toBe(158); // HDR value preserved (not clamped)
    expect(c.groundColor.r).toBeCloseTo(0x07 / 255, 5);
  });

  it('uses the XSD default color when an attribute is absent', () => {
    const c = resolveSkyConfig({});
    // default day-sky-color #08124100
    expect(c.skyColor.r).toBeCloseTo(0x08 / 255, 5);
    // default sun-zenith color(158 129 58 0)
    expect(c.sunColor.g).toBe(129);
  });
});

describe('resolveSkyConfig — flags + tag', () => {
  it('reads booleans and the sun-entity-tag', () => {
    const c = resolveSkyConfig({ sunEnabled: false, groundEnabled: false, sunEntityTag: 'sun' });
    expect(c.sunEnabled).toBe(false);
    expect(c.groundEnabled).toBe(false);
    expect(c.sunEntityTag).toBe('sun');
    expect(c.dayNightCycleEnabled).toBe(true); // default
  });

  it('absent sun-entity-tag → undefined (the missing-sun fallback trigger)', () => {
    expect(resolveSkyConfig({}).sunEntityTag).toBeUndefined();
    expect(resolveSkyConfig({ sunEntityTag: '' }).sunEntityTag).toBeUndefined();
  });
});

describe('resolveSkyConfig — out-of-range numerics (AC3: default + warn, never fail)', () => {
  it('clamps out-of-range values to the XSD default with a warning', () => {
    const warn = vi.fn();
    const c = resolveSkyConfig(
      { groundHeight: 5, groundFadeAmount: -1, horizonSkyBlend: 0, sunDiameter: -3 },
      warn,
    );
    expect(c.groundHeight).toBe(-0.02); // default
    expect(c.groundFadeAmount).toBe(0.02);
    expect(c.horizonSkyBlend).toBe(0.579);
    expect(c.sunDiameter).toBe(2);
    expect(warn).toHaveBeenCalledTimes(4);
  });

  it('keeps an in-range authored value', () => {
    const c = resolveSkyConfig({ groundHeight: 0.5, horizonSkyBlend: 1.5, sunDiameter: 10 });
    expect(c.groundHeight).toBe(0.5);
    expect(c.horizonSkyBlend).toBe(1.5);
    expect(c.sunDiameter).toBe(10);
  });

  it('never throws on a garbage color (parseVemlColorValue fallback)', () => {
    expect(() => resolveSkyConfig({ daySkyColor: 'notacolor' })).not.toThrow();
    const c = resolveSkyConfig({ daySkyColor: 'notacolor' });
    expect(c.skyColor).toEqual({ r: 0.5, g: 0.5, b: 0.5 }); // gray fallback
  });
});

describe('resolveSkyConfig — prototype-pollution guard (bit 2.2 + 3.1)', () => {
  it('does NOT read an INHERITED attribute value (own-property guard)', () => {
    // A bag whose PROTOTYPE carries groundColor; the own property is absent.
    const polluted = Object.create({ groundColor: '#ff0000ff' }) as VemlLiteProceduralSky;
    const c = resolveSkyConfig(polluted);
    // Must use the XSD default (#07070700 ≈ 0.0275), NOT the inherited red.
    expect(c.groundColor.r).toBeCloseTo(0x07 / 255, 5);
    expect(c.groundColor.r).not.toBe(1);
  });
});
