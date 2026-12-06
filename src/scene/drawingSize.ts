// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The size the client draws at.
 *
 * The engine measures the canvas when it is told to. A canvas whose own box
 * changes while the window does not (a frame laid out late, a page around
 * it that moves) would otherwise keep the size it was last measured at, so
 * the engine is told both when the window resizes and when the canvas's box
 * changes.
 *
 * Some passes are drawn at a fraction of the drawing size (a quarter, a
 * half), and a canvas a pixel or two across leaves them none: the GPU
 * refuses a texture of no size, and every frame drawn with one fails. Such a
 * frame is not drawn; the loop goes on, and drawing starts again once the
 * canvas has room.
 */

/** The smallest width and height drawn: a pass at a quarter of it still has a pixel. */
export const MIN_DRAWN_PX = 4;

/** What this needs of the engine. */
export interface DrawingEngine {
  resize(): void;
  getRenderWidth(useScreen?: boolean): number;
  getRenderHeight(useScreen?: boolean): number;
}

/** Tell `engine` its size whenever the window or `canvas`'s box changes. Returns what stops it. */
export function watchDrawingSize(engine: DrawingEngine, canvas: Element, win: Window): () => void {
  const onResize = (): void => engine.resize();
  win.addEventListener('resize', onResize);
  const Observer = (win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  const observer = typeof Observer === 'function' ? new Observer(onResize) : undefined;
  observer?.observe(canvas);
  return () => {
    win.removeEventListener('resize', onResize);
    observer?.disconnect();
  };
}

/** A frame drawn slower than this is measured in the page's performance timeline. */
export const SLOW_DRAW_MS = 1000;

/**
 * Draw `scene`'s frame. A frame that takes longer than a second (shaders
 * built the first time they are drawn, as a rule) is measured in the page's
 * performance timeline as `webverse:slow-draw`, for a slow start to be read.
 */
export function renderTimed(scene: { render(): void }): void {
  const start = performance.now();
  scene.render();
  const took = performance.now() - start;
  if (took < SLOW_DRAW_MS) return;
  try {
    performance.measure('webverse:slow-draw', { start, duration: took });
  } catch {
    // No timeline here: nothing to measure.
  }
}

/** Whether to draw this frame: no while the drawing size is under 4×4. `say` is told once each time that changes. */
export function drawingGate(engine: DrawingEngine, say: (line: string) => void): () => boolean {
  let held = false;
  return () => {
    const width = engine.getRenderWidth(true);
    const height = engine.getRenderHeight(true);
    const small = width < MIN_DRAWN_PX || height < MIN_DRAWN_PX;
    if (small !== held) {
      held = small;
      say(small ? `[webverse] the canvas is ${width}×${height}: not drawing until it is 4×4` : `[webverse] the canvas is ${width}×${height}: drawing`);
    }
    return !small;
  };
}
