// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tier: controlflags-driven VR locomotion. The Babylon-free
// VR-locomotion math: controlflags → config (comfort defaults), snap-turn
// debounce (one flick = one step), smooth-turn rate, motion deadzone. No
// headset needed — plain numbers (headless has NO XR controller, so the live
// stick locomotion is MANUAL; this pins the deterministic math).
import { describe, expect, it } from 'vitest';
import {
  applyMotionDeadzone,
  createSmoothTurn,
  createSnapTurn,
  createTurnController,
  MOTION_DEADZONE,
  resolveVrLocomotionConfig,
  SMOOTH_TURN_SPEED_RAD_PER_S,
  SNAP_ACTIVATE,
  SNAP_RELEASE,
  SNAP_TURN_ANGLE_RAD,
  TURN_DEADZONE,
} from '../../src/xr/vrLocomotion';

describe('resolveVrLocomotionConfig — controlflags → config + comfort defaults', () => {
  it('turn-locomotion snap/smooth/none map through', () => {
    expect(resolveVrLocomotionConfig({ turnLocomotion: 'snap' }).turn).toBe('snap');
    expect(resolveVrLocomotionConfig({ turnLocomotion: 'smooth' }).turn).toBe('smooth');
    expect(resolveVrLocomotionConfig({ turnLocomotion: 'none' }).turn).toBe('none');
  });

  it('lowercases + strips quotes (Unity VEMLHandler.cs:1029 idiom)', () => {
    expect(resolveVrLocomotionConfig({ turnLocomotion: '"Smooth"' }).turn).toBe('smooth');
    expect(resolveVrLocomotionConfig({ turnLocomotion: '  SNAP ' }).turn).toBe('snap');
  });

  it('ABSENT controlflags → comfort defaults: snap turn ON, joystick-motion OFF', () => {
    const c = resolveVrLocomotionConfig(undefined);
    expect(c.turn).toBe('snap'); // comfort default: snap turn
    expect(c.joystickMotion).toBe(false); // comfort default: stick motion off
  });

  it('ABSENT turn-locomotion field → snap default (no crash)', () => {
    expect(resolveVrLocomotionConfig({ joystickMotion: true }).turn).toBe('snap');
  });

  it('UNKNOWN turn value → snap default (Unity logs + keeps default; never crashes)', () => {
    expect(resolveVrLocomotionConfig({ turnLocomotion: 'wobble' }).turn).toBe('snap');
    expect(resolveVrLocomotionConfig({ turnLocomotion: '' }).turn).toBe('snap');
  });

  it('joystick-motion only true when === true', () => {
    expect(resolveVrLocomotionConfig({ joystickMotion: true }).joystickMotion).toBe(true);
    expect(resolveVrLocomotionConfig({ joystickMotion: false }).joystickMotion).toBe(false);
    expect(resolveVrLocomotionConfig({}).joystickMotion).toBe(false);
  });
});

describe('createSnapTurn — one flick = one debounced discrete step', () => {
  it('a flick to full deflection emits exactly ONE +45° step, then 0 while held', () => {
    const t = createSnapTurn();
    expect(t.update(1, 1 / 60)).toBeCloseTo(SNAP_TURN_ANGLE_RAD, 10);
    // Held past the activate threshold — no repeat-fire (debounce).
    expect(t.update(1, 1 / 60)).toBe(0);
    expect(t.update(0.9, 1 / 60)).toBe(0);
    expect(t.update(0.8, 1 / 60)).toBe(0);
  });

  it('returning below SNAP_RELEASE re-arms so a second flick fires again', () => {
    const t = createSnapTurn();
    t.update(1, 1 / 60); // first snap
    t.update(SNAP_RELEASE - 0.05, 1 / 60); // return below release → re-arm
    expect(t.update(1, 1 / 60)).toBeCloseTo(SNAP_TURN_ANGLE_RAD, 10); // second snap
  });

  it('left flick (−1) emits −45°', () => {
    const t = createSnapTurn();
    expect(t.update(-1, 1 / 60)).toBeCloseTo(-SNAP_TURN_ANGLE_RAD, 10);
  });

  it('a sub-activate deflection (0.5 < 0.7) never fires (hysteresis)', () => {
    const t = createSnapTurn();
    expect(t.update(0.5, 1 / 60)).toBe(0);
    expect(t.update(SNAP_ACTIVATE - 0.01, 1 / 60)).toBe(0);
  });

  it('NaN stick is treated as 0 (no phantom snap)', () => {
    const t = createSnapTurn();
    expect(t.update(Number.NaN, 1 / 60)).toBe(0);
  });
});

describe('createSmoothTurn — continuous yaw rate', () => {
  it('below the deadzone → 0', () => {
    const t = createSmoothTurn();
    expect(t.update(TURN_DEADZONE - 0.01, 1 / 60)).toBe(0);
  });

  it('full deflection → SMOOTH_TURN_SPEED × stick × dt', () => {
    const t = createSmoothTurn();
    expect(t.update(1, 0.1)).toBeCloseTo(SMOOTH_TURN_SPEED_RAD_PER_S * 1 * 0.1, 10);
  });

  it('sign follows the stick + scales with dt', () => {
    const t = createSmoothTurn();
    expect(t.update(-1, 0.1)).toBeCloseTo(-SMOOTH_TURN_SPEED_RAD_PER_S * 0.1, 10);
    expect(t.update(0.5, 0.2)).toBeCloseTo(SMOOTH_TURN_SPEED_RAD_PER_S * 0.5 * 0.2, 10);
  });
});

describe('createTurnController — config dispatch', () => {
  it("'none' always yields 0", () => {
    const t = createTurnController({ turn: 'none', joystickMotion: false });
    expect(t.update(1, 1 / 60)).toBe(0);
    expect(t.update(-1, 1 / 60)).toBe(0);
  });

  it("'snap' debounces; 'smooth' is continuous", () => {
    const snap = createTurnController({ turn: 'snap', joystickMotion: false });
    expect(snap.update(1, 1 / 60)).toBeCloseTo(SNAP_TURN_ANGLE_RAD, 10);
    expect(snap.update(1, 1 / 60)).toBe(0);
    const smooth = createTurnController({ turn: 'smooth', joystickMotion: false });
    expect(smooth.update(1, 0.1)).toBeCloseTo(SMOOTH_TURN_SPEED_RAD_PER_S * 0.1, 10);
    expect(smooth.update(1, 0.1)).toBeCloseTo(SMOOTH_TURN_SPEED_RAD_PER_S * 0.1, 10); // continuous
  });
});

describe('applyMotionDeadzone — resting-stick drift guard', () => {
  it('a below-deadzone vector reads as zero', () => {
    const r = applyMotionDeadzone(MOTION_DEADZONE / 2, 0);
    expect(r).toEqual({ x: 0, y: 0 });
  });

  it('a beyond-deadzone vector passes through', () => {
    const r = applyMotionDeadzone(0.8, -0.6);
    expect(r.x).toBeCloseTo(0.8, 10);
    expect(r.y).toBeCloseTo(-0.6, 10);
  });

  it('NaN components become 0', () => {
    expect(applyMotionDeadzone(Number.NaN, Number.NaN)).toEqual({ x: 0, y: 0 });
  });
});
