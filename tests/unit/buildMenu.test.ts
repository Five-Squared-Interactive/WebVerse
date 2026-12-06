// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT
// @vitest-environment jsdom

// The Build section of the in-world menu: every palette item, searchable,
// with its picture or its name; choosing one hands it to the edit bar. Add a
// template is offered only to a visitor whose scopes include `palette`, and
// takes a model, a name, an optional picture and an optional trigger whose
// clip is one of the model's own.

import { afterEach, describe, expect, it } from 'vitest';
import { createBuildSection } from '../../src/scene/placements/buildMenu';
import type { Prefab } from '../../src/scene/placements/placements';

const BASE = 'https://wos.example/garden/palette';
const many: Prefab[] = Array.from({ length: 14 }, (_, i) => ({ ref: `assets/item-${i}.glb`, label: i === 12 ? 'Garden Door' : `Item ${i}` }));
many[3] = { ref: 'assets/lamp.glb', label: 'Lamp', thumbnail: 'assets/lamp.png' };

afterEach(() => {
  document.body.innerHTML = '';
});

function rig(o: { canAdd?: boolean; clips?: string[]; added?: (d: unknown) => string | null } = {}) {
  const chosen: string[] = [];
  const added: unknown[] = [];
  let canAdd = o.canAdd ?? false;
  const section = createBuildSection(document, {
    prefabs: () => many,
    base: () => BASE,
    choose: (ref) => chosen.push(ref),
    canAdd: () => canAdd,
    add: async (d) => {
      added.push(d);
      return o.added ? o.added(d) : null;
    },
    readClips: async () => o.clips ?? [],
  });
  document.body.appendChild(section.body);
  section.refresh();
  return { section, chosen, added, setCanAdd: (v: boolean) => void (canAdd = v) };
}

const items = () => [...document.querySelectorAll<HTMLElement>('[data-build-item]')].filter((e) => !e.hidden);
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('one catalog, as the visitor thinks of it', () => {
  it('lists items, shapes and tools together in one grid, and the search finds any of them by name', () => {
    const section = createBuildSection(document, {
      prefabs: () => many.slice(0, 3),
      base: () => BASE,
      choose: () => {},
      shapes: () => [{ ref: 'primitive:cube', label: 'Cube', shape: 'cube' } as Prefab],
      color: () => '#ffffff',
      setColor: () => {},
      dockTools: () => [{ id: 'tool:1', name: 'Lights', picture: null, press: () => {} }],
      canAdd: () => false,
      add: async () => null,
      readClips: async () => [],
    });
    document.body.appendChild(section.body);
    section.refresh();
    const grids = section.body.querySelectorAll('[data-build-grid]');
    expect(grids).toHaveLength(1);
    const kinds = [...grids[0]!.children].map((e) => ((e as HTMLElement).dataset.buildTool ? 'tool' : (e as HTMLElement).dataset.buildShape ? 'shape' : 'item'));
    expect(kinds.sort()).toEqual(['item', 'item', 'item', 'shape', 'tool']);
    const search = section.body.querySelector<HTMLInputElement>('[data-build-search]')!;
    search.value = 'lig';
    search.dispatchEvent(new Event('input'));
    const shown = [...grids[0]!.children].filter((e) => !(e as HTMLElement).hidden).map((e) => e.textContent);
    expect(shown).toEqual(['Lights']);
  });
});

describe('the build section', () => {
  it('lists every palette item, not only the first nine, with its picture or its name', () => {
    rig();
    expect(items().map((e) => e.dataset.prefab)).toEqual(many.map((p) => p.ref));
    const lamp = items().find((e) => e.dataset.prefab === 'assets/lamp.glb')!;
    expect(lamp.querySelector('img')!.getAttribute('src')).toBe('https://wos.example/garden/assets/lamp.png');
    expect(items()[0]!.textContent).toContain('Item 0');
  });

  it('gives each picture the item’s name as its alt text', () => {
    rig();
    const lamp = items().find((e) => e.dataset.prefab === 'assets/lamp.glb')!;
    expect(lamp.querySelector('img')!.getAttribute('alt')).toBe('Lamp');
  });

  it('search filters by name, ignoring case', () => {
    rig();
    const search = document.querySelector<HTMLInputElement>('[data-build-search]')!;
    search.value = 'door';
    search.dispatchEvent(new Event('input'));
    expect(items().map((e) => e.dataset.prefab)).toEqual(['assets/item-12.glb']);
    search.value = '';
    search.dispatchEvent(new Event('input'));
    expect(items()).toHaveLength(14);
  });

  it('choosing an item hands it to the bar', () => {
    const r = rig();
    items()[12]!.click();
    expect(r.chosen).toEqual(['assets/item-12.glb']);
  });

  it('offers Add a template only with the palette scope', () => {
    const r = rig({ canAdd: false });
    expect(document.querySelector<HTMLElement>('[data-build-add]')!.hidden).toBe(true);
    r.setCanAdd(true);
    r.section.refresh();
    expect(document.querySelector<HTMLElement>('[data-build-add]')!.hidden).toBe(false);
  });

  it('a chosen model offers its own clips, and Add sends the name, files and trigger', async () => {
    const r = rig({ canAdd: true, clips: ['Open', 'Close'] });
    const field = <T extends HTMLElement>(n: string) => document.querySelector<T>(`[data-build-field="${n}"]`)!;
    const model = new File([new Uint8Array([1])], 'door.glb', { type: 'model/gltf-binary' });
    const glbInput = field<HTMLInputElement>('glb');
    Object.defineProperty(glbInput, 'files', { value: [model] });
    glbInput.dispatchEvent(new Event('change'));
    await settle();
    expect(field<HTMLInputElement>('name').value).toBe('door');
    expect([...field<HTMLSelectElement>('clip').options].map((x) => x.value)).toEqual(['', 'Open', 'Close']);
    field<HTMLSelectElement>('on').value = 'click';
    field<HTMLSelectElement>('animate').value = 'toggle';
    field<HTMLSelectElement>('clip').value = 'Open';
    field<HTMLInputElement>('loop').checked = false;
    document.querySelector<HTMLButtonElement>('[data-build-upload]')!.click();
    await settle();
    expect(r.added).toEqual([{ name: 'door', model, bindings: [{ on: 'click', animate: 'toggle', clip: 'Open', loop: false }] }]);
    expect(document.querySelector('[data-build-note]')!.textContent).toMatch(/added/i);
  });

  it('says the error in plain words, and asks for a model first', async () => {
    rig({ canAdd: true, added: () => 'You don’t have permission to add templates to this world.' });
    document.querySelector<HTMLButtonElement>('[data-build-upload]')!.click();
    await settle();
    expect(document.querySelector('[data-build-note]')!.textContent).toMatch(/choose a model/i);
    const glbInput = document.querySelector<HTMLInputElement>('[data-build-field="glb"]')!;
    Object.defineProperty(glbInput, 'files', { value: [new File([new Uint8Array([1])], 'door.glb')] });
    glbInput.dispatchEvent(new Event('change'));
    await settle();
    document.querySelector<HTMLButtonElement>('[data-build-upload]')!.click();
    await settle();
    expect(document.querySelector('[data-build-note]')!.textContent).toMatch(/permission/i);
  });

  it('the Placement rows show the visitor’s tools and save each change', () => {
    const saved: unknown[] = [];
    const section = createBuildSection(document, {
      prefabs: () => many,
      base: () => BASE,
      choose: () => {},
      canAdd: () => false,
      add: async () => null,
      readClips: async () => [],
      tools: () => ({ snap: false, grid: 1, rotateStep: 15 }),
      saveTools: (t) => saved.push(t),
    });
    document.body.appendChild(section.body);
    section.refresh();
    const field = <T extends HTMLElement>(n: string) => document.querySelector<T>(`[data-build-field="${n}"]`)!;
    expect(document.querySelector<HTMLElement>('[data-build-placement]')!.hidden).toBe(false);
    expect(field<HTMLSelectElement>('grid').value).toBe('1');
    expect([...field<HTMLSelectElement>('grid').options].map((o) => o.value)).toEqual(['0.25', '0.5', '1', '2']);
    expect(field<HTMLSelectElement>('rotate-step').value).toBe('15');
    field<HTMLInputElement>('snap').checked = true;
    field<HTMLInputElement>('snap').dispatchEvent(new Event('change'));
    field<HTMLSelectElement>('grid').value = '0.5';
    field<HTMLSelectElement>('grid').dispatchEvent(new Event('change'));
    field<HTMLSelectElement>('rotate-step').value = '45';
    field<HTMLSelectElement>('rotate-step').dispatchEvent(new Event('change'));
    expect(saved.at(-1)).toEqual({ snap: true, grid: 0.5, rotateStep: 45 });
  });

  it('without anywhere to save them, there are no Placement rows', () => {
    rig();
    expect(document.querySelector<HTMLElement>('[data-build-placement]')!.hidden).toBe(true);
  });
});
