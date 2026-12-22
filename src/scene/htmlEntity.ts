// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The `html` entity — VEML 4.0 §4.6, the whole of VEML's 2D UI story.
 *
 * An embedded web surface: a sandboxed browsing context on a quad in the
 * entity's local XY plane, facing +Z, sized by the transform. A browser cannot
 * paint a live iframe into a WebGL texture, so the realization is in two
 * halves that move together:
 *
 *  - the QUAD, a plane mesh in the scene (what the world sees: it occludes,
 *    it is where the panel is, it carries the transform), and
 *  - the IFRAME, a DOM element over the canvas that follows the quad's
 *    projection every frame — hidden when the quad is behind the viewer or
 *    off the canvas. The page is drawn by the browser at full fidelity and is
 *    usable with the pointer. What this cannot do is sit behind a wall: a quad
 *    occluded by scene geometry still shows its page (recorded in deviations).
 *
 * The iframe is the capability boundary §4.6 names: `sandbox` without
 * `allow-same-origin`, so the page is a null origin with standard web
 * sandboxing and none of the world's capabilities; a world script cannot reach
 * into it, nor it into the sandbox. Its only way to speak is `postMessage`,
 * which the session turns into the entity's `on-message` action.
 *
 * Pointer events: the page's while the pointer is free, the canvas's while it
 * is locked (so mouse-look over a panel keeps working).
 *
 * A surface may instead sit on the screen (`screen`, §4.6): the same frame,
 * placed in a rectangle of the view and not at its quad. Only the rectangle
 * is kept here. The placing is htmlScreen.ts's, fetched by a world that has
 * such a surface, and until it arrives the surface is hidden.
 */
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { Vector3, Matrix } from '@babylonjs/core/Maths/math.vector';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Viewport } from '@babylonjs/core/Maths/math.viewport';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import type { VemlHtmlEntity } from '../veml/documentModel';
import { StandardMaterial } from '../engine/shaderImports';
import { HTML_MESSAGE_MAX_CHARS, type OutgoingLimiter } from './htmlMessageLimit';

/** The `sandbox` flags: scripts and forms, never the embedder's origin. */
export const HTML_SANDBOX = 'allow-scripts allow-forms';
/** A private marker so a page's tooling can find the surfaces (not an API). */
export const HTML_SURFACE_ATTR = 'data-webverse-html-surface';
/**
 * The stacking level a page in the world is drawn on. A page on the screen
 * is one level above it (htmlScreen.ts), and every control the client draws
 * is higher than both, so no page covers one or takes a press meant for it.
 */
export const HTML_WORLD_LAYER = '5';

/** A rectangle of the view (§4.6): left, top, width and height as fractions of it, from its top-left corner. */
export type ScreenRect = readonly [number, number, number, number];

export interface HtmlHost {
  document: Document;
}

export interface HtmlQuad {
  mesh: Mesh;
  material: StandardMaterial;
}

export interface HtmlSurface extends HtmlQuad {
  readonly tag: string;
  readonly iframe: HTMLIFrameElement;
  /** The action the entity's `on-message` names, if any. */
  readonly onMessage?: string;
  /**
   * The rectangle of the view the surface is drawn in, or null for a surface in the world. Whoever sets it tells
   * htmlScreen.ts, which then places the surface; a surface on the screen that it has not yet taken up is hidden.
   */
  screen: ScreenRect | null;
  /**
   * Place the iframe over the quad's projection onto a canvas of `width`×`height`
   * CSS pixels whose top-left is at (`offsetX`, `offsetY`) in the page. Hides it
   * when the quad is behind the camera or entirely off the canvas, and when its
   * entity is hidden.
   */
  project(camera: Camera, width: number, height: number, offsetX?: number, offsetY?: number): void;
  /** Whether the page receives pointer events (false while the pointer is locked). */
  setInteractive(interactive: boolean): void;
  /** True when `source` is this surface's browsing context (a `message` event's source). */
  isFrom(source: unknown): boolean;
  /** Whether this surface's page has loaded and is still here, so a message to it would arrive. */
  isReady(): boolean;
  /** Send `data` to this surface's page as a `message` event; false when it is not ready. */
  post(data: unknown): boolean;
  dispose(): void;
}

/** The most a world's message to a page may hold, in characters of its JSON form: what a page's may. */
export const HTML_POST_MAX_CHARS = HTML_MESSAGE_MAX_CHARS;

/**
 * A world's message to the page of one of its html entities (script-interface §7): sent to that entity's surface
 * alone, and refused for an entity an include brought, an entity with no page, a page not yet loaded, a message
 * over the size bound, or a world over `limit`. One limit serves all of a world's pages, so more panels do not
 * buy a world more messages a second.
 */
export function postToHtmlPage(
  entity: { rootNode?: unknown; included?: boolean } | undefined,
  surfaces: readonly HtmlSurface[],
  data: unknown,
  warn: (message: string) => void,
  limit: OutgoingLimiter,
  now: number = performance.now(),
): boolean {
  if (!entity?.rootNode || entity.included) return false;
  const surface = surfaces.find((s) => s.mesh === entity.rootNode);
  if (!surface) return false;
  let size = 0;
  try {
    size = JSON.stringify(data ?? null).length;
  } catch {
    return false;
  }
  if (size > HTML_POST_MAX_CHARS) {
    warn(`[webverse] PostMessage: a message over ${HTML_POST_MAX_CHARS} characters is not sent`);
    return false;
  }
  if (!surface.isReady() || !limit.admit(now, size)) return false;
  return surface.post(data);
}

/** The quad alone — what a DOM-less embedder still gets. */
export function createHtmlQuad(entity: VemlHtmlEntity, scene: Scene): HtmlQuad {
  const tag = entity.tag ?? 'html';
  const mesh = CreatePlane(`html:${tag}`, { size: 1 }, scene);
  const material = new StandardMaterial(`html:${tag}:mat`, scene);
  // A dark, slightly translucent slab: visible where the panel is from any
  // angle, and unobtrusive under the page the iframe draws over it.
  material.emissiveColor = new Color3(0.08, 0.09, 0.11);
  material.disableLighting = true;
  material.backFaceCulling = false;
  material.alpha = 0.85;
  mesh.material = material;
  mesh.isPickable = false;
  return { mesh, material };
}

const CORNERS = [
  new Vector3(-0.5, -0.5, 0),
  new Vector3(0.5, -0.5, 0),
  new Vector3(0.5, 0.5, 0),
  new Vector3(-0.5, 0.5, 0),
];

export function createHtmlSurface(entity: VemlHtmlEntity, scene: Scene, host: HtmlHost): HtmlSurface {
  const quad = createHtmlQuad(entity, scene);
  const tag = entity.tag ?? 'html';
  const doc = host.document;

  const iframe = doc.createElement('iframe');
  iframe.setAttribute('sandbox', HTML_SANDBOX);
  iframe.setAttribute('referrerpolicy', 'no-referrer');
  iframe.setAttribute(HTML_SURFACE_ATTR, tag);
  iframe.setAttribute('title', tag);
  if (entity.url?.resolved) iframe.setAttribute('src', entity.url.resolved);
  // Until the page's own load, the frame's window is the blank one it starts with, and a message would be lost
  // there; a frame with no page never loads one.
  let pageLoaded = false;
  if (entity.url?.resolved) iframe.addEventListener('load', () => (pageLoaded = true));
  const s = iframe.style;
  s.position = 'fixed';
  s.left = '0px';
  s.top = '0px';
  s.width = '0px';
  s.height = '0px';
  s.border = '0';
  s.margin = '0';
  s.padding = '0';
  s.background = 'transparent';
  s.display = 'none';
  s.pointerEvents = 'auto';
  s.zIndex = HTML_WORLD_LAYER;
  doc.body.appendChild(iframe);

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    iframe.remove();
    if (!quad.mesh.isDisposed()) quad.mesh.dispose(false, true);
  };
  // Registry disposal goes through the mesh; the iframe must go with it.
  quad.mesh.onDisposeObservable.add(() => {
    if (!disposed) {
      disposed = true;
      iframe.remove();
    }
  });

  const world = new Vector3();
  const view = new Vector3();
  const screen = new Vector3();
  const identity = Matrix.Identity();

  const surface: HtmlSurface = {
    ...quad,
    tag,
    iframe,
    onMessage: entity.onMessage,
    screen: entity.screen ?? null,
    project(camera, width, height, offsetX = 0, offsetY = 0) {
      if (disposed) return;
      // A hidden entity shows no page; nor does a surface on the screen, whose place is not the quad's.
      if (surface.screen || !quad.mesh.isEnabled()) {
        s.display = 'none';
        return;
      }
      const worldMatrix = quad.mesh.computeWorldMatrix(true);
      const viewMatrix = camera.getViewMatrix();
      // The given camera's own view and projection: with a world's camera drawing too, the scene's last transform
      // may be that camera's.
      const transform = camera.getTransformationMatrix();
      const viewport = new Viewport(0, 0, width, height);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const corner of CORNERS) {
        Vector3.TransformCoordinatesToRef(corner, worldMatrix, world);
        // Left-handed view space looks down +z: a corner at or behind the eye
        // has no projection — hide rather than draw a mirrored rectangle.
        Vector3.TransformCoordinatesToRef(world, viewMatrix, view);
        if (view.z <= camera.minZ) {
          s.display = 'none';
          return;
        }
        Vector3.ProjectToRef(world, identity, transform, viewport, screen);
        if (screen.x < minX) minX = screen.x;
        if (screen.y < minY) minY = screen.y;
        if (screen.x > maxX) maxX = screen.x;
        if (screen.y > maxY) maxY = screen.y;
      }
      // Clip to the canvas; hide when nothing is left.
      const left = Math.max(0, minX);
      const top = Math.max(0, minY);
      const right = Math.min(width, maxX);
      const bottom = Math.min(height, maxY);
      if (right - left < 1 || bottom - top < 1) {
        s.display = 'none';
        return;
      }
      s.display = 'block';
      s.left = `${offsetX + left}px`;
      s.top = `${offsetY + top}px`;
      s.width = `${right - left}px`;
      s.height = `${bottom - top}px`;
    },
    setInteractive(interactive) {
      s.pointerEvents = interactive ? 'auto' : 'none';
    },
    isFrom(source) {
      return source !== null && source !== undefined && source === iframe.contentWindow;
    },
    isReady() {
      return !disposed && pageLoaded && !!iframe.contentWindow;
    },
    post(data) {
      const page = iframe.contentWindow;
      if (disposed || !page || !pageLoaded) return false;
      // The page is sandboxed without its own origin, so it can only be addressed as any origin. The message goes
      // to this frame's window alone, whatever address the page has reached.
      page.postMessage(data, '*');
      return true;
    },
    dispose,
  };
  return surface;
}
