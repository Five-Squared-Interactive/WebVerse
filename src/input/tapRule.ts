// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What a tap is, on a touch screen: a touch that lifts close to where it
 * started, soon. A touch on the world is either looking around or a tap, and
 * which is known only when it lifts, so a tap is taken then, at the point it
 * started. Each finger is its own, and a cancelled touch is forgotten. One rule
 * for every part of the client a tap can press: a world's script, and its
 * doors.
 */

/** A touch that lifts within this distance of where it started, in CSS px, may be a tap. */
export const TAP_SLOP_PX = 10;
/** A touch held longer than this, in ms, is not a tap. */
export const TAP_MAX_MS = 400;

/** The fields of a pointer event the rule reads. */
export interface TapPointer {
  readonly pointerId: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly timeStamp: number;
}

export interface TapTracker {
  /** A finger went down. */
  down(p: TapPointer): void;
  /** A finger lifted: where its tap was, or null when it was not a tap. */
  up(p: TapPointer): { x: number; y: number } | null;
  /** The browser took the touch back (a scroll, a gesture): it is forgotten. */
  cancel(p: Pick<TapPointer, 'pointerId'>): void;
  clear(): void;
}

export function createTapTracker(): TapTracker {
  const touches = new Map<number, { x: number; y: number; t: number }>();
  return {
    down(p) {
      touches.set(p.pointerId, { x: p.offsetX, y: p.offsetY, t: p.timeStamp });
    },
    up(p) {
      const start = touches.get(p.pointerId);
      touches.delete(p.pointerId);
      if (!start) return null;
      if (Math.hypot(p.offsetX - start.x, p.offsetY - start.y) > TAP_SLOP_PX) return null;
      if (p.timeStamp - start.t > TAP_MAX_MS) return null;
      return { x: start.x, y: start.y };
    },
    cancel(p) {
      touches.delete(p.pointerId);
    },
    clear() {
      touches.clear();
    },
  };
}
