// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The size the client draws at. The engine is told when the canvas's own
 * box changes, not only when the window does, and a frame is not drawn
 * while the drawing size is too small for the passes drawn at a fraction
 * of it to have a pixel.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { MIN_DRAWN_PX, SLOW_DRAW_MS, drawingGate, renderTimed, watchDrawingSize } from '../../src/scene/drawingSize';

/** A window with a resize event and a ResizeObserver whose callbacks the test fires. */
function fakeWindow(withObserver = true) {
  const listeners = new Map<string, Set<() => void>>();
  const observers: { target: unknown; fire: () => void; disconnected: boolean }[] = [];
  class FakeResizeObserver {
    private readonly entry: { target: unknown; fire: () => void; disconnected: boolean };
    constructor(callback: () => void) {
      this.entry = { target: null, fire: callback, disconnected: false };
      observers.push(this.entry);
    }
    observe(target: unknown) {
      this.entry.target = target;
    }
    disconnect() {
      this.entry.disconnected = true;
    }
  }
  const win = {
    addEventListener: (type: string, fn: () => void) => void (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(fn),
    removeEventListener: (type: string, fn: () => void) => void listeners.get(type)?.delete(fn),
    ...(withObserver ? { ResizeObserver: FakeResizeObserver } : {}),
  };
  const fire = (type: string) => listeners.get(type)?.forEach((fn) => fn());
  return { win, fire, observers, listening: (type: string) => listeners.get(type)?.size ?? 0 };
}

const engineSized = (size: { width: number; height: number }) => ({
  resize: vi.fn(),
  getRenderWidth: () => size.width,
  getRenderHeight: () => size.height,
});

describe('watchDrawingSize', () => {
  it('resizes the engine when the window resizes', () => {
    const { win, fire } = fakeWindow();
    const engine = engineSized({ width: 800, height: 600 });
    watchDrawingSize(engine, {} as Element, win as never);
    fire('resize');
    expect(engine.resize).toHaveBeenCalledTimes(1);
  });

  it("resizes the engine when the canvas's own box changes, with no window resize", () => {
    const { win, observers } = fakeWindow();
    const engine = engineSized({ width: 800, height: 600 });
    const canvas = {} as Element;
    watchDrawingSize(engine, canvas, win as never);
    expect(observers).toHaveLength(1);
    expect(observers[0]!.target).toBe(canvas);
    observers[0]!.fire();
    expect(engine.resize).toHaveBeenCalledTimes(1);
  });

  it('stops both when asked', () => {
    const { win, fire, observers, listening } = fakeWindow();
    const engine = engineSized({ width: 800, height: 600 });
    const stop = watchDrawingSize(engine, {} as Element, win as never);
    stop();
    fire('resize');
    expect(engine.resize).not.toHaveBeenCalled();
    expect(listening('resize')).toBe(0);
    expect(observers[0]!.disconnected).toBe(true);
  });

  it('still follows the window where there is no ResizeObserver', () => {
    const { win, fire } = fakeWindow(false);
    const engine = engineSized({ width: 800, height: 600 });
    watchDrawingSize(engine, {} as Element, win as never);
    fire('resize');
    expect(engine.resize).toHaveBeenCalledTimes(1);
  });
});

describe('drawingGate', () => {
  it('is 4 pixels: the smallest size at which a pass drawn at a quarter of it still has one', () => {
    expect(MIN_DRAWN_PX).toBe(4);
    expect((MIN_DRAWN_PX * 0.25) | 0).toBe(1);
    expect(((MIN_DRAWN_PX - 1) * 0.25) | 0).toBe(0);
  });

  it('draws at 4×4 and above, and not below in either direction', () => {
    const size = { width: 4, height: 4 };
    const draw = drawingGate(engineSized(size), () => undefined);
    expect(draw()).toBe(true);
    Object.assign(size, { width: 3, height: 600 });
    expect(draw()).toBe(false);
    Object.assign(size, { width: 800, height: 1 });
    expect(draw()).toBe(false);
    Object.assign(size, { width: 0, height: 0 });
    expect(draw()).toBe(false);
    Object.assign(size, { width: 1280, height: 720 });
    expect(draw()).toBe(true);
  });

  it('says once when it stops drawing, with the size, and once when it starts again', () => {
    const size = { width: 800, height: 600 };
    const said: string[] = [];
    const draw = drawingGate(engineSized(size), (line) => said.push(line));
    draw();
    expect(said).toEqual([]);
    Object.assign(size, { width: 1, height: 1 });
    draw();
    draw();
    draw();
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/1×1/);
    Object.assign(size, { width: 800, height: 600 });
    draw();
    draw();
    expect(said).toHaveLength(2);
    expect(said[1]).toMatch(/800×600/);
  });
});

describe('both render loops use them', () => {
  const read = (file: string) => readFileSync(join(__dirname, '../../src', file), 'utf8');
  for (const file of ['main.ts', 'boot/selfBootCore.ts']) {
    it(`${file} watches the canvas and draws only through the gate`, () => {
      const source = read(file);
      expect(source).toMatch(/watchDrawingSize\(engine,/);
      // The window-only resize it replaces is gone.
      expect(source).not.toMatch(/addEventListener\('resize', onResize\)/);
      // The one draw is behind the gate, timed, and the loop keeps counting frames either way. The gate is asked once,
      // before the scripts tick, so a world's frame callbacks run only on frames that are drawn.
      expect(source.match(/scene\.render\(\)|renderTimed\(scene\)/g)).toHaveLength(1);
      expect(source.match(/\bdraw\(\)/g)).toHaveLength(1);
      expect(source).toMatch(/const drawsFrame = .*\bdraw\(\);[\s\S]*session\.tickScripts\(.*, drawsFrame\);/);
      expect(source).toMatch(/if \(drawsFrame\) renderTimed\(scene\);/);
    });
  }
});

describe('renderTimed', () => {
  it('draws the frame, and measures one slower than a second in the page’s timeline, not a quick one', () => {
    performance.clearMeasures();
    let drawn = 0;
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    renderTimed({ render: () => void (drawn++, (now += 20)) });
    renderTimed({ render: () => void (drawn++, (now += SLOW_DRAW_MS + 500)) });
    clock.mockRestore();
    expect(drawn).toBe(2);
    const slow = performance.getEntriesByType('measure').filter((m) => m.name === 'webverse:slow-draw');
    expect(slow).toHaveLength(1);
    expect(slow[0]!.duration).toBe(SLOW_DRAW_MS + 500);
  });
});
