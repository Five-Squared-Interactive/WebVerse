// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The `client-hints` profile's vocabulary (specs/veml/profiles/client-hints.md):
 * every hint's name, allowed values and shell default, and the one validator
 * the parser (parse40) and a script's `ClientHints.Set` both use — "validated
 * exactly as the attribute is". Pure data and one function, here in src/veml
 * because it is VEML vocabulary; the runtime is src/hints/clientHints.ts.
 */

import { parseColor } from '@fivesqd/veml-parse';

type Spec =
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'number'; min: number; max: number; words?: readonly string[] }
  | { kind: 'list'; values: readonly string[] }
  | { kind: 'uri' }
  | { kind: 'text' }
  | { kind: 'color'; words: readonly string[] }
  | { kind: 'layers'; of: { kind: 'number'; min: number; max: number } | { kind: 'color' }; words: readonly string[] };

/** The most layers a `layers` hint carries. */
export const MAX_HINT_LAYERS = 4;
const layers = (of: { kind: 'number'; min: number; max: number } | { kind: 'color' }, words: readonly string[] = ['auto']) => ({ kind: 'layers', of, words }) as const;

const BOOL = { kind: 'enum', values: ['true', 'false'] } as const;
const SHOW = { kind: 'enum', values: ['show', 'hide'] } as const;
const POINTER = { kind: 'enum', values: ['none', 'ui', 'teleport'] } as const;

/** Every hint, `element.attribute` without the prefix (the spec's script names). */
export const HINT_SPECS = {
  'people.avatar': { kind: 'uri' },
  'people.labels': SHOW,
  'people.label-height': { kind: 'number', min: 0, max: 10 },
  'people.tint': { kind: 'enum', values: ['per-person', 'none'] },
  'people.own-avatars': SHOW,
  'chat.enabled': BOOL,
  'chat.panel': SHOW,
  'controls.touch-buttons': { kind: 'list', values: ['jump', 'chat', 'fly'] },
  'controls.menu': SHOW,
  'controls.pointer': { kind: 'enum', values: ['shell', 'world'] },
  'vr.turn': { kind: 'enum', values: ['snap', 'smooth', 'none'] },
  'vr.stick-motion': BOOL,
  'vr.left-pointer': POINTER,
  'vr.right-pointer': POINTER,
  'planet.zoom': { kind: 'enum', values: ['on', 'off'] },
  'planet.air': { kind: 'number', min: 0, max: 1_000_000, words: ['auto', 'none'] },
  'planet.clouds': layers({ kind: 'number', min: 0, max: 1 }, ['auto', 'none']),
  'planet.cloud-altitude': layers({ kind: 'number', min: 0, max: 100_000 }),
  'planet.cloud-size': layers({ kind: 'number', min: 10, max: 100_000 }),
  'planet.wind': layers({ kind: 'number', min: -200, max: 200 }),
  'planet.cloud-color': layers({ kind: 'color' }),
  'planet.cloud-opacity': layers({ kind: 'number', min: 0, max: 1 }),
  'planet.cloud-shadow': layers({ kind: 'number', min: 0, max: 1 }),
  'planet.cloud-thickness': layers({ kind: 'number', min: 0, max: 10_000 }),
  'planet.cloud-base-variety': layers({ kind: 'number', min: 0, max: 1 }),
  'planet.cloud-detail': { kind: 'enum', values: ['auto', 'full', 'half', 'quarter'] },
  'planet.exposure': { kind: 'number', min: 0.1, max: 8, words: ['auto'] },
  'planet.adaptation-speed': { kind: 'number', min: 0.1, max: 10, words: ['auto'] },
  'planet.exposure-min': { kind: 'number', min: 0.1, max: 8, words: ['auto'] },
  'planet.exposure-max': { kind: 'number', min: 0.1, max: 8, words: ['auto'] },
  'planet.sunbeams': { kind: 'number', min: 0, max: 1, words: ['auto', 'none'] },
  'planet.foam': { kind: 'number', min: 0, max: 4, words: ['auto', 'none'] },
  'planet.foam-width': { kind: 'number', min: 0.01, max: 5, words: ['auto'] },
  'planet.caustics': { kind: 'number', min: 0, max: 4, words: ['auto', 'none'] },
  'planet.underwater-fog': { kind: 'number', min: 0, max: 1, words: ['auto', 'none'] },
  'planet.underwater-color': { kind: 'color', words: ['auto'] },
  'planet.block-shading': { kind: 'number', min: 0, max: 1, words: ['auto', 'none'] },
  'planet.block-glow': { kind: 'number', min: 0, max: 2, words: ['auto', 'none'] },
  'planet.sky-fill': { kind: 'number', min: 0, max: 2, words: ['auto', 'none'] },
  'planet.block-relief': { kind: 'number', min: 0, max: 2, words: ['auto', 'none'] },
  'planet.grade': { kind: 'uri' },
  'planet.focus': { kind: 'enum', values: ['auto', 'on', 'none'] },
  'planet.block-glow-color': { kind: 'color', words: ['auto'] },
  'planet.cloud-volume': { kind: 'enum', values: ['auto', 'on', 'off'] },
  'planet.stars': { kind: 'number', min: 0, max: 1, words: ['auto', 'none'] },
  'planet.star-seed': { kind: 'number', min: 0, max: 1_000_000_000, words: ['auto'] },
  'planet.sky-light': { kind: 'number', min: 0, max: 2, words: ['auto'] },
  'planet.sun-flare': { kind: 'number', min: 0, max: 1, words: ['auto', 'none'] },
  'planet.bloom': { kind: 'number', min: 0, max: 1, words: ['auto', 'none'] },
  'planet.sun-shadows': { kind: 'enum', values: ['auto', 'on', 'off'] },
  'planet.shadow-reach': { kind: 'number', min: 10, max: 10_000, words: ['auto'] },
  'planet.fog': { kind: 'number', min: 0, max: 1, words: ['auto', 'none'] },
  'planet.haze': { kind: 'number', min: 0, max: 4, words: ['auto', 'none'] },
  'planet.fog-floor': { kind: 'number', min: -10_000, max: 100_000, words: ['auto'] },
  'planet.fog-height': { kind: 'number', min: 10, max: 5000, words: ['auto'] },
  'planet.fog-color': { kind: 'color', words: ['auto'] },
  'planet.fog-patchiness': { kind: 'number', min: 0, max: 1, words: ['auto'] },
  'planet.water-reflections': { kind: 'number', min: 0, max: 1, words: ['auto', 'none'] },
  'planet.water-mirror': { kind: 'number', min: 0, max: 1, words: ['auto', 'none'] },
  'planet.water-ripple': { kind: 'number', min: 0, max: 4, words: ['auto'] },
  'planet.waves': { kind: 'number', min: 0, max: 4, words: ['auto', 'none'] },
  'planet.wave-length': { kind: 'number', min: 0.5, max: 1000, words: ['auto'] },
  'planet.wave-direction': { kind: 'number', min: 0, max: 360, words: ['auto'] },
  'planet.tide': { kind: 'number', min: 0, max: 50, words: ['auto', 'none'] },
  'planet.water-clarity': { kind: 'number', min: 0.1, max: 1000, words: ['auto'] },
  'planet.wave-speed': { kind: 'number', min: 0, max: 4, words: ['auto'] },
  'planet.wave-reach': { kind: 'number', min: 0, max: 10_000, words: ['auto'] },
  'planet.shallow-fall': { kind: 'number', min: 0, max: 1, words: ['auto'] },
  'planet.sway': { kind: 'number', min: 0, max: 4, words: ['auto', 'none'] },
  'planet.sway-speed': { kind: 'number', min: 0, max: 4, words: ['auto'] },
  'planet.edit': { kind: 'enum', values: ['auto', 'none', 'dig', 'place', 'both'] },
  'planet.reach': { kind: 'number', min: 0, max: 64, words: ['auto'] },
  'planet.blocks': { kind: 'text' },
  'planet.edit-bar': { kind: 'enum', values: ['auto', 'none'] },
  // Whether the shell says so while the planet's ground is on its way (waiting.ts).
  'planet.loading': { kind: 'enum', values: ['auto', 'none'] },
  'planet.edit-menu': { kind: 'enum', values: ['auto', 'none'] },
  'planet.edit-keys': { kind: 'text' },
  'planet.terrain-style': { kind: 'enum', values: ['auto', 'smooth', 'blocks'] },
  // The things that move on a planet's surface: drawn or not, their colour, and whether they glide (thingsLook.ts).
  'planet.things': { kind: 'enum', values: ['auto', 'none'] },
  'planet.things-color': { kind: 'color', words: ['auto'] },
  'planet.things-glide': { kind: 'enum', values: ['auto', 'none'] },
  // A planet's sites: how far from the eye, in metres, their bounds may be and still load, and how many stand at once
  // (16 to 64, the most loaded sites a world's include tree may hold); and how fast a flying visitor goes, as a share
  // of their height over the ground each second.
  'planet.site-distance': { kind: 'number', min: 10, max: 100_000, words: ['auto'] },
  'planet.site-limit': { kind: 'number', min: 16, max: 64, words: ['auto'] },
  'planet.fly-speed': { kind: 'number', min: 0.1, max: 10, words: ['auto'] },
  // hints:placements — where a world's placements live, and the editing hints beside it.
  'placements.src': { kind: 'uri' },
  'placements.edit': { kind: 'enum', values: ['auto', 'none'] },
  'placements.edit-bar': { kind: 'enum', values: ['auto', 'none'] },
  'placements.edit-keys': { kind: 'text' },
  'placements.shapes': { kind: 'enum', values: ['auto', 'none'] },
  'placements.style': { kind: 'text' },
  // hints:view — the look of the view, for any world; `adapt` asks for the eye a planet's `auto` already has.
  'view.exposure': { kind: 'number', min: 0.1, max: 8, words: ['auto', 'adapt'] },
  'view.adaptation-speed': { kind: 'number', min: 0.1, max: 10, words: ['auto'] },
  'view.exposure-min': { kind: 'number', min: 0.1, max: 8, words: ['auto'] },
  'view.exposure-max': { kind: 'number', min: 0.1, max: 8, words: ['auto'] },
  'view.bloom': { kind: 'number', min: 0, max: 1, words: ['auto', 'none'] },
  'view.sun-flare': { kind: 'number', min: 0, max: 1, words: ['auto', 'none'] },
  'view.sunbeams': { kind: 'number', min: 0, max: 1, words: ['auto', 'none'] },
  'view.grade': { kind: 'uri' },
  // The curve that brings light brighter than white back within the screen; `auto` is the shell's own.
  'view.tone': { kind: 'enum', values: ['auto', 'none', 'neutral', 'aces', 'agx'] },
  // The error, in pixels on screen, allowed in a model drawn at more than one level of detail.
  'view.detail-error': { kind: 'number', min: 0.25, max: 16, words: ['auto'] },
  // How the main view is drawn: its near and far planes in world units, its vertical field of view in degrees, and
  // how far from the eye shadows reach. Wide ranges, so a world drawn at another scale fits.
  'view.near': { kind: 'number', min: 0.000001, max: 1000, words: ['auto'] },
  'view.far': { kind: 'number', min: 0.01, max: 10_000_000_000, words: ['auto'] },
  'view.fov': { kind: 'number', min: 0.2, max: 150, words: ['auto'] },
  'view.shadow-reach': { kind: 'number', min: 0.01, max: 100_000, words: ['auto'] },
} as const satisfies Record<string, Spec>;

export type HintName = keyof typeof HINT_SPECS;

/**
 * The shell's defaults: what a world that says nothing gets. `''` means
 * "the shell decides" (its own avatar; the label just above the head).
 */
export const HINT_DEFAULTS: Readonly<Record<HintName, string>> = {
  'people.avatar': '',
  'people.labels': 'show',
  'people.label-height': '',
  'people.tint': 'per-person',
  'people.own-avatars': 'show',
  'chat.enabled': 'true',
  'chat.panel': 'show',
  'controls.touch-buttons': 'jump chat fly',
  'controls.menu': 'show',
  'controls.pointer': 'shell',
  'vr.turn': 'snap',
  'vr.stick-motion': 'false',
  'vr.left-pointer': 'none',
  'vr.right-pointer': 'ui',
  'planet.zoom': 'off',
  'planet.air': 'auto',
  'planet.clouds': 'auto',
  'planet.cloud-altitude': 'auto',
  'planet.cloud-size': 'auto',
  'planet.wind': 'auto',
  'planet.cloud-color': 'auto',
  'planet.cloud-opacity': 'auto',
  'planet.cloud-shadow': 'auto',
  'planet.cloud-thickness': 'auto',
  'planet.cloud-base-variety': 'auto',
  'planet.cloud-detail': 'auto',
  'planet.exposure': 'auto',
  'planet.adaptation-speed': 'auto',
  'planet.exposure-min': 'auto',
  'planet.exposure-max': 'auto',
  'planet.sunbeams': 'auto',
  'planet.foam': 'auto',
  'planet.foam-width': 'auto',
  'planet.caustics': 'auto',
  'planet.underwater-fog': 'auto',
  'planet.underwater-color': 'auto',
  'planet.block-shading': 'auto',
  'planet.block-glow': 'auto',
  'planet.sky-fill': 'auto',
  'planet.block-relief': 'auto',
  'planet.grade': 'auto',
  'planet.focus': 'auto',
  'planet.block-glow-color': 'auto',
  'planet.cloud-volume': 'auto',
  'planet.stars': 'auto',
  'planet.star-seed': 'auto',
  'planet.sky-light': 'auto',
  'planet.sun-flare': 'auto',
  'planet.bloom': 'auto',
  'planet.sun-shadows': 'auto',
  'planet.shadow-reach': 'auto',
  'planet.fog': 'auto',
  'planet.haze': 'auto',
  'planet.fog-floor': 'auto',
  'planet.fog-height': 'auto',
  'planet.fog-color': 'auto',
  'planet.fog-patchiness': 'auto',
  'planet.water-reflections': 'auto',
  'planet.water-mirror': 'auto',
  'planet.water-ripple': 'auto',
  'planet.waves': 'auto',
  'planet.wave-length': 'auto',
  'planet.wave-direction': 'auto',
  'planet.tide': 'auto',
  'planet.water-clarity': 'auto',
  'planet.wave-speed': 'auto',
  'planet.wave-reach': 'auto',
  'planet.shallow-fall': 'auto',
  'planet.sway': 'auto',
  'planet.sway-speed': 'auto',
  'planet.edit': 'auto',
  'planet.reach': 'auto',
  'planet.blocks': 'auto',
  'planet.edit-bar': 'auto',
  'planet.loading': 'auto',
  'planet.edit-menu': 'auto',
  'planet.edit-keys': 'auto',
  'planet.terrain-style': 'auto',
  'planet.site-distance': 'auto',
  'planet.site-limit': 'auto',
  'planet.things': 'auto',
  'planet.things-color': 'auto',
  'planet.things-glide': 'auto',
  'planet.fly-speed': 'auto',
  'placements.src': '',
  'placements.edit': 'auto',
  'placements.edit-bar': 'auto',
  'placements.edit-keys': 'auto',
  'placements.shapes': 'auto',
  'placements.style': 'auto',
  'view.exposure': 'auto',
  'view.adaptation-speed': 'auto',
  'view.exposure-min': 'auto',
  'view.exposure-max': 'auto',
  'view.bloom': 'auto',
  'view.sun-flare': 'auto',
  'view.sunbeams': 'auto',
  'view.grade': 'auto',
  'view.tone': 'auto',
  'view.detail-error': 'auto',
  'view.near': 'auto',
  'view.far': 'auto',
  'view.fov': 'auto',
  'view.shadow-reach': 'auto',
};

export const isHintName = (name: string): name is HintName => Object.prototype.hasOwnProperty.call(HINT_SPECS, name);

/** The look settings `hints:view` carries for any world, each also an attribute of `hints:planet`. */
export const VIEW_LOOK_HINTS = ['exposure', 'adaptation-speed', 'exposure-min', 'exposure-max', 'bloom', 'sun-flare', 'sunbeams', 'grade'] as const;

/**
 * A hint as a planet reads it: its own `planet.*` look attribute where the
 * world set it, and the world's `view.*` where the planet's is left at
 * `auto`. The view's `adapt` is a planet's own `auto`, which adapts.
 */
export function lookHint(get: (name: string) => string | null | undefined, name: string): string | null | undefined {
  const own = get(name);
  // A planet's shadow reach left at `auto` is the view's, which reaches for every light of the world.
  if (own === 'auto' && name === 'planet.shadow-reach') return get('view.shadow-reach') ?? own;
  if (own !== 'auto' || !name.startsWith('planet.') || !(VIEW_LOOK_HINTS as readonly string[]).includes(name.slice(7))) return own;
  const world = get(`view.${name.slice(7)}`);
  return world === 'adapt' ? 'auto' : (world ?? own);
}

export type HintReason = 'unknown-value' | 'out-of-range' | 'unknown-attribute';
export type HintCheck = { ok: true; value: string; reason?: HintReason } | { ok: false; reason: HintReason };

/**
 * Validate one hint as its attribute is (profiles/client-hints.md,
 * Degradation 3): a number out of range is clamped and kept, with a reason
 * to warn; an unknown enumerated value is refused; an unknown list token is
 * dropped with a reason to warn.
 */
export function validateHint(name: string, raw: string): HintCheck {
  if (!isHintName(name)) return { ok: false, reason: 'unknown-attribute' };
  const spec: Spec = HINT_SPECS[name];
  const value = raw.trim();
  switch (spec.kind) {
    case 'enum':
      return spec.values.includes(value) ? { ok: true, value } : { ok: false, reason: 'unknown-value' };
    case 'number': {
      if (spec.words?.includes(value)) return { ok: true, value };
      const n = Number(value);
      // Where words stand beside numbers, anything else is an unknown value, not a number out of range.
      if (value === '' || !Number.isFinite(n)) return { ok: false, reason: spec.words ? 'unknown-value' : 'out-of-range' };
      if (n < spec.min || n > spec.max) {
        return { ok: true, value: String(Math.min(spec.max, Math.max(spec.min, n))), reason: 'out-of-range' };
      }
      return { ok: true, value };
    }
    case 'list': {
      const tokens = value.split(/\s+/).filter((t) => t.length > 0);
      if (tokens.length === 1 && tokens[0] === 'none') return { ok: true, value: 'none' };
      const kept = tokens.filter((t) => spec.values.includes(t));
      const out = kept.length > 0 ? kept.join(' ') : 'none';
      return kept.length === tokens.length ? { ok: true, value: out } : { ok: true, value: out, reason: 'unknown-value' };
    }
    case 'uri':
    case 'text':
      return { ok: true, value };
    case 'color':
      // As core VEML writes colours (§4.5): hex, color(r g b a) or a CSS name.
      if (spec.words.includes(value)) return { ok: true, value };
      return value !== '' && parseColor(value).color.form !== 'neutral' ? { ok: true, value } : { ok: false, reason: 'unknown-value' };
    case 'layers': {
      if (spec.words.includes(value)) return { ok: true, value };
      let entries = layerEntries(value);
      if (entries.length === 0) return { ok: false, reason: 'unknown-value' };
      let reason: HintReason | undefined;
      if (entries.length > MAX_HINT_LAYERS) {
        entries = entries.slice(0, MAX_HINT_LAYERS);
        reason = 'out-of-range';
      }
      let taken = 0;
      const out = entries.map((e) => {
        const one = layerEntry(spec.of, e);
        if (one === null) {
          reason = 'unknown-value';
          return 'auto';
        }
        if (one.clamped) reason ??= 'out-of-range';
        if (e !== 'auto') taken++;
        return one.value;
      });
      // Not one entry the attribute takes: refused, so its default stands.
      if (taken === 0 && out.every((e) => e === 'auto') && entries.some((e) => e !== 'auto')) return { ok: false, reason: 'unknown-value' };
      return reason ? { ok: true, value: out.join(' '), reason } : { ok: true, value: out.join(' ') };
    }
  }
}

/** A layered value's entries, split at spaces outside parentheses, so `color(…)` stays one entry. */
function layerEntries(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of value) {
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (/\s/.test(ch) && depth === 0) {
      if (current) out.push(current);
      current = '';
    } else current += ch;
  }
  if (current) out.push(current);
  return out;
}

/** One entry of a layered value: `auto`, or as its attribute takes it (a number clamped to its range); null when it is neither. */
function layerEntry(of: { kind: 'number'; min: number; max: number } | { kind: 'color' }, e: string): { value: string; clamped: boolean } | null {
  if (e === 'auto') return { value: 'auto', clamped: false };
  if (of.kind === 'color') return parseColor(e).color.form !== 'neutral' ? { value: e, clamped: false } : null;
  const n = Number(e);
  if (!Number.isFinite(n)) return null;
  const c = Math.min(of.max, Math.max(of.min, n));
  return c === n ? { value: e, clamped: false } : { value: String(c), clamped: true };
}
