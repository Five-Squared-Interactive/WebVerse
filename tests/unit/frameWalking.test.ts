// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * When a framed page says the visitor is walking: holding the pointer in
 * the world, or, with thumbs, holding a stick.
 */
import { describe, expect, it } from 'vitest';
import { STICK_SELECTOR, reportWalking } from '../../src/frame/frameWalking';
import { mountImportFrame } from '../../src/import/importFrame';
import { readFrameMessage, type FrameMessage } from '../../src/frame/frameMessages';
import type { VemlParseResult } from '../../src/veml/parser';

type Listener = (event?: { target?: unknown; pointerId?: number }) => void;

function fakeDocument() {
  const heard = new Map<string, Listener[]>();
  const doc = {
    pointerLockElement: null as object | null,
    addEventListener: (type: string, fn: Listener) => void heard.set(type, [...(heard.get(type) ?? []), fn]),
  };
  const fire = (type: string, event?: { target?: unknown; pointerId?: number }): void => (heard.get(type) ?? []).forEach((fn) => fn(event));
  /** Something on the page: `stick` when it is, or is inside, one of the two thumb sticks. */
  const on = (stick: boolean) => ({ closest: (selector: string) => (stick && selector === STICK_SELECTOR ? {} : null) });
  return { doc, fire, on };
}

describe('a framed page says when the visitor is walking', () => {
  it('on taking the pointer into the world and on letting it go', () => {
    const { doc, fire } = fakeDocument();
    const said: boolean[] = [];
    reportWalking(doc, (walking) => void said.push(walking));
    doc.pointerLockElement = {};
    fire('pointerlockchange');
    doc.pointerLockElement = null;
    fire('pointerlockchange');
    expect(said).toEqual([true, false]);
  });

  it('with thumbs: when a stick is first held, and when the last one is let go', () => {
    const { doc, fire, on } = fakeDocument();
    const said: boolean[] = [];
    reportWalking(doc, (walking) => void said.push(walking));
    fire('pointerdown', { target: on(true), pointerId: 1 });
    expect(said).toEqual([true]);
    // The other thumb joins and leaves: still walking, and nothing more is said.
    fire('pointerdown', { target: on(true), pointerId: 2 });
    fire('pointerup', { target: on(true), pointerId: 2 });
    expect(said).toEqual([true]);
    fire('pointercancel', { target: on(false), pointerId: 1 });
    expect(said).toEqual([true, false]);
  });

  it('a touch anywhere else is not walking: a door tapped, a button pressed', () => {
    const { doc, fire, on } = fakeDocument();
    const said: boolean[] = [];
    reportWalking(doc, (walking) => void said.push(walking));
    fire('pointerdown', { target: on(false), pointerId: 1 });
    fire('pointerup', { target: on(false), pointerId: 1 });
    fire('pointerdown', { target: null, pointerId: 3 });
    fire('pointerdown');
    expect(said).toEqual([]);
  });

  it('the sticks are found by the mark the client puts on them', () => {
    expect(STICK_SELECTOR).toBe('[data-webverse-stick]');
  });
});

describe('the frame for a visitor\'s file says so too', () => {
  it('walking in their own file is walking: the page around it can step aside there as anywhere', () => {
    const { doc, fire, on } = fakeDocument();
    const said: Array<FrameMessage | null> = [];
    mountImportFrame(
      {
        location: { hostname: 'import.frames.example' },
        parent: { postMessage: (raw: unknown) => void said.push(readFrameMessage(raw)) } as unknown,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        document: doc,
      },
      { loadWorld: async () => ({ ok: true }) as VemlParseResult, clearWorld: () => undefined },
      async () => 'https://import.frames.example/__import/x/index.veml',
      async () => undefined,
    );
    doc.pointerLockElement = {};
    fire('pointerlockchange');
    doc.pointerLockElement = null;
    fire('pointerlockchange');
    fire('pointerdown', { target: on(true), pointerId: 7 });
    expect(said.filter((m) => m?.type === 'walking')).toEqual([
      { type: 'walking', on: true },
      { type: 'walking', on: false },
      { type: 'walking', on: true },
    ]);
  });
});
