// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Colour temperature for lights.
 *
 * A light's `temperature` (kelvin) tints its colour: 2700 K is the orange of
 * an incandescent bulb, 6500 K is daylight white, higher is blue. The mapping
 * is Tanner Helland's fit to the black-body locus ("How to Convert
 * Temperature (K) to RGB", 2012), which is accurate to a few percent between
 * 1000 K and 40000 K and cheap. Its output is normalised so that 6500 K is
 * exactly white: the tint is relative to daylight, and an authored colour
 * with no temperature, or the neutral one, passes through unchanged.
 *
 * Colour and temperature compose per channel: `color × tint(temperature)`.
 * The authored colour is what the light would be in daylight; the
 * temperature warms or cools it. This is the same rule for a VEML light and
 * for `SetLightProperties`, so a script sees exactly what the document
 * declares.
 */

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** The temperature that leaves a colour as authored. */
export const NEUTRAL_KELVIN = 6500;
/** The fit's range; values outside are clamped to it. */
export const KELVIN_MIN = 1000;
export const KELVIN_MAX = 40000;

const WHITE: Rgb = { r: 1, g: 1, b: 1 };

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Helland's fit, in 0..1 per channel, before normalisation. */
function blackBodyRgb(kelvin: number): Rgb {
  const t = kelvin / 100;
  let r: number;
  let g: number;
  let b: number;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = 255;
  }
  return { r: clamp01(r / 255), g: clamp01(g / 255), b: clamp01(b / 255) };
}

const NEUTRAL = blackBodyRgb(NEUTRAL_KELVIN);

/**
 * The tint for a temperature, normalised so `NEUTRAL_KELVIN` is white. A
 * non-finite temperature is no temperature: white.
 */
export function kelvinToRgb(kelvin: number): Rgb {
  if (!Number.isFinite(kelvin)) return { ...WHITE };
  const k = Math.min(KELVIN_MAX, Math.max(KELVIN_MIN, kelvin));
  const raw = blackBodyRgb(k);
  return { r: clamp01(raw.r / NEUTRAL.r), g: clamp01(raw.g / NEUTRAL.g), b: clamp01(raw.b / NEUTRAL.b) };
}

/** The light's colour: the authored colour scaled per channel by the temperature's tint. */
export function composeLightColor(color: Rgb, kelvin?: number): Rgb {
  if (kelvin === undefined) return { r: color.r, g: color.g, b: color.b };
  const tint = kelvinToRgb(kelvin);
  return { r: color.r * tint.r, g: color.g * tint.g, b: color.b * tint.b };
}
