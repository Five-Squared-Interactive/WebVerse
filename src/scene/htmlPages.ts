// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The pages a world's scripts make and move — script-interface §7.1:
 * `HTMLEntity.Create`, `SetScreen`, `GetScreen`.
 *
 * A page a script makes is built as a declared one is (htmlEntity.ts) and
 * joins the world's surfaces, so its sandbox, its messages and its place are
 * handled as theirs are. This module is fetched beside the script engine, by
 * a world that has scripts. It imports types only: everything it runs that
 * the first paint also runs is handed to it, so that the bundler does not
 * move those modules out of the first paint's files to share them.
 *
 * What it must not do: let a script have more than its document could
 * declare. The address is held to the schemes a document may name and to the
 * client's rule about its own site; a rectangle is one or the call is
 * refused; nothing is read from the options but what the interface names, so
 * a script chooses no attribute of the frame; an id in use is never taken
 * over; and the number of pages is bounded, since each is a whole web page.
 *
 * A page made to let presses through (`passThrough`) is an overlay: a glare
 * or a tint drawn over the view. It is given less than any other page, never
 * more. It takes no pointer input at all, so every press, hover and turn of
 * the wheel goes to the world under it; it is no stop for the Tab key; and
 * the visitor's next press is never taken over it.
 */
import type { Scene } from '@babylonjs/core/scene';
import type { SerializableValue } from '../sandbox/sandboxTypes';
import type { VemlHtmlEntity } from '../veml/documentModel';
import type { EntityRegistry } from './entityRegistry';
import type { HtmlHost, HtmlSurface, ScreenRect } from './htmlEntity';

/** The most pages a world's scripts may have made at one time. */
export const HTML_SCRIPT_PAGES_MAX = 16;

/** `value` as a rectangle of the view (§4.6), or undefined: four finite numbers, width and height above zero. */
export function screenRectOf(value: unknown): ScreenRect | undefined {
  if (!Array.isArray(value) || value.length !== 4) return undefined;
  const [left, top, width, height] = value as unknown[];
  for (const n of [left, top, width, height]) if (typeof n !== 'number' || !Number.isFinite(n)) return undefined;
  return (width as number) > 0 && (height as number) > 0 ? [left as number, top as number, width as number, height as number] : undefined;
}

/** How long an ask for the visitor's next press over a page stands, in milliseconds (script-interface §7.2). */
export const PRESS_ASK_MS = 5000;
/** The most asks a world makes in any minute: past it an ask answers null at once. */
export const PRESS_ASKS_PER_MINUTE = 30;
/** A private marker so a page's tooling can find the layer that takes a press (not an API). */
export const HTML_PRESS_LAYER_ATTR = 'data-webverse-html-press';

/** Where on a page's surface a press was made: fractions of it from its top-left corner. */
export interface PressAt {
  x: number;
  y: number;
}

export interface HtmlPagesDeps {
  scene: Scene;
  registry: EntityRegistry;
  host: HtmlHost;
  /** The world's surfaces: a page made here joins them, and leaves them when its entity goes. */
  surfaces: HtmlSurface[];
  /** The world's own address, which a page's address is resolved against. */
  worldUrl: string;
  /** True for an address the world may not name: one on the client's own site, for a world from elsewhere. */
  refuses(url: string): boolean;
  /** Told when a surface is put on the screen or returned to the world. */
  screenChanged(surface: HtmlSurface): void;
  warn(message: string): void;
  /** Builds a page's surface, as a declared page's is built (htmlEntity.ts). */
  createSurface(entity: VemlHtmlEntity, scene: Scene, host: HtmlHost): HtmlSurface;
  /** The scheme a document may not name in `value`, or null (the reader's rule for every address). */
  badScheme(value: string): string | null;
  /** Gives a node its place, turn and size, as a declared entity's transform does (vemlTransform.ts). */
  applyVemlTransform: typeof import('./vemlTransform').applyVemlTransform;
  Vector3: typeof import('@babylonjs/core/Maths/math.vector').Vector3;
  /** Told when the client itself took the visitor's press over a page: a press on the world, made now. */
  pressTaken?(): void;
  /** Whether an event is the browser's own report of what the visitor did (default: its `isTrusted`). */
  trusted?(event: Event): boolean;
  now?(): number;
}

interface Xyz {
  x: number;
  y: number;
  z: number;
}

export interface HtmlPages {
  /** Make an html entity from plain-data options; its id, or null where none is made. */
  create(options: SerializableValue): string | null;
  /** Put the page of the world's own entity `id` on the view in `rect`, or (null) back in the world. */
  setScreen(id: string, rect: SerializableValue): boolean;
  /** The rectangle the page of the world's own entity `id` is drawn in, or null. */
  getScreen(id: string): SerializableValue;
  /**
   * Ask that the visitor's next press over the page of the world's own entity `id` be the world's
   * (script-interface §7.2). True once the ask stands: `done` is then called once, with where the press was made,
   * or null when the ask ended with none taken. False, and `done` never called, where no ask is made.
   */
  takeNextPress(id: string, done: (at: PressAt | null) => void): boolean;
  /** End the ask standing on the page of entity `id`; false when none stood there. */
  leaveNextPress(id: string): boolean;
}

export function createHtmlPages(deps: HtmlPagesDeps): HtmlPages {
  const { scene, registry, surfaces } = deps;
  const made = new Set<HtmlSurface>();
  /** The pages made to let presses through. */
  const through = new WeakSet<HtmlSurface>();

  /** The surface of an html entity that is the root world's own; an included document's is not. */
  const ownPage = (id: string): HtmlSurface | undefined => {
    const entity = registry.get(id);
    if (!entity?.rootNode || entity.included) return undefined;
    return surfaces.find((surface) => surface.mesh === entity.rootNode);
  };
  const vec = (value: SerializableValue | undefined, fallback: number): Xyz => {
    const v = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
    const n = (c: unknown): number => (typeof c === 'number' && Number.isFinite(c) ? c : fallback);
    return { x: n(v.x), y: n(v.y), z: n(v.z) };
  };

  // The visitor's next press over a page, taken for the world. The client cannot see a press made inside a page's
  // frame, and a page's word that one was made is only a message. So while a script asks, a layer of the client's
  // own lies over that one frame, with nothing drawn on it, and the next press there is the client's to see: the
  // browser's own report of it, on the client's own element. The page does not get that press.
  const doc = deps.host.document;
  const win = doc.defaultView;
  const now = deps.now ?? (() => Date.now());
  const trusted = deps.trusted ?? ((event: Event) => event.isTrusted);
  let ask: { surface: HtmlSurface; layer: HTMLElement; timer: ReturnType<typeof setTimeout>; frame: number; done: (at: PressAt | null) => void } | undefined;
  let asks: number[] = [];
  /** Whether the frame is drawn now, and the pointer free to press it. */
  const pressable = (surface: HtmlSurface): boolean => surface.iframe.isConnected && surface.iframe.style.display !== 'none' && surface.mesh.isEnabled() && !doc.pointerLockElement;
  const endAsk = (at: PressAt | null): void => {
    const ended = ask;
    if (!ended) return;
    ask = undefined;
    clearTimeout(ended.timer);
    win?.cancelAnimationFrame(ended.frame);
    ended.layer.remove();
    ended.done(at);
  };
  /** The layer kept exactly over the frame while the ask stands; the ask ends when the frame is no longer drawn. */
  const follow = (): void => {
    const a = ask;
    if (!a) return;
    const frame = a.surface.iframe;
    if (!frame.isConnected || frame.style.display === 'none' || !a.surface.mesh.isEnabled()) return endAsk(null);
    const s = a.layer.style;
    s.left = frame.style.left;
    s.top = frame.style.top;
    s.width = frame.style.width;
    s.height = frame.style.height;
    // While the pointer is held to turn the view, no press is over a page, and none is taken.
    s.display = doc.pointerLockElement ? 'none' : 'block';
    a.frame = win?.requestAnimationFrame(follow) ?? 0;
  };

  return {
    takeNextPress(id, done) {
      const surface = ownPage(id);
      if (!surface || ask || !win || through.has(surface) || !pressable(surface)) return false;
      const at = now();
      asks = asks.filter((t) => at - t < 60_000);
      if (asks.length >= PRESS_ASKS_PER_MINUTE) return false;
      asks.push(at);
      const layer = doc.createElement('div');
      layer.setAttribute(HTML_PRESS_LAYER_ATTR, surface.tag);
      const s = layer.style;
      s.position = 'fixed';
      s.margin = '0';
      s.padding = '0';
      s.border = '0';
      s.background = 'transparent';
      s.pointerEvents = 'auto';
      // The frame's own level, and after it in the page: over that frame, and under every control the client draws.
      s.zIndex = surface.iframe.style.zIndex;
      s.touchAction = 'none';
      layer.addEventListener('pointerdown', (event) => {
        // Only what the browser itself reports of the visitor counts: an event made by any script is not a press.
        if (!trusted(event) || ask?.layer !== layer) return;
        event.preventDefault();
        event.stopPropagation();
        const box = layer.getBoundingClientRect();
        const share = (v: number, size: number): number => (size > 0 ? Math.max(0, Math.min(1, v / size)) : 0);
        deps.pressTaken?.();
        endAsk({ x: share(event.clientX - box.left, box.width), y: share(event.clientY - box.top, box.height) });
      });
      doc.body.appendChild(layer);
      ask = { surface, layer, done, timer: setTimeout(() => endAsk(null), PRESS_ASK_MS), frame: 0 };
      follow();
      return true;
    },
    leaveNextPress(id) {
      if (!ask || ask.surface !== ownPage(id)) return false;
      endAsk(null);
      return true;
    },
    create(options) {
      if (!options || typeof options !== 'object' || Array.isArray(options) || made.size >= HTML_SCRIPT_PAGES_MAX) return null;
      const given = options as Record<string, SerializableValue>;
      const own = (key: string): SerializableValue | undefined => (Object.prototype.hasOwnProperty.call(given, key) ? given[key] : undefined);
      const raw = own('url');
      if (typeof raw !== 'string' || raw.length === 0 || deps.badScheme(raw) !== null) return null;
      let resolved: string;
      try {
        resolved = new URL(raw, deps.worldUrl).href;
      } catch {
        return null;
      }
      const asked = own('screen');
      const screen = asked == null ? undefined : screenRectOf(asked);
      if (asked != null && !screen) return null;
      const passes = own('passThrough');
      if (passes != null && typeof passes !== 'boolean') return null;
      const givenId = own('id');
      const id = typeof givenId === 'string' && givenId.length > 0 ? givenId : crypto.randomUUID();
      // An id in use is some other entity's, a declared page's included: it is not taken over.
      if (registry.get(id)) {
        deps.warn(`[webverse] html: the id '${id}' is already in use by another entity, which is kept — no page was made`);
        return null;
      }
      const givenTag = own('tag');
      const tag = typeof givenTag === 'string' && givenTag.length > 0 ? givenTag : id;
      // The client's own signed-in pages are refused to a script as they are to a document.
      if (deps.refuses(resolved)) {
        deps.warn(`[webverse] html '${tag}': ${resolved} is on this page's own site, and is not shown`);
        return null;
      }
      const onMessage = own('onMessage');
      const surface = deps.createSurface(
        {
          type: 'html',
          id,
          tag,
          url: { raw, resolved },
          ...(typeof onMessage === 'string' && onMessage.length > 0 ? { onMessage } : {}),
          ...(screen ? { screen } : {}),
          children: [],
          placementSockets: [],
        },
        scene,
        deps.host,
      );
      const rotation = (own('rotation') && typeof own('rotation') === 'object' ? own('rotation') : {}) as Record<string, unknown>;
      const turn = (c: unknown, fallback: number): number => (typeof c === 'number' && Number.isFinite(c) ? c : fallback);
      deps.applyVemlTransform(
        surface.mesh,
        {
          kind: 'sizetransform',
          position: vec(own('position'), 0),
          rotation: { x: turn(rotation.x, 0), y: turn(rotation.y, 0), z: turn(rotation.z, 0), w: turn(rotation.w, 1) },
          size: vec(own('size'), 1),
        },
        // The surface is a quad one meter square, as a declared page's is.
        { allowScale: true, allowSize: true, originalSize: () => new deps.Vector3(1, 1, 1) },
      );
      // On the screen the quad is not where the page is, so it is not drawn.
      if (screen) surface.mesh.isVisible = false;
      if (passes === true) {
        through.add(surface);
        // The client gives a page the pointer back each time the visitor stops looking around: not this one.
        surface.setInteractive = () => {};
        surface.iframe.style.pointerEvents = 'none';
        surface.iframe.tabIndex = -1;
      }
      const parent = own('parent');
      const parentEntity = typeof parent === 'string' ? registry.get(parent) : undefined;
      surface.mesh.parent = parentEntity && !parentEntity.isDisposed() ? (parentEntity.rootNode ?? null) : null;
      registry.register({ id, tag, type: 'html', rootNode: surface.mesh, materials: [surface.material] });
      made.add(surface);
      surfaces.push(surface);
      surface.mesh.onDisposeObservable.add(() => {
        made.delete(surface);
        const at = surfaces.indexOf(surface);
        if (at >= 0) surfaces.splice(at, 1);
      });
      if (surface.screen) deps.screenChanged(surface);
      return id;
    },
    setScreen(id, rect) {
      const to = rect === null ? null : screenRectOf(rect);
      const surface = to === undefined ? undefined : ownPage(id);
      if (!surface) return false;
      surface.screen = to as ScreenRect | null;
      surface.mesh.isVisible = !to;
      deps.screenChanged(surface);
      return true;
    },
    getScreen(id) {
      const rect = ownPage(id)?.screen;
      return rect ? [...rect] : null;
    },
  };
}
