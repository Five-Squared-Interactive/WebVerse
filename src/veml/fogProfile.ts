// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The `fog` profile as read from a document (specs/veml/profiles/fog.md):
 * the world's `fog:fog` in `environment`, and `fog:volume` on entities and
 * in `environment`. The core parser keeps both as unknown elements; a world
 * that declares the profile has them read here, and the unknown-element
 * warnings for them are withdrawn, since a shell implementing a profile must
 * not emit them. Out-of-range numbers clamp with `veml:fog:out-of-range`,
 * once per attribute; a second `fog:fog` is `veml:fog:duplicate`; a shape
 * outside the four is a box, with `veml:fog:shape`.
 */
import { parseColor, type OpaqueNode } from '@fivesqd/veml-parse';
import type { VemlFog, VemlFogVolume, VemlWaterColor } from './documentModel';
import type { VemlParseWarning } from './parser';

export const FOG_DEFAULTS = Object.freeze({ amount: 0, floor: 0, color: '#d1d6dbff', patchiness: 0, haze: 0 });
export const FOG_VOLUME_DEFAULTS = Object.freeze({ density: 0.5, color: '#ffffffff', falloff: 0.3, glow: 0 });
const SHAPES = new Set(['box', 'sphere', 'cylinder', 'cone']);

export interface FogReader {
  /** The world's fog from `environment`'s unknown elements, or undefined when it carries none. */
  fog(environment: readonly OpaqueNode[]): VemlFog | undefined;
  /** The volumes among an element's unknown children, or undefined when there are none. */
  volumes(children: readonly OpaqueNode[]): VemlFogVolume[] | undefined;
  /** Withdraw the unknown-element warnings for what this reader implements. Call once, last. */
  finish(): void;
}

export function createFogReader(warnings: VemlParseWarning[]): FogReader {
  const warned = new Set<string>();
  const warn = (slug: string, path: string): void => void warnings.push({ kind: 'diagnostic', name: `veml:fog:${slug}`, path });

  const num = (bag: Record<string, string>, attr: string, lo: number, hi: number, fallback: number): number => {
    const raw = bag[attr];
    if (raw === undefined) return fallback;
    const v = Number(raw);
    const clamped = Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
    if (clamped !== v && !warned.has(attr)) {
      warned.add(attr);
      warn('out-of-range', Number.isFinite(v) ? `${attr}=${v} clamped to ${clamped}` : `${attr}="${raw}"`);
    }
    return clamped;
  };

  const color = (bag: Record<string, string>, fallback: string): VemlWaterColor => {
    const parsed = parseColor(bag['color'] ?? fallback);
    if (parsed.diagnostic) warnings.push({ kind: 'diagnostic', name: parsed.diagnostic.id, path: 'fog@color' });
    const c = parsed.color.form === 'neutral' ? parseColor(fallback).color : parsed.color;
    return c.form === 'neutral' ? { r: 0.5, g: 0.5, b: 0.5, a: 1 } : { r: c.r, g: c.g, b: c.b, a: c.a };
  };

  return {
    fog(environment) {
      const nodes = environment.filter((n) => n.tag === 'fog');
      if (nodes.length === 0) return undefined;
      if (nodes.length > 1) warn('duplicate', 'a second <fog:fog> is ignored; the first is the world\'s');
      const a = nodes[0]!.attributes;
      return {
        amount: num(a, 'amount', 0, 1, FOG_DEFAULTS.amount),
        height: a['height'] === undefined || a['height'] === 'none' ? null : num(a, 'height', 0.5, 5000, 0.5),
        floor: num(a, 'floor', -Number.MAX_VALUE, Number.MAX_VALUE, FOG_DEFAULTS.floor),
        color: color(a, FOG_DEFAULTS.color),
        patchiness: num(a, 'patchiness', 0, 1, FOG_DEFAULTS.patchiness),
        haze: num(a, 'haze', 0, 4, FOG_DEFAULTS.haze),
      };
    },
    volumes(children) {
      const nodes = children.filter((n) => n.tag === 'volume');
      if (nodes.length === 0) return undefined;
      return nodes.map((n) => {
        const a = n.attributes;
        const shape = a['shape'] ?? 'box';
        if (!SHAPES.has(shape)) warn('shape', `shape="${shape}" is a box`);
        return {
          shape: (SHAPES.has(shape) ? shape : 'box') as VemlFogVolume['shape'],
          density: num(a, 'density', 0, 1, FOG_VOLUME_DEFAULTS.density),
          color: color(a, FOG_VOLUME_DEFAULTS.color),
          falloff: num(a, 'falloff', 0, 1, FOG_VOLUME_DEFAULTS.falloff),
          glow: num(a, 'glow', 0, 1, FOG_VOLUME_DEFAULTS.glow),
        };
      });
    },
    finish() {
      // In place, as the water and sky profiles withdraw theirs.
      for (let i = warnings.length - 1; i >= 0; i -= 1) {
        const w = warnings[i]!;
        if (w.name === 'veml:2:unknown-element' && (w.path === '<fog>' || w.path === '<volume>')) warnings.splice(i, 1);
      }
    },
  };
}

const hex = (v: number): string => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');

/**
 * A planet's fog hint as the world's `fog:fog` answers it, for a hint left at
 * `auto` (profiles/client-hints.md): the same quantity under the planet's
 * name. Undefined where the fog says nothing for it (a height of `none`, which
 * a planet's fog cannot be), so the planet's own choice stands.
 */
export function fogHintFromProfile(name: string, fog: VemlFog): string | undefined {
  switch (name) {
    case 'planet.fog':
      return String(fog.amount);
    case 'planet.fog-height':
      return fog.height === null ? undefined : String(Math.max(10, fog.height));
    case 'planet.fog-floor':
      return String(fog.floor);
    case 'planet.fog-color':
      return `#${hex(fog.color.r)}${hex(fog.color.g)}${hex(fog.color.b)}`;
    case 'planet.fog-patchiness':
      return String(fog.patchiness);
    case 'planet.haze':
      return String(fog.haze);
    default:
      return undefined;
  }
}
