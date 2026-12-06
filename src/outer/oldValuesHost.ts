// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * WebVerse's side of moving what visitors saved at StraightFour's address,
 * from before StraightFour ran with no rights, into what WebVerse keeps for
 * it now (hostAreas.ts).
 *
 * At each start, outside any frame, WebVerse embeds migrate.html from
 * StraightFour's address, hidden, with scripts and its own origin and
 * nothing else, and sends it a start with a fresh nonce. What the page hands
 * back is a stranger's data: each value is checked against the same key
 * shapes and caps the page uses (tooling/migration-page.js), filed in its
 * area never over one WebVerse already keeps, and read back. WebVerse then
 * says, with the same nonce, which it filed and which it skipped because it
 * had one, and the page removes them. With nothing there, the page answers
 * at once and the frame is gone.
 */
import { movedArea, MIGRATION_CAPS } from '../../tooling/migration-page.js';
import type { HostAreas } from './hostAreas';

/** What WebVerse filed of what it was handed, and what it skipped because it already had one. */
export interface Filed {
  filed: string[];
  skipped: string[];
}

/**
 * File `values` as a stranger's: only keys of a moved shape, only text within
 * the cap, never over a value `read` finds, each read back after it is kept.
 */
export function fileOldValues(values: unknown, areas: HostAreas, read: (area: string, key: string) => string | null): Filed {
  const out: Filed = { filed: [], skipped: [] };
  if (values === null || typeof values !== 'object' || Array.isArray(values)) return out;
  for (const [key, value] of Object.entries(values as Record<string, unknown>)) {
    const area = movedArea(key);
    if (area === null || typeof value !== 'string' || value.length > MIGRATION_CAPS.value) continue;
    if (read(area, key) !== null) {
      out.skipped.push(key);
      continue;
    }
    areas.write(true, area, key, value);
    if (read(area, key) === value) out.filed.push(key);
  }
  return out;
}

/** The page's name at StraightFour's address. */
export const MIGRATION_PAGE = 'migrate.html';

/**
 * Embed migrate.html from `frameBase` (StraightFour's folder), start it with
 * `nonce()`, file what it hands back, acknowledge, and remove it. Says
 * 'done', or 'gave up' when the page has not finished within `timeoutMs`
 * (nothing is removed there then, and the next start asks again).
 */
export function migrateOldValues(o: {
  win: Window;
  doc: Document;
  frameBase: string;
  areas: HostAreas;
  read: (area: string, key: string) => string | null;
  nonce: () => string;
  timeoutMs?: number;
}): Promise<'done' | 'gave up'> {
  const frameOrigin = new URL(o.frameBase).origin;
  const nonce = o.nonce();
  const frame = o.doc.createElement('iframe');
  frame.setAttribute('data-migration', '');
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.display = 'none';
  frame.src = new URL(MIGRATION_PAGE, o.frameBase).href;
  return new Promise((resolve) => {
    let handed = false;
    const finish = (how: 'done' | 'gave up'): void => {
      o.win.clearTimeout(timer);
      o.win.removeEventListener('message', onMessage);
      frame.remove();
      resolve(how);
    };
    const onMessage = (e: MessageEvent): void => {
      if (e.source !== frame.contentWindow || e.origin !== frameOrigin) return;
      const d = e.data as { type?: unknown; nonce?: unknown; values?: unknown } | null;
      if (d === null || typeof d !== 'object' || d.nonce !== nonce) return;
      if (d.type === 'old-values' && !handed) {
        handed = true;
        const { filed, skipped } = fileOldValues(d.values, o.areas, o.read);
        frame.contentWindow?.postMessage({ type: 'old-values-filed', nonce, filed, skipped }, frameOrigin);
      } else if (d.type === 'old-values-done' && handed) finish('done');
    };
    const timer = o.win.setTimeout(() => finish('gave up'), o.timeoutMs ?? 20_000);
    o.win.addEventListener('message', onMessage);
    frame.addEventListener('load', () => frame.contentWindow?.postMessage({ type: 'old-values-start', nonce }, frameOrigin));
    o.doc.body.appendChild(frame);
  });
}
