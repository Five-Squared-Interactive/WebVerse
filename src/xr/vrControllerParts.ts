// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What a gamepad says of each moving part of a controller.
 *
 * A controller's model carries three nodes for every part that moves: the
 * part at rest (`…_min`), at full travel (`…_max`), and the one that is
 * shown (`…_value`). The names are the same across the models: the trigger,
 * the squeeze, the stick's press and its two axes, the two face buttons and
 * the thumbrest. This module turns a gamepad, in the standard layout every
 * such controller reports, into how far along each part is and whether a
 * finger rests on it. It imports nothing; the model's loader moves the nodes.
 */
import type { PoseQuat, PoseVec } from './xrPose';

/** A gamepad as a headset gives it, or as much of one as is there. */
export interface ControllerInput {
  buttons: ReadonlyArray<{ pressed?: boolean; touched?: boolean; value?: number } | undefined>;
  axes: ReadonlyArray<number | undefined>;
}

/** A part: how far along its travel it is, from 0 at rest to 1, and whether a finger is on it. */
export interface PartState {
  value: number;
  touched: boolean;
}

/** The standard layout: trigger, squeeze, (none), stick, the two face buttons, thumbrest; then the stick's axes. */
const TRIGGER = 0;
const SQUEEZE = 1;
const STICK = 3;
const FACE_LOWER = 4;
const FACE_UPPER = 5;
const THUMBREST = 6;
const STICK_X = 2;
const STICK_Y = 3;

const unit = (n: number | undefined): number => (typeof n === 'number' && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
/** An axis from -1 to 1, as a travel from 0 to 1 with rest in the middle. */
const axis = (n: number | undefined): number => (typeof n === 'number' && Number.isFinite(n) ? (Math.min(1, Math.max(-1, n)) + 1) / 2 : 0.5);

/** Each part's state, by the name its nodes share (`xr_standard_trigger_pressed`, and so on). Nothing for no gamepad. */
export function partStates(hand: 'left' | 'right', input: ControllerInput | undefined | null): Record<string, PartState> {
  if (!input) return {};
  const of = (i: number): PartState => {
    const b = input.buttons[i];
    return { value: unit(b?.value ?? (b?.pressed ? 1 : 0)), touched: b?.touched === true || b?.pressed === true };
  };
  const stick = of(STICK);
  const [lower, upper] = hand === 'left' ? ['x_button_pressed', 'y_button_pressed'] : ['a_button_pressed', 'b_button_pressed'];
  return {
    xr_standard_trigger_pressed: of(TRIGGER),
    xr_standard_squeeze_pressed: of(SQUEEZE),
    xr_standard_thumbstick_pressed: stick,
    // The stick's mesh hangs under its axes' nodes, so a finger on the stick is said of each.
    xr_standard_thumbstick_xaxis_pressed: { value: axis(input.axes[STICK_X]), touched: stick.touched },
    xr_standard_thumbstick_yaxis_pressed: { value: axis(input.axes[STICK_Y]), touched: stick.touched },
    [lower]: of(FACE_LOWER),
    [upper]: of(FACE_UPPER),
    thumbrest_pressed: of(THUMBREST),
  };
}

export interface PartPose {
  position: PoseVec;
  rotation: PoseQuat;
}

/** A part between rest and full travel: its place straight across, its turn the short way round. */
export function mixPose(rest: PartPose, full: PartPose, t: number): PartPose {
  const k = unit(t);
  if (k === 0) return rest;
  const a = rest.rotation;
  let b = full.rotation;
  let dot = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  if (dot < 0) {
    b = { x: -b.x, y: -b.y, z: -b.z, w: -b.w };
    dot = -dot;
  }
  let wa = 1 - k;
  let wb = k;
  if (dot < 0.9995) {
    const angle = Math.acos(Math.min(1, dot));
    const s = Math.sin(angle);
    wa = Math.sin((1 - k) * angle) / s;
    wb = Math.sin(k * angle) / s;
  }
  const q = { x: a.x * wa + b.x * wb, y: a.y * wa + b.y * wb, z: a.z * wa + b.z * wb, w: a.w * wa + b.w * wb };
  const n = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  const p = rest.position;
  const r = full.position;
  return {
    position: { x: p.x + (r.x - p.x) * k, y: p.y + (r.y - p.y) * k, z: p.z + (r.z - p.z) * k },
    rotation: { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n },
  };
}

/** The buttons an address may name, for the flat preview: by what they are, on either hand. */
const NAMED: Record<string, number> = { trigger: TRIGGER, squeeze: SQUEEZE, stick: STICK, thumbstick: STICK, x: FACE_LOWER, a: FACE_LOWER, y: FACE_UPPER, b: FACE_UPPER, thumbrest: THUMBREST };

/**
 * A gamepad made up from an address, so a moved model can be looked at on a flat page:
 * `press=trigger,x` (all the way), `trigger=0.25` and `squeeze=0.5` (part way), `stick=0.8,-1`,
 * `touch=y,thumbrest` (a finger resting). Null when the address asks for none of it. `hand` is not used to choose
 * buttons (a name presses the same button on either hand); it is here for callers that hold one hand's model.
 */
export function inputFromAddress(search: string, hand: 'left' | 'right'): ControllerInput | null {
  void hand;
  const params = new URLSearchParams(search);
  if (!['press', 'touch', 'stick', 'trigger', 'squeeze'].some((k) => params.has(k))) return null;
  const buttons = Array.from({ length: 8 }, () => ({ pressed: false, touched: false, value: 0 }));
  const names = (key: string): number[] =>
    (params.get(key) ?? '')
      .split(',')
      .map((n) => NAMED[n.trim().toLowerCase()])
      .filter((i): i is number => i !== undefined);
  for (const i of names('press')) buttons[i] = { pressed: true, touched: true, value: 1 };
  for (const [key, i] of [['trigger', TRIGGER], ['squeeze', SQUEEZE]] as const) {
    const asked = params.get(key);
    if (asked === null || !/^\d*\.?\d+$/.test(asked.trim())) continue;
    const value = unit(Number(asked));
    buttons[i] = { pressed: value > 0.5, touched: value > 0, value };
  }
  for (const i of names('touch')) buttons[i] = { ...buttons[i]!, touched: true };
  const stick = (params.get('stick') ?? '').split(',').map((n) => Number(n.trim()));
  const tilt = stick.length === 2 && stick.every((n) => Number.isFinite(n)) ? stick.map((n) => Math.min(1, Math.max(-1, n))) : [0, 0];
  return { buttons, axes: [0, 0, tilt[0]!, tilt[1]!] };
}
