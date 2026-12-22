// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tests for the desktop input source.
// Test doubles are PLAIN OBJECTS implementing the minimal interfaces
// ({...instance} spread drops class prototype methods).
import { describe, expect, it } from 'vitest';
import {
  createDesktopInput,
  type PointerLockCanvas,
  type PointerLockDocument,
} from '../../src/input/desktopInput';

type Listener = (ev: Event) => void;

interface FakeTarget {
  listeners: Map<string, Set<Listener>>;
  addEventListener(type: string, listener: Listener): void;
  removeEventListener(type: string, listener: Listener): void;
  emit(type: string, ev?: unknown): void;
  listenerCount(): number;
}

function makeTarget(): FakeTarget {
  const listeners = new Map<string, Set<Listener>>();
  return {
    listeners,
    addEventListener(type, listener) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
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
}

interface Rig {
  canvas: PointerLockCanvas & FakeTarget & { focusCalls: number; lockRequests: number };
  doc: PointerLockDocument &
    FakeTarget & { setLockElement(el: unknown): void; exitCalls: number };
}

function makeRig(): Rig {
  const canvasTarget = makeTarget();
  const docTarget = makeTarget();
  let lockElement: unknown = null;

  const doc = {
    ...docTarget,
    exitCalls: 0,
    get pointerLockElement() {
      return lockElement;
    },
    setLockElement(el: unknown) {
      lockElement = el;
      docTarget.emit('pointerlockchange', {});
    },
    // The browser's release call. Like the real one it drops the
    // lock and fires pointerlockchange.
    exitPointerLock() {
      doc.exitCalls += 1;
      if (lockElement !== null) doc.setLockElement(null);
    },
  };
  const canvas = {
    ...canvasTarget,
    focusCalls: 0,
    lockRequests: 0,
    focus() {
      canvas.focusCalls += 1;
    },
    requestPointerLock() {
      canvas.lockRequests += 1;
      doc.setLockElement(canvas);
    },
  };
  return { canvas, doc };
}

function lock(rig: Rig): void {
  rig.canvas.emit('click', {});
}

describe('createDesktopInput', () => {
  it('click focuses the canvas and engages pointer lock (AC 1)', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    expect(input.isPointerLocked()).toBe(false);

    rig.canvas.emit('click', {});

    expect(rig.canvas.focusCalls).toBe(1);
    expect(rig.canvas.lockRequests).toBe(1);
    expect(input.isPointerLocked()).toBe(true);
  });

  it('a second click while locked does not re-request the lock', () => {
    const rig = makeRig();
    createDesktopInput(rig.canvas, rig.doc);
    rig.canvas.emit('click', {});
    rig.canvas.emit('click', {});
    expect(rig.canvas.lockRequests).toBe(1);
  });

  it('Story 6.4 — the optional key observer sees EVERY key (not just WASD), observe-only', () => {
    const rig = makeRig();
    const seen: Array<[string, string, string]> = [];
    const input = createDesktopInput(rig.canvas, rig.doc, (kind, key, code) =>
      seen.push([kind, key, code]),
    );
    lock(rig);
    // A non-WASD key: the observer sees it; movement is untouched.
    rig.canvas.emit('keydown', { key: 'q', code: 'KeyQ' });
    rig.canvas.emit('keyup', { key: 'q', code: 'KeyQ' });
    // A WASD key: observer sees it AND movement still works (coexistence).
    rig.canvas.emit('keydown', { key: 'w', code: 'KeyW' });
    expect(seen).toEqual([
      ['down', 'q', 'KeyQ'],
      ['up', 'q', 'KeyQ'],
      ['down', 'w', 'KeyW'],
    ]);
    expect(input.moveAxes()).toEqual({ forward: 1, strafe: 0 });
  });

  it('Story 6.4 — OS key auto-repeat does NOT re-fire the observer (Unity once-per-press)', () => {
    const rig = makeRig();
    const seen: Array<[string, string, string]> = [];
    createDesktopInput(rig.canvas, rig.doc, (kind, key, code) => seen.push([kind, key, code]));
    lock(rig);
    // A held key: the browser emits keydown{repeat:true} repeatedly. A key
    // press fires once — the observer must ignore the repeats.
    rig.canvas.emit('keydown', { key: 'a', code: 'KeyA' });
    rig.canvas.emit('keydown', { key: 'a', code: 'KeyA', repeat: true });
    rig.canvas.emit('keydown', { key: 'a', code: 'KeyA', repeat: true });
    rig.canvas.emit('keyup', { key: 'a', code: 'KeyA' });
    expect(seen).toEqual([
      ['down', 'a', 'KeyA'],
      ['up', 'a', 'KeyA'],
    ]);
  });

  it('WASD held keys map to move axes (canvas listeners, code-based)', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    lock(rig);

    rig.canvas.emit('keydown', { code: 'KeyW' });
    expect(input.moveAxes()).toEqual({ forward: 1, strafe: 0 });

    rig.canvas.emit('keydown', { code: 'KeyD' });
    expect(input.moveAxes()).toEqual({ forward: 1, strafe: 1 });

    rig.canvas.emit('keyup', { code: 'KeyW' });
    rig.canvas.emit('keydown', { code: 'KeyS' });
    rig.canvas.emit('keydown', { code: 'KeyA' });
    expect(input.moveAxes()).toEqual({ forward: -1, strafe: 0 });

    // Opposing keys cancel.
    rig.canvas.emit('keydown', { code: 'KeyW' });
    expect(input.moveAxes().forward).toBe(0);

    // Untracked keys are ignored.
    rig.canvas.emit('keydown', { code: 'KeyQ' });
    expect(input.moveAxes()).toEqual({ forward: 0, strafe: 0 });
  });

  it('movement intent is zero while the pointer is not locked', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    rig.canvas.emit('keydown', { code: 'KeyW' });
    expect(input.moveAxes()).toEqual({ forward: 0, strafe: 0 });
  });

  it('mouse deltas accumulate only while locked, and consume resets', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);

    rig.doc.emit('mousemove', { movementX: 100, movementY: 50 });
    expect(input.consumeLookDelta()).toEqual({ yawPx: 0, pitchPx: 0 });

    lock(rig);
    rig.doc.emit('mousemove', { movementX: 999, movementY: 999 }); // dropped (first after lock)
    rig.doc.emit('mousemove', { movementX: 10, movementY: -5 });
    rig.doc.emit('mousemove', { movementX: 4, movementY: 2 });
    expect(input.consumeLookDelta()).toEqual({ yawPx: 14, pitchPx: -3 });
    expect(input.consumeLookDelta()).toEqual({ yawPx: 0, pitchPx: 0 });
  });

  it('losing the lock (Esc) clears held keys and pending deltas', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    lock(rig);
    rig.canvas.emit('keydown', { code: 'KeyW' });
    rig.doc.emit('mousemove', { movementX: 1, movementY: 1 }); // dropped
    rig.doc.emit('mousemove', { movementX: 7, movementY: 7 });

    rig.doc.setLockElement(null); // browser-owned Esc exit

    expect(input.isPointerLocked()).toBe(false);
    expect(input.moveAxes()).toEqual({ forward: 0, strafe: 0 });
    expect(input.consumeLookDelta()).toEqual({ yawPx: 0, pitchPx: 0 });
  });

  it('re-locking drops the first mousemove again', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    lock(rig);
    rig.doc.emit('mousemove', {}); // consume the initial drop
    rig.doc.setLockElement(null);
    rig.canvas.emit('click', {}); // re-lock

    rig.doc.emit('mousemove', { movementX: 500, movementY: 500 }); // dropped again
    rig.doc.emit('mousemove', { movementX: 3, movementY: 3 });
    expect(input.consumeLookDelta()).toEqual({ yawPx: 3, pitchPx: 3 });
  });

  it('dispose removes every listener and silences the input (HMR discipline)', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    lock(rig);
    rig.canvas.emit('keydown', { code: 'KeyW' });
    expect(rig.canvas.listenerCount() + rig.doc.listenerCount()).toBeGreaterThan(0);

    input.dispose();

    expect(rig.canvas.listenerCount() + rig.doc.listenerCount()).toBe(0);
    expect(input.moveAxes()).toEqual({ forward: 0, strafe: 0 });
    expect(input.isPointerLocked()).toBe(false);
    // Events after dispose do nothing.
    rig.canvas.emit('keydown', { code: 'KeyW' });
    rig.doc.emit('mousemove', { movementX: 9, movementY: 9 });
    expect(input.moveAxes()).toEqual({ forward: 0, strafe: 0 });
    expect(input.consumeLookDelta()).toEqual({ yawPx: 0, pitchPx: 0 });
  });

  it('canvas blur clears held keys (keyup can no longer arrive) — 1.2 review', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    lock(rig);
    rig.canvas.emit('keydown', { code: 'KeyW' });
    expect(input.moveAxes()).toEqual({ forward: 1, strafe: 0 });

    // Focus shifts within the page while the lock is (still) held: the
    // canvas will never receive the matching keyup — held keys must drop.
    rig.canvas.emit('blur', {});
    expect(input.moveAxes()).toEqual({ forward: 0, strafe: 0 });
  });

  it('keys already held when the lock engages count immediately (pinned) — 1.2 review', () => {
    // Deliberate behavior: pressing W and THEN clicking to lock starts
    // walking at lock acquisition — the key is genuinely held. Pinned so a
    // future refactor makes an explicit product decision to change it.
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    rig.canvas.emit('keydown', { code: 'KeyW' });
    expect(input.moveAxes()).toEqual({ forward: 0, strafe: 0 }); // unlocked: gated

    lock(rig);
    expect(input.moveAxes()).toEqual({ forward: 1, strafe: 0 }); // locked: walking
  });

  it('starts locked when created under an already-held lock (HMR re-create) — 1.2 review', () => {
    // dispose() does not exit the browser pointer lock, and pointerlockchange
    // never re-fires for a lock that did not change — a new instance must
    // read the initial lock state from the document, or it is dead to clicks.
    const rig = makeRig();
    rig.canvas.requestPointerLock(); // lock held BEFORE the input exists
    const input = createDesktopInput(rig.canvas, rig.doc);

    expect(input.isPointerLocked()).toBe(true);
    rig.canvas.emit('keydown', { code: 'KeyW' });
    expect(input.moveAxes()).toEqual({ forward: 1, strafe: 0 });

    // The bogus-first-delta guard applies to the inherited lock too.
    rig.doc.emit('mousemove', { movementX: 500, movementY: 500 }); // dropped
    rig.doc.emit('mousemove', { movementX: 2, movementY: 1 });
    expect(input.consumeLookDelta()).toEqual({ yawPx: 2, pitchPx: 1 });
  });
});

// --- the lock we took is the lock we give back ------------------------------
//
// WebVerse takes pointer lock on click, so it must release it. Closing the tab
// while locked can leave Chrome with no cursor in the user's OTHER tabs —
// damage outside our page, fixed only by Esc or a browser restart. So
// `dispose()` releases the browser's real lock, not just a local flag.
describe('the pointer lock is released when the input goes away (#164)', () => {
  it('dispose() exits the pointer lock when the lock is OURS', () => {
    const { canvas, doc } = makeRig();
    const input = createDesktopInput(canvas, doc);
    canvas.emit('click');
    expect(input.isPointerLocked()).toBe(true);
    input.dispose();
    expect(doc.exitCalls).toBe(1);
    expect(doc.pointerLockElement).toBeNull(); // the BROWSER's state, not our flag
  });

  it("dispose() leaves another element's lock alone", () => {
    // Releasing a lock we do not hold would be the same class of bug in the
    // other direction: a sibling app's lock dropped by our teardown.
    const { canvas, doc } = makeRig();
    const input = createDesktopInput(canvas, doc);
    const other = {};
    doc.setLockElement(other);
    input.dispose();
    expect(doc.exitCalls).toBe(0);
    expect(doc.pointerLockElement).toBe(other);
  });

  it('dispose() with no lock held calls nothing', () => {
    const { canvas, doc } = makeRig();
    createDesktopInput(canvas, doc).dispose();
    expect(doc.exitCalls).toBe(0);
  });

  it('pagehide releases the lock and stops movement (the tab-close path)', () => {
    // `pagehide` and not `beforeunload` (unreliable) or `unload` (deprecated).
    // NOT `visibilitychange`: that also fires on a tab switch, where dropping
    // the lock on someone alt-tabbing mid-walk is the wrong behaviour.
    const { canvas, doc } = makeRig();
    const page = makeTarget();
    const input = createDesktopInput(canvas, doc, undefined, undefined, page);
    canvas.emit('click');
    canvas.emit('keydown', { code: 'KeyW', key: 'w' });
    expect(input.moveAxes().forward).toBe(1);
    page.emit('pagehide');
    expect(doc.exitCalls).toBe(1);
    expect(doc.pointerLockElement).toBeNull();
    expect(input.isPointerLocked()).toBe(false);
    expect(input.moveAxes().forward).toBe(0);
  });

  it('dispose() removes the pagehide listener too (HMR discipline)', () => {
    const { canvas, doc } = makeRig();
    const page = makeTarget();
    const input = createDesktopInput(canvas, doc, undefined, undefined, page);
    expect(page.listenerCount()).toBe(1);
    input.dispose();
    expect(page.listenerCount()).toBe(0);
  });

  it('a document without exitPointerLock (older engines, test doubles) does not throw', () => {
    const { canvas, doc } = makeRig();
    const bare = { ...doc } as PointerLockDocument & { exitPointerLock?: unknown };
    delete bare.exitPointerLock;
    const input = createDesktopInput(canvas, bare);
    canvas.emit('click');
    expect(() => input.dispose()).not.toThrow();
  });
});

// The general held-key set backing `Input.GetKeyValue(key)`. Raw
// key state (NOT lock-gated), by `KeyboardEvent.key`, cleared on blur; a `Set`
// so a `__proto__` key is a normal member (no prototype pollution).
describe('createDesktopInput.isKeyDown (Story 9.4)', () => {
  it('reports a held key by KeyboardEvent.key and clears on keyup', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    expect(input.isKeyDown('w')).toBe(false);
    rig.canvas.emit('keydown', { key: 'w', code: 'KeyW' });
    expect(input.isKeyDown('w')).toBe(true);
    rig.canvas.emit('keyup', { key: 'w', code: 'KeyW' });
    expect(input.isKeyDown('w')).toBe(false);
  });

  it('is RAW — not gated on pointer lock (a script polls raw key state)', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    // No lock acquired.
    expect(input.isPointerLocked()).toBe(false);
    rig.canvas.emit('keydown', { key: 'q', code: 'KeyQ' });
    expect(input.isKeyDown('q')).toBe(true); // held regardless of lock
  });

  it('tracks NON-WASD keys too (not just the movement set)', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    rig.canvas.emit('keydown', { key: ' ', code: 'Space' });
    expect(input.isKeyDown(' ')).toBe(true);
    expect(input.isKeyDown('w')).toBe(false);
  });

  it('blur clears held keys (a keyup that never arrives)', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    rig.canvas.emit('keydown', { key: 'a', code: 'KeyA' });
    expect(input.isKeyDown('a')).toBe(true);
    rig.canvas.emit('blur', {});
    expect(input.isKeyDown('a')).toBe(false);
  });

  it('a __proto__ key is a normal Set member (prototype-pollution-immune)', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    expect(input.isKeyDown('__proto__')).toBe(false);
    rig.canvas.emit('keydown', { key: '__proto__', code: 'Unidentified' });
    expect(input.isKeyDown('__proto__')).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    // A different key is unaffected (no cross-contamination via the prototype).
    expect(input.isKeyDown('x')).toBe(false);
  });
});

// Jump: Space queues an edge-triggered jump request the controller consumes
// once per tick. Lock-gated like movement intent; repeat-filtered; cleared on
// unlock/blur/dispose so a stale press never fires later.
describe('createDesktopInput.consumeJump (jump)', () => {
  it('Space while locked queues exactly one jump; consume clears it', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    lock(rig);
    rig.canvas.emit('keydown', { key: ' ', code: 'Space' });
    expect(input.consumeJump()).toBe(true);
    expect(input.consumeJump()).toBe(false); // consumed
  });

  it('OS auto-repeat of held Space does NOT re-queue (once per physical press)', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    lock(rig);
    rig.canvas.emit('keydown', { key: ' ', code: 'Space' });
    expect(input.consumeJump()).toBe(true);
    rig.canvas.emit('keydown', { key: ' ', code: 'Space', repeat: true });
    rig.canvas.emit('keydown', { key: ' ', code: 'Space', repeat: true });
    expect(input.consumeJump()).toBe(false);
    // A genuine re-press queues again.
    rig.canvas.emit('keyup', { key: ' ', code: 'Space' });
    rig.canvas.emit('keydown', { key: ' ', code: 'Space' });
    expect(input.consumeJump()).toBe(true);
  });

  it('is lock-gated: Space while unlocked never queues (movement intent rule)', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    rig.canvas.emit('keydown', { key: ' ', code: 'Space' });
    expect(input.consumeJump()).toBe(false);
  });

  it('prevents the browser default on Space while locked (no page scroll)', () => {
    const rig = makeRig();
    createDesktopInput(rig.canvas, rig.doc);
    lock(rig);
    let prevented = 0;
    rig.canvas.emit('keydown', {
      key: ' ',
      code: 'Space',
      preventDefault: () => {
        prevented += 1;
      },
    });
    expect(prevented).toBe(1);
  });

  it('losing the lock (Esc) and blur both drop a queued jump', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    lock(rig);
    rig.canvas.emit('keydown', { key: ' ', code: 'Space' });
    rig.doc.setLockElement(null); // Esc
    expect(input.consumeJump()).toBe(false);

    rig.canvas.emit('click', {}); // re-lock
    rig.canvas.emit('keydown', { key: ' ', code: 'Space' });
    rig.canvas.emit('blur', {});
    expect(input.consumeJump()).toBe(false);
  });

  it('dispose drops a queued jump', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    lock(rig);
    rig.canvas.emit('keydown', { key: ' ', code: 'Space' });
    input.dispose();
    expect(input.consumeJump()).toBe(false);
  });
});

// Hold-to-keep-jumping: jumpHeld() is the LEVEL read (true while Space is
// physically down and the pointer is locked) the controller's autoJumpOnHold
// option polls each tick. Non-destructive — consuming the edge queue does not
// clear it; only keyup / unlock / blur / dispose do.
describe('createDesktopInput.jumpHeld (hold to keep jumping)', () => {
  it('tracks Space down/up while locked, unaffected by consuming the edge queue', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    lock(rig);
    expect(input.jumpHeld()).toBe(false);
    rig.canvas.emit('keydown', { key: ' ', code: 'Space' });
    expect(input.jumpHeld()).toBe(true);
    expect(input.consumeJump()).toBe(true); // edge consumed…
    expect(input.jumpHeld()).toBe(true); // …level still held
    rig.canvas.emit('keyup', { key: ' ', code: 'Space' });
    expect(input.jumpHeld()).toBe(false);
  });

  it('is lock-gated at read time, and losing the lock / blur drops the hold', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    rig.canvas.emit('keydown', { key: ' ', code: 'Space' });
    expect(input.jumpHeld()).toBe(false); // unlocked: gated

    lock(rig);
    rig.canvas.emit('keydown', { key: ' ', code: 'Space' });
    expect(input.jumpHeld()).toBe(true);
    rig.doc.setLockElement(null); // Esc — held set cleared
    rig.canvas.emit('click', {}); // re-lock WITHOUT re-pressing Space
    expect(input.jumpHeld()).toBe(false);

    rig.canvas.emit('keydown', { key: ' ', code: 'Space' });
    expect(input.jumpHeld()).toBe(true);
    rig.canvas.emit('blur', {}); // keyup will never arrive
    expect(input.jumpHeld()).toBe(false);
  });
});


describe('createDesktopInput.runHeld (Shift to run)', () => {
  it('reads Shift held while the pointer is locked, and is gated without the lock', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    rig.canvas.emit('keydown', { key: 'Shift', code: 'ShiftLeft' });
    expect(input.runHeld()).toBe(false); // unlocked: gated
    rig.canvas.emit('keyup', { key: 'Shift', code: 'ShiftLeft' });
    lock(rig);
    rig.canvas.emit('keydown', { key: 'Shift', code: 'ShiftRight' });
    expect(input.runHeld()).toBe(true);
    rig.canvas.emit('keyup', { key: 'Shift', code: 'ShiftRight' });
    expect(input.runHeld()).toBe(false);
  });
});

describe('a key a world’s script reads is the world’s, not the browser’s', () => {
  /** Presses a key on the canvas and says whether the browser's own answer to it was cancelled. */
  const press = (rig: Rig, key: string, code: string, more: Record<string, unknown> = {}): boolean => {
    let cancelled = false;
    rig.canvas.emit('keydown', { key, code, preventDefault: () => void (cancelled = true), ...more });
    rig.canvas.emit('keyup', { key, code });
    return cancelled;
  };

  it('cancels the browser’s default for a key the script has asked about, from the first press after it asked', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    // Before the script has asked about any key, nothing is cancelled: F1 is still the browser's.
    expect(press(rig, 'F1', 'F1')).toBe(false);
    expect(input.isKeyDown('F1')).toBe(false);
    expect(press(rig, 'F1', 'F1')).toBe(true);
    expect(press(rig, 'F3', 'F3')).toBe(false);
    input.isKeyDown('F3');
    expect(press(rig, 'F3', 'F3')).toBe(true);
    // Held down, it stays the world's: each repeat is cancelled too.
    expect(press(rig, 'F1', 'F1', { repeat: true })).toBe(true);
  });

  it('never cancels a chord, whatever the script asked about', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    for (const key of ['f', 'r', 'w', 'F1', 'Tab']) input.isKeyDown(key);
    expect(press(rig, 'f', 'KeyF', { ctrlKey: true })).toBe(false);
    expect(press(rig, 'r', 'KeyR', { metaKey: true })).toBe(false);
    expect(press(rig, 'w', 'KeyW', { ctrlKey: true })).toBe(false);
    expect(press(rig, 'F1', 'F1', { altKey: true })).toBe(false);
    expect(press(rig, 'f', 'KeyF')).toBe(true);
    // Shift is no chord: it is how a capital is typed.
    input.isKeyDown('F');
    expect(press(rig, 'F', 'KeyF', { shiftKey: true })).toBe(true);
  });

  it('never cancels the keys a visitor reloads, leaves or looks into the page with', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    for (const key of ['F5', 'F11', 'F12', 'Escape', 'Tab']) {
      input.isKeyDown(key);
      expect(press(rig, key, key), key).toBe(false);
    }
  });

  it('cancels nothing for a world that reads no keys, and forgets a world’s keys when it closes', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    for (const [key, code] of [['F1', 'F1'], ['a', 'KeyA'], ['Enter', 'Enter'], ['ArrowUp', 'ArrowUp']]) expect(press(rig, key!, code!), key).toBe(false);
    input.isKeyDown('F1');
    expect(press(rig, 'F1', 'F1')).toBe(true);
    input.forgetKeys();
    expect(press(rig, 'F1', 'F1')).toBe(false);
  });

  it('remembers a bounded number of keys', () => {
    const rig = makeRig();
    const input = createDesktopInput(rig.canvas, rig.doc);
    for (let i = 0; i < 500; i++) input.isKeyDown(`k${i}`);
    expect(press(rig, 'k0', 'K0')).toBe(true);
    expect(press(rig, 'k499', 'K499')).toBe(false);
  });

  it('leaves walking’s jump key as it was: cancelled while it means jump, with no script asking', () => {
    const rig = makeRig();
    createDesktopInput(rig.canvas, rig.doc);
    expect(press(rig, ' ', 'Space')).toBe(false);
    lock(rig);
    expect(press(rig, ' ', 'Space')).toBe(true);
  });

  it('still tells the script every key, cancelled or not', () => {
    const rig = makeRig();
    const seen: string[] = [];
    const input = createDesktopInput(rig.canvas, rig.doc, (kind, key) => void (kind === 'down' && seen.push(key)));
    input.isKeyDown('F1');
    press(rig, 'F1', 'F1');
    press(rig, 'F5', 'F5');
    press(rig, 'f', 'KeyF', { ctrlKey: true });
    expect(seen).toEqual(['F1', 'F5', 'f']);
  });
});
