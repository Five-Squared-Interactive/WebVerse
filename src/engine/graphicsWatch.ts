// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A black, frozen tab must never happen. When the graphics card stops drawing
 * (the device or context is lost: a world heavier than the device can hold,
 * a driver reset), the visitor is told so in plain words and offered a reload,
 * or a reload at low quality (graphicsNotice.ts, fetched only then).
 *
 * The engine tries to bring the device back by itself, and when it does the
 * notice goes. A device lost a second time within a minute is not tried again:
 * a world too heavy for the device would lose it over and over, each time
 * uploading everything anew, and that is how a tab freezes. So drawing stops,
 * and the notice says the world is too heavy for this device.
 *
 * Frames can also simply stop, with no loss reported. While the page is shown,
 * frames missing for longer than GRAPHICS_STALL_MS are said too, and frames
 * coming back take the notice away.
 */
import type { GraphicsNotice, GraphicsTrouble } from './graphicsNotice';

/** How long frames may be missing, while the page is shown, before the visitor is told. */
export const GRAPHICS_STALL_MS = 8000;
/** A second loss within this long is not tried again. */
const LOST_AGAIN_MS = 60_000;
/** How often the frames are looked at. */
const LOOK_EVERY_MS = 1000;

interface Observes {
  add(callback: (value: unknown) => void): unknown;
  remove(observer: unknown): unknown;
}

export interface GraphicsWatchDeps {
  engine: {
    onContextLostObservable: Observes;
    onContextRestoredObservable: Observes;
    onEndFrameObservable: Observes;
    stopRenderLoop(): void;
  };
  doc: Document;
  now: () => number;
  /** Whether the page is being shown (a hidden tab draws nothing, rightly). */
  visible: () => boolean;
  /** Reloads the page, at low quality when asked. */
  reload: (lowQuality: boolean) => void;
  /** Calls `fn` every `ms`; returns the stop. Default: setInterval. */
  every?: (ms: number, fn: () => void) => () => void;
  /** How the notice is fetched. Default: its own chunk, fetched the first time it is needed. */
  notice?: () => Promise<{ createGraphicsNotice(doc: Document, reload: (low: boolean) => void): GraphicsNotice }>;
}

export function watchGraphics(deps: GraphicsWatchDeps): { dispose(): void } {
  const { engine, now } = deps;
  let lastFrame = now();
  let lastLost = -Infinity;
  let gaveUp = false;
  let showing: GraphicsTrouble | undefined;
  let notice: GraphicsNotice | undefined;
  let disposed = false;

  const show = (trouble: GraphicsTrouble): void => {
    showing = trouble;
    if (notice) return notice.show(trouble);
    void (deps.notice ?? (() => import('./graphicsNotice')))().then((m) => {
      if (disposed) return;
      notice ??= m.createGraphicsNotice(deps.doc, deps.reload);
      if (showing) notice.show(showing);
    });
  };
  const hide = (): void => {
    showing = undefined;
    notice?.hide();
  };

  const onLost = engine.onContextLostObservable.add(() => {
    const t = now();
    if (t - lastLost < LOST_AGAIN_MS) {
      // Lost again so soon: it would only be lost again. Drawing stops here.
      gaveUp = true;
      engine.stopRenderLoop();
      show('heavy');
    } else {
      show('lost');
    }
    lastLost = t;
  });
  const onRestored = engine.onContextRestoredObservable.add(() => {
    if (gaveUp) return;
    lastFrame = now();
    hide();
  });
  const onFrame = engine.onEndFrameObservable.add(() => {
    lastFrame = now();
    if (showing === 'stalled') hide();
  });
  const stopLooking = (deps.every ?? ((ms, fn) => {
    const id = setInterval(fn, ms);
    return () => clearInterval(id);
  }))(LOOK_EVERY_MS, () => {
    if (gaveUp || showing === 'lost' || showing === 'heavy') return;
    if (!deps.visible()) {
      lastFrame = now(); // a hidden page draws nothing, rightly; its silence is not a stall
      return;
    }
    if (showing !== 'stalled' && now() - lastFrame > GRAPHICS_STALL_MS) show('stalled');
  });

  return {
    dispose() {
      disposed = true;
      stopLooking();
      engine.onContextLostObservable.remove(onLost);
      engine.onContextRestoredObservable.remove(onRestored);
      engine.onEndFrameObservable.remove(onFrame);
      notice?.dispose();
    },
  };
}
