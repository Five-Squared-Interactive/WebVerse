// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT
// @vitest-environment jsdom

// A world's own picture, taken from inside it. The placements description
// may name where it is written, on the store's own origin; a description
// that names it elsewhere names nothing. The owner takes the view, sees it,
// and keeps it or takes another; keeping writes it there with the pass, and
// a refusal is said in plain words. Nobody else is offered it.

import { afterEach, describe, expect, it } from 'vitest';
import { readPlacementsDescription } from '../../src/scene/placements/placements';
import { pictureFromDataUrl, savePicture } from '../../src/scene/placements/worldPicture';
import { createBuildSection } from '../../src/scene/placements/buildMenu';

const URL_ = 'https://worlds.example/w/garden/placements.json';
const ENTITIES = 'https://wos.example/garden/entities';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('where a world picture is written', () => {
  it('is the description\'s picture, on the store\'s origin', () => {
    const { description } = readPlacementsDescription({ format: 'placements/1', entities: ENTITIES, picture: 'https://wos.example/garden/picture' }, URL_);
    expect(description?.picture).toBe('https://wos.example/garden/picture');
  });

  it('is nothing when the description names none, or names one on another origin, and the rest still stands', () => {
    expect(readPlacementsDescription({ format: 'placements/1', entities: ENTITIES }, URL_).description?.picture).toBeUndefined();
    const elsewhere = readPlacementsDescription({ format: 'placements/1', entities: ENTITIES, picture: 'https://evil.example/picture' }, URL_);
    expect(elsewhere.description?.entities).toBe(ENTITIES);
    expect(elsewhere.description?.picture).toBeUndefined();
    expect(elsewhere.warnings.map((w) => w.name)).toContain('veml:placements:other-origin');
  });
});

describe('saving a world picture', () => {
  const png = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' });

  it('writes it where the world says, with the pass', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response('{"type":"image/png"}', { status: 200 });
    }) as unknown as typeof fetch;
    expect(await savePicture({ fetchImpl, url: 'https://wos.example/garden/picture', pass: 'p', picture: png })).toEqual({ ok: true });
    expect(calls[0]!.url).toBe('https://wos.example/garden/picture');
    expect(calls[0]!.init.method).toBe('PUT');
    expect(new Headers(calls[0]!.init.headers).get('authorization')).toBe('Bearer p');
    expect(calls[0]!.init.body).toBe(png);
  });

  it('says plainly why it was not kept', async () => {
    const answer = (status: number) => (async () => new Response('{}', { status })) as unknown as typeof fetch;
    const save = (status: number) => savePicture({ fetchImpl: answer(status), url: 'https://wos.example/garden/picture', pass: 'p', picture: png });
    expect(await save(403)).toEqual({ ok: false, error: 'Only the world’s owner sets its picture.' });
    expect(await save(401)).toEqual({ ok: false, error: 'Sign in again to set the picture.' });
    expect(await save(413)).toEqual({ ok: false, error: 'That picture is too big: up to 2 MB.' });
    expect(await savePicture({ fetchImpl: answer(200), url: 'https://wos.example/garden/picture', pass: null, picture: png })).toEqual({ ok: false, error: 'Sign in to set the picture.' });
  });
});

describe('taking a world picture from the menu', () => {
  function rig(offered: boolean, saved: (Blob | string)[] = []) {
    let shots = 0;
    const section = createBuildSection(document, {
      prefabs: () => [],
      base: () => 'https://wos.example/garden/palette',
      choose: () => {},
      canAdd: () => false,
      add: async () => null,
      readClips: async () => [],
      picture: {
        offered: () => offered,
        take: async () => new Blob([new Uint8Array([++shots])], { type: 'image/png' }),
        save: async (b) => {
          saved.push(b);
          return null;
        },
      },
    });
    document.body.appendChild(section.body);
    section.refresh();
    return { saved, shots: () => shots };
  }
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const visible = (sel: string) => {
    const e = document.querySelector<HTMLElement>(sel);
    return !!e && !e.hidden && !e.closest('[hidden]');
  };

  it('is offered only to the owner of a world that says where its picture goes', () => {
    rig(false);
    expect(visible('[data-build-picture]')).toBe(false);
    document.body.innerHTML = '';
    rig(true);
    expect(visible('[data-build-picture]')).toBe(true);
  });

  it('takes the view, shows it, and keeps it only when asked; another shot replaces it', async () => {
    const r = rig(true);
    document.querySelector<HTMLButtonElement>('[data-build-picture-take]')!.click();
    await settle();
    expect(r.shots()).toBe(1);
    expect(visible('[data-build-picture-shot]')).toBe(true);
    expect(r.saved).toEqual([]);
    document.querySelector<HTMLButtonElement>('[data-build-picture-retake]')!.click();
    await settle();
    expect(r.shots()).toBe(2);
    document.querySelector<HTMLButtonElement>('[data-build-picture-keep]')!.click();
    await settle();
    expect(r.saved).toHaveLength(1);
    expect(new Uint8Array(await (r.saved[0] as Blob).arrayBuffer())).toEqual(new Uint8Array([2]));
    expect(document.querySelector('[data-build-picture-said]')!.textContent).toBe('Kept. It is the world’s picture now.');
  });
});

describe('the view the engine takes', () => {
  // A world page's connect-src does not allow data: URLs, so the picture is read without fetching it.
  it('becomes a picture without a fetch, which a world page\'s policy refuses', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (() => Promise.reject(new TypeError('refused by connect-src'))) as typeof fetch;
    try {
      const bytes = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
      const picture = pictureFromDataUrl(`data:image/png;base64,${btoa(String.fromCharCode(...bytes))}`);
      expect(picture.type).toBe('image/png');
      expect([...new Uint8Array(await picture.arrayBuffer())]).toEqual(bytes);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
