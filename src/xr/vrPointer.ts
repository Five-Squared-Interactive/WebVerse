// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * VR pointer logic — the Babylon-FREE core.
 *
 *
 * The pure per-hand VR-pointer orchestration behind controlflags-driven VR
 * interaction: resolve `left-vr-pointer`/`right-vr-pointer` into per-hand modes
 * (`none`/`teleport`/`ui`), then each presenting frame dispatch each hand's ray
 * by its mode — `ui` picks a PORTAL (via the desktop's own `pickPortal`) and
 * the trigger navigates via the SHARED history stack; `teleport` picks a GROUND
 * point (walkable meshes ONLY) and the trigger `teleportFeet`s the rig there.
 *
 * ZERO Babylon/WebXR imports — every Babylon-touching collaborator (the `Ray`
 * factory, `pickPortal`, `pickGroundPoint`, `navigate`, `teleport`, and the
 * in-world affordance) is INJECTED, so this module is unit-testable with plain
 * fakes AND with the REAL `pickPortal` (proving the VR portal pick is the SAME
 * desktop raycast, not a fork). Imported ONLY by the code-split `xrChunk.ts` (and
 * the unit tests), so it rides the split chunk and never lands in main
 * first-paint (like `vrLocomotion.ts`).
 *
 * SEMANTICS:
 * - `leftvrpointer`/`rightvrpointer` each select none/teleport/ui per hand,
 *   with the defaults left none / right ui.
 * - Teleport = an XR ray → ground → teleport-on-select; UI = a ray → select.
 *
 * Naming: neutral/veml — `vrPointer`, no `webverse`-branded
 * construct an author or another runtime implementer would touch.
 */

/** A hand's resolved pointer mode (from `controlflags`). */
export type VrPointerMode = 'none' | 'teleport' | 'ui';

/** Which controller a per-frame pointer read came from. */
export type VrPointerHand = 'left' | 'right';

/** Per-hand resolved VR pointer configuration. */
export interface VrPointerConfig {
  left: VrPointerMode;
  right: VrPointerMode;
}

/** A plain 3-vector crossing the pure↔Babylon seam (no Babylon type). */
export interface VrVec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * A per-hand per-frame pointer snapshot the chunk reads off the raw XR frame
 * (the controller `targetRaySpace` pose → origin + forward, converted to Babylon
 * world space) + the raw gamepad trigger. `present` is false when that hand has
 * no live controller this frame (its affordance is cleared, its trigger idle).
 */
export interface VrPointerHandFrame {
  hand: VrPointerHand;
  origin: VrVec3;
  direction: VrVec3;
  trigger: boolean;
  present: boolean;
  /** Where the hand holds the controller and the way that points, when the headset reports it: where its shape is drawn. */
  grip?: { origin: VrVec3; direction: VrVec3; rotation?: { x: number; y: number; z: number; w: number } };
  /** What the headset says the controller is, most particular first: its model is chosen by these. */
  profiles?: readonly string[];
  /** The controller's buttons and stick as they are this frame: its model's parts move with them. */
  input?: { buttons: ReadonlyArray<{ pressed?: boolean; touched?: boolean; value?: number } | undefined>; axes: ReadonlyArray<number | undefined> };
  /** The hand's ray is on the bar's panel: it presses the panel, and nothing of the world behind it. */
  onPanel?: boolean;
}

// --- Injected structural collaborators (Babylon-free from this module's view) ---

/** An opaque aim ray (a Babylon `Ray` in the chunk; opaque here). */
export type VrRay = unknown;

/** The minimal portal-pick shape this module reads (a desktop `PortalPick`). */
export interface VrPortalPick {
  candidate: { link: { resolvedHref: string; label: string }; meshes: readonly unknown[] };
  mesh: unknown;
}

/** The minimal portal candidate shape (a desktop `PortalEntry`). */
export interface VrPortalCandidate {
  link: { resolvedHref: string; label: string };
  meshes: readonly unknown[];
}

/** The minimal ground-pick shape this module reads (a `GroundPick`). */
export interface VrGroundPick {
  point: VrVec3;
  mesh: unknown;
}

/** The in-world affordance surface (built by `vrPointerAffordance.ts`). */
export interface VrPointerAffordanceLike {
  /** A straight piece of a hand's ray. A plain ray is piece 0; a teleport's arc is pieces 0, 1, 2 and on. */
  showRay(hand: VrPointerHand, origin: VrVec3, direction: VrVec3, length: number, part?: number): void;
  /** Puts away a hand's pieces from `from` on: all of them when left out. */
  hideRay(hand: VrPointerHand, from?: number): void;
  showPortalFocus(hand: VrPointerHand, mesh: unknown, label: string): void;
  clearPortalFocus(hand: VrPointerHand): void;
  showTeleportTarget(hand: VrPointerHand, point: VrVec3, valid: boolean): void;
  hideTeleportTarget(hand: VrPointerHand): void;
  /**
   * The controller itself, where it is and the way it points: drawn for every hand the headset reports, whatever
   * the world lets that hand do. A surface that draws no hands leaves these out.
   */
  showHand?(hand: VrPointerHand, origin: VrVec3, direction: VrVec3): void;
  hideHand?(hand: VrPointerHand): void;
  /** A flat picture in the world, `w` by `h` pixels, for the VR chunk to paint on (the bar's panel). */
  picture?(name: string, w: number, h: number): VrPicture;
}

/** A flat picture standing in the world: a canvas to paint, and where it stands. */
export interface VrPicture {
  /** The canvas to paint on, or null where there is none to paint (no browser under the engine). */
  canvas(): CanvasRenderingContext2D | null;
  /** What was painted is shown. */
  painted(): void;
  /** Its middle, the way a visitor looks to see its face, and its size in metres. */
  place(center: VrVec3, forward: VrVec3, width: number, height: number): void;
  show(on: boolean): void;
  dispose(): void;
}

/** Everything `createVrPointer` needs — all Babylon-touching bits INJECTED. */
export interface VrPointerDeps {
  config: VrPointerConfig;
  /** Build an aim ray (a Babylon `Ray` in the chunk). Keeps this module Babylon-free. */
  makeRay(origin: VrVec3, direction: VrVec3, length: number): VrRay;
  /** The REAL desktop `pickPortal` (injected → proves reuse, not a fork). */
  pickPortal(ray: VrRay, candidates: readonly VrPortalCandidate[]): VrPortalPick | null;
  /** The active world's portal candidates (`registry.portals()`). */
  getPortals(): readonly VrPortalCandidate[];
  /** The REAL `pickGroundPoint` (SAME raycast core as `pickPortal`). */
  pickGround(ray: VrRay, meshes: readonly unknown[]): VrGroundPick | null;
  /** The active world's WALKABLE-GROUND meshes ONLY (sky/backdrop excluded). */
  getWalkableMeshes(): readonly unknown[];
  /** Navigate via the SAME NavigationController + shared history as desktop. */
  navigate(href: string): void;
  /** Teleport the controller/rig feet to a ground point. */
  teleport(point: VrVec3): void;
  /**
   * The entity under a `ui` ray when no portal is, by id (the desktop
   * click's candidate set). Absent: the trigger presses nothing but portals.
   */
  pickEntity?(ray: VrRay): string | null;
  /** Run that entity's on-click, as a desktop click does. */
  clickEntity?(id: string): void;
  /**
   * Whether a press on that entity does anything: it has an on-click, it is a car, or the world hears every
   * press itself. A ray is drawn only at such a thing. Absent: anything under the ray counts.
   */
  canActOn?(id: string): boolean;
  /** The in-world affordance (highlight + label + reticle + optional laser). */
  affordance: VrPointerAffordanceLike;
  /** Aim reach for the `ui` portal ray (metres). */
  reachPortalM: number;
  /** Aim reach for the `teleport` ground ray (metres). */
  reachTeleportM: number;
}

/** The per-hand VR pointer driver the chunk ticks each presenting frame. */
export interface VrPointer {
  /** Dispatch this frame's per-hand pointer reads (pick + affordance + select). */
  update(hands: readonly VrPointerHandFrame[]): void;
  /** Clear all affordance + focus state (on exit / teardown). */
  clear(): void;
  /** What a pointing hand's ray is on, by its id, as of the last update: the press that goes to the world is on it. */
  aimed(): string | null;
}

/** How fast a teleport's arc leaves the hand, how hard it falls, and how finely and how far it is followed. */
const ARC_SPEED = 7.5;
const ARC_FALL = 9.8;
const ARC_STEP_S = 0.05;
const ARC_STEPS = 40;
/** How far up a hand may point and still be aiming: the sine of the angle that throws farthest, a little over. */
const ARC_STEEPEST = 0.72;

/**
 * The arc a teleport is aimed along: the path of something thrown from the hand the way it points. Points along
 * it, the hand first. It always comes down, so a hand need not point at the ground to reach it.
 */
export function teleportArc(origin: VrVec3, direction: VrVec3): VrVec3[] {
  const n = Math.hypot(direction.x, direction.y, direction.z) || 1;
  const v = { x: (direction.x / n) * ARC_SPEED, y: (direction.y / n) * ARC_SPEED, z: (direction.z / n) * ARC_SPEED };
  const points: VrVec3[] = [];
  for (let i = 0; i <= ARC_STEPS; i++) {
    const t = i * ARC_STEP_S;
    points.push({ x: origin.x + v.x * t, y: origin.y + v.y * t - (ARC_FALL * t * t) / 2, z: origin.z + v.z * t });
  }
  return points;
}

/** How many frames pass between a pointing hand's looks for what its ray is on. */
const LOOK_EVERY = 3;

/** How long the ray of a hand on the bar's panel is drawn: the panel stands about this far off. */
const PANEL_RAY_M = 1.2;

/** The default hand mode when a flag is absent. */
const DEFAULT_MODE: VrPointerConfig = { left: 'teleport', right: 'ui' };

/** Normalize a single flag value → a mode, falling back to `dflt` on absent/unknown. */
function resolveMode(raw: string | undefined, dflt: VrPointerMode): VrPointerMode {
  if (typeof raw !== 'string') return dflt;
  const v = raw.toLowerCase().replace(/"/g, '').trim();
  if (v === 'ui') return 'ui';
  if (v === 'teleport') return 'teleport';
  if (v === 'none') return 'none';
  return dflt; // unknown → the hand's comfort default (no throw)
}

/**
 * Resolve the parsed `controlFlags` into per-hand pointer modes with their
 * defaults. `leftVrPointer`/`rightVrPointer` are lowercased + quote-stripped,
 * so `"UI"` and `ui` agree; an ABSENT or UNKNOWN value defaults to that hand's
 * baseline — **left `teleport`, right `ui`** (the client-hints profile, `hints:vr`). Independent per hand.
 */
export function resolveVrPointerConfig(controlFlags?: {
  leftVrPointer?: string;
  rightVrPointer?: string;
}): VrPointerConfig {
  return {
    left: resolveMode(controlFlags?.leftVrPointer, DEFAULT_MODE.left),
    right: resolveMode(controlFlags?.rightVrPointer, DEFAULT_MODE.right),
  };
}

/** Per-hand mutable pointer state (focus + last-frame trigger for edge detection). */
interface HandState {
  prevTrigger: boolean;
  focusedHref: string | null;
  teleportPoint: VrVec3 | null;
  /** A teleport is being aimed: the trigger went down on this hand, off the panel, and has not come up. */
  aiming: boolean;
  /** What this hand's pointing ray is on. */
  aimed: string | null;
  /** Frames until this hand next looks for what its ray is on. */
  lookIn: number;
}

/**
 * Build the per-hand VR pointer driver. Each `update(hands)` call, for each
 * hand: if the hand's mode is `none` or the controller is absent, clear its
 * affordance; otherwise cast a ray (via the injected `makeRay`) and dispatch by
 * mode — `ui` → `pickPortal` + highlight/label + trigger-navigate; `teleport` →
 * `pickGroundPoint` + reticle + trigger-teleport. The trigger is edge-detected
 * per hand (a HELD trigger fires ONE select).
 */
export function createVrPointer(deps: VrPointerDeps): VrPointer {
  const state: Record<VrPointerHand, HandState> = {
    left: { prevTrigger: false, focusedHref: null, teleportPoint: null, aiming: false, aimed: null, lookIn: 0 },
    right: { prevTrigger: false, focusedHref: null, teleportPoint: null, aiming: false, aimed: null, lookIn: 0 },
  };

  const clearHand = (hand: VrPointerHand): void => {
    const s = state[hand];
    if (s.focusedHref !== null) {
      deps.affordance.clearPortalFocus(hand);
      s.focusedHref = null;
    }
    if (s.teleportPoint !== null) {
      deps.affordance.hideTeleportTarget(hand);
      s.teleportPoint = null;
    }
    s.aiming = false;
    s.aimed = null;
    s.lookIn = 0;
    deps.affordance.hideRay(hand);
  };

  /** A hand on the bar's panel: its ray is drawn to the panel, and it does nothing to the world. */
  const onPanel = (frame: VrPointerHandFrame): void => {
    clearHand(frame.hand);
    deps.affordance.showRay(frame.hand, frame.origin, frame.direction, PANEL_RAY_M);
  };

  /**
   * A teleport being aimed: the arc from the hand to the first ground it meets, drawn piece by piece, with a
   * disc where it lands. Over nothing to stand on, the whole arc and no disc.
   */
  const aimTeleport = (frame: VrPointerHandFrame, s: HandState): void => {
    const hand = frame.hand;
    const arc = teleportArc(frame.origin, frame.direction);
    const walkable = deps.getWalkableMeshes();
    let landed: VrVec3 | null = null;
    let drawn = 0;
    // Pointed up past the angle that throws farthest, a hand is not aiming: a steeper throw only lands nearer,
    // and the sky is where a visitor points to say "nowhere". The arc is drawn; it lands on nothing.
    const up = frame.direction.y / (Math.hypot(frame.direction.x, frame.direction.y, frame.direction.z) || 1);
    const aimed = up <= ARC_STEEPEST;
    for (let i = 1; i < arc.length && landed === null; i++) {
      const a = arc[i - 1]!;
      const b = arc[i]!;
      const d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
      let length = Math.hypot(d.x, d.y, d.z);
      const ground = aimed ? deps.pickGround(deps.makeRay(a, d, length), walkable) : null;
      if (ground) {
        landed = { x: ground.point.x, y: ground.point.y, z: ground.point.z };
        length = Math.hypot(landed.x - a.x, landed.y - a.y, landed.z - a.z);
      }
      deps.affordance.showRay(hand, a, d, length, drawn++);
    }
    deps.affordance.hideRay(hand, drawn);
    if (landed) deps.affordance.showTeleportTarget(hand, landed, true);
    else if (s.teleportPoint !== null) deps.affordance.hideTeleportTarget(hand);
    s.teleportPoint = landed;
  };

  const updateHand = (frame: VrPointerHandFrame): void => {
    const hand = frame.hand;
    const s = state[hand];
    const mode = deps.config[hand];

    // The controller is drawn wherever the headset reports one, before and apart from what its ray may do.
    if (frame.present) deps.affordance.showHand?.(hand, frame.grip?.origin ?? frame.origin, frame.grip?.direction ?? frame.direction);
    else deps.affordance.hideHand?.(hand);

    // On the bar's panel the hand presses the panel, whatever the world lets it do elsewhere. The session has
    // already taken its trigger.
    if (frame.present && frame.onPanel === true) {
      onPanel(frame);
      // Whatever the trigger did, it did to the panel: it must be let go before it presses anything of the world,
      // or the press that closes the panel would go on to click, or to aim a teleport, behind it.
      s.prevTrigger = true;
      return;
    }

    // `none` or no live controller → idle: clear affordance, keep the trigger
    // state fresh so a re-enabled hand does not fire a stale edge.
    if (mode === 'none' || !frame.present) {
      clearHand(hand);
      s.prevTrigger = frame.trigger;
      return;
    }

    const triggerRising = frame.trigger && !s.prevTrigger;

    if (mode === 'ui') {
      if (s.teleportPoint !== null) {
        deps.affordance.hideTeleportTarget(hand);
        s.teleportPoint = null;
      }
      s.aiming = false;
      const ray = deps.makeRay(frame.origin, frame.direction, deps.reachPortalM);
      const pick = deps.pickPortal(ray, deps.getPortals());
      if (pick) {
        const link = pick.candidate.link;
        const label = link.label !== '' ? link.label : link.resolvedHref;
        deps.affordance.showPortalFocus(hand, pick.mesh, label);
        s.focusedHref = link.resolvedHref;
      } else if (s.focusedHref !== null) {
        deps.affordance.clearPortalFocus(hand);
        s.focusedHref = null;
      }
      // What else is under the ray: the press that goes to the world is on it, and a press may do something.
      // Looked for as the trigger goes down, and between presses every few frames: a look through everything
      // in a world is not cheap on a headset, and a ray that appears a moment late is no loss.
      if (pick) {
        s.aimed = null;
        s.lookIn = 0;
      } else if (triggerRising || s.lookIn <= 0) {
        s.aimed = deps.pickEntity?.(ray) ?? null;
        s.lookIn = LOOK_EVERY;
      } else {
        s.lookIn--;
      }
      // The ray is drawn only at something it can act on. Pointing at nothing, a hand is only a hand.
      if (pick || (s.aimed !== null && (deps.canActOn?.(s.aimed) ?? true))) {
        deps.affordance.showRay(hand, frame.origin, frame.direction, deps.reachPortalM);
      } else {
        deps.affordance.hideRay(hand);
      }
      // Trigger-SELECT → navigate via the SAME seam + shared history as desktop.
      if (triggerRising && s.focusedHref !== null) {
        deps.navigate(s.focusedHref);
      } else if (triggerRising && s.aimed !== null && deps.clickEntity) {
        // No portal under the ray: a button, or any entity with an on-click,
        // is pressed the way a mouse click presses it.
        deps.clickEntity(s.aimed);
      }
    } else {
      // teleport: aimed while the trigger is held, taken when it is let go.
      if (s.focusedHref !== null) {
        deps.affordance.clearPortalFocus(hand);
        s.focusedHref = null;
      }
      s.aimed = null;
      if (triggerRising) s.aiming = true;
      if (s.aiming && frame.trigger) {
        aimTeleport(frame, s);
      } else {
        // Let go: to the disc if there was one, and either way the arc is put away. At rest: nothing is drawn.
        const to = s.aiming ? s.teleportPoint : null;
        clearHand(hand);
        if (to !== null) deps.teleport(to);
      }
    }

    s.prevTrigger = frame.trigger;
  };

  return {
    update(hands: readonly VrPointerHandFrame[]): void {
      for (const frame of hands) updateHand(frame);
    },
    clear(): void {
      clearHand('left');
      clearHand('right');
      deps.affordance.hideHand?.('left');
      deps.affordance.hideHand?.('right');
      state.left.prevTrigger = false;
      state.right.prevTrigger = false;
    },
    aimed(): string | null {
      return state.right.aimed ?? state.left.aimed;
    },
  };
}
