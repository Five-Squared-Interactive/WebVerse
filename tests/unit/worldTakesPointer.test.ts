// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A world that moves its own view: the `zoom` and `drag` inputs, the bindings
 * that accept them, the gamepad read, the `controls.pointer` hint, and the
 * desktop input when the world has the pointer.
 */
import { describe, expect, it } from 'vitest';
import {
  createScriptInputDispatcher,
  type PointerCanvas,
  type ScriptInputDispatcherDeps,
} from '../../src/input/scriptInputDispatcher';
import { OPTIONAL_INPUTS, resolveInputBindings } from '../../src/actions/inputBindings';
import { createClientHints, validateHint } from '../../src/hints/clientHints';
import {
  createGamepadGate,
  createGamepadReader,
  readGamepad,
  readGamepadReading,
  watchGamepadConnections,
} from '../../src/input/gamepad';
import { createDesktopInput, type PointerLockCanvas, type PointerLockDocument } from '../../src/input/desktopInput';

type Listener = (ev: Event) => void;

function makeTarget() {
  const listeners = new Map<string, Set<Listener>>();
  return {
    addEventListener(type: string, l: Listener) {
      const set = listeners.get(type) ?? new Set<Listener>();
      set.add(l);
      listeners.set(type, set);
    },
    removeEventListener(type: string, l: Listener) {
      listeners.get(type)?.delete(l);
    },
    emit(type: string, ev: unknown = {}) {
      for (const l of listeners.get(type) ?? []) l(ev as Event);
    },
    count(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

function makeCanvas(): PointerCanvas & ReturnType<typeof makeTarget> & { options: Map<string, unknown> } {
  const target = makeTarget();
  const options = new Map<string, unknown>();
  return {
    ...target,
    options,
    addEventListener(type: string, l: Listener, opts?: unknown) {
      options.set(type, opts);
      target.addEventListener(type, l);
    },
    clientWidth: 800,
    clientHeight: 600,
  };
}

/** An event double that records whether its default was prevented. */
function ev<T extends object>(fields: T): T & { prevented: boolean; preventDefault(): void } {
  const e = {
    ...fields,
    prevented: false,
    preventDefault() {
      e.prevented = true;
    },
  };
  return e;
}

function dispatcherWith(bound: ReadonlySet<string>, extra: Partial<ScriptInputDispatcherDeps> = {}) {
  const canvas = makeCanvas();
  const core: Array<{ input: string; data: unknown; free?: boolean }> = [];
  let locked = false;
  const d = createScriptInputDispatcher({
    getWorldInputEvents: () => [],
    getWorldToken: () => 'w',
    dispatch: () => {},
    isPointerLocked: () => locked,
    pickEntityAt: () => null,
    onCoreInput: (input, data, meta) => core.push({ input, data, free: meta?.pointerFree }),
    isInputBound: (input) => bound.has(input),
    canvas,
    log: () => {},
    ...extra,
  });
  return { d, canvas, core, lock: (v: boolean) => (locked = v) };
}

describe('zoom: the wheel', () => {
  it('a wheel turn is `zoom` with its amount in notches and where the pointer is', () => {
    const { d, canvas, core } = dispatcherWith(new Set(['zoom']));
    canvas.emit('wheel', { deltaY: 100, deltaMode: 0, offsetX: 40, offsetY: 50 });
    canvas.emit('wheel', { deltaY: -3, deltaMode: 1, offsetX: 41, offsetY: 51 });
    canvas.emit('wheel', { deltaY: 1, deltaMode: 2, offsetX: 42, offsetY: 52 });
    d.drain();
    expect(core).toEqual([
      { input: 'zoom', data: { amount: 1, x: 40, y: 50 }, free: undefined },
      { input: 'zoom', data: { amount: -1, x: 41, y: 51 }, free: undefined },
      { input: 'zoom', data: { amount: 1, x: 42, y: 52 }, free: undefined },
    ]);
  });

  it('unbound, a wheel turn queues nothing and the page keeps its own wheel', () => {
    const { d, canvas, core } = dispatcherWith(new Set());
    const turn = ev({ deltaY: 100, deltaMode: 0, offsetX: 1, offsetY: 1 });
    const pinch = ev({ deltaY: 4, deltaMode: 0, ctrlKey: true, offsetX: 1, offsetY: 1 });
    canvas.emit('wheel', turn);
    canvas.emit('wheel', pinch);
    d.drain();
    expect(core).toEqual([]);
    expect(turn.prevented).toBe(false);
    expect(pinch.prevented).toBe(false);
  });

  it("bound, the wheel and a trackpad's pinch are the world's: the browser neither scrolls nor zooms the page", () => {
    const { d, canvas, core } = dispatcherWith(new Set(['zoom']));
    expect(canvas.options.get('wheel')).toMatchObject({ passive: false });
    const turn = ev({ deltaY: 100, deltaMode: 0, offsetX: 1, offsetY: 1 });
    const pinch = ev({ deltaY: -50, deltaMode: 0, ctrlKey: true, offsetX: 2, offsetY: 2 });
    canvas.emit('wheel', turn);
    canvas.emit('wheel', pinch);
    d.drain();
    expect(turn.prevented).toBe(true);
    expect(pinch.prevented).toBe(true);
    expect(core.map((c) => c.data)).toEqual([
      { amount: 1, x: 1, y: 1 },
      { amount: -0.5, x: 2, y: 2 },
    ]);
  });
});

describe('drag: moving with a button held and the cursor free', () => {
  it('gives where the pointer is, how far it moved in the same CSS pixels, and the button', () => {
    const { d, canvas, core } = dispatcherWith(new Set(['drag']));
    canvas.emit('pointerdown', { pointerType: 'mouse', button: 0, offsetX: 10, offsetY: 20 });
    d.drain();
    core.length = 0;
    // movementX is in device pixels on some screens; the drag must not use it.
    canvas.emit('pointermove', { pointerType: 'mouse', buttons: 1, offsetX: 13, offsetY: 16, movementX: 6, movementY: -8 });
    d.drain();
    canvas.emit('pointermove', { pointerType: 'mouse', buttons: 2, offsetX: 14, offsetY: 17, movementX: 2, movementY: 2 });
    d.drain();
    canvas.emit('pointermove', { pointerType: 'mouse', buttons: 4 | 2, offsetX: 14, offsetY: 19, movementX: 0, movementY: 4 });
    d.drain();
    expect(core.map((c) => c.data)).toEqual([
      { x: 13, y: 16, dx: 3, dy: -4, button: 0 },
      { x: 14, y: 17, dx: 1, dy: 1, button: 2 },
      { x: 14, y: 19, dx: 0, dy: 2, button: 1 },
    ]);
    expect(core.every((c) => c.input === 'drag')).toBe(true);
  });

  it('a drag that leaves the view and comes back elsewhere does not jump', () => {
    const { d, canvas, core } = dispatcherWith(new Set(['drag']));
    canvas.emit('pointermove', { pointerType: 'mouse', buttons: 1, offsetX: 10, offsetY: 10 });
    canvas.emit('pointerleave', { pointerType: 'mouse' });
    canvas.emit('pointermove', { pointerType: 'mouse', buttons: 1, offsetX: 700, offsetY: 500 });
    d.drain();
    expect(core.map((c) => c.data)).toEqual([{ x: 700, y: 500, dx: 0, dy: 0, button: 0 }]);
  });

  it('moves within one frame arrive as one drag, their distances added', () => {
    const { d, canvas, core } = dispatcherWith(new Set(['drag']));
    canvas.emit('pointermove', { pointerType: 'mouse', buttons: 0, offsetX: 8, offsetY: 9 });
    canvas.emit('pointermove', { pointerType: 'mouse', buttons: 1, offsetX: 10, offsetY: 10 });
    canvas.emit('pointermove', { pointerType: 'mouse', buttons: 1, offsetX: 13, offsetY: 12 });
    d.drain();
    expect(core.map((c) => c.data)).toEqual([{ x: 13, y: 12, dx: 5, dy: 3, button: 0 }]);
  });

  it("bound, a right-drag is the world's: the browser's menu does not open over the view", () => {
    const bound = dispatcherWith(new Set(['drag']));
    const menu = ev({});
    bound.canvas.emit('contextmenu', menu);
    expect(menu.prevented).toBe(true);
    const unbound = dispatcherWith(new Set());
    const plain = ev({});
    unbound.canvas.emit('contextmenu', plain);
    expect(plain.prevented).toBe(false);
  });

  it('no button held, the pointer held by the shell, a touch, or unbound: nothing', () => {
    const bound = dispatcherWith(new Set(['drag']));
    bound.canvas.emit('pointermove', { pointerType: 'mouse', buttons: 0, offsetX: 1, offsetY: 1, movementX: 1, movementY: 1 });
    bound.canvas.emit('pointermove', { pointerType: 'touch', buttons: 1, offsetX: 1, offsetY: 1, movementX: 1, movementY: 1 });
    bound.lock(true);
    bound.canvas.emit('pointermove', { pointerType: 'mouse', buttons: 1, offsetX: 1, offsetY: 1, movementX: 1, movementY: 1 });
    bound.d.drain();
    expect(bound.core).toEqual([]);

    const unbound = dispatcherWith(new Set());
    unbound.canvas.emit('pointermove', { pointerType: 'mouse', buttons: 1, offsetX: 1, offsetY: 1, movementX: 1, movementY: 1 });
    unbound.d.drain();
    expect(unbound.core).toEqual([]);
  });
});

describe('a press when the world has the pointer', () => {
  it('is a press on the world, not the click that takes the pointer', () => {
    const { d, canvas, core } = dispatcherWith(new Set(), { worldHasPointer: () => true });
    canvas.emit('pointerdown', { pointerType: 'mouse', button: 0, offsetX: 5, offsetY: 6 });
    d.drain();
    expect(core).toEqual([{ input: 'interact', data: { x: 5, y: 6, button: 0, entity: null }, free: false }]);
  });
});

describe('input-binding accepts zoom and drag', () => {
  it('binds them, gives neither a default, and still ignores an unknown name', () => {
    expect(OPTIONAL_INPUTS).toEqual(['zoom', 'drag']);
    const warnings: string[] = [];
    const none = resolveInputBindings([], (m) => warnings.push(m));
    expect(none.has('zoom')).toBe(false);
    expect(none.has('drag')).toBe(false);
    const map = resolveInputBindings(
      [
        { input: 'zoom', action: 'cam.zoom' },
        { input: 'DRAG', action: 'cam.orbit' },
        { input: 'hover', action: 'cam.hover' },
      ],
      (m) => warnings.push(m),
    );
    expect(map.get('zoom')).toBe('cam.zoom');
    expect(map.get('drag')).toBe('cam.orbit');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/'hover'/);
  });
});

describe('the controls.pointer hint', () => {
  it('takes shell or world, and refuses anything else', () => {
    expect(validateHint('controls.pointer', 'world')).toMatchObject({ ok: true, value: 'world' });
    expect(validateHint('controls.pointer', 'shell')).toMatchObject({ ok: true, value: 'shell' });
    expect(validateHint('controls.pointer', 'mine').ok).toBe(false);
  });

  it('defaults to shell, and Get and Set work as for any hint', () => {
    const hints = createClientHints();
    expect(hints.get('controls.pointer')).toBe('shell');
    expect(hints.worldHasPointer()).toBe(false);
    expect(hints.set('controls.pointer', 'world')).toBe(true);
    expect(hints.get('controls.pointer')).toBe('world');
    expect(hints.worldHasPointer()).toBe(true);
    expect(hints.set('controls.pointer', 'nobody')).toBe(false);
    expect(hints.get('controls.pointer')).toBe('world');
  });

  it("the planet's wheel zoom never takes the wheel from a world that has the pointer", () => {
    const hints = createClientHints({ world: { 'planet.zoom': 'on' } });
    expect(hints.planetWheelZoom()).toBe(true);
    hints.set('controls.pointer', 'world');
    expect(hints.planetWheelZoom()).toBe(false);
    expect(createClientHints().planetWheelZoom()).toBe(false);
  });

  it("a world that binds zoom has the wheel to itself, whoever has the pointer: the planet's zoom does not also fire", () => {
    const hints = createClientHints({ world: { 'planet.zoom': 'on' } });
    expect(hints.planetWheelZoom(false)).toBe(true);
    expect(hints.planetWheelZoom(true)).toBe(false);
  });
});

describe('the gamepad', () => {
  const pad = (mapping: string, pressed = 0) => ({
    connected: true,
    mapping,
    id: 'Maker Pad (Vendor: 1234)',
    buttons: Array.from({ length: 17 }, (_, i) => ({ value: i === 0 ? pressed : 0, pressed: i === 0 && pressed > 0.5 })),
    axes: [0.5, -0.25, 0, 1],
  });

  it("a stick at rest reads 0 and every value is rounded, so a pad's own drift and noise say nothing", () => {
    const noisy = {
      ...pad('standard', 0.73456),
      axes: [0.0371, -0.0912, 0.123456, -0.98765],
    };
    expect(readGamepad({ getGamepads: () => [noisy] }, 0)).toEqual({
      buttons: [0.73, ...Array(16).fill(0)],
      axes: [0, 0, 0.12, -0.99],
    });
  });

  it('a standard pad gives its buttons and axes, and nothing names it', () => {
    const state = readGamepad({ getGamepads: () => [pad('standard', 1)] }, 0);
    expect(state).toEqual({ buttons: [1, ...Array(16).fill(0)], axes: [0.5, -0.25, 0, 1] });
    expect(JSON.stringify(state)).not.toMatch(/Maker|Vendor|1234/);
  });

  it('no pad, a pad without the standard layout, an index out of range, or a refusing browser: null', () => {
    expect(readGamepad({ getGamepads: () => [] }, 0)).toBeNull();
    expect(readGamepad({ getGamepads: () => [pad('')] }, 0)).toBeNull();
    expect(readGamepad({ getGamepads: () => [pad('standard')] }, 4)).toBeNull();
    expect(readGamepad({ getGamepads: () => [pad('standard')] }, -1)).toBeNull();
    expect(
      readGamepad(
        {
          getGamepads: () => {
            throw new Error('refused');
          },
        },
        0,
      ),
    ).toBeNull();
    expect(readGamepad({}, 0)).toBeNull();
  });

  const reading = (pressed: number, id = 'Maker Pad (Vendor: 1234)', timestamp = 1) =>
    readGamepadReading({ getGamepads: () => [{ ...pad('standard', pressed), id, timestamp }] }, 0);

  it('a reading carries what tells one pad from another, and its state still names nothing', () => {
    const r = reading(1, 'Maker Pad (Vendor: 1234)', 7);
    expect(r?.timestamp).toBe(7);
    expect(typeof r?.pad).toBe('string');
    expect(JSON.stringify(r?.state)).not.toMatch(/Maker|Vendor|1234/);
  });

  it('a pad is reported only once one of its buttons has been pressed', () => {
    const gate = createGamepadGate();
    const idle = reading(0, undefined, 1);
    const pressed = reading(1, undefined, 2);
    expect(gate.pass(0, idle)).toBeNull();
    expect(gate.pass(0, pressed)).toEqual(pressed?.state);
    expect(gate.pass(0, reading(0, undefined, 3))).toEqual(idle?.state);
    expect(gate.pass(1, idle)).toBeNull();
  });

  it('a button already held when the world opens does not count: it takes a fresh press', () => {
    const gate = createGamepadGate();
    expect(gate.pass(0, reading(1, undefined, 1))).toBeNull();
    expect(gate.pass(0, reading(1, undefined, 2))).toBeNull();
    expect(gate.pass(0, reading(0, undefined, 3))).toBeNull();
    expect(gate.pass(0, reading(1, undefined, 4))).not.toBeNull();
  });

  it('another pad in the same slot, a pad gone, or a pad whose clock starts again is held back afresh', () => {
    const gate = createGamepadGate();
    gate.pass(0, reading(0, 'A', 1));
    expect(gate.pass(0, reading(1, 'A', 2))).not.toBeNull();
    expect(gate.pass(0, reading(1, 'B', 3))).toBeNull();

    const gone = createGamepadGate();
    gone.pass(0, reading(0, 'A', 1));
    gone.pass(0, reading(1, 'A', 2));
    expect(gone.pass(0, null)).toBeNull();
    expect(gone.pass(0, reading(1, 'A', 3))).toBeNull();

    const restarted = createGamepadGate();
    restarted.pass(0, reading(0, 'A', 10));
    restarted.pass(0, reading(1, 'A', 11));
    expect(restarted.pass(0, reading(1, 'A', 2))).toBeNull();
  });

  it('a pad unplugged and plugged back between two reads is held back afresh, though its clock only rose', () => {
    const target = makeTarget();
    const connections = watchGamepadConnections(target);
    const source = { getGamepads: () => [{ ...pad('standard', 1), id: 'A', timestamp: 5 }] };
    const idle = { getGamepads: () => [{ ...pad('standard', 0), id: 'A', timestamp: 4 }] };
    const gate = createGamepadGate();
    gate.pass(0, readGamepadReading(idle, 0, connections.generation(0)));
    expect(gate.pass(0, readGamepadReading(source, 0, connections.generation(0)))).not.toBeNull();
    target.emit('gamepaddisconnected', { gamepad: { index: 0 } });
    target.emit('gamepadconnected', { gamepad: { index: 0 } });
    expect(gate.pass(0, readGamepadReading(source, 0, connections.generation(0)))).toBeNull();
    connections.dispose();
    expect(target.count('gamepadconnected')).toBe(0);
    expect(target.count('gamepaddisconnected')).toBe(0);
  });

  it('nothing reads gamepads or listens for them until a script asks', () => {
    const target = makeTarget();
    let reads = 0;
    const source = {
      getGamepads: () => {
        reads += 1;
        return [];
      },
    };
    const reader = createGamepadReader(source, target);
    expect(reads).toBe(0);
    expect(target.count('gamepadconnected')).toBe(0);
    expect(target.count('gamepaddisconnected')).toBe(0);
    expect(reader.read(0)).toBeNull();
    expect(reads).toBe(1);
    expect(target.count('gamepadconnected')).toBe(1);
    reader.dispose();
    expect(target.count('gamepadconnected')).toBe(0);
  });
});

describe('the desktop when the world has the pointer', () => {
  function rig(mode: { value: 'shell' | 'world' }) {
    let lockElement: unknown = null;
    const docTarget = makeTarget();
    const doc: PointerLockDocument & ReturnType<typeof makeTarget> & { exits: number } = {
      ...docTarget,
      exits: 0,
      get pointerLockElement() {
        return lockElement;
      },
      exitPointerLock() {
        doc.exits += 1;
        lockElement = null;
        docTarget.emit('pointerlockchange');
      },
    };
    const canvas: PointerLockCanvas & ReturnType<typeof makeTarget> & { lockRequests: number; focused: number } = {
      ...makeTarget(),
      lockRequests: 0,
      focused: 0,
      focus() {
        canvas.focused += 1;
      },
      requestPointerLock() {
        canvas.lockRequests += 1;
        lockElement = canvas;
        docTarget.emit('pointerlockchange');
      },
    };
    const input = createDesktopInput(canvas, doc, undefined, undefined, undefined, () => mode.value);
    return { input, canvas, doc };
  }

  it('a click focuses the view and does not capture the pointer', () => {
    const { input, canvas } = rig({ value: 'world' });
    canvas.emit('click');
    expect(canvas.focused).toBe(1);
    expect(canvas.lockRequests).toBe(0);
    expect(input.isPointerLocked()).toBe(false);
  });

  it('the walking keys walk without a capture, and the mouse does not turn the view', () => {
    const { input, canvas, doc } = rig({ value: 'world' });
    canvas.emit('click');
    canvas.emit('keydown', { code: 'KeyW', key: 'w' });
    expect(input.moveAxes()).toEqual({ forward: 1, strafe: 0 });
    doc.emit('mousemove', { movementX: 30, movementY: 10 });
    expect(input.consumeLookDelta()).toEqual({ yawPx: 0, pitchPx: 0 });
  });

  it('switching to world while the pointer is held lets it go', () => {
    const mode = { value: 'shell' as 'shell' | 'world' };
    const { input, canvas, doc } = rig(mode);
    canvas.emit('click');
    expect(input.isPointerLocked()).toBe(true);
    mode.value = 'world';
    input.releasePointer();
    expect(doc.exits).toBe(1);
    expect(input.isPointerLocked()).toBe(false);
  });

  it('with shell, a click captures the pointer and the mouse turns the view, as before', () => {
    const { input, canvas, doc } = rig({ value: 'shell' });
    canvas.emit('click');
    expect(canvas.lockRequests).toBe(1);
    doc.emit('mousemove', { movementX: 5, movementY: 0 });
    doc.emit('mousemove', { movementX: 7, movementY: 2 });
    expect(input.consumeLookDelta()).toEqual({ yawPx: 7, pitchPx: 2 });
    canvas.emit('keydown', { code: 'KeyW', key: 'w' });
    expect(input.moveAxes()).toEqual({ forward: 1, strafe: 0 });
  });
});
