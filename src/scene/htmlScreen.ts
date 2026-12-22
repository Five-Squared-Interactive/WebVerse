// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * `html` surfaces on the screen — VEML 4.0 §4.6 `screen`.
 *
 * A surface on the screen is the frame every `html` entity has, placed in a
 * rectangle of the view and not over its quad. This module places it, and
 * keeps the keyboard from a page that was not given it. It is fetched only by
 * a world that has such a surface, and it imports types only, so that
 * nothing the first paint runs is moved out of the first paint's files.
 *
 * What it must not do: give a frame anything an in-world surface lacks. The
 * frame, its sandbox and its messages are htmlEntity.ts's and are not touched
 * here; only its place and its stacking level change, and the level stays
 * under every control the client draws.
 *
 * The keyboard. A frame's page can take focus by itself, and the keys then go
 * to it and not to the world. The client cannot read a press inside a frame,
 * so it judges by what it can see:
 *  - focus that moves to a page on the screen while the pointer is not over
 *    it, and not by the Tab key, is taken back;
 *  - any press outside a page returns the keyboard to the world, which no
 *    page can prevent, since the client's controls are drawn over every page.
 * Once the visitor has used touch or a pen, focus is left alone: a tap in a
 * frame is not seen from outside it, and taking focus back would undo it.
 */
import type { HtmlHost, HtmlSurface, ScreenRect } from './htmlEntity';

/**
 * The stacking level of a page on the screen: one above a page in the world
 * (`HTML_WORLD_LAYER`), and under every control the client draws.
 */
export const HTML_SCREEN_LAYER = '6';

/** How long after a Tab press focus arriving in a page counts as the visitor's own move, in ms. */
const TAB_REACH_MS = 500;

/**
 * Place a frame in the part of `rect` that is inside a view of `width`×`height` CSS pixels whose top-left is at
 * (`offsetX`, `offsetY`); hidden when none of it is inside.
 */
export function placeOnScreen(style: CSSStyleDeclaration, rect: ScreenRect, width: number, height: number, offsetX: number, offsetY: number): void {
  const left = Math.max(0, Math.min(1, rect[0])) * width;
  const top = Math.max(0, Math.min(1, rect[1])) * height;
  const right = Math.max(0, Math.min(1, rect[0] + rect[2])) * width;
  const bottom = Math.max(0, Math.min(1, rect[1] + rect[3])) * height;
  if (right - left < 1 || bottom - top < 1) {
    style.display = 'none';
    return;
  }
  style.display = 'block';
  style.left = `${offsetX + left}px`;
  style.top = `${offsetY + top}px`;
  style.width = `${right - left}px`;
  style.height = `${bottom - top}px`;
}

export interface HtmlScreens {
  /**
   * Take up a surface whose `screen` was just set or cleared: one on the screen is placed in its rectangle from
   * now on and its focus watched; one back in the world is placed over its quad again and let go.
   */
  adopt(surface: HtmlSurface): void;
  dispose(): void;
}

export function createHtmlScreens(host: HtmlHost): HtmlScreens {
  const doc = host.document;
  const win = doc.defaultView;
  /** Each surface this module places, with the stacking level it had in the world. */
  const taken = new WeakMap<HtmlSurface, string>();
  /** Each page on the screen, with whether the pointer is over it. */
  const watched = new Map<HTMLIFrameElement, { over: boolean; enter: () => void; leave: () => void }>();
  let touched = false;
  let tabAt = -Infinity;
  let disposed = false;

  const focused = (): HTMLIFrameElement | undefined => {
    const active = doc.activeElement;
    return active && watched.has(active as HTMLIFrameElement) ? (active as HTMLIFrameElement) : undefined;
  };
  const takeBack = (frame: HTMLIFrameElement): void => {
    frame.blur();
    win?.focus();
  };

  // The window blurs when focus moves into a frame. The active element is the frame only after the event.
  const onBlur = (): void => {
    win?.setTimeout(() => {
      if (disposed || touched) return;
      const frame = focused();
      if (!frame) return;
      const state = watched.get(frame)!;
      const overIt = state.over || frame.matches(':hover');
      if (!overIt && performance.now() - tabAt > TAB_REACH_MS) takeBack(frame);
    }, 0);
  };
  // A press the client sees is outside every frame: the keyboard is the world's again.
  const onPress = (ev: Event): void => {
    const kind = (ev as PointerEvent).pointerType;
    if (kind === 'touch' || kind === 'pen') touched = true;
    const frame = focused();
    if (frame) takeBack(frame);
  };
  const onKey = (ev: Event): void => {
    if ((ev as KeyboardEvent).key === 'Tab') tabAt = performance.now();
  };
  win?.addEventListener('blur', onBlur);
  win?.addEventListener('pointerdown', onPress, true);
  win?.addEventListener('keydown', onKey, true);

  const release = (frame: HTMLIFrameElement): void => {
    const state = watched.get(frame);
    if (!state) return;
    frame.removeEventListener('mouseenter', state.enter);
    frame.removeEventListener('mouseleave', state.leave);
    watched.delete(frame);
  };

  /** From now on the surface is placed here while it is on the screen, and by its own projection while it is not. */
  const takeOver = (surface: HtmlSurface): void => {
    if (taken.has(surface)) return;
    const style = surface.iframe.style;
    taken.set(surface, style.zIndex);
    const overQuad = surface.project;
    surface.project = (camera, width, height, offsetX = 0, offsetY = 0) => {
      const rect = surface.screen;
      if (!rect) overQuad(camera, width, height, offsetX, offsetY);
      // A hidden entity shows no page, wherever its surface is.
      else if (!surface.mesh.isEnabled()) style.display = 'none';
      else placeOnScreen(style, rect, width, height, offsetX, offsetY);
    };
  };

  return {
    adopt(surface) {
      if (disposed) return;
      const frame = surface.iframe;
      takeOver(surface);
      // On the screen the quad is not where the page is, so it is not drawn; its children still are.
      surface.mesh.isVisible = !surface.screen;
      frame.style.zIndex = surface.screen ? HTML_SCREEN_LAYER : taken.get(surface)!;
      // A surface that went back to the world, or whose world was left while this module was on its way.
      if (!surface.screen || !frame.isConnected) {
        release(frame);
        return;
      }
      if (watched.has(frame)) return;
      const state = { over: false, enter: (): void => void (state.over = true), leave: (): void => void (state.over = false) };
      frame.addEventListener('mouseenter', state.enter);
      frame.addEventListener('mouseleave', state.leave);
      watched.set(frame, state);
      // A frame that left the page is no longer anyone's to watch.
      surface.mesh.onDisposeObservable.add(() => release(frame));
    },
    dispose() {
      disposed = true;
      win?.removeEventListener('blur', onBlur);
      win?.removeEventListener('pointerdown', onPress, true);
      win?.removeEventListener('keydown', onKey, true);
      for (const frame of [...watched.keys()]) release(frame);
    },
  };
}
