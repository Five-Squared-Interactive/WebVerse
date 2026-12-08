// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The bar in a headset: opening it, pointing at it, pressing it, docking it.
 *
 * Driven once a frame with the button that calls it up, where the head is,
 * and each hand's ray and trigger. It says what to draw and where
 * (`surface`), and what was pressed: a bar action for the page around the
 * world to act on (`bar`), or leaving VR (`leave`). Docking is its own.
 *
 * A press is a pull that starts on a button: a trigger already held when
 * the ray arrives presses nothing, and a held trigger presses once.
 *
 * No engine and no drawing here. Rides the VR chunk.
 */
import {
  PANEL_PX,
  itemAt,
  panelItems,
  panelPoseAhead,
  panelPoseOnHand,
  rayOnPanel,
  type MeasureWords,
  type PanelBarAction,
  type PanelItem,
  type PanelItemId,
  type PanelPose,
  type PanelVec,
} from './vrPanelLayout';

/** What is drawn: the buttons, which one a ray is on, the shape, and the place's name and address. */
export interface VrPanelView {
  items: readonly PanelItem[];
  hover: PanelItemId | null;
  docked: boolean;
  title: string;
  address: string;
}

/** The drawn panel, as the controller needs it. */
export interface VrPanelSurface {
  /** How wide words are when painted on a pill, where the surface can measure: a pill is laid out to fit them. */
  measure?: MeasureWords;
  show(view: VrPanelView): void;
  place(pose: PanelPose): void;
  hide(): void;
}

export interface VrPanelHand {
  hand: 'left' | 'right';
  origin: PanelVec;
  direction: PanelVec;
  trigger: boolean;
  present: boolean;
  /** Where the hand holds its controller, when the headset says: where a docked panel rides. */
  grip?: { origin: PanelVec; direction: PanelVec };
}

export interface VrPanelFrame {
  /** The button that calls the panel up is down this frame. */
  menu: boolean;
  head: { origin: PanelVec; direction: PanelVec };
  hands: readonly VrPanelHand[];
}

/**
 * Whether a button that calls the panel up is down. The left hand's menu button, eighth in the standard layout of
 * the controllers that have one, where the headset's browser passes it on; and the upper face button of either
 * hand (Y, B), sixth. A world's script is told only of the sticks, the triggers and the grips, so no world can be
 * using either.
 */
const UPPER_FACE = 5;
const LEFT_MENU = 7;
export function panelCalled(
  sources: Iterable<{ handedness?: string; gamepad?: { buttons?: ReadonlyArray<{ pressed: boolean }> } | null }> | undefined | null,
): boolean {
  if (!sources) return false;
  for (const src of sources) {
    const buttons = src.gamepad?.buttons;
    if (!buttons) continue;
    if (buttons[UPPER_FACE]?.pressed === true) return true;
    if (src.handedness === 'left' && buttons[LEFT_MENU]?.pressed === true) return true;
  }
  return false;
}

export interface VrPanel {
  /** One frame. Returns the hands whose rays are on the panel: their triggers are the panel's, not the world's. */
  update(frame: VrPanelFrame): ReadonlySet<'left' | 'right'>;
  open(): boolean;
  /** Put it away (the session ended). */
  close(): void;
}

export function createVrPanel(o: {
  surface: VrPanelSurface;
  /** There is a home base to go to: false on a world's own page. */
  home: boolean;
  title(): string;
  address(): string;
  bar(action: PanelBarAction): void;
  leave(): void;
}): VrPanel {
  let open = false;
  let docked = false;
  let pose: PanelPose | null = null;
  let menuWas = false;
  let shown = '';
  /** Each hand's trigger last frame, and whether its pull began on a button. */
  const triggerWas: Record<'left' | 'right', boolean> = { left: false, right: false };
  const NONE: ReadonlySet<'left' | 'right'> = new Set();

  const draw = (hover: PanelItemId | null): void => {
    const view: VrPanelView = { items: panelItems({ docked, home: o.home }, o.surface.measure), hover, docked, title: o.title(), address: o.address() };
    // Drawn again only when what it shows has changed: a picture is redrawn, not a number moved.
    const key = `${docked}|${hover}|${view.title}|${view.address}`;
    if (key === shown) return;
    shown = key;
    o.surface.show(view);
  };
  const place = (next: PanelPose): void => {
    pose = next;
    o.surface.place(next);
  };
  const putAway = (): void => {
    if (!open) return;
    open = false;
    shown = '';
    o.surface.hide();
  };
  const leftHandOf = (hands: readonly VrPanelHand[]): PanelVec | null => {
    const left = hands.find((h) => h.hand === 'left' && h.present);
    return left ? (left.grip?.origin ?? left.origin) : null;
  };

  return {
    open: () => open,
    close: putAway,
    update(frame) {
      const pressedMenu = frame.menu && !menuWas;
      menuWas = frame.menu;
      if (pressedMenu) {
        if (open) putAway();
        else {
          open = true;
          const hand = docked ? leftHandOf(frame.hands) : null;
          place(hand ? panelPoseOnHand(hand, frame.head) : panelPoseAhead(frame.head));
          draw(null);
        }
      }
      if (!open || pose === null) {
        for (const h of frame.hands) triggerWas[h.hand] = h.trigger;
        return NONE;
      }
      // Docked, it follows the left hand; with that hand out of sight it waits where it was.
      if (docked) {
        const hand = leftHandOf(frame.hands);
        if (hand) place(panelPoseOnHand(hand, frame.head));
      }

      const px = PANEL_PX[docked ? 'docked' : 'open'];
      const items = panelItems({ docked, home: o.home }, o.surface.measure);
      const on = new Set<'left' | 'right'>();
      let hover: PanelItemId | null = null;
      let pressed: PanelItemId | null = null;
      for (const h of frame.hands) {
        const hit = h.present ? rayOnPanel(h.origin, h.direction, pose, px) : null;
        const pulled = h.trigger && !triggerWas[h.hand];
        triggerWas[h.hand] = h.trigger;
        if (hit === null) continue;
        on.add(h.hand);
        const id = itemAt(items, hit.x, hit.y);
        if (id !== null && hover === null) hover = id;
        if (id !== null && pulled && pressed === null) pressed = id;
      }

      if (pressed === 'leave') {
        putAway();
        o.leave();
        return on;
      }
      if (pressed === 'dock' || pressed === 'undock') {
        docked = pressed === 'dock';
        const hand = docked ? leftHandOf(frame.hands) : null;
        place(hand ? panelPoseOnHand(hand, frame.head) : docked ? pose : panelPoseAhead(frame.head));
        draw(null);
        return on;
      }
      if (pressed !== null) o.bar(pressed);
      draw(hover);
      return on;
    },
  };
}
