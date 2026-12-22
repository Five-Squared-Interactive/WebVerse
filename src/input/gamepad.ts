// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A gamepad's state for a world's scripts (script interface §2.1,
 * `Input.GetGamepad`).
 *
 * A script sees a pad's buttons and sticks, in the W3C Gamepad standard
 * layout, and nothing else about it: not its name, maker, or how many pads
 * there are. A pad without the standard layout is not reported, because its
 * buttons would mean something different on every model. A stick at rest
 * reads 0 and every value is rounded, so that a pad's own drift and noise do
 * not identify it either. And a pad is reported only after a fresh press of
 * one of its buttons while the world is open (draft §9.3), so that a pad lying
 * on the desk, or one held down as the world opened, says nothing about the
 * machine to a world the visitor never used it in.
 *
 * Nothing happens until a script asks (`createGamepadReader`): a world that
 * never asks never reads the browser's gamepads, and no listener for pads
 * coming and going is added.
 */

/** What a script is given: each button's press, 0 to 1, and each axis, -1 to 1. */
export interface GamepadState {
  buttons: number[];
  axes: number[];
}

/**
 * One read of a slot, for the client's own use: the state a script may be given, and what tells this pad from
 * another in the same slot (`pad`, which never reaches a script) and whether its clock started again (`timestamp`).
 */
export interface GamepadReading {
  state: GamepadState;
  pad: string;
  timestamp: number;
}

/** The part of `navigator` this reads. A browser may refuse it to a page in a frame, by throwing. */
export interface GamepadSource {
  getGamepads?: () => unknown;
}

/** Pads a script can ask for: 0 to 3, as the Gamepad API's own list has at most four on most browsers. */
export const GAMEPAD_SLOTS = 4;

const STANDARD_BUTTONS = 17;
const STANDARD_AXES = 4;
/** A button counts as pressed, for the gate below, past half way. */
const PRESSED = 0.5;
/**
 * Sticks nearer rest than this read 0, and every value is rounded to the nearest 1/100. A stick's resting drift and
 * its noise are particular to one pad, so passed on raw they would identify it across worlds; a hundredth is still
 * finer than a hand can hold a stick.
 */
const STICK_REST = 0.1;
const STEP = 100;

const clamp = (v: unknown, lo: number, hi: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 0;
/** Rounded to the step; `+ 0` turns a rounded -0 into 0. */
const rounded = (v: number): number => Math.round(v * STEP) / STEP + 0;
const axis = (v: unknown): number => {
  const a = clamp(v, -1, 1);
  return Math.abs(a) < STICK_REST ? 0 : rounded(a);
};

/** The window events that say a pad came or went. */
export interface GamepadEventTarget {
  addEventListener(type: string, listener: (ev: Event) => void): void;
  removeEventListener(type: string, listener: (ev: Event) => void): void;
}

/** How many times each slot has had a pad come or go, so a pad plugged back between two reads counts as new. */
export interface GamepadConnections {
  generation(index: number): number;
  dispose(): void;
}

/**
 * Counts the browser's `gamepadconnected` and `gamepaddisconnected` events per slot. A pad's timestamp only rises in
 * some browsers, even across an unplug, so the gate cannot tell a pad brought back from one never taken away by its
 * clock alone; a reading carries the slot's count in its identity, and a new count closes the gate.
 */
export function watchGamepadConnections(target: GamepadEventTarget): GamepadConnections {
  const counts = new Map<number, number>();
  const onChange = (ev: Event): void => {
    const index = (ev as { gamepad?: { index?: unknown } }).gamepad?.index;
    if (typeof index === 'number') counts.set(index, (counts.get(index) ?? 0) + 1);
  };
  target.addEventListener('gamepadconnected', onChange);
  target.addEventListener('gamepaddisconnected', onChange);
  return {
    generation: (index) => counts.get(index) ?? 0,
    dispose() {
      target.removeEventListener('gamepadconnected', onChange);
      target.removeEventListener('gamepaddisconnected', onChange);
    },
  };
}

/**
 * Slot `index`'s reading, or null: no such pad, no standard layout, an index outside 0 to 3, or a refusing browser.
 * `generation` is the slot's connection count (`watchGamepadConnections`), part of what tells one pad from another.
 */
export function readGamepadReading(source: GamepadSource, index: number, generation = 0): GamepadReading | null {
  if (!Number.isInteger(index) || index < 0 || index >= GAMEPAD_SLOTS) return null;
  if (typeof source.getGamepads !== 'function') return null;
  let pads: unknown;
  try {
    pads = source.getGamepads();
  } catch {
    return null;
  }
  const pad = (pads as ArrayLike<unknown> | null | undefined)?.[index] as
    | {
        connected?: unknown;
        mapping?: unknown;
        id?: unknown;
        timestamp?: unknown;
        buttons?: ArrayLike<{ value?: unknown }>;
        axes?: ArrayLike<unknown>;
      }
    | null
    | undefined;
  if (!pad || pad.connected === false || pad.mapping !== 'standard') return null;
  const buttons: number[] = [];
  for (let i = 0; i < STANDARD_BUTTONS; i++) buttons.push(rounded(clamp(pad.buttons?.[i]?.value, 0, 1)));
  const axes: number[] = [];
  for (let i = 0; i < STANDARD_AXES; i++) axes.push(axis(pad.axes?.[i]));
  const timestamp = typeof pad.timestamp === 'number' && Number.isFinite(pad.timestamp) ? pad.timestamp : 0;
  return { state: { buttons, axes }, pad: `${String(pad.id ?? '')}#${generation}`, timestamp };
}

/** Slot `index`'s state alone: what a script may be given once the gate lets the pad through. */
export function readGamepad(source: GamepadSource, index: number): GamepadState | null {
  return readGamepadReading(source, index)?.state ?? null;
}

/** What a boot hands the script host: readings on demand, and the teardown. */
export interface GamepadReader {
  read(index: number): GamepadReading | null;
  dispose(): void;
}

/**
 * Reads slots on demand, and starts counting pads coming and going (`watchGamepadConnections`) on the first read, so
 * a world that never asks for a gamepad costs nothing and has nothing listening. A pad that came or went before the
 * first read does not matter: every world's gate starts closed.
 */
export function createGamepadReader(source: GamepadSource, target: GamepadEventTarget): GamepadReader {
  let connections: GamepadConnections | null = null;
  return {
    read(index) {
      connections ??= watchGamepadConnections(target);
      return readGamepadReading(source, index, connections.generation(index));
    },
    dispose() {
      connections?.dispose();
      connections = null;
    },
  };
}

/**
 * Holds back each pad until a fresh press of one of its buttons: one seen after a read with every button released,
 * so a button already held when the world opened does not count. A different pad in the slot, the slot found empty,
 * or a pad whose clock starts again (unplugged and plugged back) closes the slot again. One gate per world, so a new
 * world starts closed.
 */
export interface GamepadGate {
  pass(index: number, reading: GamepadReading | null): GamepadState | null;
}

interface Slot {
  pad: string;
  timestamp: number;
  released: boolean;
  open: boolean;
}

export function createGamepadGate(): GamepadGate {
  const slots = new Map<number, Slot>();
  return {
    pass(index, reading) {
      if (!reading) {
        slots.delete(index);
        return null;
      }
      let slot = slots.get(index);
      if (!slot || slot.pad !== reading.pad || reading.timestamp < slot.timestamp) {
        slot = { pad: reading.pad, timestamp: reading.timestamp, released: false, open: false };
        slots.set(index, slot);
      }
      slot.timestamp = reading.timestamp;
      if (!slot.open) {
        const pressed = reading.state.buttons.some((b) => b > PRESSED);
        if (!pressed) slot.released = true;
        else if (slot.released) slot.open = true;
      }
      return slot.open ? reading.state : null;
    },
  };
}
