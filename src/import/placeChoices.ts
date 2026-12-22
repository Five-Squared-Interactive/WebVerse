// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The few choices that make a model a visitor dropped into a place: the sky
 * and light, ground to stand on, where visitors start, and doors to other
 * places. Each is one of the converter's own options and nothing more, so a
 * change rebuilds the world with exactly that option, and whatever is saved
 * or published carries the choice in the world's own document. There is no
 * size, colour, moving or anything per object here: this assembles a place
 * from a model, it does not edit one.
 *
 * Also the three messages the choices need between the page around a world
 * and the frame that converts and shows it (importHandoff.ts has the rest),
 * each tagged as those are and read field by field as a stranger's:
 *
 *   rebuild  `models` as any model hand-over, with `place` (the options),
 *            `title`, and for a `.blend` `blender`: what Blender wrote,
 *            so the frame builds the world again with no Blender; and
 *            `keepView` when only the start changed, so the world is made
 *            again for saving and nothing on screen changes.
 *   ask      `ask: 'pose'`, page to frame: where is the visitor now?
 *   pose     `pose`, frame to page: their feet and the way they face, or
 *            null when they are in no world.
 */
import { IMPORT_HANDOFF_TAG, IMPORT_HANDOFF_VERSION, MAX_HANDOFF_BYTES, MAX_HANDOFF_FILES, importModels, readBlenderFiles, type HandoffFile, type ModelFile } from './importHandoff';

/** The most doors a place is given here. */
export const MAX_DOORS = 4;
const MAX_URL_LENGTH = 2048;
const MAX_LABEL_LENGTH = 80;
const MAX_TITLE_LENGTH = 200;
/** A panorama bigger than this is not one a browser should be handed. */
export const MAX_SKY_BYTES = 64 * 1024 * 1024;
/** The sky pictures a browser can show. */
export const SKY_EXTS = ['.png', '.jpg', '.jpeg'] as const;

/** Where the visitor's feet are, and which way they face: degrees about up, 0 facing +Z, as the world's entry is written. */
export interface Pose {
  x: number;
  y: number;
  z: number;
  yawDeg: number;
}
export interface Door {
  url: string;
  label?: string;
}
export interface SkyImage {
  name: string;
  bytes: Uint8Array;
}

/** The card's state: the world as the visitor has chosen it so far. */
export interface PlaceChoices {
  light: 'as-made' | 'daylight' | 'sky';
  /** The picture, while `light` is `sky`. */
  sky?: SkyImage;
  ground: boolean;
  /** Set by Start here; none means the start the model gives, or the framed view. */
  start?: Pose;
  doors: Door[];
}

/** How a model first opens: as it was made, with nothing added. */
export const AS_MADE: PlaceChoices = Object.freeze({ light: 'as-made', ground: false, doors: [] }) as PlaceChoices;

export type PlaceChange =
  | { kind: 'light'; light: 'as-made' | 'daylight' }
  | { kind: 'sky'; image: SkyImage }
  | { kind: 'ground'; on: boolean }
  | { kind: 'start'; pose: Pose }
  | { kind: 'reset' }
  | { kind: 'add-door'; url: string; label?: string }
  | { kind: 'remove-door'; index: number };

/** Why a change was not made; the page says it in its own words. */
export type PlaceRefusal = 'sky-kind' | 'sky-size' | 'door-address' | 'doors-full' | 'pose';

/** What the converter is asked for: the names are its own (packages/ingest WorldOptions), and the sky is the picture it takes beside the model. */
export interface PlaceOptions {
  lighting?: 'outdoor';
  proceduralSky?: true;
  sky?: SkyImage;
  ground?: true;
  entry?: { position: { x: number; y: number; z: number }; yawDeg: number };
  links?: Door[];
}

const extOf = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot).toLowerCase();
};
const isSkyName = (name: unknown): name is string => typeof name === 'string' && name.length > 0 && name.length <= 255 && (SKY_EXTS as readonly string[]).includes(extOf(name));
/** By its tag and not `instanceof`: bytes that crossed from another window are that window's kind of array. */
const isBytes = (value: unknown): value is Uint8Array => Object.prototype.toString.call(value) === '[object Uint8Array]';
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** A web address a door may lead to: http or https, with a host. */
export function isDoorAddress(url: unknown): url is string {
  if (typeof url !== 'string' || url.length === 0 || url.length > MAX_URL_LENGTH) return false;
  try {
    const parsed = new URL(url);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.hostname !== '';
  } catch {
    return false;
  }
}
const isPose = (p: Pose): boolean => finite(p.x) && finite(p.y) && finite(p.z) && finite(p.yawDeg);

/** The choices after one change, never touching the ones given; or why the change was refused. */
export function changePlace(c: PlaceChoices, change: PlaceChange): PlaceChoices | { refused: PlaceRefusal } {
  switch (change.kind) {
    case 'light': {
      const { sky: _sky, ...rest } = c;
      return { ...rest, doors: [...c.doors], light: change.light };
    }
    case 'sky':
      if (!isSkyName(change.image.name)) return { refused: 'sky-kind' };
      if (change.image.bytes.byteLength > MAX_SKY_BYTES) return { refused: 'sky-size' };
      return { ...c, doors: [...c.doors], light: 'sky', sky: change.image };
    case 'ground':
      return { ...c, doors: [...c.doors], ground: change.on };
    case 'start':
      if (!isPose(change.pose)) return { refused: 'pose' };
      return { ...c, doors: [...c.doors], start: { ...change.pose } };
    case 'reset': {
      const { start: _start, ...rest } = c;
      return { ...rest, doors: [...c.doors] };
    }
    case 'add-door': {
      if (!isDoorAddress(change.url)) return { refused: 'door-address' };
      if (c.doors.length >= MAX_DOORS) return { refused: 'doors-full' };
      const label = change.label?.replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL_LENGTH);
      return { ...c, doors: [...c.doors, label ? { url: change.url, label } : { url: change.url }] };
    }
    case 'remove-door':
      return { ...c, doors: c.doors.filter((_, i) => i !== change.index) };
  }
}

/** The converter's options for these choices: each one present exactly when it was chosen. */
export function placeOptions(c: PlaceChoices): PlaceOptions {
  return {
    ...(c.light === 'daylight' ? { lighting: 'outdoor' as const, proceduralSky: true as const } : {}),
    ...(c.light === 'sky' && c.sky ? { sky: c.sky } : {}),
    ...(c.ground ? { ground: true as const } : {}),
    ...(c.start ? { entry: { position: { x: c.start.x, y: c.start.y, z: c.start.z }, yawDeg: c.start.yawDeg } } : {}),
    ...(c.doors.length > 0 ? { links: c.doors.map((d) => ({ ...d })) } : {}),
  };
}

/** The options the converter takes as options: all but the sky picture, which it takes beside the model. */
export function worldOptionsOf(o: PlaceOptions): Omit<PlaceOptions, 'sky'> {
  const { sky: _sky, ...rest } = o;
  return rest;
}

/** A rebuild, as it is posted: the model files as any hand-over of them, the options, the name, and Blender's output for a `.blend`. */
export function placeRequest(models: ReadonlyArray<ModelFile>, options: PlaceOptions, title: string, blender?: ReadonlyArray<HandoffFile>, keepView?: boolean): Record<string, unknown> {
  return {
    ...importModels(models),
    place: options,
    title: title.slice(0, MAX_TITLE_LENGTH),
    ...(blender ? { blender: blender.map((f) => ({ path: f.path, bytes: f.bytes })) } : {}),
    ...(keepView ? { keepView: true } : {}),
  };
}

/** A rebuild as the frame takes it: the options, the name, what Blender wrote by its path, and whether the view stays as it is. */
export interface PlaceRequest {
  options: PlaceOptions;
  title?: string;
  blender?: Record<string, Uint8Array>;
  /** Only the start changed: the world is made again to be saved, and what is on screen is left as it is. */
  keepView?: true;
}

/** The options in `raw`, holding only what a page could have chosen; null when anything is not. */
function readOptions(raw: unknown): PlaceOptions | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const out: PlaceOptions = {};
  if (o.lighting !== undefined) {
    if (o.lighting !== 'outdoor') return null;
    out.lighting = 'outdoor';
  }
  if (o.proceduralSky !== undefined) {
    if (o.proceduralSky !== true) return null;
    out.proceduralSky = true;
  }
  if (o.ground !== undefined) {
    if (o.ground !== true) return null;
    out.ground = true;
  }
  if (o.sky !== undefined) {
    const s = o.sky as Record<string, unknown> | null;
    if (typeof s !== 'object' || s === null || !isSkyName(s.name) || !isBytes(s.bytes) || s.bytes.byteLength > MAX_SKY_BYTES) return null;
    out.sky = { name: s.name, bytes: s.bytes };
  }
  if (o.entry !== undefined) {
    const e = o.entry as Record<string, unknown> | null;
    const p = (typeof e === 'object' && e !== null ? e.position : null) as Record<string, unknown> | null;
    if (typeof p !== 'object' || p === null || !finite(p.x) || !finite(p.y) || !finite(p.z) || !finite(e!.yawDeg)) return null;
    out.entry = { position: { x: p.x, y: p.y, z: p.z }, yawDeg: e!.yawDeg };
  }
  if (o.links !== undefined) {
    if (!Array.isArray(o.links) || o.links.length > MAX_DOORS) return null;
    const links: Door[] = [];
    for (const entry of o.links as unknown[]) {
      const d = entry as Record<string, unknown> | null;
      if (typeof d !== 'object' || d === null || !isDoorAddress(d.url)) return null;
      if (d.label !== undefined && (typeof d.label !== 'string' || d.label.length > MAX_LABEL_LENGTH)) return null;
      links.push(typeof d.label === 'string' && d.label !== '' ? { url: d.url, label: d.label } : { url: d.url });
    }
    if (links.length > 0) out.links = links;
  }
  return out;
}

/** Whether `data` carries choices at all, read or not: a hand-over of models that does is a rebuild or nothing. Never throws. */
export function hasPlace(data: unknown): boolean {
  try {
    return typeof data === 'object' && data !== null && 'place' in data;
  } catch {
    return true;
  }
}

/** The rebuild in `data`, or null when `data` is no rebuild (a first hand-over of models has no `place`). Never throws. */
export function readPlaceRequest(data: unknown): PlaceRequest | null {
  try {
    if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
    const fields = data as Record<string, unknown>;
    if (fields[IMPORT_HANDOFF_TAG] !== IMPORT_HANDOFF_VERSION || !('place' in fields)) return null;
    const options = readOptions(fields.place);
    if (options === null) return null;
    const out: PlaceRequest = { options };
    if (fields.title !== undefined) {
      if (typeof fields.title !== 'string' || fields.title.length > MAX_TITLE_LENGTH) return null;
      out.title = fields.title;
    }
    if (fields.blender !== undefined) {
      const files = readBlenderFiles(fields.blender, MAX_HANDOFF_FILES, MAX_HANDOFF_BYTES);
      if (files === null) return null;
      out.blender = Object.fromEntries(files.map((f) => [f.path, f.bytes]));
    }
    if (fields.keepView !== undefined) {
      if (fields.keepView !== true) return null;
      out.keepView = true;
    }
    return out;
  } catch {
    return null;
  }
}

/** The page asking the frame where the visitor is. */
export const askPose = (): Record<string, unknown> => ({ [IMPORT_HANDOFF_TAG]: IMPORT_HANDOFF_VERSION, ask: 'pose' });

/** Whether `data` is that question. Never throws. */
export function isPoseAsk(data: unknown): boolean {
  try {
    return typeof data === 'object' && data !== null && (data as Record<string, unknown>)[IMPORT_HANDOFF_TAG] === IMPORT_HANDOFF_VERSION && (data as Record<string, unknown>).ask === 'pose';
  } catch {
    return false;
  }
}

/** The frame's answer: the pose, or null when the visitor is in no world. */
export const poseAnswer = (pose: Pose | null): Record<string, unknown> => ({
  [IMPORT_HANDOFF_TAG]: IMPORT_HANDOFF_VERSION,
  pose: pose === null ? null : { x: pose.x, y: pose.y, z: pose.z, yawDeg: pose.yawDeg },
});

/** The pose in an answer, null for an answer of none, undefined when `data` is no answer. Never throws. */
export function readPoseAnswer(data: unknown): Pose | null | undefined {
  try {
    if (typeof data !== 'object' || data === null) return undefined;
    const fields = data as Record<string, unknown>;
    if (fields[IMPORT_HANDOFF_TAG] !== IMPORT_HANDOFF_VERSION || !('pose' in fields)) return undefined;
    if (fields.pose === null) return null;
    const p = fields.pose as Record<string, unknown>;
    if (typeof p !== 'object' || !finite(p.x) || !finite(p.y) || !finite(p.z) || !finite(p.yawDeg)) return undefined;
    return { x: p.x, y: p.y, z: p.z, yawDeg: p.yawDeg };
  } catch {
    return undefined;
  }
}
