// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The visitor's own choice of the blocks' relief: a row in the settings
 * menu, saved with their other settings. On the world's choice (`auto`, the
 * default) the world's `planet.block-relief` hint decides; `off` draws the
 * blocks flat whatever the world asks, and `on` draws them with relief even
 * where the world asks for none.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_SHELL_SETTINGS, SETTINGS_STORAGE_KEY, createSettingsController } from '../../src/settings/shellSettings';
import { mountSettingsMenu } from '../../src/settings/settingsMenu';
import { BLOCK_RELIEF_DEFAULT, blockReliefOf } from '../../src/scene/planet/blockRelief';

describe('the visitor’s block relief', () => {
  it('is the world’s choice unless the visitor picks', () => {
    expect(DEFAULT_SHELL_SETTINGS.graphics.relief ?? 'auto').toBe('auto');
    expect(createSettingsController().get().graphics.relief ?? 'auto').toBe('auto');
  });

  it('is a Block relief row in the settings menu: the world’s choice to start, off or on when picked, and saved', () => {
    const data = new Map<string, string>();
    const localStorage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
    const controller = createSettingsController({ localStorage });
    let changed = 0;
    const menu = mountSettingsMenu(document, { controller, onChanged: () => void changed++ });
    menu.open();
    const select = document.querySelector<HTMLSelectElement>('[data-webverse-menu-field="relief"]')!;
    expect(document.querySelector(`label[for="${select.id}"]`)!.textContent).toBe('Block relief');
    expect([...select.options].map((o) => [o.value, o.textContent])).toEqual([
      ['auto', 'World’s choice'],
      ['off', 'Off'],
      ['on', 'On'],
    ]);
    expect(select.value).toBe('auto');
    select.value = 'off';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(controller.get().graphics.relief).toBe('off');
    expect(changed).toBe(1);
    expect(JSON.parse(data.get(SETTINGS_STORAGE_KEY)!)).toMatchObject({ graphics: { relief: 'off' } });
    menu.dispose();
    const again = createSettingsController({ localStorage });
    expect(again.get().graphics.relief).toBe('off');
    const next = mountSettingsMenu(document, { controller: again });
    next.open();
    expect(document.querySelector<HTMLSelectElement>('[data-webverse-menu-field="relief"]')!.value).toBe('off');
    next.dispose();
  });

  it('follows the world on its choice, draws flat at off, and draws relief at on even where the world asks for none', () => {
    expect(blockReliefOf(1.5, 'auto')).toBe(1.5);
    expect(blockReliefOf(0, 'auto')).toBe(0);
    expect(blockReliefOf(1.5, 'off')).toBe(0);
    expect(blockReliefOf(1.5, 'on')).toBe(1.5);
    expect(blockReliefOf(0, 'on')).toBe(BLOCK_RELIEF_DEFAULT);
  });
});
