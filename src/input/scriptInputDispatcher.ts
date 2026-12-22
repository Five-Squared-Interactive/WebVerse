// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Script input dispatcher.
 *
 *
 * The HOST-PUMPED bridge from browser input to a world's `<inputevent>` script
 * handlers (conformance §B.16). The QuickJS sandbox has NO event
 * loop — input must NOT enter it outside a tick (the cooperative-deadline
 * model). So this module:
 *   - attaches OBSERVE-ONLY browser listeners (keys via the controller's
 *     existing keydown/keyup tap — `desktopInput`'s `RawKeyObserver`, so no
 *     second keydown; pointer buttons via its own observe-only pointer
 *     listeners) and NORMALIZES + ENQUEUES each event on a BOUNDED queue;
 *   - DRAINS the queue on demand (`drain()`, called each frame BEFORE
 *     `session.tickScripts`), invoking the registered handlers via the injected
 *     `dispatch(expr)` (→ `sandbox.dispatch`, which evaluates the handler
 *     string with every `?` replaced by the event's payload).
 *
 * It is APP-LIFETIME and RE-TARGETS the live active world each drain (like
 * `portalInteraction`) — listeners attach ONCE, never churn per world. The
 * event-name→handler map is rebuilt when the active world changes.
 *
 * COEXISTENCE: observe-only, with two exceptions that a world asks for by
 * binding an optional input (§8.2): a bound `zoom` prevents the wheel's default
 * (the page's scroll and pinch zoom), and a bound `drag` prevents the context
 * menu over the view. Nothing else is prevented, and it never calls
 * `requestPointerLock` or touches the controller's held-keys/lock. WASD +
 * mouse-look are untouched. Pointer-lock STATE is reused (`isPointerLocked()`)
 * for the crosshair-vs-cursor `{x,y}` (the portal-aim model). The entity-hit is
 * delegated to `pickEntityAt` (the shared portal raycast) and crosses to script
 * as an entity-ID STRING (handle-as-id) — never a live node.
 *
 * ISOLATION: the event-name→handler map is a `Map` (prototype-
 * pollution-immune — an `input="__proto__"` is a normal key); the queue is
 * bounded (QUEUE_CAP, drop-oldest + log-once) and drained at most DRAIN_PER_TICK
 * per frame so an input storm cannot grow host memory unbounded or blow the
 * deadline. A handler that throws is dropped-not-fatal (the injected `dispatch`
 * logs it). A `World.LoadWorld` inside a handler swaps the world; the drain
 * BAILS on a mid-drain world change (remaining events belong to a world that no
 * longer exists).
 *
 * Zero Babylon; main-bundle (input is core, like `desktopInput`/
 * `portalInteraction`).
 */
import type { VemlInputEvent } from '../veml/documentModel';
import type { BindableInput, OptionalInput } from '../actions/inputBindings';
import type { XrInputFrame } from '../xr/xrTypes';
import type { RawKeyObserver } from './desktopInput';
import { createTapTracker } from './tapRule';

/** Bounded host queue — an input storm drops the OLDEST beyond this (log-once). */
export const QUEUE_CAP = 512;
/** Max handler invocations per drain — a burst SPREADS across frames (deadline-safe). */
export const DRAIN_PER_TICK = 128;
/** Motion-stick deadzone for the XR `move`/`endmove` route. */
export const XR_MOTION_DEADZONE = 0.15;

/** The minimal canvas surface: listeners + client size (for pointer→coord). */
export interface PointerCanvas {
  addEventListener(type: string, listener: (ev: Event) => void, options?: AddEventListenerOptions): void;
  removeEventListener(type: string, listener: (ev: Event) => void): void;
  readonly clientWidth: number;
  readonly clientHeight: number;
}

/** What goes with a press besides its data, for the client's own use. */
export interface CoreInputMeta {
  /**
   * The pointer was free when the press was made: on a desktop that is the click that takes the pointer to look
   * around, not a press on what happens to be under it.
   */
  pointerFree: boolean;
}

export interface ScriptInputDispatcherDeps {
  /** The ACTIVE world's parsed `<inputevent>` list (`[]` when none / no world). */
  getWorldInputEvents: () => readonly VemlInputEvent[];
  /**
   * An identity token for the active world — the handler map rebuilds when it
   * changes, and the drain BAILS if it changes mid-drain (a handler navigated).
   */
  getWorldToken: () => unknown;
  /**
   * Invoke a substituted handler expression in the active world's sandbox
   * (→ `session.dispatchScriptEvent` → `sandbox.dispatch`; generation-safe,
   * logs a handler throw as dropped-not-fatal). No-op when no scripted world.
   */
  dispatch: (expr: string) => void;
  /** The shared pointer-lock state (crosshair when locked). */
  isPointerLocked: () => boolean;
  /**
   * The entity-hit at a canvas point (the shared portal raycast over the active
   * registry) → the hit entity's registry id, or null. `locked` selects the
   * crosshair-centre ray vs the cursor-unproject ray.
   */
  pickEntityAt: (x: number, y: number, locked: boolean) => string | null;
  /**
   * A pointer-DOWN landed on entity `id` (the hit): if it is a `button` with an
   * `on-click-event`, the host fires that handler. No-op otherwise. Called only for a non-null hit.
   */
  dispatchEntityClick?: (entityId: string) => void;
  /**
   * The VEML 4.0 §8.2 core inputs, from the SAME intake as the 3.x inputevents:
   * primary pointer / XR trigger → `interact`, secondary pointer / XR grip →
   * `use` (both with the enriched `{x, y, button, entity}` payload), the
   * continuous motion → `move` / `look` with `{x, y}` each frame and zeros once
   * on release. The session routes each through the world's input bindings.
   */
  onCoreInput?: (input: BindableInput, data: unknown, meta?: CoreInputMeta) => void;
  /**
   * The visitor pressed on the active world: a pointer's button, a tap, or a headset controller's trigger or grip,
   * told as it is delivered and before any handler of the world's hears it. `free` is true for the click that takes
   * the pointer, which is the shell's and not a press on the world. A file dialog must follow a press that is not
   * free (script-interface §9.1). Keys are not told: they are held and repeated while walking.
   */
  onPress?: (free: boolean) => void;
  /**
   * Whether the active world binds an optional input (§8.2's `zoom` and
   * `drag`). They are queued only for a world that does, so a world that binds
   * neither pays nothing for a moving mouse. Absent: never.
   */
  isInputBound?: (input: OptionalInput) => boolean;
  /**
   * The world has the pointer (client-hints `controls.pointer="world"`): a press
   * is then a press on the world, never the click that takes the pointer.
   */
  worldHasPointer?: () => boolean;
  canvas: PointerCanvas;
  /** Warn-log sink for the drop-once notice (defaults to console.warn). */
  log?: (message: string) => void;
  queueCap?: number;
  drainCap?: number;
}

export interface ScriptInputDispatcher {
  /**
   * Key intake — wired to `desktopInput`'s `RawKeyObserver` (observe-only tap of
   * the controller's existing keydown/keyup). Enqueues; NEVER dispatches inline.
   */
  onKey: RawKeyObserver;
  /**
   * XR controller intake. Maps a per-frame `XrInputFrame` to
   * the runtime's EXISTING inputevent names (thumbstick→`move`/`endmove`,
   * trigger→`left`/`endleft`, grip→`right`/`endright`) and ENQUEUES them on the
   * SAME bounded queue drained the SAME way (NO second dispatch path). Called by
   * the XR chunk each presenting frame (via `XrSessionOptions.onXrInput`). Motion
   * is edge-detected on the deadzone (fire `move` while active, `endmove` once on
   * release); trigger/grip fire on their rising/falling edge — a held stick/
   * button never spams the queue. Enqueues; NEVER dispatches inline.
   */
  onXrInput(frame: XrInputFrame): void;
  /**
   * The DESKTOP continuous-motion intake. Called from the render
   * loop's DESKTOP branch each frame (AFTER `controller.tick`, so the look delta is
   * fresh) with the current move axes (`{x: strafe, y: forward}`, from
   * `input.moveAxes()`) + the look delta the controller applied this tick
   * (`{x: yawPx, y: pitchPx}`, from `controller.lastLookDelta()`). Maps them to the
   * SAME `move`/`look` inputevent names via the SAME bounded queue drained the SAME
   * way (NO second dispatch path). Edge-detected on each channel: fire `move`/`look`
   * while non-zero (continuous — one per frame, drains within DRAIN_PER_TICK),
   * `endmove`/`endlook` ONCE on the transition to zero — a held key / continuous
   * mouse never spams the queue. COEXISTS with the XR `onXrInput` `move` route: a
   * VR-presenting frame runs `onXrInput` (the render loop's VR branch); a desktop
   * frame runs this — a session is one or the other, never both. Observe-only —
   * NEVER touches locomotion (WASD still walks). Enqueues; NEVER
   * dispatches inline.
   */
  pumpDesktopMotion(move: { x: number; y: number }, look: { x: number; y: number }): void;
  /** Drain the queue into the active world's sandbox (call each frame). */
  drain(): void;
  /** Remove listeners; clear the queue. Idempotent. */
  dispose(): void;
}

type QueuedEvent =
  | { readonly t: 'key'; readonly down: boolean; readonly key: string; readonly code: string }
  | { readonly t: 'pointer'; readonly down: boolean; readonly button: number; readonly x: number; readonly y: number; readonly free: boolean }
  // XR thumbstick motion → the `move`/`endmove` inputevent name (payload
  // `x, y`, the raw axis vector). The DESKTOP WASD move axes feed the SAME
  // `move`/`endmove` kind (a session is one or the other — XR gamepad OR
  // desktop keys — never both on one frame).
  | { readonly t: 'move'; readonly end: boolean; readonly x: number; readonly y: number }
  // Continuous LOOK delta → the `look`/`endlook` inputevent name (payload the
  // raw `x, y` pair — the SAME shape as `move`). The DESKTOP mouse-look source;
  // mirrors the `move` kind byte-for-byte.
  | { readonly t: 'look'; readonly end: boolean; readonly x: number; readonly y: number }
  // XR trigger/grip → the pointer names `left`/`right` (enriched
  // `{x,y,button,entity}`, entity = null in VR — no controller-ray pick here).
  | { readonly t: 'xrbutton'; readonly down: boolean; readonly name: 'left' | 'right'; readonly entity: string | null }
  // The wheel → §8.2's `zoom`, in notches, positive for zooming out.
  | { readonly t: 'zoom'; readonly amount: number; readonly x: number; readonly y: number }
  // The pointer moved with a button held and the cursor free → §8.2's `drag`. Mutable so that moves within one frame
  // fold into the drag already queued.
  | { readonly t: 'drag'; x: number; y: number; dx: number; dy: number; readonly button: number };

/**
 * A queued event PLUS the active-world token captured at ENQUEUE time. The
 * token is the delivery guard: an event only fires in the world it was enqueued
 * under. If the world swaps between enqueue and drain (a portal / `LoadWorld`
 * navigation completes between frames), the stale event is DISCARDED at drain
 * rather than delivered to the fresh world's sandbox (cross-world input).
 */
type TokenedEvent = { readonly ev: QueuedEvent; readonly token: unknown };

/** DOM `MouseEvent.button` int → the `<inputevent>` button name. */
function buttonName(button: number): 'left' | 'middle' | 'right' | null {
  return button === 0 ? 'left' : button === 1 ? 'middle' : button === 2 ? 'right' : null;
}

/**
 * Substitute EVERY `?` in a handler string with a code fragment (all of them,
 * not just the first). A handler with no `?` is returned verbatim (a no-arg
 * call).
 */
function substitute(handler: string, fragment: string): string {
  return handler.indexOf('?') === -1 ? handler : handler.split('?').join(fragment);
}

export function createScriptInputDispatcher(
  deps: ScriptInputDispatcherDeps,
): ScriptInputDispatcher {
  const queueCap = deps.queueCap ?? QUEUE_CAP;
  const drainCap = deps.drainCap ?? DRAIN_PER_TICK;
  const log = deps.log ?? ((m: string) => console.warn(m));

  const queue: TokenedEvent[] = [];
  let droppedWarned = false;
  let disposed = false;

  // event-name (lowercased) → handler-string[]. A Map is prototype-pollution-
  // immune, so an `input="__proto__"` is a normal key.
  let handlers = new Map<string, string[]>();
  let mapToken: unknown = Symbol('unset');

  const rebuildIfWorldChanged = (): void => {
    const token = deps.getWorldToken();
    if (token === mapToken) return;
    mapToken = token;
    const next = new Map<string, string[]>();
    for (const ie of deps.getWorldInputEvents()) {
      const name = typeof ie.input === 'string' ? ie.input.toLowerCase() : '';
      const call = typeof ie.event === 'string' ? ie.event : '';
      if (name === '' || call === '') continue;
      const list = next.get(name);
      if (list) list.push(call);
      else next.set(name, [call]);
    }
    handlers = next;
  };

  const enqueue = (ev: QueuedEvent): void => {
    if (disposed) return;
    if (queue.length >= queueCap) {
      queue.shift(); // drop OLDEST — keep recency
      if (!droppedWarned) {
        droppedWarned = true;
        log(`[webverse] input: event queue full (${queueCap}) — dropping oldest events`);
      }
    }
    // Tag with the CURRENT active-world token so the drain can discard an event
    // whose world swapped away before it was drained (cross-world guard).
    queue.push({ ev, token: deps.getWorldToken() });
  };

  const onKey: RawKeyObserver = (kind, key, code) => {
    enqueue({ t: 'key', down: kind === 'down', key, code });
  };

  // XR intake edge-detection state (previous frame). A held stick/
  // button must NOT re-enqueue every frame beyond the queue cap.
  let xrMotionActive = false;
  let xrTrigger = false;
  let xrGrip = false;
  const onXrInput = (frame: XrInputFrame): void => {
    if (disposed) return;
    const mx = Number.isFinite(frame.leftStick?.x) ? frame.leftStick.x : 0;
    const my = Number.isFinite(frame.leftStick?.y) ? frame.leftStick.y : 0;
    // Motion: fire `move` while beyond the deadzone (continuous — one per
    // frame drains within DRAIN_PER_TICK); `endmove` once on release.
    if (Math.hypot(mx, my) >= XR_MOTION_DEADZONE) {
      enqueue({ t: 'move', end: false, x: mx, y: my });
      xrMotionActive = true;
    } else if (xrMotionActive) {
      enqueue({ t: 'move', end: true, x: 0, y: 0 });
      xrMotionActive = false;
    }
    // Trigger/grip: rising edge → `left`/`right`, falling edge → `endleft`/`endright`.
    const trig = frame.trigger === true;
    if (trig !== xrTrigger) {
      enqueue({ t: 'xrbutton', down: trig, name: 'left', entity: frame.entity ?? null });
      xrTrigger = trig;
    }
    const grip = frame.grip === true;
    if (grip !== xrGrip) {
      enqueue({ t: 'xrbutton', down: grip, name: 'right', entity: frame.entity ?? null });
      xrGrip = grip;
    }
  };

  // DESKTOP continuous-motion edge-detection state (previous frame).
  // A held key / continuous mouse-look must NOT re-enqueue an `endmove`/`endlook`
  // every idle frame — only ONCE on the transition to zero.
  let desktopMoveActive = false;
  let desktopLookActive = false;
  const pumpDesktopMotion = (
    move: { x: number; y: number },
    look: { x: number; y: number },
  ): void => {
    if (disposed) return;
    // Finite-guard (a NaN axis from a degenerate source must not enqueue garbage).
    const mx = Number.isFinite(move?.x) ? move.x : 0;
    const my = Number.isFinite(move?.y) ? move.y : 0;
    const lx = Number.isFinite(look?.x) ? look.x : 0;
    const ly = Number.isFinite(look?.y) ? look.y : 0;
    // Move: fire `move` each frame while non-zero (continuous — one per frame,
    // drains within DRAIN_PER_TICK), `endmove` ONCE on release.
    if (mx !== 0 || my !== 0) {
      enqueue({ t: 'move', end: false, x: mx, y: my });
      desktopMoveActive = true;
    } else if (desktopMoveActive) {
      enqueue({ t: 'move', end: true, x: 0, y: 0 });
      desktopMoveActive = false;
    }
    // Look: fire `look` each frame while the mouse moved, `endlook` ONCE on stop.
    if (lx !== 0 || ly !== 0) {
      enqueue({ t: 'look', end: false, x: lx, y: ly });
      desktopLookActive = true;
    } else if (desktopLookActive) {
      enqueue({ t: 'look', end: true, x: 0, y: 0 });
      desktopLookActive = false;
    }
  };

  // A tap (tapRule.ts) is known only when the touch lifts, so it is pressed and released together then, at the point
  // it started.
  const taps = createTapTracker();
  const onTouchDown = (p: PointerEvent): void => taps.down(p);
  const onTouchUp = (p: PointerEvent): void => {
    const at = taps.up(p);
    if (!at) return;
    // A tap is a press on the world: touch has no pointer to take.
    enqueue({ t: 'pointer', down: true, button: 0, x: at.x, y: at.y, free: false });
    enqueue({ t: 'pointer', down: false, button: 0, x: at.x, y: at.y, free: false });
  };

  // A press is "free" when it is the click that takes the pointer: never when the world has the pointer.
  const pressIsFree = (): boolean => !deps.isPointerLocked() && deps.worldHasPointer?.() !== true;
  // Where the mouse was last seen over the view, in the view's CSS pixels: a drag's distance is measured from it, so it
  // is in the same pixels as the drag's position. (`movementX` is in device pixels on some screens.)
  let lastX: number | null = null;
  let lastY: number | null = null;
  const onPointerDown = (ev: Event): void => {
    const p = ev as PointerEvent;
    if (p.pointerType === 'touch') return onTouchDown(p);
    lastX = p.offsetX;
    lastY = p.offsetY;
    if (buttonName(p.button) === null) return;
    enqueue({ t: 'pointer', down: true, button: p.button, x: p.offsetX, y: p.offsetY, free: pressIsFree() });
  };
  const onPointerUp = (ev: Event): void => {
    const p = ev as PointerEvent;
    if (p.pointerType === 'touch') return onTouchUp(p);
    if (buttonName(p.button) === null) return;
    enqueue({ t: 'pointer', down: false, button: p.button, x: p.offsetX, y: p.offsetY, free: pressIsFree() });
  };
  const onPointerCancel = (ev: Event): void => taps.cancel(ev as PointerEvent);

  const bound = (input: OptionalInput): boolean => deps.isInputBound?.(input) === true;

  // One notch of a mouse wheel: about 100 pixels in pixel mode, 3 lines in line mode, a page in page mode.
  const notches = (delta: number, mode: number): number => (mode === 1 ? delta / 3 : mode === 2 ? delta : delta / 100);
  const onWheel = (ev: Event): void => {
    if (!bound('zoom')) return;
    const w = ev as WheelEvent;
    // A bound zoom is the world's wheel: the page neither scrolls nor zooms, and a trackpad's pinch (a wheel event
    // with ctrlKey) does not zoom the page either. A world that binds no zoom leaves the browser its wheel.
    w.preventDefault?.();
    const amount = notches(Number.isFinite(w.deltaY) ? w.deltaY : 0, w.deltaMode);
    if (amount === 0) return;
    enqueue({ t: 'zoom', amount, x: w.offsetX, y: w.offsetY });
  };

  // `buttons` is a bit set (1 primary, 2 secondary, 4 middle); `drag` names the lowest button number held.
  const heldButton = (buttons: number): number | null =>
    buttons & 1 ? 0 : buttons & 4 ? 1 : buttons & 2 ? 2 : null;
  const onPointerMove = (ev: Event): void => {
    const p = ev as PointerEvent;
    if (p.pointerType === 'touch' || deps.isPointerLocked() || !bound('drag')) return;
    const dx = lastX === null ? 0 : p.offsetX - lastX;
    const dy = lastY === null ? 0 : p.offsetY - lastY;
    lastX = p.offsetX;
    lastY = p.offsetY;
    const button = heldButton(p.buttons);
    if (button === null) return;
    const last = queue[queue.length - 1];
    if (last && last.ev.t === 'drag' && last.ev.button === button && last.token === deps.getWorldToken()) {
      last.ev.x = p.offsetX;
      last.ev.y = p.offsetY;
      last.ev.dx += dx;
      last.ev.dy += dy;
      return;
    }
    enqueue({ t: 'drag', x: p.offsetX, y: p.offsetY, dx, dy, button });
  };

  deps.canvas.addEventListener('pointerdown', onPointerDown);
  deps.canvas.addEventListener('pointerup', onPointerUp);
  deps.canvas.addEventListener('pointercancel', onPointerCancel);
  // A bound drag is the world's: a right-drag does not open the browser's menu over the view. Unbound, the menu opens.
  const onContextMenu = (ev: Event): void => {
    if (bound('drag')) ev.preventDefault?.();
  };
  // The pointer left the view: where it comes back says nothing about how far it moved, so the next drag starts
  // from there rather than jumping by the distance it travelled outside.
  const onPointerLeave = (): void => {
    lastX = null;
    lastY = null;
  };

  deps.canvas.addEventListener('wheel', onWheel, { passive: false });
  deps.canvas.addEventListener('pointermove', onPointerMove);
  deps.canvas.addEventListener('contextmenu', onContextMenu);
  deps.canvas.addEventListener('pointerleave', onPointerLeave);

  // Dispatch all handlers registered for `name`, substituting via `frag(handler)`.
  const fire = (name: string, frag: string): void => {
    const list = handlers.get(name);
    if (!list) return;
    for (const handler of list) {
      deps.dispatch(substitute(handler, frag));
    }
  };

  const dispatchEvent = (ev: QueuedEvent): void => {
    if (ev.t === 'key') {
      if (ev.down) {
        fire('key', JSON.stringify(ev.key));
        fire('keycode', JSON.stringify(ev.code));
      } else {
        fire('endkey', JSON.stringify(ev.key));
        fire('endkeycode', JSON.stringify(ev.code));
      }
      return;
    }
    // XR thumbstick → the `move`/`endmove` name. Payload is the RAW axis
    // pair `x, y` (bare numbers, not JSON-quoted).
    if (ev.t === 'move') {
      fire(ev.end ? 'endmove' : 'move', `${ev.x}, ${ev.y}`);
      deps.onCoreInput?.('move', { x: ev.x, y: ev.y });
      return;
    }
    // Continuous LOOK delta → the `look`/`endlook` name. Payload is the RAW
    // delta pair `x, y` (bare numbers, NOT JSON-quoted — the SAME shape as
    // `move`).
    if (ev.t === 'look') {
      fire(ev.end ? 'endlook' : 'look', `${ev.x}, ${ev.y}`);
      deps.onCoreInput?.('look', { x: ev.x, y: ev.y });
      return;
    }
    // XR trigger/grip → the pointer names `left`/`right` (+`end*`),
    // enriched {x,y,button,entity} like a desktop pointer event. The crosshair
    // CENTRE is the {x,y} (no cursor in VR); entity = null (the controller ray
    // is the VR pointer's, not this route's). button = 0 (left/trigger) or 2
    // (right/grip) for parity with the
    // DOM pointer buttons the same names carry.
    if (ev.t === 'xrbutton') {
      const x = deps.canvas.clientWidth / 2;
      const y = deps.canvas.clientHeight / 2;
      const button = ev.name === 'left' ? 0 : 2;
      if (ev.down) deps.onPress?.(false);
      // What the hand pointed at when it pressed rides with the press, as what is under a pointer does. Its own
      // on-click is the headset pointer's to fire, so it is not fired here.
      const payload = JSON.stringify({ x, y, button, entity: ev.entity });
      fire(ev.down ? ev.name : (('end' + ev.name) as string), payload);
      // Trigger is the primary activation (`interact`), grip the secondary (`use`).
      if (ev.down) deps.onCoreInput?.(button === 0 ? 'interact' : 'use', { x, y, button, entity: ev.entity }, { pointerFree: false });
      return;
    }
    // §8.2's optional inputs: the bindings only, as no 3.x inputevent name carries them.
    if (ev.t === 'zoom') {
      deps.onCoreInput?.('zoom', { amount: ev.amount, x: ev.x, y: ev.y });
      return;
    }
    if (ev.t === 'drag') {
      deps.onCoreInput?.('drag', { x: ev.x, y: ev.y, dx: ev.dx, dy: ev.dy, button: ev.button });
      return;
    }
    // pointer: the ENRICHED payload {x,y,button,entity}.
    const name = buttonName(ev.button);
    if (name === null) return;
    if (ev.down) deps.onPress?.(ev.free);
    const locked = deps.isPointerLocked();
    // Locked (crosshair) → the canvas CENTRE; unlocked → the cursor point.
    const x = locked ? deps.canvas.clientWidth / 2 : ev.x;
    const y = locked ? deps.canvas.clientHeight / 2 : ev.y;
    const entity = deps.pickEntityAt(x, y, locked); // shared raycast → id | null
    const payload = JSON.stringify({ x, y, button: ev.button, entity });
    fire(ev.down ? name : (('end' + name) as string), payload);
    // A DOWN that hit a button with `on-click-event` fires it.
    if (ev.down && entity !== null && deps.dispatchEntityClick) {
      deps.dispatchEntityClick(entity);
    }
    // The primary press is `interact`, the secondary `use` (§8.2); the middle
    // button is neither.
    if (ev.down && (ev.button === 0 || ev.button === 2)) {
      deps.onCoreInput?.(ev.button === 0 ? 'interact' : 'use', { x, y, button: ev.button, entity }, { pointerFree: ev.free });
    }
  };

  return {
    onKey,
    onXrInput,
    pumpDesktopMotion,
    drain(): void {
      if (disposed || queue.length === 0) return;
      rebuildIfWorldChanged();
      const token = mapToken; // == the live world token (rebuild just synced it)
      let n = 0;
      while (queue.length > 0 && n < drainCap) {
        // A handler may have navigated away mid-drain (World.LoadWorld). The
        // remaining events belong to the DEPARTED world — discard them.
        if (deps.getWorldToken() !== token) {
          queue.length = 0;
          return;
        }
        const q = queue.shift() as TokenedEvent;
        // Cross-world guard: an event enqueued under a DIFFERENT world (the world
        // swapped between its enqueue and now) must NOT fire the current world's
        // handlers. Discard it WITHOUT counting against the drain cap so a batch
        // of stale events flushes in one drain rather than starving live input.
        if (q.token !== token) continue;
        n += 1;
        dispatchEvent(q.ev);
      }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      deps.canvas.removeEventListener('pointerdown', onPointerDown);
      deps.canvas.removeEventListener('pointerup', onPointerUp);
      deps.canvas.removeEventListener('pointercancel', onPointerCancel);
      deps.canvas.removeEventListener('wheel', onWheel);
      deps.canvas.removeEventListener('pointermove', onPointerMove);
      deps.canvas.removeEventListener('contextmenu', onContextMenu);
      deps.canvas.removeEventListener('pointerleave', onPointerLeave);
      taps.clear();
      queue.length = 0;
      handlers = new Map();
    },
  };
}
