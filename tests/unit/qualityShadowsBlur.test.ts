// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * Contact shadows and motion blur are the visitor's device and comfort
 * settings, not the world's look: each quality tier says whether it draws
 * contact shadows, and motion blur is the visitor's own choice in the
 * settings menu, off unless they turn it on.
 */
import { describe, expect, it } from 'vitest';
import { qualityProfile } from '../../src/settings/quality';
import { DEFAULT_SHELL_SETTINGS, SETTINGS_STORAGE_KEY, createSettingsController } from '../../src/settings/shellSettings';
import { mountSettingsMenu } from '../../src/settings/settingsMenu';

describe('the tiers’ contact shadows', () => {
  it('are off on the low and medium tiers, which stay cheap, and on at high and ultra', () => {
    expect(qualityProfile('low').planet.contactShadows).toBeFalsy();
    expect(qualityProfile('medium').planet.contactShadows).toBeFalsy();
    expect(qualityProfile('high').planet.contactShadows).toBe(true);
    expect(qualityProfile('ultra').planet.contactShadows).toBe(true);
  });
});

describe('motion blur', () => {
  it('is off by default: not on until the visitor turns it on', () => {
    expect(DEFAULT_SHELL_SETTINGS.graphics.motionBlur).not.toBe('on');
    expect(createSettingsController().get().graphics.motionBlur).not.toBe('on');
  });

  it('is a choice in the settings menu: off to start, on when picked, and saved', () => {
    const data = new Map<string, string>();
    const localStorage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
    const controller = createSettingsController({ localStorage });
    const menu = mountSettingsMenu(document, { controller });
    menu.open();
    const select = document.querySelector<HTMLSelectElement>('[data-webverse-menu-field="motionBlur"]')!;
    expect([...select.options].map((o) => o.value)).toEqual(['off', 'on']);
    expect(select.value).toBe('off');
    select.value = 'on';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(controller.get().graphics.motionBlur).toBe('on');
    expect(JSON.parse(data.get(SETTINGS_STORAGE_KEY)!)).toMatchObject({ graphics: { motionBlur: 'on' } });
    menu.close();
    menu.open();
    expect(select.value).toBe('on');
    menu.dispose();
  });
});

describe('depth of field', () => {
  it('is a choice in the settings menu: the world’s choice to start, off or on when picked, and saved', () => {
    const data = new Map<string, string>();
    const localStorage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
    const controller = createSettingsController({ localStorage });
    const menu = mountSettingsMenu(document, { controller });
    menu.open();
    const select = document.querySelector<HTMLSelectElement>('[data-webverse-menu-field="focus"]')!;
    expect([...select.options].map((o) => o.value)).toEqual(['auto', 'off', 'on']);
    expect(select.value).toBe('auto');
    select.value = 'off';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(controller.get().graphics.focus).toBe('off');
    expect(JSON.parse(data.get(SETTINGS_STORAGE_KEY)!)).toMatchObject({ graphics: { focus: 'off' } });
    menu.close();
    menu.open();
    expect(select.value).toBe('off');
    menu.dispose();
  });
});
