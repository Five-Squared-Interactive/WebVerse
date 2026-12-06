// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests for the touch input source.
// Test doubles are PLAIN OBJECTS implementing the minimal interfaces
// (same harness pattern as desktopInput.test.ts) — the
// node Vitest environment has no DOM and needs none.
import { describe, expect, it, vi } from 'vitest';
import {
  createTouchInput,
  stickAxes,
  STICK_BASE_PX,
  TOUCH_LOOK_MAX_CONSUME_S,
  TOUCH_LOOK_RATE_PX_PER_S,
  TOUCH_STICK_DEADZONE,
  type StickElement,
} from '../../src/input/touchInput';

type Listener = (ev: Event) => void;

interface FakeElement extends StickElement {
  listeners: Map<string, Set<Listener>>;
  passiveOpts: Map<string, { passive?: boolean } | undefined>;
  attrs: Record<string, string>;
  rect: { left: number; top: number; width: number; height: number };
  captured: number[];
  removedFromBody: boolean;
  styleText: () => string;
  emit(type: string, ev?: unknown): void;
  listenerCount(): number;
}

function makeFakeElement(body: FakeElement[]): FakeElement {
  const listeners = new Map<string, Set<Listener>>();
  const passiveOpts = new Map<string, { passive?: boolean } | undefined>();
  const style = { cssText: '' };
  const el: FakeElement = {
    listeners,
    passiveOpts,
    attrs: {},
    rect: { left: 0, top: 0, width: STICK_BASE_PX, height: STICK_BASE_PX },
    captured: [],
    removedFromBody: false,
    style,
    styleText: () => style.cssText,
    addEventListener(type, listener, options) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
      passiveOpts.set(type, options);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    remove() {
      el.removedFromBody = true;
      const i = body.indexOf(el);
      if (i >= 0) body.splice(i, 1);
    },
    setAttribute(name, value) {
      el.attrs[name] = value;
    },
    getBoundingClientRect() {
      return el.rect;
    },
    setPointerCapture(pointerId: number) {
      el.captured.push(pointerId);
    },
    emit(type, ev = {}) {
      for (const l of listeners.get(type) ?? []) l(ev as Event);
    },
    listenerCount() {
      let n = 0;
      for (const set of listeners.values()) n += set.size;
      return n;
    },
  };
  return el;
}

interface Rig {
  input: ReturnType<typeof createTouchInput<FakeElement>>;
  body: FakeElement[];
  created: FakeElement[];
  moveBase: FakeElement;
  lookBase: FakeElement;
  moveKnob: FakeElement;
  lookKnob: FakeElement;
  setNow(ms: number): void;
  /** Emit a document-level event (the capture-failure release fallback path). */
  emitDoc(type: string, ev?: unknown): void;
  docListenerCount(): number;
}

// Base rects: move stick center (84, 760), look stick center (306, 760) —
// a 390×844 phone-ish layout. Radius = 60 (STICK_BASE_PX / 2).
const MOVE_CENTER = { x: 84, y: 760 };
const LOOK_CENTER = { x: 306, y: 760 };

function makeRig(options: Parameters<typeof createTouchInput>[1] = {}): Rig {
  const body: FakeElement[] = [];
  const created: FakeElement[] = [];
  const docListeners = new Map<string, Set<Listener>>();
  const host = {
    createElement: (_tag: 'div') => {
      const el = makeFakeElement(body);
      created.push(el);
      return el;
    },
    body: {
      appendChild: (child: FakeElement) => {
        body.push(child);
        return child;
      },
    },
    addEventListener(type: string, listener: Listener) {
      let set = docListeners.get(type);
      if (!set) {
        set = new Set();
        docListeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type: string, listener: Listener) {
      docListeners.get(type)?.delete(listener);
    },
  };
  let nowMs = 0;
  const input = createTouchInput<FakeElement>(host, { now: () => nowMs, ...options });
  const byAttr = (name: string, value: string): FakeElement => {
    const el = created.find((c) => c.attrs[name] === value);
    if (!el) throw new Error(`missing element ${name}=${value}`);
    return el;
  };
  const moveBase = byAttr('data-webverse-stick', 'move');
  const lookBase = byAttr('data-webverse-stick', 'look');
  moveBase.rect = { left: MOVE_CENTER.x - 60, top: MOVE_CENTER.y - 60, width: 120, height: 120 };
  lookBase.rect = { left: LOOK_CENTER.x - 60, top: LOOK_CENTER.y - 60, width: 120, height: 120 };
  return {
    input,
    body,
    created,
    moveBase,
    lookBase,
    moveKnob: byAttr('data-webverse-stick-knob', 'move'),
    lookKnob: byAttr('data-webverse-stick-knob', 'look'),
    setNow(ms) {
      nowMs = ms;
    },
    emitDoc(type, ev = {}) {
      for (const l of docListeners.get(type) ?? []) l(ev as Event);
    },
    docListenerCount() {
      let n = 0;
      for (const set of docListeners.values()) n += set.size;
      return n;
    },
  };
}

function pointer(id: number, x: number, y: number): unknown {
  return { pointerId: id, clientX: x, clientY: y, preventDefault: () => undefined };
}

describe('stickAxes — pure stick math', () => {
  it('deflections at or inside the deadzone are exactly (0, 0)', () => {
    expect(stickAxes(0, 0, 60)).toEqual({ x: 0, y: 0 });
    // 0.14 normalized < 0.15 deadzone
    expect(stickAxes(8.4, 0, 60)).toEqual({ x: 0, y: 0 });
    // exactly at the deadzone edge
    expect(stickAxes(0.15 * 60, 0, 60)).toEqual({ x: 0, y: 0 });
  });

  it('is continuous at the deadzone boundary (no jump)', () => {
    const justAbove = stickAxes(0.16 * 60, 0, 60);
    expect(justAbove.x).toBeGreaterThan(0);
    expect(justAbove.x).toBeLessThan(0.02); // ≈ (0.16−0.15)/0.85 = 0.0118
    expect(justAbove.y).toBe(0);
  });

  it('clamps over-drag beyond the base ring to magnitude exactly 1, direction preserved', () => {
    const a = stickAxes(180, 0, 60); // 3× the radius
    expect(Math.hypot(a.x, a.y)).toBeCloseTo(1, 10);
    expect(a.x).toBeCloseTo(1, 10);
    const diag = stickAxes(180, 180, 60);
    expect(Math.hypot(diag.x, diag.y)).toBeCloseTo(1, 10);
    expect(diag.x).toBeCloseTo(diag.y, 10);
  });

  it('preserves partial magnitude (analog): half deflection ≈ 0.41 after deadzone re-scale', () => {
    const a = stickAxes(30, 0, 60); // 0.5 normalized
    expect(a.x).toBeCloseTo((0.5 - TOUCH_STICK_DEADZONE) / (1 - TOUCH_STICK_DEADZONE), 6);
    expect(a.y).toBe(0);
  });

  it('pure diagonal maps to equal axes', () => {
    const a = stickAxes(40, 40, 60);
    expect(a.x).toBeCloseTo(a.y, 10);
    expect(a.x).toBeGreaterThan(0);
  });

  it('sign conventions: +x right, +y down (screen coordinates)', () => {
    expect(stickAxes(60, 0, 60).x).toBeCloseTo(1, 10); // right
    expect(stickAxes(-60, 0, 60).x).toBeCloseTo(-1, 10); // left
    expect(stickAxes(0, 60, 60).y).toBeCloseTo(1, 10); // down
    expect(stickAxes(0, -60, 60).y).toBeCloseTo(-1, 10); // up
  });

  it('degenerate inputs (zero radius, non-finite offsets) read as (0, 0)', () => {
    expect(stickAxes(10, 10, 0)).toEqual({ x: 0, y: 0 });
    expect(stickAxes(Number.NaN, 0, 60)).toEqual({ x: 0, y: 0 });
    expect(stickAxes(Number.POSITIVE_INFINITY, 0, 60)).toEqual({ x: 0, y: 0 });
  });
});

describe('createTouchInput — overlays and event handling', () => {
  it('creates both stick overlays (base + knob each) attached to the body', () => {
    const rig = makeRig();
    // Four stick nodes, plus the jump button, and Fly and Down,
    // which stay hidden until flight allows them.
    expect(rig.body).toHaveLength(7);
    expect(rig.moveBase.attrs['data-webverse-stick']).toBe('move');
    expect(rig.lookBase.attrs['data-webverse-stick']).toBe('look');
    // Scroll prevention wiring: touch-action none inline on every node and
    // NON-passive touchstart/touchmove listeners on the bases (AC 2).
    // The four stick nodes are pointer-only visuals, hidden from assistive tech.
    for (const el of [rig.moveBase, rig.lookBase, rig.moveKnob, rig.lookKnob]) {
      expect(el.styleText()).toContain('touch-action:none');
      expect(el.attrs['aria-hidden']).toBe('true');
    }
    for (const base of [rig.moveBase, rig.lookBase]) {
      expect(base.passiveOpts.get('touchstart')).toEqual({ passive: false });
      expect(base.passiveOpts.get('touchmove')).toEqual({ passive: false });
    }
    rig.input.dispose();
  });

  it('left stick drives moveAxes: up = +forward, right = +strafe, analog magnitudes preserved', () => {
    const rig = makeRig();
    rig.moveBase.emit('pointerdown', pointer(1, MOVE_CENTER.x, MOVE_CENTER.y));
    expect(rig.input.moveAxes()).toEqual({ forward: 0, strafe: 0 });

    // Full up deflection → forward exactly 1 (walk at full speed).
    rig.moveBase.emit('pointermove', pointer(1, MOVE_CENTER.x, MOVE_CENTER.y - 60));
    expect(rig.input.moveAxes().forward).toBeCloseTo(1, 10);
    expect(rig.input.moveAxes().strafe).toBeCloseTo(0, 10);

    // Half up deflection → partial analog magnitude (deadzone re-scaled).
    rig.moveBase.emit('pointermove', pointer(1, MOVE_CENTER.x, MOVE_CENTER.y - 30));
    expect(rig.input.moveAxes().forward).toBeCloseTo((0.5 - 0.15) / 0.85, 6);

    // Right deflection → +strafe.
    rig.moveBase.emit('pointermove', pointer(1, MOVE_CENTER.x + 60, MOVE_CENTER.y));
    expect(rig.input.moveAxes().strafe).toBeCloseTo(1, 10);
    expect(rig.input.moveAxes().forward).toBeCloseTo(0, 10);
    rig.input.dispose();
  });

  it('deadzone applies through the event path', () => {
    const rig = makeRig();
    rig.moveBase.emit('pointerdown', pointer(1, MOVE_CENTER.x, MOVE_CENTER.y));
    rig.moveBase.emit('pointermove', pointer(1, MOVE_CENTER.x, MOVE_CENTER.y - 8)); // 0.13 < 0.15
    expect(rig.input.moveAxes()).toEqual({ forward: 0, strafe: 0 });
    rig.input.dispose();
  });

  it('release snaps axes to exactly zero and recenters the knob', () => {
    const rig = makeRig();
    rig.moveBase.emit('pointerdown', pointer(1, MOVE_CENTER.x, MOVE_CENTER.y));
    rig.moveBase.emit('pointermove', pointer(1, MOVE_CENTER.x, MOVE_CENTER.y - 60));
    expect(rig.moveKnob.styleText()).toContain('transform:translate(');
    rig.moveBase.emit('pointerup', pointer(1, MOVE_CENTER.x, MOVE_CENTER.y - 60));
    expect(rig.input.moveAxes()).toEqual({ forward: 0, strafe: 0 });
    expect(rig.moveKnob.styleText()).not.toContain('transform:translate(');
    // pointercancel behaves like release too.
    rig.moveBase.emit('pointerdown', pointer(2, MOVE_CENTER.x, MOVE_CENTER.y - 60));
    rig.moveBase.emit('pointercancel', pointer(2, MOVE_CENTER.x, MOVE_CENTER.y - 60));
    expect(rig.input.moveAxes()).toEqual({ forward: 0, strafe: 0 });
    rig.input.dispose();
  });

  it('AC 2: two concurrent pointers on two sticks drive move AND look with no cross-talk', () => {
    const rig = makeRig();
    rig.setNow(0);
    // Pointer 1 holds the move stick fully up; pointer 2 holds the look
    // stick fully right — simultaneously, one input instance.
    rig.moveBase.emit('pointerdown', pointer(1, MOVE_CENTER.x, MOVE_CENTER.y));
    rig.lookBase.emit('pointerdown', pointer(2, LOOK_CENTER.x, LOOK_CENTER.y));
    rig.moveBase.emit('pointermove', pointer(1, MOVE_CENTER.x, MOVE_CENTER.y - 60));
    rig.lookBase.emit('pointermove', pointer(2, LOOK_CENTER.x + 60, LOOK_CENTER.y));

    rig.setNow(50); // 50 ms held
    const look = rig.input.consumeLookDelta();
    const axes = rig.input.moveAxes();
    expect(axes.forward).toBeCloseTo(1, 10);
    expect(look.yawPx).toBeCloseTo(TOUCH_LOOK_RATE_PX_PER_S * 0.05, 6);
    expect(look.pitchPx).toBeCloseTo(0, 10);

    // Releasing ONE stick keeps the other live.
    rig.moveBase.emit('pointerup', pointer(1, MOVE_CENTER.x, MOVE_CENTER.y - 60));
    rig.setNow(100);
    expect(rig.input.moveAxes()).toEqual({ forward: 0, strafe: 0 });
    expect(rig.input.consumeLookDelta().yawPx).toBeCloseTo(
      TOUCH_LOOK_RATE_PX_PER_S * 0.05,
      6,
    );
    rig.input.dispose();
  });

  it('a second pointerdown on an already-active stick is ignored', () => {
    const rig = makeRig();
    rig.moveBase.emit('pointerdown', pointer(1, MOVE_CENTER.x, MOVE_CENTER.y));
    rig.moveBase.emit('pointermove', pointer(1, MOVE_CENTER.x, MOVE_CENTER.y - 60));
    // A rogue second finger lands on the same stick, deflected right.
    rig.moveBase.emit('pointerdown', pointer(9, MOVE_CENTER.x + 60, MOVE_CENTER.y));
    rig.moveBase.emit('pointermove', pointer(9, MOVE_CENTER.x + 60, MOVE_CENTER.y));
    // Still pointer 1's deflection; and pointer 9's release does nothing.
    expect(rig.input.moveAxes().forward).toBeCloseTo(1, 10);
    expect(rig.input.moveAxes().strafe).toBeCloseTo(0, 10);
    rig.moveBase.emit('pointerup', pointer(9, MOVE_CENTER.x + 60, MOVE_CENTER.y));
    expect(rig.input.moveAxes().forward).toBeCloseTo(1, 10);
    rig.input.dispose();
  });

  it('captures the pointer on its base when setPointerCapture exists', () => {
    const rig = makeRig();
    rig.moveBase.emit('pointerdown', pointer(7, MOVE_CENTER.x, MOVE_CENTER.y));
    expect(rig.moveBase.captured).toEqual([7]);
    rig.input.dispose();
  });

  it('releases via the document fallback when capture fails and pointerup lands off the base', () => {
    // Mouse/pen pointers get NO implicit capture; setPointerCapture can be
    // absent or throw. Without the document-level fallback the deflection
    // would latch forever and the stick would reject all new pointers
    // (review finding).
    const rig = makeRig();
    rig.moveBase.setPointerCapture = () => {
      throw new Error('capture unavailable');
    };
    rig.moveBase.emit('pointerdown', pointer(1, MOVE_CENTER.x, MOVE_CENTER.y));
    rig.moveBase.emit('pointermove', pointer(1, MOVE_CENTER.x, MOVE_CENTER.y - 60));
    expect(rig.input.moveAxes().forward).toBeCloseTo(1, 10);

    // A foreign pointer's document-level pointerup does NOT release the stick.
    rig.emitDoc('pointerup', pointer(9, 0, 0));
    expect(rig.input.moveAxes().forward).toBeCloseTo(1, 10);

    // The owning pointer's pointerup arrives at the DOCUMENT (finger/mouse
    // drifted off the 120 px base) → release.
    rig.emitDoc('pointerup', pointer(1, MOVE_CENTER.x, MOVE_CENTER.y - 200));
    expect(rig.input.moveAxes()).toEqual({ forward: 0, strafe: 0 });

    // And the stick is alive again for the next pointer.
    rig.moveBase.emit('pointerdown', pointer(2, MOVE_CENTER.x, MOVE_CENTER.y));
    rig.moveBase.emit('pointermove', pointer(2, MOVE_CENTER.x + 60, MOVE_CENTER.y));
    expect(rig.input.moveAxes().strafe).toBeCloseTo(1, 10);
    rig.input.dispose();
  });
});

describe('createTouchInput — rate-based look with the internal clock', () => {
  it('look delta = deflection × rate × elapsed; consume resets the window', () => {
    const rig = makeRig();
    rig.setNow(0);
    rig.lookBase.emit('pointerdown', pointer(1, LOOK_CENTER.x, LOOK_CENTER.y));
    rig.lookBase.emit('pointermove', pointer(1, LOOK_CENTER.x + 60, LOOK_CENTER.y + 60)); // right+down, clamped to mag 1
    rig.setNow(50);
    const d1 = rig.input.consumeLookDelta();
    const diag = Math.SQRT1_2; // direction preserved at clamped magnitude 1
    expect(d1.yawPx).toBeCloseTo(diag * TOUCH_LOOK_RATE_PX_PER_S * 0.05, 4);
    expect(d1.pitchPx).toBeCloseTo(diag * TOUCH_LOOK_RATE_PX_PER_S * 0.05, 4);
    // Immediate second consume: zero elapsed → zero delta.
    const d2 = rig.input.consumeLookDelta();
    expect(d2.yawPx).toBeCloseTo(0, 10);
    expect(d2.pitchPx).toBeCloseTo(0, 10);
    rig.input.dispose();
  });

  it('elapsed is clamped to 0.1 s per consume — a backgrounded tab cannot whip the camera', () => {
    const rig = makeRig();
    rig.setNow(0);
    rig.lookBase.emit('pointerdown', pointer(1, LOOK_CENTER.x, LOOK_CENTER.y));
    rig.lookBase.emit('pointermove', pointer(1, LOOK_CENTER.x + 60, LOOK_CENTER.y));
    rig.setNow(5_000); // 5 seconds "held" while backgrounded
    const d = rig.input.consumeLookDelta();
    expect(d.yawPx).toBeCloseTo(TOUCH_LOOK_RATE_PX_PER_S * TOUCH_LOOK_MAX_CONSUME_S, 6);
    rig.input.dispose();
  });

  it('idles at zero while untouched — no stored charge from elapsed time', () => {
    const rig = makeRig();
    rig.setNow(0);
    rig.setNow(10_000);
    const d = rig.input.consumeLookDelta();
    expect(d).toEqual({ yawPx: 0, pitchPx: 0 });
    rig.input.dispose();
  });

  it('isPointerLocked is always false (touch has no pointer lock)', () => {
    const rig = makeRig();
    expect(rig.input.isPointerLocked()).toBe(false);
    rig.input.dispose();
  });
});

describe('createTouchInput — dispose', () => {
  it('removes EVERY listener and both overlay node trees; axes neutralized', () => {
    const rig = makeRig();
    rig.moveBase.emit('pointerdown', pointer(1, MOVE_CENTER.x, MOVE_CENTER.y));
    rig.moveBase.emit('pointermove', pointer(1, MOVE_CENTER.x, MOVE_CENTER.y - 60));
    expect(rig.moveBase.listenerCount()).toBeGreaterThan(0);

    rig.input.dispose();

    expect(rig.moveBase.listenerCount()).toBe(0);
    expect(rig.lookBase.listenerCount()).toBe(0);
    expect(rig.docListenerCount()).toBe(0); // document release fallback removed too
    expect(rig.body).toHaveLength(0); // all four nodes removed from the body
    for (const el of [rig.moveBase, rig.lookBase, rig.moveKnob, rig.lookKnob]) {
      expect(el.removedFromBody).toBe(true);
    }
    expect(rig.input.moveAxes()).toEqual({ forward: 0, strafe: 0 });
    expect(rig.input.consumeLookDelta().yawPx).toBeCloseTo(0, 10);
  });

  it('is idempotent — double dispose does not throw or double-remove', () => {
    const rig = makeRig();
    rig.input.dispose();
    expect(() => rig.input.dispose()).not.toThrow();
    expect(rig.body).toHaveLength(0);
  });
});

// The sticks walk and look; a jump button beside the right stick does
// what Space does: a tap jumps once, holding keeps jumping (and ascends in
// flight), letting go stops.
describe('touch jump button (#422)', () => {
  const jumpOf = (rig: Rig): FakeElement => {
    const el = rig.created.find((c) => c.attrs['data-webverse-touch-button'] === 'jump');
    if (!el) throw new Error('no jump button');
    return el;
  };

  it('is a labelled control on the body, scroll-safe like the sticks', () => {
    const rig = makeRig();
    const jump = jumpOf(rig);
    expect(rig.body).toContain(jump);
    expect(jump.attrs['role']).toBe('button');
    expect(jump.attrs['aria-label']).toBe('Jump');
    expect(jump.styleText()).toContain('touch-action:none');
    expect(jump.passiveOpts.get('touchstart')).toEqual({ passive: false });
    rig.input.dispose();
  });

  it('a press jumps exactly once, and holds while held', () => {
    const rig = makeRig();
    const jump = jumpOf(rig);
    expect(rig.input.consumeJump?.()).toBe(false);
    expect(rig.input.jumpHeld?.()).toBe(false);
    jump.emit('pointerdown', pointer(3, 0, 0));
    expect(rig.input.jumpHeld?.()).toBe(true);
    expect(rig.input.consumeJump?.()).toBe(true);
    expect(rig.input.consumeJump?.()).toBe(false);
    expect(rig.input.jumpHeld?.()).toBe(true);
    jump.emit('pointerup', pointer(3, 0, 0));
    expect(rig.input.jumpHeld?.()).toBe(false);
    rig.input.dispose();
  });

  it('a release that lands off the button still lets go (the document fallback)', () => {
    const rig = makeRig();
    const jump = jumpOf(rig);
    jump.emit('pointerdown', pointer(4, 0, 0));
    rig.emitDoc('pointercancel', pointer(4, 0, 0));
    expect(rig.input.jumpHeld?.()).toBe(false);
    rig.input.dispose();
  });

  it('pressing the jump button does not move or turn', () => {
    const rig = makeRig();
    jumpOf(rig).emit('pointerdown', pointer(5, 0, 0));
    expect(rig.input.moveAxes()).toEqual({ forward: 0, strafe: 0 });
    rig.input.dispose();
  });

  it('dispose removes it', () => {
    const rig = makeRig();
    const jump = jumpOf(rig);
    rig.input.dispose();
    expect(jump.removedFromBody).toBe(true);
    expect(jump.listenerCount()).toBe(0);
  });
});

// Touch's equivalent of the fly toggle: a Fly button, shown only when flying
// is allowed; while flying, Jump reads Up and a Down button appears. Which
// buttons show follows the world's controls.touch-buttons hint.
describe('touch flight and the buttons a world asks for (#425)', () => {
  const button = (rig: Rig, name: string): FakeElement | undefined =>
    rig.created.find((c) => c.attrs['data-webverse-touch-button'] === name);
  const shown = (el: FakeElement | undefined): boolean => el !== undefined && !el.removedFromBody && !el.styleText().includes('display:none');

  it('no fly permission: jump only, no Fly and no Down', () => {
    const rig = makeRig();
    expect(shown(button(rig, 'jump'))).toBe(true);
    expect(shown(button(rig, 'fly'))).toBe(false);
    expect(shown(button(rig, 'down'))).toBe(false);
    rig.input.dispose();
  });

  it('flying allowed: a Fly button, and a tap toggles flight', () => {
    const onFlyToggle = vi.fn();
    const rig = makeRig({ flyAllowed: () => true, onFlyToggle });
    const fly = button(rig, 'fly')!;
    expect(shown(fly)).toBe(true);
    expect(fly.attrs['aria-label']).toBe('Fly');
    fly.emit('pointerdown', pointer(6, 0, 0));
    fly.emit('pointerup', pointer(6, 0, 0));
    expect(onFlyToggle).toHaveBeenCalledTimes(1);
    rig.input.dispose();
  });

  it('while flying: Jump reads Up, Down appears and holds descend', () => {
    let flying = false;
    const rig = makeRig({ flyAllowed: () => true, flying: () => flying });
    flying = true;
    rig.input.refresh?.();
    const jump = button(rig, 'jump')!;
    expect(jump.attrs['aria-label']).toBe('Up');
    const down = button(rig, 'down')!;
    expect(shown(down)).toBe(true);
    expect(rig.input.descendHeld?.()).toBe(false);
    down.emit('pointerdown', pointer(7, 0, 0));
    expect(rig.input.descendHeld?.()).toBe(true);
    down.emit('pointerup', pointer(7, 0, 0));
    expect(rig.input.descendHeld?.()).toBe(false);
    flying = false;
    rig.input.refresh?.();
    expect(jump.attrs['aria-label']).toBe('Jump');
    expect(shown(down)).toBe(false);
    rig.input.dispose();
  });

  it("the world's list decides which buttons show, and a change applies on refresh", () => {
    let list: string[] = ['fly'];
    const rig = makeRig({ flyAllowed: () => true, buttons: () => list });
    expect(shown(button(rig, 'jump'))).toBe(false);
    expect(shown(button(rig, 'fly'))).toBe(true);
    list = ['jump'];
    rig.input.refresh?.();
    expect(shown(button(rig, 'jump'))).toBe(true);
    expect(shown(button(rig, 'fly'))).toBe(false);
    rig.input.dispose();
  });

  it('a hidden jump button cannot jump', () => {
    const rig = makeRig({ buttons: () => [] });
    button(rig, 'jump')!.emit('pointerdown', pointer(8, 0, 0));
    expect(rig.input.consumeJump?.()).toBe(false);
    rig.input.dispose();
  });
});
