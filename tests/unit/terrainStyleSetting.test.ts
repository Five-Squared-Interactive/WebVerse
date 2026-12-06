// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The visitor's own choice of a planet's terrain style, smooth or blocks:
 * a row in the settings menu, saved with their other settings. On the
 * world's choice (`auto`, the default) the world's `planet.terrain-style`
 * hint decides; any other choice wins over it.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_SHELL_SETTINGS, SETTINGS_STORAGE_KEY, createSettingsController } from '../../src/settings/shellSettings';
import { mountSettingsMenu } from '../../src/settings/settingsMenu';
import { terrainStyleOf } from '../../src/scene/planet/planetDescription';

describe('the visitor’s terrain style', () => {
  it('is the world’s choice unless the visitor picks', () => {
    expect(DEFAULT_SHELL_SETTINGS.graphics.terrainStyle ?? 'auto').toBe('auto');
    expect(createSettingsController().get().graphics.terrainStyle ?? 'auto').toBe('auto');
  });

  it('is a Terrain row in the settings menu: the world’s choice to start, smooth or blocks when picked, and saved', () => {
    const data = new Map<string, string>();
    const localStorage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
    const controller = createSettingsController({ localStorage });
    let changed = 0;
    const menu = mountSettingsMenu(document, { controller, onChanged: () => void changed++ });
    menu.open();
    const select = document.querySelector<HTMLSelectElement>('[data-webverse-menu-field="terrainStyle"]')!;
    expect(document.querySelector(`label[for="${select.id}"]`)!.textContent).toBe('Terrain');
    expect([...select.options].map((o) => [o.value, o.textContent])).toEqual([
      ['auto', 'World’s choice'],
      ['smooth', 'Smooth'],
      ['blocks', 'Blocks'],
    ]);
    expect(select.value).toBe('auto');
    select.value = 'blocks';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(controller.get().graphics.terrainStyle).toBe('blocks');
    expect(changed).toBe(1);
    expect(JSON.parse(data.get(SETTINGS_STORAGE_KEY)!)).toMatchObject({ graphics: { terrainStyle: 'blocks' } });
    menu.close();
    menu.open();
    expect(select.value).toBe('blocks');
    menu.dispose();
    // Remembered: a new visit reads it back, and its menu shows it.
    const again = createSettingsController({ localStorage });
    expect(again.get().graphics.terrainStyle).toBe('blocks');
    const next = mountSettingsMenu(document, { controller: again });
    next.open();
    expect(document.querySelector<HTMLSelectElement>('[data-webverse-menu-field="terrainStyle"]')!.value).toBe('blocks');
    next.dispose();
  });

  it('wins over the world’s hint, follows it on the world’s choice, and falls back as the hint does', () => {
    const served = ['smooth', 'blocks'];
    expect(terrainStyleOf('blocks', served, 'smooth')).toBe('smooth');
    expect(terrainStyleOf('smooth', served, 'blocks')).toBe('blocks');
    expect(terrainStyleOf('blocks', served, 'auto')).toBe('blocks');
    expect(terrainStyleOf('blocks', served)).toBe('blocks');
    expect(terrainStyleOf(null, ['blocks', 'smooth'], 'auto')).toBe('blocks');
    // A choice the host does not serve: the host's own, as for the hint.
    expect(terrainStyleOf('smooth', ['smooth'], 'blocks')).toBe('smooth');
    expect(terrainStyleOf('blocks', [], 'blocks')).toBeUndefined();
  });
});
