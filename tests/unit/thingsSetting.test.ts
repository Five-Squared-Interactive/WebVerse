// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The visitor's own choice of whether the things that move on a planet are drawn: the world's choice to start, a
 * Moving things row in the settings menu, kept for the next visit.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_SHELL_SETTINGS, SETTINGS_STORAGE_KEY, createSettingsController } from '../../src/settings/shellSettings';
import { mountSettingsMenu } from '../../src/settings/settingsMenu';
import { validateHint, HINT_DEFAULTS } from '../../src/veml/clientHintsVocabulary';

describe('the things that move', () => {
  it('are the world’s to describe: whether they are drawn, their colour, and whether they glide', () => {
    expect(validateHint('planet.things', 'none')).toEqual({ ok: true, value: 'none' });
    expect(validateHint('planet.things-color', '#ff8800').ok).toBe(true);
    expect(validateHint('planet.things-glide', 'none')).toEqual({ ok: true, value: 'none' });
    for (const n of ['planet.things', 'planet.things-color', 'planet.things-glide'] as const) expect(HINT_DEFAULTS[n]).toBe('auto');
  });

  it('are the world’s choice unless the visitor picks, in a Moving things row of the settings menu, saved', () => {
    expect(DEFAULT_SHELL_SETTINGS.graphics.things ?? 'auto').toBe('auto');
    const data = new Map<string, string>();
    const localStorage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
    const controller = createSettingsController({ localStorage });
    const menu = mountSettingsMenu(document, { controller });
    menu.open();
    const select = document.querySelector<HTMLSelectElement>('[data-webverse-menu-field="things"]')!;
    expect(document.querySelector(`label[for="${select.id}"]`)!.textContent).toBe('Moving things');
    expect([...select.options].map((o) => [o.value, o.textContent])).toEqual([
      ['auto', 'World’s choice'],
      ['shown', 'Shown'],
      ['hidden', 'Hidden'],
    ]);
    expect(select.value).toBe('auto');
    select.value = 'hidden';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(controller.get().graphics.things).toBe('hidden');
    expect(JSON.parse(data.get(SETTINGS_STORAGE_KEY)!)).toMatchObject({ graphics: { things: 'hidden' } });
    menu.dispose();
    expect(createSettingsController({ localStorage }).get().graphics.things).toBe('hidden');
  });
});
