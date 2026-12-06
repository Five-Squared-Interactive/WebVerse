// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * Temporal anti-aliasing and upscaling are the visitor's device settings, not
 * the world's look: each quality tier says whether it smooths edges over
 * frames and what share of the screen it draws to rebuild from them, and the
 * visitor may choose otherwise in the settings menu.
 */
import { describe, expect, it } from 'vitest';
import { QUALITY_TIERS, TEMPORAL_CHOICES, UPSCALE_SHARE, qualityProfile, temporalOf } from '../../src/settings/quality';
import { DEFAULT_SHELL_SETTINGS, SETTINGS_STORAGE_KEY, createSettingsController } from '../../src/settings/shellSettings';
import { mountSettingsMenu } from '../../src/settings/settingsMenu';

describe('the tiers’ temporal anti-aliasing', () => {
  it('is off where frames are dear (low and medium) and on at high and ultra', () => {
    expect(QUALITY_TIERS.map((t) => qualityProfile(t).temporal.antialias)).toEqual([false, false, true, true]);
  });

  it('draws the whole screen except where a tier upscales, and never upscales without the anti-aliasing that rebuilds the detail', () => {
    for (const t of QUALITY_TIERS) {
      const { antialias, upscale } = qualityProfile(t).temporal;
      expect(upscale).toBeGreaterThan(0.5);
      expect(upscale).toBeLessThanOrEqual(1);
      if (!antialias) expect(upscale).toBe(1);
    }
    // Ultra spends its frames on detail, drawn at the screen's own size.
    expect(qualityProfile('ultra').temporal.upscale).toBe(1);
    // High draws two thirds of the screen's width and height and rebuilds the rest: measured on a Radeon 760M, it more than pays for the anti-aliasing.
    expect(qualityProfile('high').temporal).toEqual({ antialias: true, upscale: UPSCALE_SHARE });
  });

  it('upscales, when chosen, from between two thirds and three quarters of the screen’s width and height', () => {
    expect(UPSCALE_SHARE).toBeGreaterThanOrEqual(0.66);
    expect(UPSCALE_SHARE).toBeLessThanOrEqual(0.75);
  });
});

describe('the visitor’s choice', () => {
  const high = qualityProfile('high').temporal;
  const low = qualityProfile('low').temporal;
  it('is the tier’s on auto', () => {
    expect(temporalOf('auto', high)).toEqual(high);
    expect(temporalOf('auto', low)).toEqual(low);
  });
  it('turns it off, on at the screen’s own size, or on and upscaled, whatever the tier', () => {
    expect(temporalOf('off', high)).toEqual({ antialias: false, upscale: 1 });
    expect(temporalOf('antialias', low)).toEqual({ antialias: true, upscale: 1 });
    expect(temporalOf('upscale', low)).toEqual({ antialias: true, upscale: UPSCALE_SHARE });
  });
  it('reads anything else as auto', () => {
    expect(temporalOf('sharp' as never, high)).toEqual(high);
    expect(temporalOf(undefined, high)).toEqual(high);
  });
  it('is auto by default, and kept with the visitor’s other settings', () => {
    expect(DEFAULT_SHELL_SETTINGS.graphics.temporal).toBe('auto');
    expect(TEMPORAL_CHOICES).toEqual(['auto', 'off', 'antialias', 'upscale']);
  });
});

describe('the settings menu’s anti-aliasing', () => {
  it('starts on auto, offers the choices, and saves graphics.temporal', () => {
    const doc = document;
    const data = new Map<string, string>();
    const localStorage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
    const controller = createSettingsController({ localStorage });
    const menu = mountSettingsMenu(doc, { controller });
    menu.open();
    const select = doc.querySelector<HTMLSelectElement>('[data-webverse-menu-field="temporal"]')!;
    expect([...select.options].map((o) => o.value)).toEqual(['auto', 'off', 'antialias', 'upscale']);
    expect(select.value).toBe('auto');
    select.value = 'upscale';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(controller.get().graphics.temporal).toBe('upscale');
    expect(JSON.parse(data.get(SETTINGS_STORAGE_KEY)!)).toMatchObject({ graphics: { temporal: 'upscale' } });
    // Opened again, it shows what was chosen.
    menu.close();
    menu.open();
    expect(select.value).toBe('upscale');
    menu.dispose();
  });
});
