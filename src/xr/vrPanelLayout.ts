// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The bar in a headset: what is on it, where each button sits, where the
 * panel stands, and where a ray meets it.
 *
 * Two shapes. Called up, it is a wide light panel ahead of the visitor: a
 * row of buttons with their names, the place's name, and its address.
 * Docked, it is a short dark strip of round buttons that rides above the
 * left hand. Sizes here are the panel's own pixels (what is drawn on its
 * picture); a pose says where those pixels are in the scene.
 *
 * Numbers only: no engine, no drawing. Rides the VR chunk.
 */

export interface PanelVec {
  x: number;
  y: number;
  z: number;
}

/** What a button does: four are the bar's own (the page around the world acts on them), the rest are the session's. */
export type PanelBarAction = 'back' | 'forward' | 'reload' | 'home';
export type PanelItemId = PanelBarAction | 'dock' | 'undock' | 'leave';

export interface PanelItem {
  id: PanelItemId;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The panel's picture, in its own pixels, in each shape. Both are the sketch's measures at twice their size, so
 * what is drawn is sharp at arm's length: the open panel 700 wide in the sketch, the strip's buttons 60.
 */
export const PANEL_PX = {
  open: { w: 1400, h: 548 },
  docked: { w: 696, h: 288 },
} as const;

/** How wide the panel is in the scene, in metres, in each shape; its height follows its picture's. */
const PANEL_WIDTH_M = { open: 0.9, docked: 0.3 } as const;
/** How far ahead of the visitor it stands when called up, and how far under their eyes its middle is. */
const AHEAD_M = 1.15;
const BELOW_EYES_M = 0.18;
/** How far above the hand its middle rides when docked. */
const ABOVE_HAND_M = 0.14;

const LABELS: Record<PanelItemId, string> = {
  back: 'Back',
  forward: 'Forward',
  reload: 'Reload',
  home: 'Home base',
  dock: 'Dock to hand',
  undock: 'Undock',
  leave: 'Leave VR',
};

/**
 * The open panel, in its picture's pixels: its edge, the height of a button, the gap between two, and inside a
 * pill the space before its sign, the sign, the space to its words, and the space after them.
 */
export const OPEN = { pad: 56, h: 128, gap: 24, before: 36, sign: 44, toWords: 20, after: 48, rowGap: 40, titlePx: 48, addressPx: 34, hintPx: 30 } as const;
/** The docked strip: its card with the place's name, the gap under it, then the strip of round buttons. */
export const DOCKED = { pad: 16, size: 120, gap: 16, cardH: 96, cardGap: 24 } as const;
/** The words on a pill: their size, for whoever measures and whoever paints. */
export const PILL_FONT_PX = 38;

/** How wide some words are when painted on a pill. A browser measures them; without one, by their length. */
export type MeasureWords = (words: string) => number;
const byLength: MeasureWords = (words) => Math.ceil(words.length * PILL_FONT_PX * 0.58);

/** Where the open panel's words go, top to bottom, under its first row of buttons. */
export const OPEN_ROWS = {
  buttons: OPEN.pad,
  title: OPEN.pad + OPEN.h + OPEN.rowGap + OPEN.titlePx / 2,
  address: OPEN.pad + OPEN.h + OPEN.rowGap + OPEN.titlePx + 18 + OPEN.addressPx / 2,
  second: OPEN.pad + OPEN.h + OPEN.rowGap + OPEN.titlePx + 18 + OPEN.addressPx + OPEN.rowGap,
} as const;

/**
 * The buttons, each with its place on the panel's picture.
 *
 * Called up: Back, Forward and Reload are round, with a sign and no words, as they are on the bar on a screen;
 * Home base is a pill beside them; Leave VR is a pill at the right edge; Dock to hand is a pill on a row of its
 * own under the place's name. A pill is as wide as its words measure, so no words run over its edge.
 *
 * Docked: round buttons in one strip, centred, with Undock last.
 */
export function panelItems(o: { docked: boolean; home: boolean }, measure: MeasureWords = byLength): PanelItem[] {
  if (o.docked) {
    const ids: PanelItemId[] = o.home ? ['back', 'home', 'reload', 'leave', 'undock'] : ['back', 'reload', 'leave', 'undock'];
    const strip = ids.length * DOCKED.size + (ids.length - 1) * DOCKED.gap;
    const left = (PANEL_PX.docked.w - strip) / 2;
    const top = DOCKED.cardH + DOCKED.cardGap + DOCKED.pad;
    return ids.map((id, i) => ({ id, label: LABELS[id], x: left + i * (DOCKED.size + DOCKED.gap), y: top, w: DOCKED.size, h: DOCKED.size }));
  }
  const pill = (id: PanelItemId): number => OPEN.before + OPEN.sign + OPEN.toWords + Math.ceil(measure(LABELS[id])) + OPEN.after;
  const items: PanelItem[] = [];
  let x: number = OPEN.pad;
  for (const id of ['back', 'forward', 'reload'] as const) {
    items.push({ id, label: LABELS[id], x, y: OPEN_ROWS.buttons, w: OPEN.h, h: OPEN.h });
    x += OPEN.h + OPEN.gap;
  }
  if (o.home) items.push({ id: 'home', label: LABELS.home, x, y: OPEN_ROWS.buttons, w: pill('home'), h: OPEN.h });
  const leave = pill('leave');
  items.push({ id: 'leave', label: LABELS.leave, x: PANEL_PX.open.w - OPEN.pad - leave, y: OPEN_ROWS.buttons, w: leave, h: OPEN.h });
  items.push({ id: 'dock', label: LABELS.dock, x: OPEN.pad, y: OPEN_ROWS.second, w: pill('dock'), h: OPEN.h });
  return items;
}

/** The button a point of the panel's picture is on, or null. */
export function itemAt(items: readonly PanelItem[], x: number, y: number): PanelItemId | null {
  for (const i of items) if (x >= i.x && x <= i.x + i.w && y >= i.y && y <= i.y + i.h) return i.id;
  return null;
}

/**
 * Where the panel is in the scene: its middle, the directions its picture's right and up run in, the direction it
 * faces away from (a visitor looks along `forward` to see its face), and its size in metres.
 */
export interface PanelPose {
  center: PanelVec;
  right: PanelVec;
  up: PanelVec;
  forward: PanelVec;
  width: number;
  height: number;
}

const UP: PanelVec = { x: 0, y: 1, z: 0 };

/** The way the visitor faces along the ground; straight ahead in the scene when they look straight up or down. */
function alongGround(direction: PanelVec): PanelVec {
  const len = Math.hypot(direction.x, direction.z);
  return len > 1e-4 ? { x: direction.x / len, y: 0, z: direction.z / len } : { x: 0, y: 0, z: 1 };
}

function facing(center: PanelVec, forward: PanelVec, shape: 'open' | 'docked'): PanelPose {
  const px = PANEL_PX[shape];
  const width = PANEL_WIDTH_M[shape];
  // The visitor's right as they look along `forward`, in the scene's left-handed frame.
  return { center, right: { x: forward.z, y: 0, z: -forward.x }, up: UP, forward, width, height: (width * px.h) / px.w };
}

/** Called up: ahead of the visitor, a little under their eyes, upright and square to the way they face. */
export function panelPoseAhead(head: { origin: PanelVec; direction: PanelVec }): PanelPose {
  const f = alongGround(head.direction);
  return facing({ x: head.origin.x + f.x * AHEAD_M, y: head.origin.y - BELOW_EYES_M, z: head.origin.z + f.z * AHEAD_M }, f, 'open');
}

/** Docked: just above the hand, upright, turned to the visitor's eyes. */
export function panelPoseOnHand(hand: PanelVec, head: { origin: PanelVec; direction: PanelVec }): PanelPose {
  const center = { x: hand.x, y: hand.y + ABOVE_HAND_M, z: hand.z };
  const toward = { x: center.x - head.origin.x, y: 0, z: center.z - head.origin.z };
  const f = Math.hypot(toward.x, toward.z) > 1e-4 ? alongGround(toward) : alongGround(head.direction);
  return facing(center, f, 'docked');
}

const dot = (a: PanelVec, b: PanelVec): number => a.x * b.x + a.y * b.y + a.z * b.z;

/**
 * Where a ray meets the panel's face, in its picture's pixels, with how far along the ray that is; null when it
 * misses, points away, runs along the panel, or comes from behind it.
 */
export function rayOnPanel(origin: PanelVec, direction: PanelVec, pose: PanelPose, px: { w: number; h: number }): { x: number; y: number; distance: number } | null {
  // The face is seen by looking along `forward`, so a ray reaches it only going that way.
  const along = dot(direction, pose.forward);
  if (!(along > 1e-6)) return null;
  const to = { x: pose.center.x - origin.x, y: pose.center.y - origin.y, z: pose.center.z - origin.z };
  const distance = dot(to, pose.forward) / along;
  if (!(distance > 0) || !Number.isFinite(distance)) return null;
  const at = { x: origin.x + direction.x * distance - pose.center.x, y: origin.y + direction.y * distance - pose.center.y, z: origin.z + direction.z * distance - pose.center.z };
  const u = dot(at, pose.right) / pose.width + 0.5;
  const v = 0.5 - dot(at, pose.up) / pose.height;
  if (u < 0 || u > 1 || v < 0 || v > 1) return null;
  return { x: u * px.w, y: v * px.h, distance };
}
