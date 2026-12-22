// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The marks profile (specs/veml/profiles/marks.md; script-interface §10):
 * what each line, set of points and label is, and the rules on making and
 * changing one.
 *
 * This module holds every mark as plain data and decides every call: what a
 * document's element says, what a script may set, the ranges, the bounds on
 * how many there may be. A mark a document declares and one a script makes
 * are the same thing here. Drawing is the code-split marks chunk's, loaded
 * with the first mark and never before; it reads the marks from here every
 * frame, so a change a script makes in a frame callback is drawn in that
 * frame.
 *
 * This module is itself fetched only for a world that declares the profile.
 * A mark is never registered as an entity: nothing collides with one, stands
 * on one or selects one.
 */
import { parseColor } from '@fivesqd/veml-parse';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { EntityRegistry } from '../entityRegistry';
import type { WorldFrame } from '../worldFrame';
import type { LabelAnchor } from './marksMaths';
import type { PointsFile } from './pointsFile';

export type MarkKind = 'line' | 'points' | 'label';
export type Rgba = [number, number, number, number];

export const LINE_WIDTH = { min: 0.5, max: 32, default: 1 } as const;
export const LINE_DASH = { min: 1, max: 1024 } as const;
export const POINT_SIZE = { min: 1, max: 64, default: 2 } as const;
export const LABEL_SIZE = { min: 6, max: 96, default: 14 } as const;
/** The most of a label's text that is drawn. */
export const LABEL_TEXT_MAX = 256;
/** The bounds this client draws within (profiles/marks.md: "A shell MAY bound"). */
export const MARK_LIMITS = { marks: 4096, linePoints: 100_000, setPoints: 500_000 } as const;
const WHITE: Rgba = [1, 1, 1, 1];
const ANCHORS: ReadonlySet<string> = new Set(['above', 'below', 'left', 'right', 'center']);

/** What carries a mark: the world's own axes, a node a document's entity was built as, or one of the document's entities by id. */
export type MarkCarrier = { kind: 'world' } | { kind: 'node'; node: TransformNode } | { kind: 'entity'; id: string };

interface MarkCommon {
  readonly id: string;
  carrier: MarkCarrier;
  occluded: boolean;
  visible: boolean;
  /** 0 to 1, over the whole mark: multiplied with the alpha of its colour, and of each point's own. */
  opacity: number;
  /** Whether its colour is added to what is behind it, in place of covering it. */
  additive: boolean;
  /** Bumped when what is drawn from buffers or a texture changes: points, a dash pattern's length, text. */
  shape: number;
}
export interface LineState extends MarkCommon {
  kind: 'line';
  /** Three numbers a point, in the carrier's own coordinates. */
  points: Float64Array;
  closed: boolean;
  color: Rgba;
  width: number;
  /** 0 is a solid line. */
  dash: number;
  gap: number;
}
export interface PointsState extends MarkCommon {
  kind: 'points';
  points: Float64Array;
  /** Four numbers a point, an alpha below 0 for a point with no colour of its own; null where no point has one. */
  colors: Float32Array | null;
  sizes: Float32Array | null;
  color: Rgba;
  size: number;
  atInfinity: boolean;
  /** Whether each point fades from its whole colour at the middle to nothing at its rim, in place of a flat disc. */
  soft: boolean;
}
export interface LabelState extends MarkCommon {
  kind: 'label';
  text: string;
  point: [number, number, number];
  color: Rgba;
  size: number;
  anchor: LabelAnchor;
}
export type MarkState = LineState | PointsState | LabelState;

/** What the drawing side needs; it disposes with the world. */
export interface MarksRealizer {
  dispose(): void;
}

export interface WorldMarksDeps {
  /** Whether `id` names a loaded entity of the calling document (not one an include brought). */
  ownsEntity(id: string): boolean;
  /** Loads the drawing side, handed the marks to read each frame. */
  load(states: () => readonly MarkState[]): Promise<MarksRealizer>;
  /** The points of the glTF file at `src`, resolved against the world's address. */
  fetchPoints(src: string, integrity: string | undefined, most: number): Promise<PointsFile | { refused: string }>;
  warn(message: string): void;
}

export interface WorldMarks {
  /** A mark a document declares: its element's attributes, and the node of the entity that carries it (null in `environment`). */
  declare(kind: MarkKind, attributes: Readonly<Record<string, string>>, node: TransformNode | null): void;
  /** A mark a script makes: its id, or null for options that cannot be read or past the bound. */
  create(kind: string, options: unknown): string | null;
  /** One call on a mark, by name, with its arguments as plain data. */
  call(id: string, method: string, args: readonly unknown[]): boolean;
  /** Removes a mark whose carrier is gone. */
  drop(id: string): void;
  states(): readonly MarkState[];
  /** Whether the drawing side was ever asked for. */
  loaded(): boolean;
  dispose(): void;
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A list of numbers as a document writes one: separated by spaces, commas or both. Null where something is not a number. */
function numberList(raw: string): { values: number[]; clean: boolean } {
  const values: number[] = [];
  let clean = true;
  for (const token of raw.split(/[\s,]+/)) {
    if (token === '') continue;
    const v = Number(token);
    if (Number.isFinite(v)) values.push(v);
    else {
      clean = false;
      break;
    }
  }
  return { values, clean };
}

/** A flat list of numbers a script hands over, `width` to a point; null for anything else. */
function flatNumbers(v: unknown, width: number): number[] | null {
  if (!Array.isArray(v)) return null;
  for (const n of v) if (!finite(n)) return null;
  return (v as number[]).length % width === 0 ? (v as number[]) : null;
}

function rgbaOf(v: unknown): Rgba | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!(finite(o.r) && finite(o.g) && finite(o.b))) return null;
  return [clamp(o.r, 0, 1), clamp(o.g, 0, 1), clamp(o.b, 0, 1), finite(o.a) ? clamp(o.a, 0, 1) : 1];
}

export function createWorldMarks(deps: WorldMarksDeps): WorldMarks {
  const marks = new Map<string, MarkState>();
  let next = 1;
  let realizer: Promise<MarksRealizer | undefined> | undefined;
  let disposed = false;
  let limitSaid = false;
  const said = new Set<string>();
  const list = (): MarkState[] => [...marks.values()];

  const ensureLoaded = (): void => {
    if (realizer || disposed) return;
    realizer = deps.load(list).catch((err: unknown) => {
      deps.warn(`[webverse] marks: the drawing code failed to load, so the world's lines, points and labels are not drawn (${err instanceof Error ? err.message : String(err)})`);
      return undefined;
    });
  };
  const warnOnce = (key: string, message: string): void => {
    if (said.has(key)) return;
    said.add(key);
    deps.warn(message);
  };
  const atLimit = (): boolean => {
    if (marks.size < MARK_LIMITS.marks) return false;
    if (!limitSaid) deps.warn(`[webverse] veml:marks:limit: a world holds at most ${MARK_LIMITS.marks} marks; the rest are not drawn`);
    limitSaid = true;
    return true;
  };
  /** At most `most` points of a flat list, said once when it is cut. */
  const bounded = (values: number[], most: number): number[] => {
    if (values.length <= most * 3) return values;
    warnOnce('points-limit', `[webverse] veml:marks:limit: at most ${most} points are drawn in one mark; the first ${most} are kept`);
    return values.slice(0, most * 3);
  };
  /** A number in range, clamped with a warning once per name. */
  const ranged = (name: string, v: number, min: number, max: number): number => {
    const c = clamp(v, min, max);
    if (c !== v) warnOnce(`range:${name}`, `[webverse] veml:marks:out-of-range: ${name}=${v} clamped to ${c}`);
    return c;
  };
  /** A dash or a gap: 0 (a dash only) or within the range. */
  const dashOf = (name: string, v: number, zero: boolean): number => (zero && v === 0 ? 0 : ranged(name, v, LINE_DASH.min, LINE_DASH.max));
  const common = (carrier: MarkCarrier): MarkCommon => ({ id: `mark-${next++}`, carrier, occluded: true, visible: true, opacity: 1, additive: false, shape: 0 });

  // ---- A document's elements ----
  const attrNumber = (a: Readonly<Record<string, string>>, name: string, min: number, max: number, fallback: number): number => {
    const raw = a[name];
    if (raw === undefined) return fallback;
    const v = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(v)) {
      warnOnce(`range:${name}`, `[webverse] veml:marks:out-of-range: ${name}="${raw}" is not a number; ${fallback} is used`);
      return fallback;
    }
    return ranged(name, v, min, max);
  };
  const attrBool = (a: Readonly<Record<string, string>>, name: string, fallback: boolean): boolean => {
    const raw = a[name];
    if (raw === undefined || raw === 'true' || raw === 'false') return raw === undefined ? fallback : raw === 'true';
    warnOnce(`range:${name}`, `[webverse] veml:marks:out-of-range: ${name}="${raw}" is neither true nor false; ${fallback} is used`);
    return fallback;
  };
  const attrColor = (raw: string | undefined, fallback: Rgba): Rgba => {
    if (raw === undefined) return [...fallback];
    const parsed = parseColor(raw);
    if (parsed.diagnostic) deps.warn(`[webverse] ${parsed.diagnostic.id}: a mark's color "${raw}"`);
    const c = parsed.color;
    return c.form === 'neutral' ? [...fallback] : [c.r, c.g, c.b, c.a];
  };
  const attrPoints = (raw: string | undefined, most: number): number[] => {
    if (raw === undefined) return [];
    const { values, clean } = numberList(raw);
    const whole = values.length - (values.length % 3);
    if (!clean || whole !== values.length) warnOnce('points-invalid', '[webverse] veml:marks:points-invalid: a list of points holds something that is not a number, or numbers left over; the whole points are kept');
    return bounded(values.slice(0, whole), most);
  };

  /** A set of points' file, read into it when it arrives. */
  const loadSrc = (state: PointsState, src: string, integrity: string | undefined): void => {
    deps.fetchPoints(src, integrity, MARK_LIMITS.setPoints).then(
      (file) => {
        if (disposed || marks.get(state.id) !== state) return;
        if ('refused' in file) {
          deps.warn(`[webverse] veml:marks:src-failed: ${src}: ${file.refused}; its points are not drawn`);
          return;
        }
        state.points = file.positions;
        state.colors = file.colors;
        state.sizes = file.sizes;
        state.shape += 1;
      },
      (err: unknown) => deps.warn(`[webverse] veml:marks:src-failed: ${src}: ${err instanceof Error ? err.message : String(err)}; its points are not drawn`),
    );
  };

  const add = (state: MarkState): string => {
    marks.set(state.id, state);
    ensureLoaded();
    return state.id;
  };

  // ---- A script's options and calls ----
  const carrierOf = (entity: unknown): MarkCarrier | null => {
    if (entity === null || entity === undefined) return { kind: 'world' };
    const id = String(entity);
    return deps.ownsEntity(id) ? { kind: 'entity', id } : null;
  };
  const scriptPoints = (v: unknown, most: number): Float64Array | null => {
    const flat = flatNumbers(v, 3);
    return flat ? Float64Array.from(bounded(flat, most)) : null;
  };
  const scriptColors = (v: unknown): Float32Array | null | undefined => {
    if (v === null || v === undefined) return null;
    const flat = flatNumbers(v, 4);
    return flat ? Float32Array.from(flat, (n, i) => (i % 4 === 3 ? clamp(n, 0, 1) : n)) : undefined;
  };
  const scriptSizes = (v: unknown): Float32Array | null | undefined => {
    if (v === null || v === undefined) return null;
    const flat = flatNumbers(v, 1);
    return flat ? Float32Array.from(flat) : undefined;
  };
  const setDash = (s: LineState, dash: unknown, gap: unknown): boolean => {
    if (!finite(dash) || dash < 0 || (gap !== undefined && gap !== null && !finite(gap))) return false;
    const before = s.dash + s.gap;
    s.dash = dashOf('dash', dash, true);
    s.gap = s.dash === 0 ? 0 : dashOf('gap', finite(gap) ? gap : s.dash, false);
    // The pattern's length is laid out in the line's buffers.
    if (s.dash + s.gap !== before) s.shape += 1;
    return true;
  };

  type Method = (s: MarkState, args: readonly unknown[]) => boolean;
  const methods: Record<string, Method> = {
    setColor(s, [c]) {
      const rgba = rgbaOf(c);
      if (!rgba) return false;
      s.color = rgba;
      return true;
    },
    setOccluded(s, [on]) {
      if (typeof on !== 'boolean') return false;
      s.occluded = on;
      return true;
    },
    setVisible(s, [on]) {
      if (typeof on !== 'boolean') return false;
      s.visible = on;
      return true;
    },
    setOpacity(s, [opacity]) {
      if (!finite(opacity)) return false;
      s.opacity = ranged('opacity', opacity, 0, 1);
      return true;
    },
    setAdditive(s, [on]) {
      if (typeof on !== 'boolean') return false;
      s.additive = on;
      return true;
    },
    setSoft(s, [on]) {
      if (s.kind !== 'points' || typeof on !== 'boolean') return false;
      s.soft = on;
      return true;
    },
    setEntity(s, [entity]) {
      const carrier = carrierOf(entity);
      if (!carrier) return false;
      s.carrier = carrier;
      return true;
    },
    setPoints(s, [points, colors, sizes]) {
      if (s.kind === 'label') return false;
      const p = scriptPoints(points, s.kind === 'line' ? MARK_LIMITS.linePoints : MARK_LIMITS.setPoints);
      if (!p) return false;
      if (s.kind === 'points') {
        const c = scriptColors(colors);
        const z = scriptSizes(sizes);
        if (c === undefined || z === undefined) return false;
        s.colors = c;
        s.sizes = z;
      }
      s.points = p;
      s.shape += 1;
      return true;
    },
    setWidth(s, [px]) {
      if (s.kind !== 'line' || !finite(px)) return false;
      s.width = ranged('width', px, LINE_WIDTH.min, LINE_WIDTH.max);
      return true;
    },
    setDash(s, [dash, gap]) {
      return s.kind === 'line' && setDash(s, dash, gap);
    },
    setSize(s, [px]) {
      if (s.kind === 'line' || !finite(px)) return false;
      if (s.kind === 'points') s.size = ranged('size', px, POINT_SIZE.min, POINT_SIZE.max);
      else {
        const size = ranged('size', px, LABEL_SIZE.min, LABEL_SIZE.max);
        if (size !== s.size) s.shape += 1;
        s.size = size;
      }
      return true;
    },
    setText(s, [text]) {
      if (s.kind !== 'label' || typeof text !== 'string') return false;
      const cut = text.slice(0, LABEL_TEXT_MAX);
      if (cut !== s.text) s.shape += 1;
      s.text = cut;
      return true;
    },
    setPoint(s, [v]) {
      if (s.kind !== 'label' || !v || typeof v !== 'object') return false;
      const o = v as Record<string, unknown>;
      if (!(finite(o.x) && finite(o.y) && finite(o.z))) return false;
      s.point = [o.x, o.y, o.z];
      return true;
    },
  };

  return {
    declare(kind, a, node) {
      if (disposed || atLimit()) return;
      const base = common(node ? { kind: 'node', node } : { kind: 'world' });
      base.occluded = attrBool(a, 'occluded', true);
      if (kind === 'line') {
        const dash = a['dash'] === undefined ? 0 : dashOf('dash', attrNumber(a, 'dash', 0, LINE_DASH.max, 0), true);
        add({
          ...base,
          kind,
          points: Float64Array.from(attrPoints(a['points'], MARK_LIMITS.linePoints)),
          closed: attrBool(a, 'closed', false),
          color: attrColor(a['color'], WHITE),
          width: attrNumber(a, 'width', LINE_WIDTH.min, LINE_WIDTH.max, LINE_WIDTH.default),
          dash,
          gap: dash === 0 ? 0 : attrNumber(a, 'gap', LINE_DASH.min, LINE_DASH.max, dash),
        });
      } else if (kind === 'points') {
        const points = a['src'] === undefined ? attrPoints(a['points'], MARK_LIMITS.setPoints) : [];
        const count = points.length / 3;
        let colors: Float32Array | null = null;
        if (a['colors'] !== undefined && a['src'] === undefined) {
          colors = new Float32Array(count * 4).fill(-1);
          a['colors'].split(/\s+/).filter((t) => t !== '').slice(0, count).forEach((token, i) => colors!.set(attrColor(token, [0, 0, 0, -1]), i * 4));
        }
        let sizes: Float32Array | null = null;
        if (a['sizes'] !== undefined && a['src'] === undefined) {
          const { values, clean } = numberList(a['sizes']);
          if (!clean) warnOnce('points-invalid', '[webverse] veml:marks:points-invalid: a list of sizes holds something that is not a number; the sizes before it are kept');
          sizes = new Float32Array(count);
          sizes.set(values.slice(0, count));
        }
        const state: PointsState = {
          ...base,
          kind,
          points: Float64Array.from(points),
          colors,
          sizes,
          color: attrColor(a['color'], WHITE),
          size: attrNumber(a, 'size', POINT_SIZE.min, POINT_SIZE.max, POINT_SIZE.default),
          atInfinity: attrBool(a, 'at-infinity', false),
          soft: false,
        };
        add(state);
        if (a['src'] !== undefined) loadSrc(state, a['src'], a['integrity']);
      } else {
        const { values } = numberList(a['point'] ?? '');
        if (a['point'] !== undefined && values.length !== 3) warnOnce('points-invalid', '[webverse] veml:marks:points-invalid: a label\'s point is not three numbers; 0 0 0 is used');
        const anchor = a['anchor'] ?? 'above';
        if (!ANCHORS.has(anchor)) warnOnce('range:anchor', `[webverse] veml:marks:out-of-range: anchor="${anchor}" is above`);
        add({
          ...base,
          kind,
          text: (a['text'] ?? '').slice(0, LABEL_TEXT_MAX),
          point: values.length === 3 ? [values[0]!, values[1]!, values[2]!] : [0, 0, 0],
          color: attrColor(a['color'], WHITE),
          size: attrNumber(a, 'size', LABEL_SIZE.min, LABEL_SIZE.max, LABEL_SIZE.default),
          anchor: (ANCHORS.has(anchor) ? anchor : 'above') as LabelAnchor,
        });
      }
    },
    create(kind, options) {
      if (disposed || (kind !== 'line' && kind !== 'points' && kind !== 'label')) return null;
      const o = (options && typeof options === 'object' ? options : {}) as Record<string, unknown>;
      const carrier = carrierOf(o.entity);
      if (!carrier) return null;
      const flag = (name: string, fallback: boolean): boolean | null => (o[name] === undefined ? fallback : typeof o[name] === 'boolean' ? (o[name] as boolean) : null);
      const occluded = flag('occluded', true);
      const visible = flag('visible', true);
      const additive = flag('additive', false);
      const color = o.color === undefined ? [...WHITE] as Rgba : rgbaOf(o.color);
      if (occluded === null || visible === null || additive === null || !color) return null;
      if (o.opacity !== undefined && !finite(o.opacity)) return null;
      const opacity = o.opacity === undefined ? 1 : ranged('opacity', o.opacity, 0, 1);
      const size = (range: { min: number; max: number; default: number }, name = 'size'): number | null =>
        o[name] === undefined ? range.default : finite(o[name]) ? ranged(name, o[name] as number, range.min, range.max) : null;
      let state: MarkState;
      if (kind === 'line') {
        const points = o.points === undefined ? new Float64Array(0) : scriptPoints(o.points, MARK_LIMITS.linePoints);
        const closed = flag('closed', false);
        const width = size(LINE_WIDTH, 'width');
        if (!points || closed === null || width === null) return null;
        const line: LineState = { ...common(carrier), kind, occluded, visible, points, closed, color, width, dash: 0, gap: 0 };
        if (o.dash !== undefined && !setDash(line, o.dash, o.gap)) return null;
        line.shape = 0;
        state = line;
      } else if (kind === 'points') {
        const points = o.points === undefined ? new Float64Array(0) : scriptPoints(o.points, MARK_LIMITS.setPoints);
        const colors = scriptColors(o.colors);
        const sizes = scriptSizes(o.sizes);
        const each = size(POINT_SIZE);
        const atInfinity = flag('atInfinity', false);
        const soft = flag('soft', false);
        if (!points || colors === undefined || sizes === undefined || each === null || atInfinity === null || soft === null) return null;
        if (o.src !== undefined && typeof o.src !== 'string') return null;
        if (o.integrity !== undefined && typeof o.integrity !== 'string') return null;
        state = { ...common(carrier), kind, occluded, visible, points, colors, sizes, color, size: each, atInfinity, soft };
      } else {
        const each = size(LABEL_SIZE);
        const anchor = o.anchor === undefined ? 'above' : o.anchor;
        const p = o.point === undefined ? { x: 0, y: 0, z: 0 } : (o.point as Record<string, unknown> | null);
        if (each === null || typeof anchor !== 'string' || !ANCHORS.has(anchor)) return null;
        if (o.text !== undefined && typeof o.text !== 'string') return null;
        if (!p || typeof p !== 'object' || !(finite(p.x) && finite(p.y) && finite(p.z))) return null;
        state = { ...common(carrier), kind, occluded, visible, text: ((o.text as string | undefined) ?? '').slice(0, LABEL_TEXT_MAX), point: [p.x, p.y, p.z], color, size: each, anchor: anchor as LabelAnchor };
      }
      if (atLimit()) return null;
      state.opacity = opacity;
      state.additive = additive;
      add(state);
      if (state.kind === 'points' && typeof o.src === 'string') loadSrc(state, o.src, o.integrity as string | undefined);
      return state.id;
    },
    call(id, method, args) {
      const s = marks.get(String(id));
      if (!s || disposed) return false;
      if (method === 'remove') return marks.delete(s.id);
      const m = Object.prototype.hasOwnProperty.call(methods, method) ? methods[method] : undefined;
      return m ? m(s, args) : false;
    },
    drop(id) {
      marks.delete(id);
    },
    states: list,
    loaded: () => realizer !== undefined,
    dispose() {
      if (disposed) return;
      disposed = true;
      marks.clear();
      void realizer?.then((r) => r?.dispose());
    },
  };
}

/** What a world's session hands its marks: the rest is worked out here, in this chunk, not in the session. */
export interface WorldMarksWorld {
  registry: Pick<EntityRegistry, 'get'>;
  scene: Scene;
  camera: Camera;
  engineKind?: string;
  /** The world document's address, which a file of points is resolved against. */
  worldUrl: string;
  fetchImpl: typeof fetch;
  /** Fails a file whose bytes do not match its `integrity` (draft §4.4): null where they do. */
  integrityFailure(integrity: string, bytes: ArrayBuffer): Promise<string | null>;
  warn(message: string): void;
  /** The node whose own axes are the world's, where the scene's are not (worldFrame.ts). */
  worldFrame?: WorldFrame;
  /** The drawing side's loader seam (unit tests inject a fake). */
  chunkLoader?: () => Promise<typeof import('./marksChunk')>;
}

/**
 * A world's marks over its entity registry: an entity is the calling
 * document's when it is loaded and no include brought it, a file of points
 * is fetched as the world's assets are, and the drawing side is fetched with
 * the first mark.
 */
export function createWorldMarksFor(w: WorldMarksWorld): WorldMarks {
  const marks: WorldMarks = createWorldMarks({
    ownsEntity: (id) => {
      const e = w.registry.get(id);
      return !!e && !e.isDisposed() && e.status === 'loaded' && !e.included;
    },
    load: async (states) => {
      const m = await (w.chunkLoader ?? (() => import('./marksChunk')))();
      return m.createMarksRealizer({
        scene: w.scene,
        camera: w.camera,
        ...(w.engineKind ? { engineKind: w.engineKind } : {}),
        states,
        nodeOf: (id) => {
          const e = w.registry.get(id);
          return e && !e.isDisposed() && e.rootNode && !e.rootNode.isDisposed() ? e.rootNode : null;
        },
        worldNode: () => w.worldFrame?.() ?? null,
        drop: (id) => marks.drop(id),
      });
    },
    fetchPoints: async (src, integrity, most) => {
      let url: URL;
      try {
        url = new URL(src, w.worldUrl);
      } catch {
        return { refused: 'not an address' };
      }
      // An asset's schemes (draft §1.4): a file of points comes from nowhere an asset could not.
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return { refused: `the scheme ${url.protocol} is not fetched` };
      const response = await w.fetchImpl(url.href);
      if (!response.ok) return { refused: `HTTP ${response.status}` };
      const bytes = await response.arrayBuffer();
      if (integrity !== undefined) {
        const failure = await w.integrityFailure(integrity, bytes);
        if (failure) return { refused: `integrity ${failure}` };
      }
      const { readPointsFile } = await import('./pointsFile');
      return readPointsFile(new Uint8Array(bytes), most);
    },
    warn: w.warn,
  });
  return marks;
}
