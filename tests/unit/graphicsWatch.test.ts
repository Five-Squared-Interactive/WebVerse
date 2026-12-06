// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * A black, frozen tab must never happen: when the graphics card stops drawing,
 * the visitor is told in plain words and offered a reload.
 *
 *  1  A lost device is said at once, with Reload and Reload at low quality;
 *     when the engine brings it back, the notice goes.
 *  2  Lost again within a minute: drawing stops for good (no loop of losing
 *     it again), and the notice says the world is too heavy for this device.
 *  3  Frames that stop while the page is shown, with no loss reported, are
 *     said too; frames that start again take the notice away.
 *  4  The buttons reload, the second at low quality.
 */
import { describe, expect, it } from 'vitest';
import { Observable } from '@babylonjs/core/Misc/observable';
import { watchGraphics, GRAPHICS_STALL_MS } from '../../src/engine/graphicsWatch';
import * as noticeModule from '../../src/engine/graphicsNotice';

function setup() {
  const clock = { t: 0 };
  const engine = {
    onContextLostObservable: new Observable<unknown>(),
    onContextRestoredObservable: new Observable<unknown>(),
    onEndFrameObservable: new Observable<unknown>(),
    stopped: 0,
    stopRenderLoop() {
      engine.stopped += 1;
    },
  };
  const reloads: boolean[] = [];
  let tick: (() => void) | undefined;
  const watch = watchGraphics({
    engine,
    doc: document,
    now: () => clock.t,
    visible: () => true,
    reload: (low) => void reloads.push(low),
    notice: () => Promise.resolve(noticeModule),
    every: (_ms, fn) => {
      tick = fn;
      return () => (tick = undefined);
    },
  });
  const notice = () => document.querySelector<HTMLElement>('[data-webverse-graphics-notice]');
  const shown = () => notice() !== null && notice()!.style.display !== 'none';
  const frame = () => engine.onEndFrameObservable.notifyObservers(engine);
  const advance = (ms: number) => {
    clock.t += ms;
    tick?.();
  };
  /** The notice is fetched when first needed. */
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  return { clock, engine, reloads, watch, notice, shown, frame, advance, flush };
}

describe('a lost device (tests 1 and 2)', () => {
  it('is said at once, and the notice goes when the engine brings it back', async () => {
    const s = setup();
    s.frame();
    s.engine.onContextLostObservable.notifyObservers(s.engine);
    await s.flush();
    expect(s.shown()).toBe(true);
    expect(s.notice()!.textContent).toMatch(/graphics card stopped drawing/i);
    expect(s.notice()!.querySelectorAll('button')).toHaveLength(2);
    s.engine.onContextRestoredObservable.notifyObservers(s.engine);
    await s.flush();
    expect(s.shown()).toBe(false);
    expect(s.engine.stopped).toBe(0);
    s.watch.dispose();
  });

  it('lost again within a minute stops drawing for good and says the world is too heavy', async () => {
    const s = setup();
    s.engine.onContextLostObservable.notifyObservers(s.engine);
    s.engine.onContextRestoredObservable.notifyObservers(s.engine);
    s.advance(20_000);
    s.engine.onContextLostObservable.notifyObservers(s.engine);
    expect(s.engine.stopped).toBe(1);
    await s.flush();
    expect(s.shown()).toBe(true);
    expect(s.notice()!.textContent).toMatch(/too heavy for this device/i);
    // A restore after that does not bring drawing back by itself.
    s.engine.onContextRestoredObservable.notifyObservers(s.engine);
    await s.flush();
    expect(s.shown()).toBe(true);
    s.watch.dispose();
  });

  it('lost again much later is a first loss again', async () => {
    const s = setup();
    s.engine.onContextLostObservable.notifyObservers(s.engine);
    s.engine.onContextRestoredObservable.notifyObservers(s.engine);
    s.advance(5 * 60_000);
    s.engine.onContextLostObservable.notifyObservers(s.engine);
    expect(s.engine.stopped).toBe(0);
    s.watch.dispose();
  });
});

describe('frames that stop (test 3)', () => {
  it('are said while the page is shown, and frames again take the notice away', async () => {
    const s = setup();
    s.frame();
    s.advance(GRAPHICS_STALL_MS - 1000);
    await s.flush();
    expect(s.shown()).toBe(false);
    s.advance(2000);
    await s.flush();
    expect(s.shown()).toBe(true);
    expect(s.notice()!.textContent).toMatch(/picture has stopped/i);
    s.frame();
    s.advance(1000);
    await s.flush();
    expect(s.shown()).toBe(false);
    s.watch.dispose();
  });
});

describe('the buttons (test 4)', () => {
  it('reload, the second at low quality', async () => {
    const s = setup();
    s.engine.onContextLostObservable.notifyObservers(s.engine);
    await s.flush();
    const [reload, low] = [...s.notice()!.querySelectorAll('button')];
    reload!.click();
    low!.click();
    expect(s.reloads).toEqual([false, true]);
    s.watch.dispose();
  });
});
