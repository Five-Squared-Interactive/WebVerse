// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The bar in a headset, painted.
 *
 * Called up, a light glass panel: round buttons for Back, Forward and
 * Reload, pills for Home base and Leave VR, the place's name and address,
 * and Dock to hand on a row of its own. Docked, a dark card with the
 * place's name over a dark strip of round buttons. The button a ray is on
 * is filled in the accent colour. The measures are the sketch's, at twice
 * their size.
 *
 * This paints on a canvas and nothing more. The plane that wears the canvas
 * in the world is made by the pointer's own visuals (vrPointerAffordance.ts),
 * handed in as `picture`, so this module imports nothing of the engine and
 * rides the VR chunk without moving anything into first paint. Where the
 * panel stands is the controller's to say (vrPanelController.ts).
 *
 * The same painting is shown flat on a page by vrPanelPreview.ts, which is
 * how it is looked at without a headset.
 */
import type { VrPicture } from './vrPointer';
import type { VrPanelSurface, VrPanelView } from './vrPanelController';
import { DOCKED, OPEN, OPEN_ROWS, PANEL_PX, PILL_FONT_PX, type MeasureWords, type PanelItem, type PanelItemId, type PanelPose } from './vrPanelLayout';
import interUrl from '../outer/fonts/inter-latin-wght-normal.woff2?url';
import sourceSansUrl from '../outer/fonts/source-sans-3-latin-wght-normal.woff2?url';

/** Each button's sign, drawn in a 24-unit square with a 2-unit round stroke. */
const ICONS: Record<PanelItemId, string> = {
  back: 'M19 12 H5 M11 6 L5 12 L11 18',
  forward: 'M5 12 H19 M13 6 L19 12 L13 18',
  reload: 'M19 12 A7 7 0 1 1 16.9 7 M19 4 V8 H15',
  home: 'M4 11 L12 4 L20 11 M6 10 V20 H18 V10',
  dock: 'M12 3 V14 M7 9 L12 14 L17 9 M5 20 H19',
  undock: 'M12 21 V10 M7 15 L12 10 L17 15 M5 4 H19',
  leave: 'M10 5 H5 V19 H10 M14 8 L18 12 L14 16 M9 12 H18',
};

const INK = '#1f1d1a';
const INK_SOFT = '#3a372f';
const ACCENT = '#4f46e5';
const ACCENT_ON_DARK = '#6366f1';
const PALE = '#f4f2ec';
/** The bar's own two faces, with what a page has when they have not arrived. */
const HEAD_FONT = 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const BODY_FONT = '"Source Sans 3", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const PILL_FONT = `600 ${PILL_FONT_PX}px ${HEAD_FONT}`;

type Paint = CanvasRenderingContext2D;

/**
 * The bar's two faces, asked for once, from this page's own files. A page that may not load them (its policy, or
 * no fonts at all) paints in its own face; either way the words are measured in the face they are painted in.
 * Resolves when they have arrived or been given up on.
 */
let faces: Promise<void> | undefined;
export function panelFaces(): Promise<void> {
  if (faces) return faces;
  const doc = typeof document === 'undefined' ? undefined : (document as Document & { fonts?: { add(face: unknown): void } });
  const Face = (globalThis as { FontFace?: new (family: string, source: string, descriptors?: Record<string, string>) => { load(): Promise<unknown> } }).FontFace;
  if (!doc?.fonts || !Face) return (faces = Promise.resolve());
  const one = (family: string, url: string): Promise<void> => {
    try {
      const face = new Face(family, `url(${url})`, { weight: '100 900' });
      return face.load().then(
        (loaded) => void doc.fonts!.add(loaded),
        () => undefined,
      );
    } catch {
      return Promise.resolve();
    }
  };
  return (faces = Promise.all([one('Inter', interUrl), one('Source Sans 3', sourceSansUrl)]).then(() => undefined));
}

/** Measures words as a pill paints them, on a canvas of its own; undefined where there is no canvas to measure on. */
export function measureOnCanvas(): MeasureWords | undefined {
  if (typeof document === 'undefined') return undefined;
  const c = document.createElement('canvas').getContext('2d');
  if (!c || typeof c.measureText !== 'function') return undefined;
  return (words) => {
    c.font = PILL_FONT;
    return c.measureText(words).width;
  };
}

const rounded = (c: Paint, x: number, y: number, w: number, h: number, r: number): void => {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
};

/** A button's sign, `size` across, with its middle at (cx, cy). */
const sign = (c: Paint, id: PanelItemId, cx: number, cy: number, size: number, colour: string): void => {
  if (typeof Path2D === 'undefined') return;
  c.save();
  c.translate(cx - size / 2, cy - size / 2);
  c.scale(size / 24, size / 24);
  c.strokeStyle = colour;
  c.lineWidth = 2;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.stroke(new Path2D(ICONS[id]));
  c.restore();
};

/** Text cut to a width, with an ellipsis: a long name or address does not run off the panel. */
const fitted = (c: Paint, text: string, width: number): string => {
  if (c.measureText(text).width <= width) return text;
  let cut = text;
  while (cut.length > 1 && c.measureText(`${cut}…`).width > width) cut = cut.slice(0, -1);
  return `${cut}…`;
};

/** A round button with a sign, or a pill with a sign and its words, as wide as the layout made it. */
function button(c: Paint, item: PanelItem, held: boolean, look: { rest: string; held: string; ink: string; inkHeld: string }): void {
  const round = item.w === item.h;
  rounded(c, item.x, item.y, item.w, item.h, item.h / 2);
  c.fillStyle = held ? look.held : look.rest;
  c.fill();
  const colour = held ? look.inkHeld : look.ink;
  const cy = item.y + item.h / 2;
  if (round) {
    sign(c, item.id, item.x + item.w / 2, cy, OPEN.sign, colour);
    return;
  }
  sign(c, item.id, item.x + OPEN.before + OPEN.sign / 2, cy, OPEN.sign, colour);
  c.fillStyle = colour;
  c.font = PILL_FONT;
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  c.fillText(item.label, item.x + OPEN.before + OPEN.sign + OPEN.toWords, cy + 2);
}

/** The panel as it is called up: light glass. */
export function paintOpen(c: Paint, view: VrPanelView): void {
  const { w, h } = PANEL_PX.open;
  c.clearRect(0, 0, w, h);
  // The bar's glass. Nothing behind it can be blurred here, so it is a little more solid than on a screen.
  rounded(c, 2, 2, w - 4, h - 4, 56);
  c.fillStyle = 'rgba(255,255,255,0.74)';
  c.fill();
  c.strokeStyle = 'rgba(255,255,255,0.85)';
  c.lineWidth = 2;
  c.stroke();
  for (const item of view.items) button(c, item, item.id === view.hover, { rest: 'rgba(31,29,26,0.09)', held: ACCENT, ink: INK, inkHeld: '#ffffff' });
  const wide = w - OPEN.pad * 2;
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  c.fillStyle = INK;
  c.font = `700 ${OPEN.titlePx}px ${HEAD_FONT}`;
  c.fillText(fitted(c, view.title, wide), OPEN.pad, OPEN_ROWS.title);
  c.fillStyle = INK_SOFT;
  c.font = `400 ${OPEN.addressPx}px ${BODY_FONT}`;
  c.fillText(fitted(c, view.address, wide), OPEN.pad, OPEN_ROWS.address);
  // Beside Dock to hand, on its row: what to do, in one line.
  const dock = view.items.find((i) => i.id === 'dock');
  if (dock) {
    c.font = `400 ${OPEN.hintPx}px ${BODY_FONT}`;
    const x = dock.x + dock.w + OPEN.gap * 1.5;
    c.fillText(fitted(c, 'Point and pull the trigger. Y or B puts this away.', w - OPEN.pad - x), x, dock.y + dock.h / 2 + 2);
  }
}

/**
 * What the docked panel's plate says: the name of the button the ray is on, since a sign alone does not say
 * "Leave VR" or "Undock"; with the ray on none, the place's name.
 */
export function plateWords(view: VrPanelView): string {
  return view.items.find((i) => i.id === view.hover)?.label ?? view.title;
}

/** The panel docked to the hand: a dark card with the place's name, over a dark strip of round buttons. */
export function paintDocked(c: Paint, view: VrPanelView): void {
  const { w, h } = PANEL_PX.docked;
  c.clearRect(0, 0, w, h);
  const glass = (x: number, y: number, gw: number, gh: number, r: number): void => {
    rounded(c, x, y, gw, gh, r);
    c.fillStyle = 'rgba(24,24,30,0.72)';
    c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.18)';
    c.lineWidth = 2;
    c.stroke();
  };
  const first = view.items[0];
  const last = view.items.at(-1);
  if (!first || !last) return;
  const left = first.x - DOCKED.pad;
  const stripW = last.x + last.w + DOCKED.pad - left;
  glass(left, 2, stripW, DOCKED.cardH - 4, 40);
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  c.fillStyle = PALE;
  c.font = `600 36px ${HEAD_FONT}`;
  c.fillText(fitted(c, plateWords(view), stripW - 64), left + 32, DOCKED.cardH / 2 + 1);
  const top = first.y - DOCKED.pad;
  glass(left, top, stripW, DOCKED.size + DOCKED.pad * 2 - 2, (DOCKED.size + DOCKED.pad * 2) / 2);
  for (const item of view.items) button(c, item, item.id === view.hover, { rest: 'rgba(255,255,255,0.13)', held: ACCENT_ON_DARK, ink: PALE, inkHeld: PALE });
  // The frame's own bottom edge is clear.
  void h;
}

export interface DrawnVrPanel extends VrPanelSurface {
  dispose(): void;
}

/** `picture`: makes a flat picture in the world of a given size in pixels (the pointer's visuals do). */
export function createVrPanelSurface(picture: (name: string, w: number, h: number) => VrPicture): DrawnVrPanel {
  /** One picture a shape, made the first time it is shown. */
  const pictures: Partial<Record<'open' | 'docked', VrPicture>> = {};
  let pose: PanelPose | null = null;
  let showing: 'open' | 'docked' | null = null;
  let last: VrPanelView | null = null;
  let disposed = false;
  const measure = measureOnCanvas();

  const stand = (p: VrPicture): void => {
    if (pose) p.place(pose.center, pose.forward, pose.width, pose.height);
  };
  const paint = (view: VrPanelView): void => {
    const shape = view.docked ? 'docked' : 'open';
    const made = (pictures[shape] ??= picture(`vrpanel:${shape}`, PANEL_PX[shape].w, PANEL_PX[shape].h));
    // A canvas that cannot paint (no browser under the engine) leaves the panel blank and still pressable.
    const c = made.canvas();
    if (c) {
      if (view.docked) paintDocked(c, view);
      else paintOpen(c, view);
      made.painted();
    }
    if (showing !== null && showing !== shape) pictures[showing]?.show(false);
    showing = shape;
    stand(made);
    made.show(true);
  };
  // When the bar's faces arrive, what is showing is painted again in them.
  void panelFaces().then(() => {
    if (!disposed && showing !== null && last) paint(last);
  });

  return {
    ...(measure ? { measure } : {}),
    show(view: VrPanelView): void {
      if (disposed) return;
      last = view;
      paint(view);
    },
    place(next: PanelPose): void {
      if (disposed) return;
      pose = next;
      if (showing !== null) stand(pictures[showing]!);
    },
    hide(): void {
      if (showing !== null) pictures[showing]?.show(false);
      showing = null;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const p of Object.values(pictures)) p?.dispose();
    },
  };
}
