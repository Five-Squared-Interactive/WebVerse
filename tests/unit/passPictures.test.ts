// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT
// @vitest-environment jsdom

/**
 * A restricted world's palette pictures, under the WebVerse app. An image element cannot carry the world pass, so
 * the host refuses it and the palette shows broken pictures. The pictures in the world's own folder are fetched with
 * the pass instead and shown from what was fetched; any other picture is shown as it always was.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { picturesWithPass } from '../../src/scene/placements/passPictures';
import { createBuildSection } from '../../src/scene/placements/buildMenu';
import { WORLD_PASS_HEADER, withWorldPass } from '../../src/net/worldPass';

const FOLDER = 'https://worlds.example/w/abc123/';
const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};

afterEach(() => {
  document.body.innerHTML = '';
});

function fetcher(status = 200) {
  const asked: Array<{ url: string; pass: string | null }> = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    asked.push({ url: String(input), pass: new Headers(init?.headers).get(WORLD_PASS_HEADER) });
    return new Response(new Uint8Array([137, 80, 78, 71]), { status, headers: { 'content-type': 'image/png' } });
  }) as typeof fetch;
  return { asked, f: withWorldPass(f, FOLDER, () => 'pay.sig') };
}

describe('a picture in the world’s folder', () => {
  it('is fetched with the pass, once, and shown from what was fetched', async () => {
    const { asked, f } = fetcher();
    let made = 0;
    const pictureOf = picturesWithPass(f, FOLDER, () => `blob:made-${++made}`);
    expect(await pictureOf(`${FOLDER}store/palette/lamp.png`)).toBe('blob:made-1');
    expect(await pictureOf(`${FOLDER}store/palette/lamp.png`)).toBe('blob:made-1');
    expect(asked).toEqual([{ url: `${FOLDER}store/palette/lamp.png`, pass: 'pay.sig' }]);
  });

  it('is not shown when the host refuses it or cannot be reached', async () => {
    const { f } = fetcher(401);
    expect(await picturesWithPass(f, FOLDER, () => 'blob:x')(`${FOLDER}a.png`)).toBeNull();
    const offline = (async () => Promise.reject(new TypeError('offline'))) as unknown as typeof fetch;
    expect(await picturesWithPass(offline, FOLDER, () => 'blob:x')(`${FOLDER}b.png`)).toBeNull();
  });

  it('elsewhere, it is shown as it always was, and nothing is fetched', async () => {
    const { asked, f } = fetcher();
    expect(await picturesWithPass(f, FOLDER, () => 'blob:x')('https://cdn.example/lamp.png')).toBe('https://cdn.example/lamp.png');
    expect(asked).toEqual([]);
  });
});

describe('the catalog and the dock show pictures that way when given it', () => {
  it('the catalog’s tile shows the picture it was given, and none when there is none', async () => {
    const shown = new Map<string, string | null>([
      ['https://worlds.example/w/abc123/store/palette/assets/lamp.png', 'blob:lamp'],
      ['https://worlds.example/w/abc123/store/palette/assets/bed.png', null],
    ]);
    const section = createBuildSection(document, {
      prefabs: () => [
        { ref: 'assets/lamp.glb', label: 'Lamp', thumbnail: 'assets/lamp.png' },
        { ref: 'assets/bed.glb', label: 'Bed', thumbnail: 'assets/bed.png' },
      ],
      base: () => 'https://worlds.example/w/abc123/store/palette/',
      choose: () => {},
      canAdd: () => false,
      add: async () => null,
      readClips: async () => [],
      pictureOf: async (src) => shown.get(src) ?? null,
    });
    document.body.appendChild(section.body);
    section.refresh();
    await settle();
    const tiles = [...document.querySelectorAll<HTMLElement>('[data-build-item]')];
    expect(tiles.map((t) => t.querySelector('img')?.getAttribute('src') ?? null)).toEqual(['blob:lamp', null]);
  });

  it('the dock asks the same way, and the frame gives it the pass’s way for a world with a pass', () => {
    const strip = (p: string) => readFileSync(join(__dirname, '../../src', p), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(strip('scene/placements/placementsView.ts')).toMatch(/o\.pictureOf/);
    expect(strip('scene/placements/placementsView.ts')).toMatch(/pictureOf: o\.pictureOf/);
    expect(strip('main.ts')).toMatch(/pictureOf: picturesWithPass\(/);
  });
});
