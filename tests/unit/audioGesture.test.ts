// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests for the autoplay gesture-gate state machine.
// Pure state machine — no Babylon, no DOM.
import { describe, expect, it, vi } from 'vitest';
import { createAudioGestureGate, armDomGestureListeners } from '../../src/scene/audioGesture';

describe('audio gesture gate (Story 2.4 AC2)', () => {
  it('defers callbacks until the first gesture, then flushes once', () => {
    const gate = createAudioGestureGate();
    const played: string[] = [];
    gate.onGesture(() => played.push('a'));
    gate.onGesture(() => played.push('b'));

    expect(gate.hasGestured()).toBe(false);
    expect(gate.pendingCount()).toBe(2);
    expect(played).toEqual([]); // nothing before a gesture

    gate.notifyGesture();
    expect(gate.hasGestured()).toBe(true);
    expect(played).toEqual(['a', 'b']);
    expect(gate.pendingCount()).toBe(0);

    // A second gesture never re-fires the same callbacks.
    gate.notifyGesture();
    expect(played).toEqual(['a', 'b']);
  });

  it('runs a callback immediately once already gestured (later worlds)', () => {
    const gate = createAudioGestureGate();
    gate.notifyGesture();
    const played: string[] = [];
    gate.onGesture(() => played.push('immediate'));
    expect(played).toEqual(['immediate']);
    expect(gate.pendingCount()).toBe(0);
  });

  it('unregister removes a still-pending callback (disposed entity cannot resurrect)', () => {
    const gate = createAudioGestureGate();
    const played: string[] = [];
    const remove = gate.onGesture(() => played.push('x'));
    expect(gate.pendingCount()).toBe(1);
    remove();
    expect(gate.pendingCount()).toBe(0);
    gate.notifyGesture();
    expect(played).toEqual([]);
  });

  it('dispose drops pending callbacks and onGesture becomes a no-op', () => {
    const gate = createAudioGestureGate();
    const played: string[] = [];
    gate.onGesture(() => played.push('x'));
    gate.dispose();
    expect(gate.pendingCount()).toBe(0);
    gate.notifyGesture();
    expect(played).toEqual([]);
    gate.onGesture(() => played.push('y'));
    expect(played).toEqual([]);
  });

  it('a throwing callback does not block the others', () => {
    const gate = createAudioGestureGate();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const played: string[] = [];
    gate.onGesture(() => {
      throw new Error('boom');
    });
    gate.onGesture(() => played.push('ok'));
    gate.notifyGesture();
    expect(played).toEqual(['ok']);
    warn.mockRestore();
  });

  it('armDomGestureListeners latches on a real gesture event and disarms cleanly', () => {
    const gate = createAudioGestureGate();
    const listeners = new Map<string, () => void>();
    const target = {
      addEventListener: (t: string, l: () => void) => listeners.set(t, l),
      removeEventListener: (t: string) => listeners.delete(t),
    };
    const disarm = armDomGestureListeners(gate, target);
    expect(listeners.has('pointerdown')).toBe(true);
    expect(listeners.has('keydown')).toBe(true);
    expect(listeners.has('touchstart')).toBe(true);

    listeners.get('pointerdown')!(); // simulate a real pointerdown
    expect(gate.hasGestured()).toBe(true);

    disarm();
    expect(listeners.size).toBe(0);
  });
});
