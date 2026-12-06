// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The client-hints profile's runtime (specs/veml/profiles/client-hints.md):
 * one place holding a world's preferences for the shell's visitor-facing
 * features, validated exactly as the VEML attributes are, readable by name
 * (the script surface's `ClientHints.Get`), settable at run time
 * (`ClientHints.Set`), and observable so every feature follows a change.
 */
import { describe, expect, it, vi } from 'vitest';
import { createClientHints, HINT_DEFAULTS, validateHint } from '../../src/hints/clientHints';

describe('validateHint (#425 test 10)', () => {
  it('accepts every documented value and refuses unknown ones', () => {
    expect(validateHint('people.labels', 'hide')).toEqual({ ok: true, value: 'hide' });
    expect(validateHint('people.labels', 'blink')).toMatchObject({ ok: false, reason: 'unknown-value' });
    expect(validateHint('chat.enabled', 'false')).toEqual({ ok: true, value: 'false' });
    expect(validateHint('chat.enabled', 'no')).toMatchObject({ ok: false, reason: 'unknown-value' });
    expect(validateHint('vr.turn', 'smooth')).toEqual({ ok: true, value: 'smooth' });
    expect(validateHint('vr.left-pointer', 'teleport')).toEqual({ ok: true, value: 'teleport' });
  });

  it('clamps numbers to the stated range, and says so', () => {
    expect(validateHint('people.label-height', '2.1')).toEqual({ ok: true, value: '2.1' });
    expect(validateHint('people.label-height', '40')).toEqual({ ok: true, value: '10', reason: 'out-of-range' });
    expect(validateHint('people.label-height', 'tall')).toMatchObject({ ok: false, reason: 'out-of-range' });
  });

  it('reads the touch-buttons list, dropping unknown tokens with a warning, and takes none', () => {
    expect(validateHint('controls.touch-buttons', 'jump chat')).toEqual({ ok: true, value: 'jump chat' });
    expect(validateHint('controls.touch-buttons', 'jump sprint')).toEqual({ ok: true, value: 'jump', reason: 'unknown-value' });
    expect(validateHint('controls.touch-buttons', 'none')).toEqual({ ok: true, value: 'none' });
  });

  it('reads a planet’s zoom as on or off, and its air as auto, none or a height in metres, clamped', () => {
    expect(validateHint('planet.zoom', 'on')).toEqual({ ok: true, value: 'on' });
    expect(validateHint('planet.zoom', 'off')).toEqual({ ok: true, value: 'off' });
    expect(validateHint('planet.zoom', 'yes')).toMatchObject({ ok: false, reason: 'unknown-value' });
    expect(validateHint('planet.air', 'auto')).toEqual({ ok: true, value: 'auto' });
    expect(validateHint('planet.air', 'none')).toEqual({ ok: true, value: 'none' });
    expect(validateHint('planet.air', '9000')).toEqual({ ok: true, value: '9000' });
    expect(validateHint('planet.air', '2000000')).toEqual({ ok: true, value: '1000000', reason: 'out-of-range' });
    expect(validateHint('planet.air', 'thick')).toMatchObject({ ok: false, reason: 'unknown-value' });
    // A world that says nothing: no zoom, and the shell's own air.
    expect(HINT_DEFAULTS['planet.zoom']).toBe('off');
    expect(HINT_DEFAULTS['planet.air']).toBe('auto');
  });

  it('reads a planet’s clouds as auto, none or the share of the sky they cover, clamped to 0–1', () => {
    expect(validateHint('planet.clouds', 'auto')).toEqual({ ok: true, value: 'auto' });
    expect(validateHint('planet.clouds', 'none')).toEqual({ ok: true, value: 'none' });
    expect(validateHint('planet.clouds', '0.4')).toEqual({ ok: true, value: '0.4' });
    expect(validateHint('planet.clouds', '3')).toEqual({ ok: true, value: '1', reason: 'out-of-range' });
    expect(validateHint('planet.clouds', '-1')).toEqual({ ok: true, value: '0', reason: 'out-of-range' });
    expect(validateHint('planet.clouds', 'fluffy')).toMatchObject({ ok: false, reason: 'unknown-value' });
    expect(HINT_DEFAULTS['planet.clouds']).toBe('auto');
  });

  it('reads every parameter of a planet’s clouds: altitude, size, wind and colour, each auto by default', () => {
    expect(validateHint('planet.cloud-altitude', '1500')).toEqual({ ok: true, value: '1500' });
    expect(validateHint('planet.cloud-altitude', '200000')).toEqual({ ok: true, value: '100000', reason: 'out-of-range' });
    expect(validateHint('planet.cloud-size', '5')).toEqual({ ok: true, value: '10', reason: 'out-of-range' });
    expect(validateHint('planet.cloud-size', '3000')).toEqual({ ok: true, value: '3000' });
    expect(validateHint('planet.wind', '-12.5')).toEqual({ ok: true, value: '-12.5' });
    expect(validateHint('planet.wind', '900')).toEqual({ ok: true, value: '200', reason: 'out-of-range' });
    expect(validateHint('planet.cloud-color', '#ffeeddcc')).toEqual({ ok: true, value: '#ffeeddcc' });
    expect(validateHint('planet.cloud-color', 'silver')).toEqual({ ok: true, value: 'silver' });
    expect(validateHint('planet.cloud-color', '#zz0000')).toMatchObject({ ok: false, reason: 'unknown-value' });
    for (const n of ['planet.cloud-altitude', 'planet.cloud-size', 'planet.wind', 'planet.cloud-color'] as const) {
      expect(validateHint(n, 'auto')).toEqual({ ok: true, value: 'auto' });
      expect(HINT_DEFAULTS[n]).toBe('auto');
    }
    // `none` is a cover, not a size.
    expect(validateHint('planet.cloud-size', 'none')).toMatchObject({ ok: false, reason: 'unknown-value' });
  });

  it('reads the clouds as layers: an entry for each, lowest first, each checked as the one value is', () => {
    expect(validateHint('planet.clouds', '0.4 0.2')).toEqual({ ok: true, value: '0.4 0.2' });
    expect(validateHint('planet.cloud-altitude', 'auto 6000')).toEqual({ ok: true, value: 'auto 6000' });
    expect(validateHint('planet.wind', '  6   20 ')).toEqual({ ok: true, value: '6 20' });
    // Each entry clamped to the attribute's range.
    expect(validateHint('planet.clouds', '0.4 3')).toEqual({ ok: true, value: '0.4 1', reason: 'out-of-range' });
    // A colour with spaces in it is one entry.
    expect(validateHint('planet.cloud-color', 'white color(0.9 0.9 1 1)')).toEqual({ ok: true, value: 'white color(0.9 0.9 1 1)' });
    // An entry the attribute does not take stands as auto, with a warning; none of them, and the value is refused.
    expect(validateHint('planet.cloud-size', '3000 fluffy')).toEqual({ ok: true, value: '3000 auto', reason: 'unknown-value' });
    expect(validateHint('planet.cloud-size', 'fluffy puffy')).toMatchObject({ ok: false, reason: 'unknown-value' });
    // No more than four layers.
    expect(validateHint('planet.clouds', '0.1 0.2 0.3 0.4 0.5')).toEqual({ ok: true, value: '0.1 0.2 0.3 0.4', reason: 'out-of-range' });
    // `none` is the whole value, never an entry.
    expect(validateHint('planet.clouds', 'none 0.3')).toEqual({ ok: true, value: 'auto 0.3', reason: 'unknown-value' });
  });

  it('reads how much each layer hides and how much sun it keeps from the ground, auto by default', () => {
    expect(validateHint('planet.cloud-opacity', '0.9 0.4')).toEqual({ ok: true, value: '0.9 0.4' });
    expect(validateHint('planet.cloud-opacity', '2')).toEqual({ ok: true, value: '1', reason: 'out-of-range' });
    expect(validateHint('planet.cloud-shadow', '0 0.6')).toEqual({ ok: true, value: '0 0.6' });
    expect(validateHint('planet.cloud-shadow', '-1')).toEqual({ ok: true, value: '0', reason: 'out-of-range' });
    expect(HINT_DEFAULTS['planet.cloud-opacity']).toBe('auto');
    expect(HINT_DEFAULTS['planet.cloud-shadow']).toBe('auto');
  });

  it('takes no planet day: the hour, the length of a day, the sun’s latitude and the tide’s period are the planet’s (planet:planet), not hints', () => {
    for (const n of ['planet.time', 'planet.day-length', 'planet.sun-latitude', 'planet.tide-period']) {
      expect(validateHint(n, '12'), n).toMatchObject({ ok: false, reason: 'unknown-attribute' });
      expect(n in HINT_DEFAULTS, n).toBe(false);
    }
  });

  it('reads how strongly the sun flares and the brightest things bloom, auto by default', () => {
    for (const n of ['planet.sun-flare', 'planet.bloom'] as const) {
      expect(validateHint(n, '0.5')).toEqual({ ok: true, value: '0.5' });
      expect(validateHint(n, '2')).toEqual({ ok: true, value: '1', reason: 'out-of-range' });
      expect(validateHint(n, 'none')).toEqual({ ok: true, value: 'none' });
      expect(validateHint(n, 'auto')).toEqual({ ok: true, value: 'auto' });
      expect(HINT_DEFAULTS[n]).toBe('auto');
    }
  });

  it('reads whether a planet’s sun casts shadows and how far they reach, auto by default', () => {
    expect(validateHint('planet.sun-shadows', 'on')).toEqual({ ok: true, value: 'on' });
    expect(validateHint('planet.sun-shadows', 'off')).toEqual({ ok: true, value: 'off' });
    expect(validateHint('planet.sun-shadows', 'maybe')).toMatchObject({ ok: false, reason: 'unknown-value' });
    expect(validateHint('planet.shadow-reach', '250')).toEqual({ ok: true, value: '250' });
    expect(validateHint('planet.shadow-reach', '5')).toEqual({ ok: true, value: '10', reason: 'out-of-range' });
    expect(HINT_DEFAULTS['planet.sun-shadows']).toBe('auto');
    expect(HINT_DEFAULTS['planet.shadow-reach']).toBe('auto');
  });

  it('reads how near a planet’s sites load and how many stand at once, and how fast a visitor flies for their height, auto by default', () => {
    expect(validateHint('planet.site-distance', '5000')).toEqual({ ok: true, value: '5000' });
    expect(validateHint('planet.site-distance', '5')).toEqual({ ok: true, value: '10', reason: 'out-of-range' });
    expect(validateHint('planet.site-distance', '1000000')).toEqual({ ok: true, value: '100000', reason: 'out-of-range' });
    expect(validateHint('planet.site-limit', '40')).toEqual({ ok: true, value: '40' });
    // Never fewer than 16 at once (the planet profile's Sites).
    expect(validateHint('planet.site-limit', '3')).toEqual({ ok: true, value: '16', reason: 'out-of-range' });
    // No more than the 64 loaded sites a world's whole tree may hold (the planet profile's Sites).
    expect(validateHint('planet.site-limit', '64')).toEqual({ ok: true, value: '64' });
    expect(validateHint('planet.site-limit', '65')).toEqual({ ok: true, value: '64', reason: 'out-of-range' });
    expect(validateHint('planet.fly-speed', '0.5')).toEqual({ ok: true, value: '0.5' });
    expect(validateHint('planet.fly-speed', '0')).toEqual({ ok: true, value: '0.1', reason: 'out-of-range' });
    expect(validateHint('planet.fly-speed', '50')).toEqual({ ok: true, value: '10', reason: 'out-of-range' });
    for (const n of ['planet.site-distance', 'planet.site-limit', 'planet.fly-speed'] as const) {
      expect(validateHint(n, 'auto')).toEqual({ ok: true, value: 'auto' });
      expect(validateHint(n, 'fast')).toMatchObject({ ok: false, reason: 'unknown-value' });
      expect(HINT_DEFAULTS[n]).toBe('auto');
    }
  });

  it('reads a planet’s fog: how thick, how deep, its colour and how patchy, auto by default', () => {
    expect(validateHint('planet.fog', '0.6')).toEqual({ ok: true, value: '0.6' });
    expect(validateHint('planet.fog', 'none')).toEqual({ ok: true, value: 'none' });
    expect(validateHint('planet.fog', '3')).toEqual({ ok: true, value: '1', reason: 'out-of-range' });
    expect(validateHint('planet.fog-height', '400')).toEqual({ ok: true, value: '400' });
    expect(validateHint('planet.fog-height', '1')).toEqual({ ok: true, value: '10', reason: 'out-of-range' });
    expect(validateHint('planet.fog-color', '#ccddeeff')).toEqual({ ok: true, value: '#ccddeeff' });
    expect(validateHint('planet.fog-color', '#zz')).toMatchObject({ ok: false, reason: 'unknown-value' });
    expect(validateHint('planet.fog-patchiness', '0')).toEqual({ ok: true, value: '0' });
    for (const n of ['planet.fog', 'planet.fog-height', 'planet.fog-color', 'planet.fog-patchiness'] as const) {
      expect(validateHint(n, 'auto')).toEqual({ ok: true, value: 'auto' });
      expect(HINT_DEFAULTS[n]).toBe('auto');
    }
  });

  it('reads how strongly a planet’s water reflects and how much it ripples, auto by default', () => {
    expect(validateHint('planet.water-reflections', '0.5')).toEqual({ ok: true, value: '0.5' });
    expect(validateHint('planet.water-reflections', 'none')).toEqual({ ok: true, value: 'none' });
    expect(validateHint('planet.water-ripple', '2')).toEqual({ ok: true, value: '2' });
    expect(validateHint('planet.water-ripple', '9')).toEqual({ ok: true, value: '4', reason: 'out-of-range' });
    expect(HINT_DEFAULTS['planet.water-reflections']).toBe('auto');
    // The water mirrors what stands over it, as far as it can see it drawn.
    expect(validateHint('planet.water-mirror', '0.5')).toEqual({ ok: true, value: '0.5' });
    expect(validateHint('planet.water-mirror', 'none')).toEqual({ ok: true, value: 'none' });
    expect(validateHint('planet.water-mirror', '2')).toEqual({ ok: true, value: '1', reason: 'out-of-range' });
    expect(HINT_DEFAULTS['planet.water-mirror']).toBe('auto');
    expect(HINT_DEFAULTS['planet.water-ripple']).toBe('auto');
  });

  it('reads a planet’s waves, its tide and how clear its water is, auto by default', () => {
    expect(validateHint('planet.waves', '1.5')).toEqual({ ok: true, value: '1.5' });
    expect(validateHint('planet.waves', 'none')).toEqual({ ok: true, value: 'none' });
    expect(validateHint('planet.waves', '9')).toEqual({ ok: true, value: '4', reason: 'out-of-range' });
    expect(validateHint('planet.wave-length', '30')).toEqual({ ok: true, value: '30' });
    expect(validateHint('planet.wave-direction', '200')).toEqual({ ok: true, value: '200' });
    expect(validateHint('planet.wave-direction', '400')).toEqual({ ok: true, value: '360', reason: 'out-of-range' });
    expect(validateHint('planet.tide', '2')).toEqual({ ok: true, value: '2' });
    expect(validateHint('planet.tide', 'none')).toEqual({ ok: true, value: 'none' });
    expect(validateHint('planet.water-clarity', '8')).toEqual({ ok: true, value: '8' });
    expect(validateHint('planet.wave-speed', '0.5')).toEqual({ ok: true, value: '0.5' });
    expect(validateHint('planet.wave-speed', '9')).toEqual({ ok: true, value: '4', reason: 'out-of-range' });
    expect(validateHint('planet.wave-reach', '120')).toEqual({ ok: true, value: '120' });
    // The share of its depth shallow water falls at most.
    expect(validateHint('planet.shallow-fall', '0.4')).toEqual({ ok: true, value: '0.4' });
    expect(validateHint('planet.shallow-fall', '2')).toEqual({ ok: true, value: '1', reason: 'out-of-range' });
    expect(HINT_DEFAULTS['planet.shallow-fall']).toBe('auto');
    // How strongly and how fast the planet's plants and leaves sway in its wind.
    expect(validateHint('planet.sway', '2')).toEqual({ ok: true, value: '2' });
    expect(validateHint('planet.sway', 'none')).toEqual({ ok: true, value: 'none' });
    expect(validateHint('planet.sway', '9')).toEqual({ ok: true, value: '4', reason: 'out-of-range' });
    expect(validateHint('planet.sway-speed', '0.5')).toEqual({ ok: true, value: '0.5' });
    expect(HINT_DEFAULTS['planet.sway']).toBe('auto');
    expect(HINT_DEFAULTS['planet.sway-speed']).toBe('auto');
    for (const name of ['planet.waves', 'planet.wave-length', 'planet.wave-direction', 'planet.tide', 'planet.water-clarity', 'planet.wave-speed', 'planet.wave-reach'] as const) expect(HINT_DEFAULTS[name]).toBe('auto');
  });

  it('reads how thick a planet’s haze is and the floor its fog lies on, auto by default', () => {
    expect(validateHint('planet.haze', '2')).toEqual({ ok: true, value: '2' });
    expect(validateHint('planet.haze', 'none')).toEqual({ ok: true, value: 'none' });
    expect(validateHint('planet.haze', '9')).toEqual({ ok: true, value: '4', reason: 'out-of-range' });
    expect(validateHint('planet.fog-floor', '130')).toEqual({ ok: true, value: '130' });
    expect(validateHint('planet.fog-floor', '-50')).toEqual({ ok: true, value: '-50' });
    expect(HINT_DEFAULTS['planet.haze']).toBe('auto');
    expect(HINT_DEFAULTS['planet.fog-floor']).toBe('auto');
  });

  it('reads whether a planet’s clouds are volumes and how thick each layer is, auto by default', () => {
    expect(validateHint('planet.cloud-volume', 'off')).toEqual({ ok: true, value: 'off' });
    expect(validateHint('planet.cloud-volume', 'on')).toEqual({ ok: true, value: 'on' });
    expect(validateHint('planet.cloud-volume', 'puffy')).toMatchObject({ ok: false, reason: 'unknown-value' });
    expect(validateHint('planet.cloud-thickness', '800 auto')).toEqual({ ok: true, value: '800 auto' });
    expect(validateHint('planet.cloud-thickness', '99999')).toEqual({ ok: true, value: '10000', reason: 'out-of-range' });
    expect(HINT_DEFAULTS['planet.cloud-volume']).toBe('auto');
    expect(HINT_DEFAULTS['planet.cloud-thickness']).toBe('auto');
    // How much each layer's cloud bases rise and fall from cloud to cloud.
    expect(validateHint('planet.cloud-base-variety', '0.5 auto')).toEqual({ ok: true, value: '0.5 auto' });
    expect(validateHint('planet.cloud-base-variety', '3')).toEqual({ ok: true, value: '1', reason: 'out-of-range' });
    expect(HINT_DEFAULTS['planet.cloud-base-variety']).toBe('auto');
    // How finely the cloud volume is marched: the tier's share of the screen, or a world's own.
    for (const v of ['auto', 'full', 'half', 'quarter']) expect(validateHint('planet.cloud-detail', v)).toEqual({ ok: true, value: v });
    expect(HINT_DEFAULTS['planet.cloud-detail']).toBe('auto');
    // How the near blocks are shaded in their corners and lit by their own light at night.
    expect(validateHint('planet.block-shading', '0.5')).toEqual({ ok: true, value: '0.5' });
    expect(validateHint('planet.block-glow', '3')).toEqual({ ok: true, value: '2', reason: 'out-of-range' });
    expect(validateHint('planet.block-glow-color', '#ffd9a6')).toMatchObject({ ok: true });
    for (const n of ['planet.block-shading', 'planet.block-glow', 'planet.block-glow-color'] as const) expect(HINT_DEFAULTS[n]).toBe('auto');
    // The sky's light on the blocks, coloured by where it comes from.
    expect(validateHint('planet.sky-fill', '1.5')).toEqual({ ok: true, value: '1.5' });
    expect(validateHint('planet.sky-fill', 'none')).toEqual({ ok: true, value: 'none' });
    expect(validateHint('planet.sky-fill', '5')).toEqual({ ok: true, value: '2', reason: 'out-of-range' });
    // The view's look: the world's own colour grade, and the far ground softened from high up.
    expect(validateHint('planet.grade', 'looks/warm-evening.cube')).toEqual({ ok: true, value: 'looks/warm-evening.cube' });
    expect(validateHint('planet.grade', 'none')).toEqual({ ok: true, value: 'none' });
    expect(validateHint('planet.focus', 'none')).toEqual({ ok: true, value: 'none' });
    expect(validateHint('planet.focus', 'on')).toEqual({ ok: true, value: 'on' });
    expect(validateHint('planet.focus', 'sharp')).toMatchObject({ ok: false });
    for (const n of ['planet.grade', 'planet.focus'] as const) expect(HINT_DEFAULTS[n]).toBe('auto');
    expect(HINT_DEFAULTS['planet.sky-fill']).toBe('auto');
    // The eye's light, the sun's beams, the shores and the far trees.
    expect(validateHint('planet.exposure', '2')).toEqual({ ok: true, value: '2' });
    expect(validateHint('planet.exposure', '9')).toEqual({ ok: true, value: '8', reason: 'out-of-range' });
    expect(validateHint('planet.adaptation-speed', '3')).toEqual({ ok: true, value: '3' });
    expect(validateHint('planet.adaptation-speed', '20')).toEqual({ ok: true, value: '10', reason: 'out-of-range' });
    expect(validateHint('planet.exposure-min', '0.5')).toEqual({ ok: true, value: '0.5' });
    expect(validateHint('planet.exposure-min', '9')).toEqual({ ok: true, value: '8', reason: 'out-of-range' });
    expect(validateHint('planet.exposure-max', '3')).toEqual({ ok: true, value: '3' });
    expect(validateHint('planet.exposure-max', '9')).toEqual({ ok: true, value: '8', reason: 'out-of-range' });
    expect(validateHint('planet.sunbeams', '0.5')).toEqual({ ok: true, value: '0.5' });
    expect(validateHint('planet.sunbeams', '2')).toEqual({ ok: true, value: '1', reason: 'out-of-range' });
    expect(validateHint('planet.foam', '2')).toEqual({ ok: true, value: '2' });
    expect(validateHint('planet.foam', '9')).toEqual({ ok: true, value: '4', reason: 'out-of-range' });
    expect(validateHint('planet.foam-width', '1')).toEqual({ ok: true, value: '1' });
    expect(validateHint('planet.foam-width', '9')).toEqual({ ok: true, value: '5', reason: 'out-of-range' });
    expect(validateHint('planet.caustics', '2')).toEqual({ ok: true, value: '2' });
    expect(validateHint('planet.caustics', '9')).toEqual({ ok: true, value: '4', reason: 'out-of-range' });
    expect(validateHint('planet.underwater-fog', '0.2')).toEqual({ ok: true, value: '0.2' });
    expect(validateHint('planet.underwater-fog', '3')).toEqual({ ok: true, value: '1', reason: 'out-of-range' });
    expect(validateHint('planet.underwater-color', '#1f5c6b')).toMatchObject({ ok: true });
    for (const n of ["planet.exposure","planet.adaptation-speed","planet.exposure-min","planet.exposure-max","planet.sunbeams","planet.foam","planet.foam-width","planet.caustics","planet.underwater-fog","planet.underwater-color"] as const) expect(HINT_DEFAULTS[n]).toBe('auto');
  });

  it('reads a planet’s stars, their seed, and how much the sky lights the day, auto by default', () => {
    expect(validateHint('planet.stars', '0.4')).toEqual({ ok: true, value: '0.4' });
    expect(validateHint('planet.stars', 'none')).toEqual({ ok: true, value: 'none' });
    expect(validateHint('planet.star-seed', '12345')).toEqual({ ok: true, value: '12345' });
    expect(validateHint('planet.star-seed', '-3')).toEqual({ ok: true, value: '0', reason: 'out-of-range' });
    expect(validateHint('planet.sky-light', '0.5')).toEqual({ ok: true, value: '0.5' });
    expect(validateHint('planet.sky-light', '9')).toEqual({ ok: true, value: '2', reason: 'out-of-range' });
    for (const n of ['planet.stars', 'planet.star-seed', 'planet.sky-light'] as const) expect(HINT_DEFAULTS[n]).toBe('auto');
  });

  it('an unknown name is refused', () => {
    expect(validateHint('people.hats', 'on')).toMatchObject({ ok: false, reason: 'unknown-attribute' });
  });
});

describe('createClientHints (#425 test 10)', () => {
  it('a world that says nothing gets the shell defaults', () => {
    const h = createClientHints();
    expect(h.get('people.labels')).toBe('show');
    expect(h.get('people.tint')).toBe('per-person');
    expect(h.get('chat.enabled')).toBe('true');
    expect(h.get('controls.touch-buttons')).toBe('jump chat fly');
    expect(h.get('vr.turn')).toBe('snap');
    expect(h.get('vr.right-pointer')).toBe('ui');
    expect(HINT_DEFAULTS['people.avatar']).toBe('');
  });

  it("the world's hints override the defaults; an unknown name reads null", () => {
    const h = createClientHints({ world: { 'people.labels': 'hide', 'chat.panel': 'hide' } });
    expect(h.get('people.labels')).toBe('hide');
    expect(h.get('chat.panel')).toBe('hide');
    expect(h.get('people.hats')).toBeNull();
  });

  it('set validates, applies at once, tells every subscriber, and refuses bad values', () => {
    const h = createClientHints();
    const seen = vi.fn();
    h.subscribe(seen);
    expect(h.set('people.labels', 'hide')).toBe(true);
    expect(h.get('people.labels')).toBe('hide');
    expect(seen).toHaveBeenCalledWith('people.labels');
    expect(h.set('people.labels', 'blink')).toBe(false);
    expect(h.get('people.labels')).toBe('hide');
    expect(h.set('people.hats', 'on')).toBe(false);
  });

  it('the avatar resolves against the world document', () => {
    const h = createClientHints({
      world: { 'people.avatar': 'avatars/guide.glb' },
      baseUrl: 'https://w.example/worlds/a/index.veml',
    });
    expect(h.avatarUrl()).toBe('https://w.example/worlds/a/avatars/guide.glb');
    expect(createClientHints().avatarUrl()).toBeUndefined();
    h.set('people.avatar', '/other.glb');
    expect(h.avatarUrl()).toBe('https://w.example/other.glb');
  });

  it('touch buttons: chat still obeys chat.enabled', () => {
    const h = createClientHints({ world: { 'controls.touch-buttons': 'jump fly' } });
    expect(h.touchButtons()).toEqual(['jump', 'fly']);
    h.set('controls.touch-buttons', 'none');
    expect(h.touchButtons()).toEqual([]);
    h.set('controls.touch-buttons', 'chat');
    h.set('chat.enabled', 'false');
    expect(h.touchButtons()).toEqual([]);
  });

  it('unsubscribe stops the notices', () => {
    const h = createClientHints();
    const seen = vi.fn();
    const off = h.subscribe(seen);
    off();
    h.set('people.labels', 'hide');
    expect(seen).not.toHaveBeenCalled();
  });
});

describe('a new world replaces the hints (#425 test 10)', () => {
  it("load swaps the world layer, drops a script's changes, and tells subscribers", () => {
    const h = createClientHints({ world: { 'people.labels': 'hide' } });
    h.set('chat.panel', 'hide');
    const seen = vi.fn();
    h.subscribe(seen);
    h.load({ 'people.tint': 'none' }, 'https://w.example/b/index.veml');
    expect(h.get('people.labels')).toBe('show');
    expect(h.get('chat.panel')).toBe('show');
    expect(h.get('people.tint')).toBe('none');
    expect(seen).toHaveBeenCalledWith('people.labels');
    expect(seen).toHaveBeenCalledWith('people.tint');
  });
});

// hints:people own-avatars (client-hints profile): whether a person who
// brings an avatar is drawn in it.
describe('people.own-avatars', () => {
  it('defaults to show, takes show or hide, and refuses anything else', () => {
    expect(createClientHints().get('people.own-avatars')).toBe('show');
    expect(validateHint('people.own-avatars', 'hide')).toMatchObject({ ok: true });
    expect(validateHint('people.own-avatars', 'show')).toMatchObject({ ok: true });
    expect(validateHint('people.own-avatars', 'off')).toMatchObject({ ok: false, reason: 'unknown-value' });
  });
});
