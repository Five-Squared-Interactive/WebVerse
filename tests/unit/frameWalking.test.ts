// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * When a framed page says the visitor is walking: holding the pointer in
 * the world, or, with thumbs, holding a stick.
 */
import { describe, expect, it } from 'vitest';
import { STICK_SELECTOR, VIEW_SELECTOR, reportPresses, reportWalking } from '../../src/frame/frameWalking';
import { startWorldFrame, type FrameWindow } from '../../src/frame/frameChunk';
import { mountImportFrame } from '../../src/import/importFrame';
import { readFrameMessage, type FrameMessage } from '../../src/frame/frameMessages';
import type { VemlParseResult } from '../../src/veml/parser';

type Heard = { target?: unknown; pointerId?: number; isTrusted?: boolean; key?: string };
type Listener = (event?: Heard) => void;

function fakeDocument() {
  const heard = new Map<string, Listener[]>();
  const doc = {
    pointerLockElement: null as object | null,
    addEventListener: (type: string, fn: Listener) => void heard.set(type, [...(heard.get(type) ?? []), fn]),
  };
  const fire = (type: string, event?: Heard): void => (heard.get(type) ?? []).forEach((fn) => fn(event));
  /** Something on the page: `stick` when it is, or is inside, one of the two thumb sticks. */
  const on = (stick: boolean) => ({ closest: (selector: string) => (stick && selector === STICK_SELECTOR ? {} : null) });
  /** The world's view, as a press lands on it. */
  const view = { closest: (selector: string) => (selector === VIEW_SELECTOR ? {} : null) };
  /** The visitor's own press on the view, and their own Escape. */
  const press = (): void => fire('pointerdown', { target: view, pointerId: 1, isTrusted: true });
  const escape = (): void => fire('keydown', { key: 'Escape', isTrusted: true });
  return { doc, fire, on, view, press, escape };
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

describe('a world that moves its own view never takes the pointer: a press on its view is told instead', () => {
  it('each press by the visitor on the view says so, in a world that has said the pointer is its own', () => {
    const { doc, press } = fakeDocument();
    const said: boolean[] = [];
    reportPresses(doc, () => true, (on) => void said.push(on));
    // Nothing is said for being there: not at the start, not for the world's saying the pointer is its own.
    expect(said).toEqual([]);
    press();
    expect(said).toEqual([true]);
    // The page around the frame may have brought its bar back since, which the frame cannot see: each press says it again.
    press();
    expect(said).toEqual([true, true]);
  });

  it('a world that has not said so is as it was: a press says nothing', () => {
    const { doc, press, escape } = fakeDocument();
    const said: boolean[] = [];
    reportPresses(doc, () => false, (on) => void said.push(on));
    press();
    escape();
    expect(said).toEqual([]);
  });

  it('whose pointer it is is read at each press: a world that says so later is heard from then on, and one that takes it back is not', () => {
    const { doc, press } = fakeDocument();
    const said: boolean[] = [];
    let world = false;
    reportPresses(doc, () => world, (on) => void said.push(on));
    press();
    world = true;
    expect(said).toEqual([]);
    press();
    world = false;
    press();
    expect(said).toEqual([true]);
  });

  it('only the visitor\'s own press counts: one a script made up says nothing', () => {
    const { doc, fire, view } = fakeDocument();
    const said: boolean[] = [];
    reportPresses(doc, () => true, (on) => void said.push(on));
    fire('pointerdown', { target: view, pointerId: 1, isTrusted: false });
    fire('pointerdown', { target: view, pointerId: 1 });
    fire('pointerdown');
    expect(said).toEqual([]);
  });

  it('only a press on the view counts: one on the page\'s own controls, or on a stick, says nothing', () => {
    const { doc, fire, on } = fakeDocument();
    const said: boolean[] = [];
    reportPresses(doc, () => true, (on2) => void said.push(on2));
    fire('pointerdown', { target: on(false), pointerId: 1, isTrusted: true });
    fire('pointerdown', { target: on(true), pointerId: 2, isTrusted: true });
    fire('pointerdown', { target: null, pointerId: 3, isTrusted: true });
    expect(said).toEqual([]);
  });

  it('Escape takes it back, once, and only after a press', () => {
    const { doc, fire, press, escape } = fakeDocument();
    const said: boolean[] = [];
    reportPresses(doc, () => true, (on) => void said.push(on));
    escape();
    expect(said).toEqual([]);
    press();
    fire('keydown', { key: 'a', isTrusted: true });
    fire('keydown', { key: 'Escape', isTrusted: false });
    expect(said).toEqual([true]);
    escape();
    escape();
    expect(said).toEqual([true, false]);
  });

  it('is heard on the way down to the view, so nothing the world does with a press keeps it from being counted', () => {
    const captured: Array<[string, unknown]> = [];
    reportPresses({ pointerLockElement: null, addEventListener: (type: string, _fn: unknown, capture?: boolean) => void captured.push([type, capture]) }, () => true, () => undefined);
    expect(captured).toEqual([
      ['pointerdown', true],
      ['keydown', true],
    ]);
  });

  it('a world that walks is unchanged: taking the pointer and letting it go are told as before, and a press adds nothing', () => {
    const { doc, fire, press } = fakeDocument();
    const said: boolean[] = [];
    reportWalking(doc, (walking) => void said.push(walking));
    reportPresses(doc, () => false, (on) => void said.push(on));
    press();
    doc.pointerLockElement = {};
    fire('pointerlockchange');
    press();
    doc.pointerLockElement = null;
    fire('pointerlockchange');
    expect(said).toEqual([true, false]);
  });
});

describe('a world frame tells the page around it of a press in a world that moves its own view', () => {
  function frame(worldPointer?: () => boolean) {
    const { doc, press, escape } = fakeDocument();
    const marks: Array<[string, boolean]> = [];
    const said: Array<FrameMessage | null> = [];
    const win = {
      location: { hostname: 'frames.example', origin: 'https://frames.example', href: 'https://frames.example/frame.html' },
      parent: { postMessage: (raw: unknown) => void said.push(readFrameMessage(raw)) },
      document: Object.assign(doc, { documentElement: { toggleAttribute: (name: string, on: boolean) => void marks.push([name, on]) } }),
    } as FrameWindow;
    startWorldFrame(win, async () => false, undefined, worldPointer);
    return { press, escape, marks, walking: () => said.filter((m) => m?.type === 'walking') };
  }

  it('as walking, on and off, which is all the page around it listens for', () => {
    const { press, escape, walking } = frame(() => true);
    expect(walking()).toEqual([]);
    press();
    escape();
    expect(walking()).toEqual([
      { type: 'walking', on: true },
      { type: 'walking', on: false },
    ]);
  });

  it('and keeps its own controls: the pointer is free to press them, so the frame does not mark itself as walking', () => {
    const { press, marks } = frame(() => true);
    press();
    expect(marks).toEqual([]);
  });

  it('a frame whose world has not said so tells nothing of a press', () => {
    const { press, escape, walking } = frame();
    press();
    escape();
    expect(walking()).toEqual([]);
  });
});
