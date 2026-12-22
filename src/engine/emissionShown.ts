// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What is shown for a surface that gives off more light than the screen's
 * white.
 *
 * A model can say a surface glows at a strength above one: a lamp's globe,
 * warm and strong. Painted as it stands, each channel that goes over the
 * top is cut off there, and a warm lamp three channels over comes out flat
 * white. A maker's own tool does not show it so: its view brings a strong
 * colour up to the top and pales it toward white the stronger it is,
 * without ever losing the colour.
 *
 * This does the same for the one thing that is over the top, and leaves
 * everything else as made: a glow whose strength and colour together stay
 * within the screen's white is not touched. How fast it pales was fitted to
 * Blender 4.5's AgX view, measured for a warm lamp at strengths from 1.5 to
 * 10, counting from where a colour stands at strength one.
 *
 * Only for a world drawn with no tone curve (`hints:view tone="none"`). Where
 * a curve is drawn (scene/environment/toneCurve.ts), it already pales what is
 * over the top, and paling the glow here as well would pale it twice, so the
 * glow is left as made. Zero imports.
 */

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** How far toward white the strongest glow goes, and how quickly it gets there as strength rises. */
const PALEST = 0.7;
const PALING = 0.8;

/**
 * A glow's colour and strength as they are to be painted. Within the screen's white, as made. Over it: at full
 * strength, its brightest channel at the top, its colour kept and paled by how far over it was. Under a tone
 * curve (`toned`), as made: the curve does the paling.
 */
export function shownEmission(color: Rgb, intensity: number, toned = false): { color: Rgb; intensity: number } {
  if (toned) return { color, intensity };
  const top = Math.max(color.r, color.g, color.b);
  const over = top * intensity;
  if (!Number.isFinite(over) || !(over > 1) || !(top > 0)) return { color, intensity };
  const pale = PALEST * (1 - Math.pow(over, -PALING));
  const shown = (c: number): number => {
    const own = c / top;
    return own + (1 - own) * pale;
  };
  return { color: { r: shown(color.r), g: shown(color.g), b: shown(color.b) }, intensity: 1 };
}
