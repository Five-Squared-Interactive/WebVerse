// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What a small device is asked to hold: a tier that can be named in the
 * address for measuring, a standalone headset kept to what its shared
 * memory affords, budgets a phone's tab survives, and home base, at the
 * profile of a low-tier phone, under a stated figure on the card.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { autoCeiling, autoTier, qualityProfile, readDeviceFacts, smallDevice, standaloneHeadset, tierFromAddress, type DeviceFacts } from '../../src/settings/quality';
import { AUTO_TIER_KEY, createAdaptiveQuality } from '../../src/settings/adaptiveQuality';
import { memoryProfile, onCardBytes, underCeiling } from '../../src/engine/textureBudget';

const MB = 1024 * 1024;
const main = readFileSync(join(__dirname, '../../src/main.ts'), 'utf8');

describe('the tier named in the address', () => {
  it('is one of the four, by one plain word, and anything else is no tier', () => {
    expect(tierFromAddress('?quality=low')).toBe('low');
    expect(tierFromAddress('?bar=1&quality=medium')).toBe('medium');
    expect(tierFromAddress('?quality=high')).toBe('high');
    expect(tierFromAddress('?quality=ultra')).toBe('ultra');
    for (const search of ['', '?quality=', '?quality=auto', '?quality=LOW', '?quality=best', '?qualityx=low']) expect(tierFromAddress(search), search).toBeNull();
  });

  it('the app holds to it for the visit without saving it, and says what it draws at where a person can read it', () => {
    expect(main).toMatch(/const askedTier = tierFromAddress\(search\);/);
    // Applied, never saved: the next visit without the word is the visitor's own setting again.
    expect(main).toMatch(/if \(askedTier\) settingsController\.applySettings\(\{ graphics: \{ quality: askedTier \} \}\);/);
    expect(main).not.toMatch(/saveUserSettings\(\{ graphics: \{ quality: askedTier/);
    // One line in the console and one mark on the page, kept current as the tier changes.
    expect(main).toContain('sayQuality(');
    expect(main).toContain("'data-webverse-quality'");
  });
});

describe('a standalone headset', () => {
  const quest: DeviceFacts = { touch: false, memoryGB: 8, cores: 8, renderer: 'Adreno (TM) 740', vr: true, mobile: true };
  const pcvr: DeviceFacts = { touch: false, memoryGB: 8, cores: 16, renderer: 'NVIDIA GeForce RTX 4070', vr: true, mobile: false };
  const laptop: DeviceFacts = { touch: false, memoryGB: 8, cores: 8, renderer: 'Intel(R) Iris(R) Xe Graphics', vr: false, mobile: false };
  /**
   * A desktop computer as one was found to report itself: its browser offers immersive VR (a browser on a computer
   * does, whether or not a headset is plugged in), and on WebGPU its card is named only by an architecture this
   * page cannot tell for a card of its own. Twelve cores, and memory the browser rounds down to 8.
   */
  const desktop: DeviceFacts = { touch: false, memoryGB: 8, cores: 12, renderer: 'rdna-3', vr: true, mobile: false };

  it('is known by what the browser reports: a mobile device that offers immersive VR and names no graphics card of its own', () => {
    expect(standaloneHeadset(quest)).toBe(true);
    // A headset on a computer's own card is that computer.
    expect(standaloneHeadset(pcvr)).toBe(false);
    expect(standaloneHeadset(laptop)).toBe(false);
    expect(standaloneHeadset({ touch: false })).toBe(false);
  });

  it('a desktop computer is never taken for one: offering VR and an unnamed card are true of it too', () => {
    expect(standaloneHeadset(desktop)).toBe(false);
    // Nor when the browser does not say whether it is a mobile one: only a yes counts.
    expect(standaloneHeadset({ touch: false, memoryGB: 8, cores: 12, renderer: 'rdna-3', vr: true })).toBe(false);
    expect(autoCeiling(desktop)).toBe('high');
    expect(memoryProfile('high', false, standaloneHeadset(desktop), smallDevice(desktop))).toEqual({ ceiling: 2048, budgetBytes: 1024 * MB });
  });

  it('whether the device is a mobile one is the browser\u2019s own word, by its client hint or the Mobile token of its name', () => {
    const facts = (navigator: Record<string, unknown>): DeviceFacts => readDeviceFacts({ navigator: navigator as never });
    expect(facts({ userAgentData: { mobile: true }, userAgent: 'x' }).mobile).toBe(true);
    expect(facts({ userAgentData: { mobile: false }, userAgent: 'Mozilla/5.0 (Linux; Android 12) Mobile Safari' }).mobile).toBe(false);
    // A browser with no client hints: the token every mobile browser's name carries.
    expect(facts({ userAgent: 'Mozilla/5.0 (Linux; Android 12; Quest 3) OculusBrowser/33.0 Mobile VR Safari/537.36' }).mobile).toBe(true);
    expect(facts({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36' }).mobile).toBe(false);
    expect(facts({}).mobile).toBe(false);
  });

  it('starts at medium and never climbs past it, where a laptop of the same memory may reach high', () => {
    expect(autoTier(quest)).toBe('medium');
    expect(autoCeiling(quest)).toBe('medium');
    expect(autoCeiling(laptop)).toBe('high');
    expect(autoCeiling(pcvr)).toBe('ultra');
  });

  it('known only after the page has started (the browser answers late), it still holds Auto down, and never the visitor’s own choice', () => {
    let chosen: 'auto' | 'high' = 'auto';
    let cap: 'medium' | undefined;
    const store = new Map<string, string>([[AUTO_TIER_KEY, 'high']]);
    const q = createAdaptiveQuality({
      chosen: () => chosen,
      device: { touch: false, memoryGB: 8, cores: 8, renderer: 'Adreno (TM) 740', mobile: true },
      store: { get: (k) => store.get(k) ?? null, set: (k, v) => void store.set(k, v), remove: (k) => void store.delete(k) },
      cap: () => cap,
    });
    // Before the browser has said: what an earlier visit settled on.
    expect(q.tier()).toBe('high');
    cap = 'medium';
    expect(q.tier()).toBe('medium');
    expect(q.report().tier).toBe('medium');
    chosen = 'high';
    expect(q.tier()).toBe('high');
  });

  it('holds textures to 1024 px a side and half a gigabyte, whatever tier it draws at: two eye buffers take the rest', () => {
    expect(memoryProfile('medium', false, true)).toEqual({ ceiling: 1024, budgetBytes: 512 * MB });
    expect(memoryProfile('high', false, true)).toEqual({ ceiling: 1024, budgetBytes: 512 * MB });
    expect(memoryProfile('low', false, true)).toEqual({ ceiling: 1024, budgetBytes: 256 * MB });
  });

  it('the app says what it draws at once, and again only if the browser\u2019s late answer changes it', () => {
    // One line on a computer; a second only on a device the answer shows to be a headset.
    expect(main).toMatch(/if \(headset\) applyRenderScale\(\);/);
    expect(main).toMatch(/if \(now === saidQuality\) return;/);
  });

  it('the app asks the browser, and gives the answer to both Auto and the texture budget', () => {
    expect(main).toMatch(/cap: \(\) => \(headset \? 'medium' : undefined\)/);
    expect(main).toMatch(/memoryProfile\(adaptive\.tier\(\), knownOwnCard\(device\.renderer\), headset, smallDevice\(device\)\)/);
    expect(main).toMatch(/headset = standaloneHeadset\(\{ \.\.\.device, vr: yes \}\)/);
  });
});

describe('what a world may hold on the card, by tier', () => {
  it('low is a quarter of a gigabyte, and a small device never has more than half, whatever it draws at', () => {
    expect(memoryProfile('low', true)).toEqual({ ceiling: 1024, budgetBytes: 256 * MB });
    expect(memoryProfile('low', false)).toEqual({ ceiling: 1024, budgetBytes: 256 * MB });
    expect(memoryProfile('medium', false, false, true)).toEqual({ ceiling: 2048, budgetBytes: 512 * MB });
    expect(memoryProfile('high', false, false, true)).toEqual({ ceiling: 2048, budgetBytes: 512 * MB });
    // A computer with a card of its own is as it was.
    expect(memoryProfile('medium', true)).toEqual({ ceiling: 2048, budgetBytes: 1024 * MB });
    expect(memoryProfile('high', true)).toEqual({ ceiling: 0, budgetBytes: 2048 * MB });
  });

  it('a computer whose card this page cannot name keeps a gigabyte: under WebGPU a strong card of its own is named no better', () => {
    expect(memoryProfile('medium', false)).toEqual({ ceiling: 2048, budgetBytes: 1024 * MB });
    expect(memoryProfile('high', false)).toEqual({ ceiling: 2048, budgetBytes: 1024 * MB });
    expect(memoryProfile('high', false, false, false)).toEqual({ ceiling: 2048, budgetBytes: 1024 * MB });
  });

  it('small is a mobile browser, a touch screen, or less than 8 GB as the browser tells it', () => {
    expect(smallDevice({ touch: false, mobile: false, memoryGB: 8, cores: 12 })).toBe(false);
    expect(smallDevice({ touch: false, mobile: false, memoryGB: 32, cores: 12 })).toBe(false);
    // A browser that does not say how much memory there is, on a computer: not small.
    expect(smallDevice({ touch: false, mobile: false })).toBe(false);
    expect(smallDevice({ touch: false, mobile: false, memoryGB: 4 })).toBe(true);
    expect(smallDevice({ touch: true, mobile: false, memoryGB: 8 })).toBe(true);
    expect(smallDevice({ touch: false, mobile: true, memoryGB: 8 })).toBe(true);
  });

  it('a picture on the card is four bytes a pixel and a third more for its smaller copies', () => {
    expect(onCardBytes(1024, 1024)).toBe(Math.round((1024 * 1024 * 4 * 4) / 3));
    expect(onCardBytes(0, 10)).toBe(0);
  });
});

/**
 * Home base as it is published, in the files a phone loads (each model's `quality="medium"` source): every
 * picture's size in pixels, read from the published models. A phone takes these, not the full set.
 * When home base is rebuilt this list is read again (the sizes are in each model's own header).
 */
const HOME_BASE_LITE: ReadonlyArray<readonly [number, number, number]> = [
  // width, height, how many pictures of that size
  [2048, 806, 1], // the earth
  [2048, 780, 1], // the sky
  [1024, 512, 1],
  [1024, 256, 1],
  [1024, 32, 1],
  [512, 560, 3], // the doors' pictures
  [512, 512, 14],
  [512, 68, 1],
  [345, 345, 1],
  [256, 256, 21],
  [234, 256, 1],
  [128, 128, 17],
  // The two signs, which have no lighter file and are loaded as they are.
  [1024, 300, 1],
  [1024, 235, 1],
];
/** Its geometry, unpacked, in the lite set. */
const HOME_BASE_GEOMETRY_BYTES = 5.08 * MB;

describe('home base at the profile of a low-tier phone', () => {
  const phone: DeviceFacts = { touch: true, memoryGB: 3, cores: 4 };
  const held = (ceiling: number): number =>
    HOME_BASE_LITE.reduce((sum, [w, h, n]) => {
      const fit = underCeiling(w, h, ceiling);
      return sum + onCardBytes(fit.w, fit.h) * n;
    }, 0) + HOME_BASE_GEOMETRY_BYTES;

  it('that phone draws at low: a small picture, no shadows, no passes over the view', () => {
    expect(autoTier(phone)).toBe('low');
    const p = qualityProfile('low');
    expect(p.renderScale).toBeLessThanOrEqual(0.6);
    expect(p.shadowMapSize).toBe(0);
    expect(p.effects).toEqual({ bloom: false, sunbeams: false, eyeAdaptation: false, ambientOcclusion: false });
  });

  it('holds no more than 64 MB of pictures and geometry on the card, with room under its budget', () => {
    const profile = memoryProfile(autoTier(phone), false, false, smallDevice(phone));
    const bytes = held(profile.ceiling);
    expect(bytes / MB).toBeLessThanOrEqual(64);
    expect(bytes).toBeLessThan(profile.budgetBytes / 2);
    // The ceiling is doing its share: without it the same files are more.
    expect(held(0)).toBeGreaterThan(bytes);
  });

  it('and on a phone that draws at medium, no more than 72 MB', () => {
    expect(held(memoryProfile('medium', false, false, true).ceiling) / MB).toBeLessThanOrEqual(72);
  });
});
