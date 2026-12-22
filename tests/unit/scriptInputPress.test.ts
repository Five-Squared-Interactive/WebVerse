// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What counts as the visitor's press on a world (script-interface §9.1), as
 * the input dispatcher tells it:
 *
 *  - a pointer's button going down, a tap, and a controller's trigger or
 *    grip going down are presses; releases are not;
 *  - a key is not a press, nor is the wheel, a drag or a stick;
 *  - the click that takes the pointer is told as free, and one made while
 *    the world has the pointer is not;
 *  - a press is told before any handler of the world's hears it, and only
 *    to the world it was made on.
 */
import { describe, expect, it } from 'vitest';
import { createScriptInputDispatcher, type PointerCanvas, type ScriptInputDispatcherDeps } from '../../src/input/scriptInputDispatcher';
import type { VemlInputEvent } from '../../src/veml/documentModel';

function harness(over: Partial<ScriptInputDispatcherDeps> = {}) {
  const listeners = new Map<string, Array<(ev: Event) => void>>();
  const canvas: PointerCanvas = {
    clientWidth: 800,
    clientHeight: 600,
    addEventListener(type, listener) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    removeEventListener() {},
  };
  const fire = (type: string, ev: unknown): void => {
    for (const l of listeners.get(type) ?? []) l(ev as Event);
  };
  /** Everything told, in order: a press as `press:free` or `press:world`, a handler as its call. */
  const told: string[] = [];
  const state = { token: 'w0' as unknown, locked: true, worldPointer: false, events: [] as VemlInputEvent[] };
  const d = createScriptInputDispatcher({
    getWorldInputEvents: () => state.events,
    getWorldToken: () => state.token,
    dispatch: (expr) => told.push(expr),
    isPointerLocked: () => state.locked,
    pickEntityAt: () => 'block',
    dispatchEntityClick: (id) => told.push(`click:${id}`),
    onCoreInput: (input) => told.push(`core:${input}`),
    onPress: (free) => told.push(free ? 'press:free' : 'press:world'),
    isInputBound: () => true,
    worldHasPointer: () => state.worldPointer,
    canvas,
    log: () => {},
    ...over,
  });
  const presses = (): string[] => told.filter((t) => t.startsWith('press:'));
  return { d, fire, told, presses, state };
}

const mouse = (button = 0) => ({ pointerType: 'mouse', button, offsetX: 10, offsetY: 20 });
const NEUTRAL = { leftStick: { x: 0, y: 0 }, rightStick: { x: 0, y: 0 }, trigger: false, grip: false };

describe('the visitor’s press, as the dispatcher tells it', () => {
  it('tells a pointer button going down, once, and not its release', () => {
    const { d, fire, presses } = harness();
    fire('pointerdown', mouse());
    d.drain();
    expect(presses()).toEqual(['press:world']);
    fire('pointerup', mouse());
    d.drain();
    expect(presses()).toEqual(['press:world']);
  });

  it('tells each button: left, middle and right', () => {
    const { d, fire, presses } = harness();
    for (const b of [0, 1, 2]) fire('pointerdown', mouse(b));
    d.drain();
    expect(presses()).toHaveLength(3);
  });

  it('tells the click that takes the pointer as free, and a click while the world has the pointer as a press', () => {
    const a = harness();
    a.state.locked = false;
    a.fire('pointerdown', mouse());
    a.d.drain();
    expect(a.presses()).toEqual(['press:free']);
    const b = harness();
    b.state.locked = false;
    b.state.worldPointer = true;
    b.fire('pointerdown', mouse());
    b.d.drain();
    expect(b.presses()).toEqual(['press:world']);
  });

  it('tells a tap as a press on the world', () => {
    const { d, fire, presses } = harness();
    fire('pointerdown', { pointerType: 'touch', pointerId: 1, button: 0, offsetX: 1, offsetY: 1, timeStamp: 0 });
    fire('pointerup', { pointerType: 'touch', pointerId: 1, button: 0, offsetX: 1, offsetY: 1, timeStamp: 50 });
    d.drain();
    expect(presses()).toEqual(['press:world']);
  });

  it('tells a controller’s trigger and grip going down, and not their release or a stick', () => {
    const { d, presses } = harness();
    d.onXrInput({ ...NEUTRAL, leftStick: { x: 0.9, y: 0 } });
    d.drain();
    expect(presses()).toEqual([]);
    d.onXrInput({ ...NEUTRAL, trigger: true });
    d.onXrInput({ ...NEUTRAL, trigger: true, grip: true });
    d.drain();
    expect(presses()).toEqual(['press:world', 'press:world']);
    d.onXrInput(NEUTRAL);
    d.drain();
    expect(presses()).toHaveLength(2);
  });

  it('does not tell a key, the wheel, or a drag', () => {
    const { d, fire, presses, state } = harness();
    state.locked = false;
    state.worldPointer = true;
    d.onKey('down', 'p', 'KeyP');
    d.onKey('up', 'p', 'KeyP');
    d.onKey('down', 'Enter', 'Enter');
    d.onKey('down', ' ', 'Space');
    fire('wheel', { deltaY: 120, deltaMode: 0, offsetX: 1, offsetY: 1, preventDefault() {} });
    fire('pointermove', { pointerType: 'mouse', buttons: 1, offsetX: 30, offsetY: 30 });
    fire('pointermove', { pointerType: 'mouse', buttons: 1, offsetX: 60, offsetY: 60 });
    d.drain();
    expect(presses()).toEqual([]);
  });

  it('tells the press before the world’s handlers, its on-click and its binding hear of it', () => {
    const { d, fire, told, state } = harness();
    state.events = [{ input: 'left', event: 'OnLeft(?)' }];
    fire('pointerdown', mouse());
    d.drain();
    expect(told[0]).toBe('press:world');
    expect(told.slice(1).map((t) => t.split('(')[0])).toEqual(['OnLeft', 'click:block', 'core:interact']);
  });

  it('does not tell a press made on a world that has gone', () => {
    const { d, fire, presses, state } = harness();
    fire('pointerdown', mouse());
    state.token = 'w1';
    d.drain();
    expect(presses()).toEqual([]);
  });
});
