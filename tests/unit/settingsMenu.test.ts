// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The settings menu is a button and a panel over the settings layer every page
 * already has (`createSettingsController`): what it saves goes through
 * `saveUserSettings` into `webverse:settings:v1`, never a store of its own.
 * The name is the one exception, and not a new store either: it is the
 * visitor name the people messages keep, chosen through `chooseVisitorName`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSettingsController, DEFAULT_MESSAGES_SETTINGS, SETTINGS_STORAGE_KEY } from '../../src/settings/shellSettings';
import { mountSettingsMenu } from '../../src/settings/settingsMenu';
import { addMenuSection, CLOSE_MENU_EVENT } from '../../src/settings/menuTabs';
import { VISITOR_NAME_KEY } from '../../src/net/visitorIdentity';
import { createClientHints } from '../../src/hints/clientHints';

const q = <T extends Element = HTMLElement>(sel: string): T | null => document.querySelector<T>(sel);

function setup(extra: Partial<Parameters<typeof mountSettingsMenu>[1]> = {}) {
  const data = new Map<string, string>();
  const store = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
  data.set(VISITOR_NAME_KEY, 'Anonymous Otter');
  const controller = createSettingsController({ localStorage: store });
  const changed = vi.fn();
  const menu = mountSettingsMenu(document, { controller, nameStore: store, onChanged: changed, ...extra });
  return { data, controller, changed, menu };
}

const panel = (): HTMLElement => q('[data-webverse-menu]')!;
const openByButton = (): void => {
  q('[data-webverse-menu-button]')!.dispatchEvent(new Event('click', { bubbles: true }));
};

afterEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

describe('the settings menu (#422 test 4)', () => {
  it('a labelled button opens a panel that starts shut', () => {
    const { menu } = setup();
    const button = q('[data-webverse-menu-button]');
    expect(button).not.toBeNull();
    expect(button!.getAttribute('aria-label')).toBe('Settings');
    expect(panel().hidden).toBe(true);
    openByButton();
    expect(panel().hidden).toBe(false);
    expect(menu.isOpen()).toBe(true);
  });

  it('shows your current name, and saving a new one keeps it for the next visit', () => {
    const { data } = setup();
    openByButton();
    const name = q<HTMLInputElement>('[data-webverse-menu-field="name"]')!;
    expect(name.value).toBe('Anonymous Otter');
    name.value = '  Dylan  ';
    name.dispatchEvent(new Event('change', { bubbles: true }));
    expect(data.get(VISITOR_NAME_KEY)).toBe('Dylan');
    expect(panel().textContent).toMatch(/next visit/i);
  });

  it('signed in on the page, shows the name others see, the same as the label over the avatar, and keeps it from being changed here', () => {
    const { data } = setup({ signedInName: 'dyfi' });
    openByButton();
    const name = q<HTMLInputElement>('[data-webverse-menu-field="name"]')!;
    expect(name.value).toBe('dyfi');
    expect(name.readOnly).toBe(true);
    expect(panel().textContent).toMatch(/signed in with/);
    name.value = 'Someone else';
    name.dispatchEvent(new Event('change', { bubbles: true }));
    expect(data.get(VISITOR_NAME_KEY)).toBe('Anonymous Otter');
    expect(name.value).toBe('dyfi');
  });

  it('a blank name is refused and the old one stays', () => {
    const { data } = setup();
    openByButton();
    const name = q<HTMLInputElement>('[data-webverse-menu-field="name"]')!;
    name.value = '   ';
    name.dispatchEvent(new Event('change', { bubbles: true }));
    expect(data.get(VISITOR_NAME_KEY)).toBe('Anonymous Otter');
  });

  it('choosing where chat sits applies it at once and saves it in the settings layer', () => {
    const { data, controller, changed } = setup();
    openByButton();
    const corner = q<HTMLSelectElement>('[data-webverse-menu-field="corner"]')!;
    expect(corner.value).toBe(controller.get().messages.corner);
    corner.value = 'top-right';
    corner.dispatchEvent(new Event('change', { bubbles: true }));
    expect(controller.get().messages.corner).toBe('top-right');
    expect(changed).toHaveBeenCalled();
    expect(JSON.parse(data.get(SETTINGS_STORAGE_KEY)!)).toMatchObject({ messages: { corner: 'top-right' } });
  });

  // Look speed: a visitor's own setting, saved through the settings layer.
  it('the look-speed slider applies and saves locomotion.lookSpeed (#425 test 5)', () => {
    const { data, controller, changed } = setup();
    openByButton();
    const slider = q<HTMLInputElement>('[data-webverse-menu-field="look-speed"]')!;
    expect(slider.type).toBe('range');
    expect(Number(slider.value)).toBe(controller.get().locomotion.lookSpeed);
    slider.value = '1.5';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    expect(controller.get().locomotion.lookSpeed).toBe(1.5);
    expect(changed).toHaveBeenCalled();
    expect(JSON.parse(data.get(SETTINGS_STORAGE_KEY)!)).toMatchObject({ locomotion: { lookSpeed: 1.5 } });
  });

  // Quality: one dial for how much the device draws, auto by default.
  it('the quality choice starts on auto, offers the tiers, and saves graphics.quality', () => {
    const { data, controller, changed } = setup();
    openByButton();
    const quality = q<HTMLSelectElement>('[data-webverse-menu-field="quality"]')!;
    expect([...quality.options].map((o) => o.value)).toEqual(['auto', 'low', 'medium', 'high', 'ultra']);
    expect(quality.value).toBe('auto');
    quality.value = 'low';
    quality.dispatchEvent(new Event('change', { bubbles: true }));
    expect(controller.get().graphics.quality).toBe('low');
    expect(changed).toHaveBeenCalled();
    expect(JSON.parse(data.get(SETTINGS_STORAGE_KEY)!)).toMatchObject({ graphics: { quality: 'low' } });
  });

  // Style: the look placed items are drawn in, from the styles the world's items name; the world's choice unless the visitor picks.
  it('the style choice offers the world’s choice and the world’s styles, as they are when the menu opens, and tells the world, never the settings', () => {
    const offer = (names: readonly string[]) => {
      let current: string | undefined;
      return { names, current: () => current, choose: vi.fn((n: string | undefined) => void (current = n)) };
    };
    let world = offer(['basic', 'mid']);
    const { data, controller } = setup({ styles: () => world });
    openByButton();
    const style = q<HTMLSelectElement>('[data-webverse-menu-field="style"]')!;
    expect(style.hidden).toBe(false);
    expect(document.querySelector<HTMLLabelElement>('label[for="webverse-menu-style"]')!.hidden).toBe(false);
    expect([...style.options].map((o) => o.value)).toEqual(['auto', 'basic', 'mid']);
    expect(style.options[0]!.textContent).toBe('World’s choice');
    expect(style.value).toBe('auto');
    style.value = 'mid';
    style.dispatchEvent(new Event('change', { bubbles: true }));
    expect(world.choose).toHaveBeenLastCalledWith('mid');
    expect(controller.get().graphics).not.toHaveProperty('style');
    expect(data.get(SETTINGS_STORAGE_KEY) ?? '').not.toMatch(/style/);
    style.value = 'auto';
    style.dispatchEvent(new Event('change', { bubbles: true }));
    expect(world.choose).toHaveBeenLastCalledWith('auto');
    // Another world, other styles and no choice yet: the next opening offers its styles, at the world's choice.
    world.choose('mid');
    openByButton();
    world = offer(['mid', 'ultra']);
    openByButton();
    expect([...style.options].map((o) => o.value)).toEqual(['auto', 'mid', 'ultra']);
    expect(style.value).toBe('auto');
  });

  it('the style choice is hidden in a world whose items name no styles', () => {
    setup({ styles: () => ({ names: [], current: () => undefined, choose: () => {} }) });
    openByButton();
    expect(q<HTMLSelectElement>('[data-webverse-menu-field="style"]')!.hidden).toBe(true);
    expect(document.querySelector<HTMLLabelElement>('label[for="webverse-menu-style"]')!.hidden).toBe(true);
    document.body.innerHTML = '';
    setup();
    openByButton();
    expect(q<HTMLSelectElement>('[data-webverse-menu-field="style"]')!.hidden).toBe(true);
  });

  // "Keep messages on screen": the visitor's own, through the settings layer.
  it('the keep-on-screen switch saves fadeMs 0, and off restores the default (#424)', () => {
    const { data, controller } = setup();
    openByButton();
    const keep = q<HTMLInputElement>('[data-webverse-menu-field="keep-messages"]')!;
    expect(keep.type).toBe('checkbox');
    expect(keep.checked).toBe(false);
    keep.checked = true;
    keep.dispatchEvent(new Event('change', { bubbles: true }));
    expect(controller.get().messages.fadeMs).toBe(0);
    expect(JSON.parse(data.get(SETTINGS_STORAGE_KEY)!)).toMatchObject({ messages: { fadeMs: 0 } });
    keep.checked = false;
    keep.dispatchEvent(new Event('change', { bubbles: true }));
    expect(controller.get().messages.fadeMs).toBe(DEFAULT_MESSAGES_SETTINGS.fadeMs);
  });

  it('Escape and the close button shut it', () => {
    const { menu } = setup();
    openByButton();
    panel().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(menu.isOpen()).toBe(false);
    openByButton();
    q('[data-webverse-menu-close]')!.dispatchEvent(new Event('click', { bubbles: true }));
    expect(menu.isOpen()).toBe(false);
  });

  it('while open, Escape shuts it even when focus is not in the panel (after a pick from the select)', () => {
    const { menu } = setup();
    openByButton();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(menu.isOpen()).toBe(false);
  });

  it('keys typed in the menu never reach the world, and it listens to nothing while shut', () => {
    setup();
    const seen = vi.fn();
    document.addEventListener('keydown', seen);
    openByButton();
    const name = q<HTMLInputElement>('[data-webverse-menu-field="name"]')!;
    name.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', bubbles: true }));
    expect(seen).not.toHaveBeenCalled();
    document.removeEventListener('keydown', seen);
  });

  it('dispose removes the button and the panel', () => {
    const { menu } = setup();
    menu.dispose();
    expect(q('[data-webverse-menu-button]')).toBeNull();
    expect(q('[data-webverse-menu]')).toBeNull();
  });
});

// The world's controls.menu hint (profiles/client-hints.md).
describe('the menu button follows the world (#425 test 12)', () => {
  it('menu=hide takes the button off the page, live, and show brings it back', () => {
    const hints = createClientHints({ world: { 'controls.menu': 'hide' } });
    const controller = createSettingsController();
    const menu = mountSettingsMenu(document, { controller, hints });
    expect(q('[data-webverse-menu-button]')).toBeNull();
    hints.set('controls.menu', 'show');
    expect(q('[data-webverse-menu-button]')).not.toBeNull();
    menu.open();
    hints.set('controls.menu', 'hide');
    expect(q('[data-webverse-menu-button]')).toBeNull();
    expect(menu.isOpen()).toBe(false);
    menu.dispose();
  });
});

// A section another part of the shell adds to the menu (the placements
// view's Build section): a tab beside the settings, shown while the section
// says it is. The menu knows nothing of it: the tabs follow the menu on the
// page, so what they do is seen a moment after the menu changes.
describe('the build tab', () => {
  const added: (() => void)[] = [];
  const add = (s: Parameters<typeof addMenuSection>[1]) => {
    const r = addMenuSection(document, s);
    added.push(r);
    return r;
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  afterEach(() => added.splice(0).forEach((r) => r()));

  it('appears only while a section is added and shown, and switches the panel', async () => {
    const { menu } = setup();
    let shown = true;
    const body = document.createElement('div');
    body.textContent = 'catalog';
    const remove = add({ id: 'build', title: 'Build', body, shown: () => shown });
    menu.open();
    await tick();
    const tab = q('[data-webverse-menu-tab="build"]')!;
    expect(tab.hidden).toBe(false);
    tab.click();
    expect(body.isConnected).toBe(true);
    expect(q('[data-webverse-menu-page="build"]')!.hidden).toBe(false);
    expect(q('[data-webverse-menu-page="settings"]')!.hidden).toBe(true);
    // The settings rows are still the menu's own, on their page.
    expect(q('[data-webverse-menu-page="settings"] [data-webverse-menu-field="name"]')).not.toBeNull();
    menu.close();
    await tick();
    shown = false;
    menu.open();
    await tick();
    expect(q('[data-webverse-menu-tab="build"]')!.hidden).toBe(true);
    expect(q('[data-webverse-menu-tabs]')!.hidden).toBe(true);
    expect(q('[data-webverse-menu-page="settings"]')!.hidden).toBe(false);
    remove();
    expect(q('[data-webverse-menu-tab="build"]')).toBeNull();
  });

  it('a section added before the menu is mounted still shows', async () => {
    const body = document.createElement('div');
    add({ id: 'build', title: 'Build', body, shown: () => true });
    const { menu } = setup();
    await tick();
    menu.open();
    await tick();
    expect(q('[data-webverse-menu-tab="build"]')!.hidden).toBe(false);
    expect(body.isConnected).toBe(true);
  });

  it('a section can close the menu (after choosing an item to place)', async () => {
    const { menu } = setup();
    const body = document.createElement('div');
    add({ id: 'build', title: 'Build', body, shown: () => true });
    menu.open();
    await tick();
    body.dispatchEvent(new Event(CLOSE_MENU_EVENT, { bubbles: true }));
    expect(menu.isOpen()).toBe(false);
  });
});
