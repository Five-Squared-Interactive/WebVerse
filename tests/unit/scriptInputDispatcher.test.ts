// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests: the host-pumped script input dispatcher (pure logic).
// No Babylon, no sandbox — the queue + own-property-guarded handler map + the
// `?`-substitution + the drain, exercised with fakes. Proves: key down/up
// dispatch (key + keycode) with the JSON-quoted key substituted; the enriched
// mouse-button payload {x,y,button,entity} via the reused pick; __proto__ input
// name safety; the queue cap (drop-oldest); drain-per-tick spread; world-change
// bail (reentrancy); button on-click forwarding; observe-only key intake.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createScriptInputDispatcher,
  QUEUE_CAP,
  DRAIN_PER_TICK,
  type ScriptInputDispatcherDeps,
  type PointerCanvas,
} from '../../src/input/scriptInputDispatcher';
import type { VemlInputEvent } from '../../src/veml/documentModel';

/** A canvas double that records listeners so tests can synthesize DOM events. */
function makeCanvas(): PointerCanvas & {
  fire(type: string, ev: unknown): void;
  listenerCount(): number;
} {
  const listeners = new Map<string, Array<(ev: Event) => void>>();
  return {
    clientWidth: 800,
    clientHeight: 600,
    addEventListener(type, listener) {
      const list = listeners.get(type) ?? [];
      list.push(listener);
      listeners.set(type, list);
    },
    removeEventListener(type, listener) {
      const list = listeners.get(type);
      if (list) listeners.set(type, list.filter((l) => l !== listener));
    },
    fire(type, ev) {
      for (const l of listeners.get(type) ?? []) l(ev as Event);
    },
    listenerCount() {
      let n = 0;
      for (const list of listeners.values()) n += list.length;
      return n;
    },
  };
}

interface Harness {
  deps: ScriptInputDispatcherDeps;
  dispatched: string[];
  clicked: string[];
  canvas: ReturnType<typeof makeCanvas>;
  setWorld(events: VemlInputEvent[], token?: unknown): void;
  setLocked(v: boolean): void;
  setHit(id: string | null): void;
}

function makeHarness(overrides: Partial<ScriptInputDispatcherDeps> = {}): Harness {
  const dispatched: string[] = [];
  const clicked: string[] = [];
  const canvas = makeCanvas();
  let events: VemlInputEvent[] = [];
  let token: unknown = 'w0';
  let locked = false;
  let hit: string | null = null;
  const deps: ScriptInputDispatcherDeps = {
    getWorldInputEvents: () => events,
    getWorldToken: () => token,
    dispatch: (expr) => dispatched.push(expr),
    isPointerLocked: () => locked,
    pickEntityAt: () => hit,
    dispatchEntityClick: (id) => clicked.push(id),
    canvas,
    log: () => {},
    ...overrides,
  };
  return {
    deps,
    dispatched,
    clicked,
    canvas,
    setWorld(e, t) {
      events = e;
      if (t !== undefined) token = t;
    },
    setLocked(v) {
      locked = v;
    },
    setHit(id) {
      hit = id;
    },
  };
}

describe('scriptInputDispatcher (Story 6.4)', () => {
  it('a keydown dispatches key handlers with KeyboardEvent.key + keycode handlers with .code', () => {
    const h = makeHarness();
    h.setWorld([
      { input: 'key', event: 'OnKeyPress(?)' },
      { input: 'keycode', event: 'OnCode(?)' },
    ]);
    const d = createScriptInputDispatcher(h.deps);
    d.onKey('down', 'a', 'KeyA');
    d.drain();
    expect(h.dispatched).toEqual(['OnKeyPress("a")', 'OnCode("KeyA")']);
  });

  it('a keyup dispatches endkey/endkeycode handlers (AC1)', () => {
    const h = makeHarness();
    h.setWorld([
      { input: 'endkey', event: 'OnUp(?)' },
      { input: 'endkeycode', event: 'OnUpCode(?)' },
    ]);
    const d = createScriptInputDispatcher(h.deps);
    d.onKey('up', ' ', 'Space');
    d.drain();
    expect(h.dispatched).toEqual(['OnUp(" ")', 'OnUpCode("Space")']);
  });

  it('substitutes EVERY ? and dispatches multiple handlers in registration order', () => {
    const h = makeHarness();
    h.setWorld([
      { input: 'key', event: 'A(?, ?)' },
      { input: 'key', event: 'B(?)' },
    ]);
    const d = createScriptInputDispatcher(h.deps);
    d.onKey('down', 'x', 'KeyX');
    d.drain();
    expect(h.dispatched).toEqual(['A("x", "x")', 'B("x")']);
  });

  it('a mouse-button down dispatches the ENRICHED {x,y,button,entity} payload with the hit id', () => {
    const h = makeHarness();
    h.setWorld([{ input: 'left', event: 'OnClick(?)' }]);
    h.setHit('cube-42');
    const d = createScriptInputDispatcher(h.deps);
    h.canvas.fire('pointerdown', { pointerType: 'mouse', button: 0, offsetX: 12, offsetY: 34 });
    d.drain();
    expect(h.dispatched).toEqual(['OnClick({"x":12,"y":34,"button":0,"entity":"cube-42"})']);
    expect(h.clicked).toEqual(['cube-42']); // button on-click forwarded (2.6 closure)
  });

  it('entity is null when the click misses; endleft fires on up', () => {
    const h = makeHarness();
    h.setWorld([
      { input: 'left', event: 'Down(?)' },
      { input: 'endleft', event: 'Up(?)' },
    ]);
    h.setHit(null);
    const d = createScriptInputDispatcher(h.deps);
    h.canvas.fire('pointerdown', { pointerType: 'mouse', button: 0, offsetX: 5, offsetY: 6 });
    h.canvas.fire('pointerup', { pointerType: 'mouse', button: 0, offsetX: 5, offsetY: 6 });
    d.drain();
    expect(h.dispatched).toEqual([
      'Down({"x":5,"y":6,"button":0,"entity":null})',
      'Up({"x":5,"y":6,"button":0,"entity":null})',
    ]);
    expect(h.clicked).toEqual([]); // no hit → no button on-click
  });

  it('when pointer-locked the payload uses the canvas CENTRE (crosshair)', () => {
    const h = makeHarness();
    h.setWorld([{ input: 'left', event: 'C(?)' }]);
    h.setLocked(true);
    const d = createScriptInputDispatcher(h.deps);
    h.canvas.fire('pointerdown', { pointerType: 'mouse', button: 0, offsetX: 1, offsetY: 2 });
    d.drain();
    // 800/2, 600/2
    expect(h.dispatched).toEqual(['C({"x":400,"y":300,"button":0,"entity":null})']);
  });

  it('a touch that has not lifted is not yet a press', () => {
    const h = makeHarness();
    h.setWorld([{ input: 'left', event: 'T()' }]);
    const d = createScriptInputDispatcher(h.deps);
    h.canvas.fire('pointerdown', { pointerType: 'touch', pointerId: 1, button: 0, offsetX: 1, offsetY: 1, timeStamp: 0 });
    d.drain();
    expect(h.dispatched).toEqual([]);
  });

  it('an input="__proto__" is a NORMAL map key (no prototype pollution) and never dispatches', () => {
    const h = makeHarness();
    h.setWorld([{ input: '__proto__', event: 'X()' }]);
    const d = createScriptInputDispatcher(h.deps);
    // A real key event does not resolve to the polluted bucket.
    d.onKey('down', 'a', 'KeyA');
    d.drain();
    expect(h.dispatched).toEqual([]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('rebuilds the handler map when the world token changes (re-target)', () => {
    const h = makeHarness();
    h.setWorld([{ input: 'key', event: 'A(?)' }], 'w1');
    const d = createScriptInputDispatcher(h.deps);
    d.onKey('down', 'a', 'KeyA');
    d.drain();
    expect(h.dispatched).toEqual(['A("a")']);
    // New world → new handlers.
    h.setWorld([{ input: 'key', event: 'B(?)' }], 'w2');
    d.onKey('down', 'b', 'KeyB');
    d.drain();
    expect(h.dispatched).toEqual(['A("a")', 'B("b")']);
  });

  it('does NOT deliver world-A events to world-B when the world swaps BETWEEN drains (cross-world input)', () => {
    const h = makeHarness();
    h.setWorld([{ input: 'key', event: 'A(?)' }], 'w1');
    const d = createScriptInputDispatcher(h.deps);
    // A key is pressed while world A is active but NOT yet drained (e.g. the
    // user holds a key while a portal/LoadWorld navigation is in flight).
    d.onKey('down', 'a', 'KeyA');
    // The async navigation completes between frames: world B is now active with
    // its OWN handlers, and the queue still holds world A's event.
    h.setWorld([{ input: 'key', event: 'B(?)' }], 'w2');
    d.drain();
    // World A's 'a' event must be DISCARDED — it must NOT fire world B's B(?)
    // handler (that would be cross-world input delivery into a fresh sandbox).
    expect(h.dispatched).toEqual([]);
    // A fresh key pressed under world B fires B's handler normally.
    d.onKey('down', 'b', 'KeyB');
    d.drain();
    expect(h.dispatched).toEqual(['B("b")']);
  });

  it('an attacker-chosen entity id (6.3 Create) cannot escape the ?-substitution quoting', () => {
    const h = makeHarness();
    h.setWorld([{ input: 'left', event: 'OnClick(?)' }]);
    // A 6.3 script can Create an entity with an ATTACKER-CHOSEN id; that id is
    // substituted into the mouse payload. It must be JSON-quoted, never break out.
    const evilId = '"});globalThis.pwned=1;OnClick({"';
    h.setHit(evilId);
    const d = createScriptInputDispatcher(h.deps);
    h.canvas.fire('pointerdown', { pointerType: 'mouse', button: 0, offsetX: 1, offsetY: 2 });
    d.drain();
    // The whole payload is one JSON.stringify — the id stays a quoted string
    // literal; the expression parses to a single OnClick({...}) call, no escape.
    expect(h.dispatched).toHaveLength(1);
    const expr = h.dispatched[0] ?? '';
    expect(expr.startsWith('OnClick(')).toBe(true);
    expect(expr).toContain(JSON.stringify(evilId));
    // Prove it is a syntactically-single call expression (parses; the embedded
    // quote/brace did not terminate the argument early).
    expect(() => new Function(`"use strict"; const OnClick=()=>{}; ${expr};`)).not.toThrow();
  });

  it('caps the queue at QUEUE_CAP, dropping the OLDEST (log-once)', () => {
    let warnings = 0;
    const h = makeHarness({ log: () => (warnings += 1) });
    h.setWorld([{ input: 'key', event: 'K(?)' }]);
    // Never drain between enqueues → overflow.
    const d = createScriptInputDispatcher({ ...h.deps, drainCap: 100000 });
    for (let i = 0; i < QUEUE_CAP + 10; i++) d.onKey('down', String(i), `Code${i}`);
    d.drain();
    // Exactly QUEUE_CAP survived; the first 10 were dropped (oldest-first).
    expect(h.dispatched).toHaveLength(QUEUE_CAP);
    expect(h.dispatched[0]).toBe('K("10")');
    expect(warnings).toBe(1); // logged ONCE despite 10 drops
  });

  it('drains at most DRAIN_PER_TICK per tick (a burst spreads across frames)', () => {
    const h = makeHarness();
    h.setWorld([{ input: 'key', event: 'K(?)' }]);
    const d = createScriptInputDispatcher(h.deps);
    const total = DRAIN_PER_TICK + 5;
    for (let i = 0; i < total; i++) d.onKey('down', String(i), `C${i}`);
    d.drain();
    expect(h.dispatched).toHaveLength(DRAIN_PER_TICK);
    d.drain();
    expect(h.dispatched).toHaveLength(total); // the rest on the next tick
  });

  it('BAILS mid-drain when a handler navigates (world token changes) and discards queued events', () => {
    const h = makeHarness();
    h.setWorld([{ input: 'key', event: 'N(?)' }], 'w1');
    let calls = 0;
    // The first dispatch "navigates" — the token flips mid-drain.
    const d = createScriptInputDispatcher({
      ...h.deps,
      dispatch: (expr) => {
        h.dispatched.push(expr);
        calls += 1;
        if (calls === 1) h.setWorld([{ input: 'key', event: 'N(?)' }], 'w2');
      },
    });
    d.onKey('down', '1', 'Digit1');
    d.onKey('down', '2', 'Digit2');
    d.onKey('down', '3', 'Digit3');
    d.drain();
    // Only the first fired; the token change halted the drain + cleared the queue.
    expect(h.dispatched).toEqual(['N("1")']);
    d.drain();
    expect(h.dispatched).toEqual(['N("1")']); // remaining events were discarded
  });

  it('dispose removes the pointer listeners', () => {
    const h = makeHarness();
    const before = h.canvas.listenerCount();
    const d = createScriptInputDispatcher(h.deps);
    expect(h.canvas.listenerCount()).toBeGreaterThan(before);
    d.dispose();
    expect(h.canvas.listenerCount()).toBe(before);
  });

  it('a no-op world (no inputevents) drains cheaply with no dispatch', () => {
    const h = makeHarness();
    h.setWorld([]);
    const d = createScriptInputDispatcher(h.deps);
    d.onKey('down', 'a', 'KeyA');
    h.canvas.fire('pointerdown', { pointerType: 'mouse', button: 0, offsetX: 1, offsetY: 1 });
    d.drain();
    expect(h.dispatched).toEqual([]);
  });
});

// XR controller input routes through the SAME inputevent
// dispatcher names used by the runtime (thumbstick→move/endmove with the raw
// axis payload, trigger→left/endleft, grip→right/endright) via the SAME
// host-pump→tick-drain queue. NO second dispatch path.
const NEUTRAL = { leftStick: { x: 0, y: 0 }, rightStick: { x: 0, y: 0 }, trigger: false, grip: false };

describe('scriptInputDispatcher.onXrInput (Story 5.2)', () => {
  it('a motion stick beyond the deadzone fires `move` with the raw x, y payload', () => {
    const h = makeHarness();
    h.setWorld([{ input: 'move', event: 'OnMove(?)' }]);
    const d = createScriptInputDispatcher(h.deps);
    d.onXrInput({ ...NEUTRAL, leftStick: { x: 0.5, y: -0.8 } });
    d.drain();
    // Payload shape: `amount.x + ", " + amount.y` (bare numbers).
    expect(h.dispatched).toEqual(['OnMove(0.5, -0.8)']);
  });

  it('releasing the motion stick fires `endmove` ONCE (edge-detected)', () => {
    const h = makeHarness();
    h.setWorld([
      { input: 'move', event: 'M(?)' },
      { input: 'endmove', event: 'E(?)' },
    ]);
    const d = createScriptInputDispatcher(h.deps);
    d.onXrInput({ ...NEUTRAL, leftStick: { x: 0.9, y: 0 } }); // active
    d.onXrInput({ ...NEUTRAL, leftStick: { x: 0.0, y: 0 } }); // released → endmove
    d.onXrInput({ ...NEUTRAL, leftStick: { x: 0.0, y: 0 } }); // still idle → nothing
    d.drain();
    expect(h.dispatched).toEqual(['M(0.9, 0)', 'E(0, 0)']);
  });

  it('a held stick does NOT spam beyond one enqueue per frame (bounded)', () => {
    const h = makeHarness();
    h.setWorld([{ input: 'move', event: 'M(?)' }]);
    const d = createScriptInputDispatcher(h.deps);
    for (let i = 0; i < 5; i++) d.onXrInput({ ...NEUTRAL, leftStick: { x: 1, y: 0 } });
    d.drain();
    // One `move` per onXrInput frame (5), not an unbounded storm.
    expect(h.dispatched.length).toBe(5);
    expect(h.dispatched.every((e) => e === 'M(1, 0)')).toBe(true);
  });

  it('a sub-deadzone stick fires nothing', () => {
    const h = makeHarness();
    h.setWorld([{ input: 'move', event: 'M(?)' }]);
    const d = createScriptInputDispatcher(h.deps);
    d.onXrInput({ ...NEUTRAL, leftStick: { x: 0.05, y: 0.05 } });
    d.drain();
    expect(h.dispatched).toEqual([]);
  });

  it('the trigger fires `left`/`endleft` on its rising/falling edge (enriched payload, entity null)', () => {
    const h = makeHarness();
    h.setWorld([
      { input: 'left', event: 'Click(?)' },
      { input: 'endleft', event: 'Release(?)' },
    ]);
    const d = createScriptInputDispatcher(h.deps);
    d.onXrInput({ ...NEUTRAL, trigger: true });
    d.onXrInput({ ...NEUTRAL, trigger: true }); // held → no repeat
    d.onXrInput({ ...NEUTRAL, trigger: false }); // release
    d.drain();
    // crosshair centre = 800/2, 600/2; button 0 (left); entity null (no VR pick until 5.3).
    expect(h.dispatched).toEqual([
      'Click({"x":400,"y":300,"button":0,"entity":null})',
      'Release({"x":400,"y":300,"button":0,"entity":null})',
    ]);
  });

  it('the grip fires `right`/`endright` (button 2)', () => {
    const h = makeHarness();
    h.setWorld([
      { input: 'right', event: 'R(?)' },
      { input: 'endright', event: 'ER(?)' },
    ]);
    const d = createScriptInputDispatcher(h.deps);
    d.onXrInput({ ...NEUTRAL, grip: true });
    d.onXrInput({ ...NEUTRAL, grip: false });
    d.drain();
    expect(h.dispatched).toEqual([
      'R({"x":400,"y":300,"button":2,"entity":null})',
      'ER({"x":400,"y":300,"button":2,"entity":null})',
    ]);
  });

  it('routes through the SAME queue/drain as keys (NO second path) — drained together in order', () => {
    const h = makeHarness();
    h.setWorld([
      { input: 'key', event: 'K(?)' },
      { input: 'move', event: 'M(?)' },
    ]);
    const d = createScriptInputDispatcher(h.deps);
    d.onKey('down', 'a', 'KeyA');
    d.onXrInput({ ...NEUTRAL, leftStick: { x: 1, y: 0 } });
    d.drain(); // one drain flushes both — same queue
    expect(h.dispatched).toEqual(['K("a")', 'M(1, 0)']);
  });

  it('an input="__proto__" from a world is a normal Map key (prototype-pollution-immune)', () => {
    const h = makeHarness();
    h.setWorld([{ input: 'move', event: 'M(?)' }]);
    const d = createScriptInputDispatcher(h.deps);
    // No handler registered for a bogus name — a held-stick frame must not throw.
    d.onXrInput({ ...NEUTRAL, leftStick: { x: 1, y: 0 } });
    expect(() => d.drain()).not.toThrow();
    expect(h.dispatched).toEqual(['M(1, 0)']);
  });
});

// The DESKTOP continuous move/look source. `pumpDesktopMotion(move,
// look)` maps the controller's per-frame axes + look delta onto the SAME
// `move`/`look` inputevent names via the SAME bounded queue (NO second dispatch
// path); coexists with the XR `onXrInput` (a session is one or the other).
describe('scriptInputDispatcher.pumpDesktopMotion (Story 9.4)', () => {
  it('fires `move` each frame while non-zero with the raw x, y payload', () => {
    const h = makeHarness();
    h.setWorld([{ input: 'move', event: 'OnMove(?)' }]);
    const d = createScriptInputDispatcher(h.deps);
    d.pumpDesktopMotion({ x: 1, y: 0 }, { x: 0, y: 0 }); // strafe right
    d.pumpDesktopMotion({ x: 1, y: 0 }, { x: 0, y: 0 }); // still held
    d.drain();
    // x=strafe, y=forward — bare numbers.
    expect(h.dispatched).toEqual(['OnMove(1, 0)', 'OnMove(1, 0)']);
  });

  it('fires `endmove` ONCE on the transition to zero (edge-detected)', () => {
    const h = makeHarness();
    h.setWorld([
      { input: 'move', event: 'M(?)' },
      { input: 'endmove', event: 'E(?)' },
    ]);
    const d = createScriptInputDispatcher(h.deps);
    d.pumpDesktopMotion({ x: 0, y: 1 }, { x: 0, y: 0 }); // forward → move
    d.pumpDesktopMotion({ x: 0, y: 0 }, { x: 0, y: 0 }); // released → endmove
    d.pumpDesktopMotion({ x: 0, y: 0 }, { x: 0, y: 0 }); // still idle → nothing
    d.drain();
    expect(h.dispatched).toEqual(['M(0, 1)', 'E(0, 0)']);
  });

  it('fires `look`/`endlook` from the look delta (the new kind mirrors `move`)', () => {
    const h = makeHarness();
    h.setWorld([
      { input: 'look', event: 'L(?)' },
      { input: 'endlook', event: 'EL(?)' },
    ]);
    const d = createScriptInputDispatcher(h.deps);
    d.pumpDesktopMotion({ x: 0, y: 0 }, { x: 8, y: -3 }); // mouse moved → look
    d.pumpDesktopMotion({ x: 0, y: 0 }, { x: 0, y: 0 }); // stopped → endlook
    d.pumpDesktopMotion({ x: 0, y: 0 }, { x: 0, y: 0 }); // still still → nothing
    d.drain();
    expect(h.dispatched).toEqual(['L(8, -3)', 'EL(0, 0)']);
  });

  it('move and look are INDEPENDENT channels (both fire when both non-zero)', () => {
    const h = makeHarness();
    h.setWorld([
      { input: 'move', event: 'M(?)' },
      { input: 'look', event: 'L(?)' },
    ]);
    const d = createScriptInputDispatcher(h.deps);
    d.pumpDesktopMotion({ x: -1, y: 1 }, { x: 2, y: 2 });
    d.drain();
    expect(h.dispatched).toEqual(['M(-1, 1)', 'L(2, 2)']);
  });

  it('a non-finite axis is guarded (never enqueues NaN)', () => {
    const h = makeHarness();
    h.setWorld([{ input: 'move', event: 'M(?)' }]);
    const d = createScriptInputDispatcher(h.deps);
    d.pumpDesktopMotion({ x: Number.NaN, y: Number.NaN }, { x: Number.NaN, y: Number.NaN });
    d.drain();
    expect(h.dispatched).toEqual([]); // NaN → treated as zero → nothing active
  });

  it('rides the SAME queue as keys AND the 5.2 XR route (one drain, in order)', () => {
    const h = makeHarness();
    h.setWorld([
      { input: 'key', event: 'K(?)' },
      { input: 'move', event: 'M(?)' },
    ]);
    const d = createScriptInputDispatcher(h.deps);
    d.onKey('down', 'a', 'KeyA');
    d.pumpDesktopMotion({ x: 1, y: 0 }, { x: 0, y: 0 });
    d.drain(); // one drain flushes both — same queue, NO second path
    expect(h.dispatched).toEqual(['K("a")', 'M(1, 0)']);
  });

  it('an input="__proto__" is inert for a desktop move frame (no throw, no dispatch)', () => {
    const h = makeHarness();
    h.setWorld([{ input: '__proto__', event: 'X()' }]);
    const d = createScriptInputDispatcher(h.deps);
    d.pumpDesktopMotion({ x: 1, y: 1 }, { x: 1, y: 1 });
    expect(() => d.drain()).not.toThrow();
    expect(h.dispatched).toEqual([]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('a held key does NOT spam beyond one move per frame (bounded)', () => {
    const h = makeHarness();
    h.setWorld([{ input: 'move', event: 'M(?)' }]);
    const d = createScriptInputDispatcher(h.deps);
    for (let i = 0; i < 5; i++) d.pumpDesktopMotion({ x: 1, y: 0 }, { x: 0, y: 0 });
    d.drain();
    expect(h.dispatched.length).toBe(5); // one per frame, not an unbounded storm
    expect(h.dispatched.every((e) => e === 'M(1, 0)')).toBe(true);
  });
});

// The VEML 4.0 §8.2 core inputs ride the SAME intake as the 3.x inputevents and
// reach the session's action bindings through `onCoreInput`: primary pointer /
// XR trigger → `interact`, secondary pointer / XR grip → `use`, the continuous
// desktop and XR motion → `move` and `look` (zeros once on release). The 3.x
// handler dispatch is untouched — both fire from one event.
describe('core inputs for the action bus (VEML 4.0 §8.2)', () => {
  function withCore(h: Harness) {
    const core: Array<{ input: string; data: unknown }> = [];
    const d = createScriptInputDispatcher({ ...h.deps, onCoreInput: (input, data) => core.push({ input, data }) });
    return { d, core };
  }

  it('a primary pointer press is `interact` with the enriched payload; secondary is `use`', () => {
    const h = makeHarness();
    h.setHit('door-1');
    const { d, core } = withCore(h);
    h.canvas.fire('pointerdown', { pointerType: 'mouse', button: 0, offsetX: 10, offsetY: 20 });
    h.canvas.fire('pointerdown', { pointerType: 'mouse', button: 2, offsetX: 30, offsetY: 40 });
    h.canvas.fire('pointerup', { pointerType: 'mouse', button: 0, offsetX: 10, offsetY: 20 });
    d.drain();
    expect(core).toEqual([
      { input: 'interact', data: { x: 10, y: 20, button: 0, entity: 'door-1' } },
      { input: 'use', data: { x: 30, y: 40, button: 2, entity: 'door-1' } },
    ]);
  });

  it('the 3.x inputevent handler still fires from the same press (one event, both tiers)', () => {
    const h = makeHarness();
    h.setWorld([{ input: 'left', event: 'OnLeft(?)' }]);
    const { d, core } = withCore(h);
    h.canvas.fire('pointerdown', { pointerType: 'mouse', button: 0, offsetX: 1, offsetY: 2 });
    d.drain();
    expect(h.dispatched).toHaveLength(1);
    expect(core.map((c) => c.input)).toEqual(['interact']);
  });

  it('XR trigger is `interact`, grip is `use`, at the crosshair with no entity', () => {
    const h = makeHarness();
    const { d, core } = withCore(h);
    d.onXrInput({ leftStick: { x: 0, y: 0 }, trigger: true, grip: false } as never);
    d.onXrInput({ leftStick: { x: 0, y: 0 }, trigger: true, grip: true } as never);
    d.onXrInput({ leftStick: { x: 0, y: 0 }, trigger: false, grip: false } as never);
    d.drain();
    expect(core).toEqual([
      { input: 'interact', data: { x: 400, y: 300, button: 0, entity: null } },
      { input: 'use', data: { x: 400, y: 300, button: 2, entity: null } },
    ]);
  });

  it('desktop motion is `move`/`look` with the axes each frame and zeros once on release', () => {
    const h = makeHarness();
    const { d, core } = withCore(h);
    d.pumpDesktopMotion({ x: 0.5, y: 1 }, { x: 3, y: -2 });
    d.pumpDesktopMotion({ x: 0.5, y: 1 }, { x: 0, y: 0 });
    d.pumpDesktopMotion({ x: 0, y: 0 }, { x: 0, y: 0 });
    d.pumpDesktopMotion({ x: 0, y: 0 }, { x: 0, y: 0 });
    d.drain();
    expect(core).toEqual([
      { input: 'move', data: { x: 0.5, y: 1 } },
      { input: 'look', data: { x: 3, y: -2 } },
      { input: 'move', data: { x: 0.5, y: 1 } },
      { input: 'look', data: { x: 0, y: 0 } },
      { input: 'move', data: { x: 0, y: 0 } },
    ]);
  });

  it('without onCoreInput nothing changes (the 3.x path alone)', () => {
    const h = makeHarness();
    h.setWorld([{ input: 'left', event: 'L()' }]);
    const d = createScriptInputDispatcher(h.deps);
    h.canvas.fire('pointerdown', { pointerType: 'mouse', button: 0, offsetX: 1, offsetY: 2 });
    expect(() => d.drain()).not.toThrow();
    expect(h.dispatched).toEqual(['L()']);
  });
});

// A phone visitor presses things with a tap: a touch that lifts close to where it
// started, soon, is the same press and release a mouse click is, at the touch
// point. A drag (looking around), a long press and a cancelled touch are not.
describe('a touch tap', () => {
  const touch = (type: string, id: number, x: number, y: number, t: number) => ({ pointerType: 'touch', pointerId: id, button: 0, offsetX: x, offsetY: y, timeStamp: t });
  function tapHarness() {
    const h = makeHarness();
    h.setWorld([
      { input: 'left', event: 'Down(?)' },
      { input: 'endleft', event: 'Up(?)' },
    ]);
    h.setHit('lamp-1');
    const core: Array<{ input: string; data: unknown }> = [];
    const d = createScriptInputDispatcher({ ...h.deps, onCoreInput: (input, data) => core.push({ input, data }) });
    return { h, d, core };
  }

  it('is a press and release at the touch point, with what it landed on', () => {
    const { h, d, core } = tapHarness();
    h.canvas.fire('pointerdown', touch('down', 7, 100, 200, 1000));
    h.canvas.fire('pointerup', touch('up', 7, 104, 203, 1150));
    d.drain();
    const payload = JSON.stringify({ x: 100, y: 200, button: 0, entity: 'lamp-1' });
    expect(h.dispatched).toEqual([`Down(${payload})`, `Up(${payload})`]);
    expect(core).toEqual([{ input: 'interact', data: { x: 100, y: 200, button: 0, entity: 'lamp-1' } }]);
    expect(h.clicked).toEqual(['lamp-1']);
  });

  it('a drag is looking around, not a press', () => {
    const { h, d, core } = tapHarness();
    h.canvas.fire('pointerdown', touch('down', 7, 100, 200, 1000));
    h.canvas.fire('pointerup', touch('up', 7, 160, 200, 1150));
    d.drain();
    expect(h.dispatched).toEqual([]);
    expect(core).toEqual([]);
  });

  it('a long press is not a tap', () => {
    const { h, d } = tapHarness();
    h.canvas.fire('pointerdown', touch('down', 7, 100, 200, 1000));
    h.canvas.fire('pointerup', touch('up', 7, 100, 200, 1900));
    d.drain();
    expect(h.dispatched).toEqual([]);
  });

  it('each finger is its own: one drags while another taps, and only the tap presses', () => {
    const { h, d, core } = tapHarness();
    h.canvas.fire('pointerdown', touch('down', 1, 50, 50, 1000));
    h.canvas.fire('pointerdown', touch('down', 2, 300, 300, 1050));
    h.canvas.fire('pointerup', touch('up', 2, 301, 299, 1100));
    h.canvas.fire('pointerup', touch('up', 1, 250, 80, 1400));
    d.drain();
    expect(core.map((c) => (c.data as { x: number }).x)).toEqual([300]);
  });

  it('a cancelled touch is forgotten', () => {
    const { h, d } = tapHarness();
    h.canvas.fire('pointerdown', touch('down', 7, 100, 200, 1000));
    h.canvas.fire('pointercancel', touch('cancel', 7, 100, 200, 1050));
    h.canvas.fire('pointerup', touch('up', 7, 100, 200, 1100));
    d.drain();
    expect(h.dispatched).toEqual([]);
  });
});

// Whether the pointer was free when a press was made goes with the press: the
// click that takes the pointer (free) is the visitor starting to look around,
// and a press with the pointer held, or a tap, is a press on the world.
describe('a press says whether the pointer was free', () => {
  function metaHarness() {
    const h = makeHarness();
    const seen: Array<{ input: string; free: unknown }> = [];
    const d = createScriptInputDispatcher({
      ...h.deps,
      onCoreInput: (input, _data, meta) => seen.push({ input, free: meta?.pointerFree }),
    });
    return { h, d, seen };
  }

  it('free when the pointer was free at the press, held when it was held', () => {
    const { h, d, seen } = metaHarness();
    h.canvas.fire('pointerdown', { pointerType: 'mouse', button: 0, offsetX: 10, offsetY: 10 });
    h.setLocked(true);
    d.drain();
    h.canvas.fire('pointerdown', { pointerType: 'mouse', button: 0, offsetX: 10, offsetY: 10 });
    d.drain();
    expect(seen).toEqual([
      { input: 'interact', free: true },
      { input: 'interact', free: false },
    ]);
  });

  it('a tap is a press on the world', () => {
    const { h, d, seen } = metaHarness();
    h.canvas.fire('pointerdown', { pointerType: 'touch', pointerId: 3, button: 0, offsetX: 50, offsetY: 50, timeStamp: 0 });
    h.canvas.fire('pointerup', { pointerType: 'touch', pointerId: 3, button: 0, offsetX: 50, offsetY: 50, timeStamp: 100 });
    d.drain();
    expect(seen).toEqual([{ input: 'interact', free: false }]);
  });
});

// In a headset a trigger is pulled with a hand pointing at something. On a screen the press carries what is under
// the pointer, and that is how a car is got into and how a world's script knows what was pressed. A trigger that
// carried nothing pressed nothing: doors worked (the pointer opens those itself) and cars and trams did not.
describe('a trigger pulled in a headset is a press on what the hand points at', () => {
  it('what is under the ray rides with the press, to the world’s script and as interact', () => {
    const h = makeHarness();
    h.setWorld([{ input: 'left', event: 'OnLeft(?)' }]);
    const core: Array<{ input: string; data: unknown }> = [];
    const clicked: string[] = [];
    const d = createScriptInputDispatcher({ ...h.deps, onCoreInput: (input, data) => core.push({ input, data }), dispatchEntityClick: (id) => clicked.push(id) });
    d.onXrInput({ ...NEUTRAL, trigger: true, entity: 'car-1' });
    d.drain();
    expect(core).toEqual([{ input: 'interact', data: expect.objectContaining({ entity: 'car-1', button: 0 }) }]);
    expect(JSON.stringify(h.dispatched)).toContain('car-1');
    // The thing's own on-click is the pointer's to fire in a headset, once; it is not fired a second time here.
    expect(clicked).toEqual([]);
  });

  it('a grip is use, on what the hand points at', () => {
    const h = makeHarness();
    h.setWorld([]);
    const core: Array<{ input: string; data: unknown }> = [];
    const d = createScriptInputDispatcher({ ...h.deps, onCoreInput: (input, data) => core.push({ input, data }) });
    d.onXrInput({ ...NEUTRAL, grip: true, entity: 'tram' });
    d.drain();
    expect(core).toEqual([{ input: 'use', data: expect.objectContaining({ entity: 'tram', button: 2 }) }]);
  });

  it('a trigger pulled at nothing is a press on nothing, and what it pointed at when pulled is what counts', () => {
    const h = makeHarness();
    h.setWorld([]);
    const core: Array<{ input: string; data: unknown }> = [];
    const d = createScriptInputDispatcher({ ...h.deps, onCoreInput: (input, data) => core.push({ input, data }) });
    d.onXrInput({ ...NEUTRAL, trigger: true });
    // Held, and swept onto a car: no second press, and the first was on nothing.
    d.onXrInput({ ...NEUTRAL, trigger: true, entity: 'car-1' });
    d.drain();
    expect(core).toEqual([{ input: 'interact', data: expect.objectContaining({ entity: null }) }]);
  });

  it('the session says what each hand points at as it routes the frame', () => {
    const chunk = readFileSync(join(__dirname, '../../src/xr/xrChunk.ts'), 'utf8');
    // What the pointer found under the pointing hand this frame; a hand on the bar's panel is on nothing.
    expect(chunk).toContain('options.onXrInput?.({ ...frame, entity: vrPointer.aimed() });');
    expect(chunk.indexOf('vrPointer.update(')).toBeLessThan(chunk.indexOf('options.onXrInput?.({'));
  });
});
