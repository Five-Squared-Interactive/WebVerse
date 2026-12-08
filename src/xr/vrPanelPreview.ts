// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The bar in a headset, laid flat on a page to be looked at.
 *
 * A headset is the only place the panel is seen in use, and a change to it
 * that nobody has looked at is how it went out wrong once. This paints the
 * same pictures the headset wears, with the same painting and the same
 * measured layout, onto ordinary canvases over the page: called up and
 * docked, at rest and with a button held, with a long name, and on a page
 * with no home base; each on a dark ground and a light one, since glass is
 * only as good as what is behind it.
 *
 * Opened with `?vr-panel=preview` in the address. Loaded only then. Each
 * picture can be read as a PNG from `window.__webverseVrPanel.png(i)`.
 */
import type { VrPanelView } from './vrPanelController';
import { PANEL_PX, panelItems, type PanelItemId } from './vrPanelLayout';
import { measureOnCanvas, paintDocked, paintOpen, panelFaces } from './vrPanelSurface';

interface Shown {
  what: string;
  docked: boolean;
  home: boolean;
  hover: PanelItemId | null;
  title: string;
  address: string;
}

const PLACE = { title: 'Home base', address: 'webverse.fivesqd.com' };
const LONG = { title: 'The harbour quarter at night, after the rain', address: 'worlds.example.org/the-harbour-quarter/at-night/after-the-rain/index.veml' };

const SHOWN: Shown[] = [
  { what: 'Called up', docked: false, home: true, hover: null, ...PLACE },
  { what: 'Called up, the ray on Home base', docked: false, home: true, hover: 'home', ...PLACE },
  { what: 'Called up, the ray on Reload', docked: false, home: true, hover: 'reload', ...PLACE },
  { what: 'Called up, a long name and address', docked: false, home: true, hover: null, ...LONG },
  { what: 'Called up, on a world’s own page (no home base)', docked: false, home: false, hover: null, ...PLACE },
  { what: 'Docked to the hand', docked: true, home: true, hover: null, ...PLACE },
  { what: 'Docked, the ray on Leave VR', docked: true, home: true, hover: 'leave', ...PLACE },
  { what: 'Docked, a long name, no home base', docked: true, home: false, hover: null, ...LONG },
];

/** Dark and light grounds a world might put behind the panel. */
const GROUNDS = ['linear-gradient(160deg,#1a2030 0%,#39445c 55%,#6d5a4a 100%)', 'linear-gradient(160deg,#cfd8e6 0%,#f1ece2 60%,#d8c9b4 100%)'];

export async function showVrPanelPreview(doc: Document): Promise<void> {
  // With `&controllers=1`, the controllers' models instead (vrControllerPreview.ts), fetched only for that.
  const search = doc.defaultView?.location.search ?? '';
  if (new URLSearchParams(search).has('controllers')) {
    const { showVrControllerPreview } = await import('./vrControllerPreview');
    return showVrControllerPreview(doc, search);
  }
  await panelFaces();
  const measure = measureOnCanvas();
  const root = doc.createElement('div');
  root.id = 'webverse-vr-panel-preview';
  root.style.cssText = 'position:fixed;inset:0;z-index:2147483000;overflow:auto;background:#0e1016;color:#dfe3ea;font:14px/1.4 system-ui,sans-serif;padding:16px';
  const canvases: HTMLCanvasElement[] = [];
  for (const each of SHOWN) {
    const px = PANEL_PX[each.docked ? 'docked' : 'open'];
    const view: VrPanelView = { items: panelItems({ docked: each.docked, home: each.home }, measure), hover: each.hover, docked: each.docked, title: each.title, address: each.address };
    const label = doc.createElement('p');
    label.textContent = `${canvases.length}. ${each.what} — ${px.w} × ${px.h}`;
    label.style.cssText = 'margin:18px 0 6px';
    root.appendChild(label);
    const row = doc.createElement('div');
    row.style.cssText = 'display:flex;gap:12px;flex-wrap:wrap';
    for (const ground of GROUNDS) {
      const canvas = doc.createElement('canvas');
      canvas.width = px.w;
      canvas.height = px.h;
      // Shown at half its pixels, the size the sketch drew it.
      canvas.style.cssText = `width:${px.w / 2}px;height:${px.h / 2}px;padding:24px;background:${ground};border-radius:8px`;
      const c = canvas.getContext('2d');
      if (c) {
        if (each.docked) paintDocked(c, view);
        else paintOpen(c, view);
      }
      row.appendChild(canvas);
      canvases.push(canvas);
    }
    root.appendChild(row);
  }
  doc.body.appendChild(root);
  (doc.defaultView as (Window & { __webverseVrPanel?: unknown }) | null)!.__webverseVrPanel = {
    count: canvases.length,
    /** Picture `i` (two a state: dark ground, then light), without its ground, as a PNG. */
    png: (i: number): string => canvases[i]?.toDataURL('image/png') ?? '',
  };
}
