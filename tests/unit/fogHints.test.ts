// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Sunbeams as a look of any world's view (hints:view sunbeams), and a
// planet's fog hints left at auto reading the world's fog:fog, so one world
// writes its fog once (profiles/fog.md, With the planet profile).
import { describe, expect, it } from 'vitest';
import { viewAsk } from '../../src/scene/view/viewLook';
import { lookHint, validateHint } from '../../src/veml/clientHintsVocabulary';
import { fogHintFromProfile } from '../../src/veml/fogProfile';

const hints = (values: Record<string, string>) => (name: string): string | null => values[name] ?? 'auto';

describe('sunbeams in hints:view', () => {
  it('a world asks for them, and gets them only where the device draws them', () => {
    const ask = hints({ 'view.sunbeams': '0.7' });
    expect(viewAsk(ask, { exposure: true, bloom: true, beams: true }, 'https://host/w.veml').beams).toBe(0.7);
    expect(viewAsk(ask, { exposure: true, bloom: true, beams: false }, 'https://host/w.veml').beams).toBe(0);
  });

  it('auto and none ask for nothing, as every other view hint\'s auto does', () => {
    for (const v of ['auto', 'none']) {
      expect(viewAsk(hints({ 'view.sunbeams': v }), { exposure: true, bloom: true, beams: true }, 'https://host/w.veml').beams).toBe(0);
    }
  });

  it('is a known view hint, validated as a number 0 to 1, and a planet\'s auto reads it', () => {
    expect(validateHint('view.sunbeams', '0.4')).toMatchObject({ ok: true, value: '0.4' });
    expect(lookHint(hints({ 'view.sunbeams': '0.4' }), 'planet.sunbeams')).toBe('0.4');
    expect(lookHint(hints({ 'planet.sunbeams': '0.9', 'view.sunbeams': '0.4' }), 'planet.sunbeams')).toBe('0.9');
  });
});

describe('a planet\'s fog hints read fog:fog', () => {
  const fog = { amount: 0.4, height: 30, floor: 12, color: { r: 0xc9 / 255, g: 0xce / 255, b: 0xd6 / 255, a: 1 }, patchiness: 0.5, haze: 1.5 };

  it('each under the planet\'s name for the same quantity', () => {
    expect(fogHintFromProfile('planet.fog', fog)).toBe('0.4');
    expect(fogHintFromProfile('planet.fog-height', fog)).toBe('30');
    expect(fogHintFromProfile('planet.fog-floor', fog)).toBe('12');
    expect(fogHintFromProfile('planet.fog-color', fog)).toBe('#c9ced6');
    expect(fogHintFromProfile('planet.fog-patchiness', fog)).toBe('0.5');
    expect(fogHintFromProfile('planet.haze', fog)).toBe('1.5');
  });

  it('nothing for a hint the fog does not speak to, or a height a planet\'s fog cannot be', () => {
    expect(fogHintFromProfile('planet.bloom', fog)).toBeUndefined();
    expect(fogHintFromProfile('planet.fog-height', { ...fog, height: null })).toBeUndefined();
    // A planet's fog lies at least 10 m deep.
    expect(fogHintFromProfile('planet.fog-height', { ...fog, height: 3 })).toBe('10');
  });
});
