// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Pictures of the whole planet (specs/veml/profiles/planet.md, Pictures of
 * the whole planet): the light its ground gives off at night, and a map of
 * its clouds, one picture or a sequence over time.
 *
 * This is the reference the shaders follow (picturesChunk.ts) and the rules
 * that need no engine: reading the description's two fields, where a
 * direction from the planet's centre falls on a picture, how much of the
 * night lights shows for a sun's height, which pictures of a sequence a time
 * falls between, and the store that fetches pictures within its bounds and
 * lets the least recently drawn go.
 *
 * A picture is laid out by the profile's own latitude and longitude: its
 * middle is the position `0,0` (the planet frame's +x), east is to the
 * right (toward +z), and north is at the top (+y).
 */
import { resolveWorldUri } from '../../veml/uriResolve';
import type { Vec3 } from './planetFrame';

/** The most pictures of a sequence that are read; those after are passed over. */
export const MAX_PICTURE_FRAMES = 64;
/** The most bytes of a picture's file that are read. */
export const MAX_PICTURE_FILE_BYTES = 16 * 1024 * 1024;
/** The largest a picture is drawn at; a larger one is drawn smaller. */
export const MAX_PICTURE_WIDTH = 4096;
export const MAX_PICTURE_HEIGHT = 2048;
/** The most bytes of pictures a planet holds on the card: two of the largest, with room for a third while it arrives. */
export const PICTURES_HELD_BYTES = 3 * MAX_PICTURE_WIDTH * MAX_PICTURE_HEIGHT * 4;
/** The sine of how far below the horizon the sun is when the night lights are whole: 6 degrees. */
export const NIGHT_FULL_SINE = Math.sin((6 * Math.PI) / 180);
/** The number the shaders must carry for it, written as they write it. */
export const NIGHT_FULL_CONSTANT = '0.104528';

export interface PlanetPictures {
  /** The night lights' picture, absolute. */
  nightLights?: { src: string };
  /** The cloud map's pictures in order, absolute, and the seconds they are spread over when the description says. */
  cloudMap?: { frames: string[]; period?: number };
}

/** The origin of an http or https address; none for any other kind, a blob's among them, whose origin is its maker's. */
const originOf = (url: string): string | undefined => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The pictures a description names, or none. A field that is not as the
 * profile writes it is passed over with `veml:planet:invalid-picture`, and a
 * picture off the description's origin with `veml:planet:other-origin`.
 */
export function readPlanetPictures(d: Record<string, unknown>, url: string): { pictures?: PlanetPictures; warnings: string[] } {
  const warnings: string[] = [];
  const home = originOf(url);
  /** The address as resolved, `null` for one off the description's origin (warned), undefined for one that is not an address. */
  const address = (v: unknown): string | null | undefined => {
    if (typeof v !== 'string' || v.length === 0) return undefined;
    const resolved = resolveWorldUri(v, url);
    const origin = originOf(resolved);
    if (origin === undefined) return undefined;
    if (origin !== home) {
      warnings.push('veml:planet:other-origin');
      return null;
    }
    return resolved;
  };
  const pictures: PlanetPictures = {};
  const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

  if (d.nightLights !== undefined) {
    const src = isObject(d.nightLights) ? address(d.nightLights.src) : undefined;
    if (src) pictures.nightLights = { src };
    else if (src === undefined) warnings.push('veml:planet:invalid-picture');
  }
  if (d.cloudMap !== undefined) {
    const map = isObject(d.cloudMap) ? d.cloudMap : undefined;
    const listed = map && Array.isArray(map.frames) ? map.frames.slice(0, MAX_PICTURE_FRAMES) : map ? [map.src] : [];
    const frames: string[] = [];
    let bad = listed.length === 0;
    for (const f of listed) {
      const a = address(f);
      if (a) frames.push(a);
      else if (a === undefined) bad = true;
    }
    let period: number | undefined;
    if (map && map.period !== undefined) {
      if (typeof map.period === 'number' && Number.isFinite(map.period) && map.period > 0) period = map.period;
      else bad = true;
    }
    if (bad) warnings.push('veml:planet:invalid-picture');
    // A sequence goes on without the pictures it lacks; with none left there is no map.
    if (frames.length > 0) pictures.cloudMap = { frames, ...(period !== undefined ? { period } : {}) };
  }
  return { ...(pictures.nightLights || pictures.cloudMap ? { pictures } : {}), warnings };
}

/**
 * Where a direction from the planet's centre, in the planet's frame, falls
 * on a picture: across from its left edge and down from its top, each 0 to 1.
 */
export function pictureUv(d: Vec3): [number, number] {
  const r = Math.hypot(d[0], d[1], d[2]) || 1;
  const u = Math.atan2(d[2], d[0]) / (2 * Math.PI) + 0.5;
  const v = 0.5 - Math.asin(Math.max(-1, Math.min(1, d[1] / r))) / Math.PI;
  return [u, v];
}

/**
 * How much of the night lights shows at a place, 0 to 1, for the sine of the
 * sun's height over its horizon there: none with the sun up, whole with it
 * 6 degrees down or more, and smoothly between.
 */
export function nightShare(sunUp: number): number {
  const x = Math.max(0, Math.min(1, -sunUp / NIGHT_FULL_SINE));
  return x * x * (3 - 2 * x);
}

/**
 * The two pictures of a sequence a time falls between, and how far from the
 * first toward the second, 0 to 1. The first picture is shown at every whole
 * multiple of `period`; without a period, or with one picture, only the first.
 */
export function framesAt(timeS: number, period: number | undefined, count: number): { a: number; b: number; mix: number } {
  if (count <= 1 || period === undefined || !(period > 0) || !Number.isFinite(timeS)) return { a: 0, b: 0, mix: 0 };
  const turn = timeS / period;
  const at = (turn - Math.floor(turn)) * count;
  const a = Math.min(count - 1, Math.floor(at));
  return { a, b: (a + 1) % count, mix: at - a };
}

/**
 * The most pixels a picture's file may say it has and still be decoded: four
 * times the size drawn. A file's size on disk says little of its size
 * decoded, so this is read from its header before anything decodes it.
 */
export const MAX_PICTURE_DECODE_PIXELS = 4 * MAX_PICTURE_WIDTH * MAX_PICTURE_HEIGHT;

/**
 * The width and height a PNG's or a JPEG's own header gives, or null for
 * bytes that are neither, or whose header cannot be read.
 */
export function pictureSize(bytes: Uint8Array): { width: number; height: number } | null {
  const be32 = (i: number) => ((bytes[i]! << 24) | (bytes[i + 1]! << 16) | (bytes[i + 2]! << 8) | bytes[i + 3]!) >>> 0;
  const be16 = (i: number) => (bytes[i]! << 8) | bytes[i + 1]!;
  const sized = (width: number, height: number) => (width >= 1 && height >= 1 ? { width, height } : null);
  const png = bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  // A PNG's first chunk is its header: the width and height follow the chunk's length and name.
  if (png) return bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52 ? sized(be32(16), be32(20)) : null;
  if (!(bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) return null;
  // A JPEG's segments, each a marker and a length, up to the frame header that carries the size.
  let at = 2;
  while (at + 9 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    const frame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (frame) return sized(be16(at + 7), be16(at + 5));
    // The scan's data follows its header with no length of its own: a frame header never comes after it.
    if (marker === 0xda || marker === 0xd9) return null;
    const length = be16(at + 2);
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}

/** A response's bytes, or null once they run past `max`, read no further. */
async function bytesWithin(res: Response, max: number): Promise<Uint8Array | null> {
  if (Number(res.headers.get('content-length')) > max) {
    void res.body?.cancel().catch(() => {});
    return null;
  }
  if (!res.body) {
    const all = new Uint8Array(await res.arrayBuffer());
    return all.byteLength > max ? null : all;
  }
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      void reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.byteLength;
  }
  return all;
}

/** A picture read to pixels: rows from the top, four bytes a pixel. */
export interface PicturePixels {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

export interface PictureStoreOptions<T> {
  fetchImpl: (url: string) => Promise<Response>;
  /** Reads a file's bytes to pixels of exactly the given size, drawing a larger picture smaller. */
  decode: (bytes: Uint8Array, width: number, height: number) => Promise<PicturePixels>;
  /** Puts pixels on the card. */
  upload: (pixels: PicturePixels) => T;
  release: (held: T) => void;
  warn: (name: string, detail: string) => void;
  /** Follows a fetch, so the view knows when none is pending. */
  track?: <P>(p: Promise<P>) => Promise<P>;
  heldBytes?: number;
  fileBytes?: number;
}

export interface PictureStore<T> {
  /**
   * The picture at `url` if it is held, and from now the most recently
   * wanted. One not held is fetched, one at a time; one that could not be had
   * is not asked for again.
   */
  want(url: string): T | undefined;
  /** The picture at `url` if it is held: nothing is fetched for the asking. */
  held(url: string): T | undefined;
  /** Whether `url` could not be had. */
  failed(url: string): boolean;
  /** Bytes held on the card now. */
  heldBytes(): number;
  dispose(): void;
}

/**
 * A planet's pictures, fetched by the world's own fetch within the file
 * bound, read to pixels within the size bound, and held within the bytes
 * bound: past it the least recently wanted goes, never one of the two wanted
 * last.
 */
export function createPictureStore<T>(o: PictureStoreOptions<T>): PictureStore<T> {
  const ceiling = o.heldBytes ?? PICTURES_HELD_BYTES;
  const fileBytes = o.fileBytes ?? MAX_PICTURE_FILE_BYTES;
  const held = new Map<string, { picture: T; bytes: number; wanted: number }>();
  const lost = new Set<string>();
  let fetching: string | undefined;
  let clock = 0;
  let gone = false;

  const total = (): number => {
    let sum = 0;
    for (const h of held.values()) sum += h.bytes;
    return sum;
  };
  const fail = (url: string, why: string): void => {
    lost.add(url);
    o.warn('veml:planet:picture-unavailable', `${url}: ${why}`);
  };
  const makeRoom = (): void => {
    while (total() > ceiling && held.size > 2) {
      let oldest: string | undefined;
      for (const [url, h] of held) if (oldest === undefined || h.wanted < held.get(oldest)!.wanted) oldest = url;
      const h = held.get(oldest!)!;
      held.delete(oldest!);
      o.release(h.picture);
    }
  };
  const fetchOne = async (url: string): Promise<void> => {
    try {
      const res = await o.fetchImpl(url);
      if (!res.ok) return fail(url, `status ${res.status}`);
      const bytes = await bytesWithin(res, fileBytes);
      if (bytes === null) return fail(url, `larger than ${fileBytes} bytes`);
      const said = pictureSize(bytes);
      if (!said) return fail(url, 'neither a PNG nor a JPEG');
      if (said.width * said.height > MAX_PICTURE_DECODE_PIXELS) return fail(url, `${said.width} by ${said.height} pixels, more than is decoded`);
      // A picture larger than is drawn is drawn smaller, keeping its shape.
      const k = Math.min(1, MAX_PICTURE_WIDTH / said.width, MAX_PICTURE_HEIGHT / said.height);
      const width = Math.max(1, Math.round(said.width * k));
      const height = Math.max(1, Math.round(said.height * k));
      const pixels = await o.decode(bytes, width, height);
      const size = width * height * 4;
      if (pixels.width !== width || pixels.height !== height || pixels.data.length !== size) return fail(url, 'not read at the size asked');
      if (gone) return;
      held.set(url, { picture: o.upload(pixels), bytes: size, wanted: ++clock });
      makeRoom();
    } catch (err) {
      fail(url, String(err));
    } finally {
      fetching = undefined;
    }
  };

  return {
    want(url) {
      const h = held.get(url);
      if (h) {
        h.wanted = ++clock;
        return h.picture;
      }
      if (gone || lost.has(url) || fetching !== undefined) return undefined;
      fetching = url;
      const p = fetchOne(url);
      void (o.track ? o.track(p) : p);
      return undefined;
    },
    held: (url) => held.get(url)?.picture,
    failed: (url) => lost.has(url),
    heldBytes: total,
    dispose() {
      gone = true;
      for (const h of held.values()) o.release(h.picture);
      held.clear();
    },
  };
}

/**
 * The pictures of a sequence to draw at a time, from those the store holds:
 * the two the time falls between where both are held, the one of them that
 * is where only one is, and otherwise the nearest held picture round the
 * sequence. Asks the store for the two, so they are on their way. Null while
 * none is held.
 */
export function sequenceNow<T>(store: PictureStore<T>, frames: readonly string[], timeS: number, period: number | undefined): { a: T; b: T; mix: number } | null {
  const at = framesAt(timeS, period, frames.length);
  const a = store.want(frames[at.a]!);
  const b = at.b === at.a ? a : store.want(frames[at.b]!);
  if (a !== undefined && b !== undefined) return { a, b, mix: at.mix };
  if (a !== undefined) return { a, b: a, mix: 0 };
  if (b !== undefined) return { a: b, b, mix: 0 };
  // Neither is in: the nearest one that is, looking both ways round. Pictures that could not be had are passed over.
  for (let step = 1; step <= frames.length / 2; step++) {
    for (const i of [(at.a + step) % frames.length, (at.a - step + frames.length) % frames.length]) {
      const url = frames[i]!;
      if (store.failed(url)) continue;
      // Only one already held is drawn: asking here would fetch pictures the time has not come to.
      const near = store.held(url);
      if (near !== undefined) return { a: near, b: near, mix: 0 };
    }
  }
  return null;
}
