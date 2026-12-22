// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Pictures of the whole planet (`specs/veml/profiles/planet.md`, Pictures of
 * the whole planet): what a description may name, where a place falls on a
 * picture, when the night lights show, which pictures of a sequence a time
 * falls between, and the bounds a picture is fetched, read and held within.
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_PICTURE_DECODE_PIXELS,
  MAX_PICTURE_FILE_BYTES,
  MAX_PICTURE_FRAMES,
  MAX_PICTURE_HEIGHT,
  MAX_PICTURE_WIDTH,
  NIGHT_FULL_CONSTANT,
  NIGHT_FULL_SINE,
  createPictureStore,
  framesAt,
  nightShare,
  pictureSize,
  pictureUv,
  readPlanetPictures,
  sequenceNow,
  type PicturePixels,
} from '../../src/scene/planet/planetPictures';
import { geoDirection, tilesetToPlanet } from '../../src/scene/planet/planetFrame';
import { readPlanetDescription } from '../../src/scene/planet/planetDescription';
import { pngHeader } from './pictureBytes';

const HOME = 'https://planet.example/worlds/p/planet.json';

/** A JPEG's first bytes: an application segment, then a frame header saying `width` by `height`. */
function jpegHeader(width: number, height: number): Uint8Array {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 0, 0, 0]);
}

describe('the pictures a planet description names', () => {
  it('reads both fields, resolving each address against the description’s own', () => {
    const r = readPlanetPictures({ nightLights: { src: 'pictures/night.png' }, cloudMap: { frames: ['c/0.png', '/c/1.png'], period: 86400 } }, HOME);
    expect(r.warnings).toEqual([]);
    expect(r.pictures).toEqual({
      nightLights: { src: 'https://planet.example/worlds/p/pictures/night.png' },
      cloudMap: { frames: ['https://planet.example/worlds/p/c/0.png', 'https://planet.example/c/1.png'], period: 86400 },
    });
  });

  it('takes one picture as a sequence of one, and `frames` before `src`', () => {
    expect(readPlanetPictures({ cloudMap: { src: 'clouds.jpg' } }, HOME).pictures?.cloudMap).toEqual({ frames: ['https://planet.example/worlds/p/clouds.jpg'] });
    expect(readPlanetPictures({ cloudMap: { src: 'one.png', frames: ['a.png', 'b.png'] } }, HOME).pictures?.cloudMap?.frames).toEqual([
      'https://planet.example/worlds/p/a.png',
      'https://planet.example/worlds/p/b.png',
    ]);
  });

  it('names none for a description that has neither field', () => {
    expect(readPlanetPictures({ terrain: 't.json' }, HOME)).toEqual({ warnings: [] });
  });

  it('refuses a picture on another origin, with the warning the terrain’s has', () => {
    const r = readPlanetPictures({ nightLights: { src: 'https://elsewhere.example/night.png' }, cloudMap: { frames: ['a.png', '//elsewhere.example/b.png'] } }, HOME);
    expect(r.warnings).toEqual(['veml:planet:other-origin', 'veml:planet:other-origin']);
    expect(r.pictures?.nightLights).toBeUndefined();
    // The sequence goes on without the picture it lacks.
    expect(r.pictures?.cloudMap?.frames).toEqual(['https://planet.example/worlds/p/a.png']);
  });

  it('refuses a scheme that is no place on the description’s origin', () => {
    for (const src of ['data:image/png;base64,AAAA', 'javascript:alert(1)', 'file:///etc/passwd', 'blob:https://planet.example/x']) {
      const r = readPlanetPictures({ nightLights: { src } }, HOME);
      expect(r.pictures, src).toBeUndefined();
      expect(r.warnings.length, src).toBe(1);
    }
  });

  it('passes over a field that is not as the profile writes it, with a warning', () => {
    for (const bad of [null, 'night.png', 7, [], {}, { src: '' }, { src: 5 }]) {
      const r = readPlanetPictures({ nightLights: bad }, HOME);
      expect(r.pictures, JSON.stringify(bad)).toBeUndefined();
      expect(r.warnings, JSON.stringify(bad)).toEqual(['veml:planet:invalid-picture']);
    }
    for (const bad of [null, 'c.png', {}, { frames: [] }, { frames: 'a.png' }, { frames: [3] }]) {
      const r = readPlanetPictures({ cloudMap: bad }, HOME);
      expect(r.pictures, JSON.stringify(bad)).toBeUndefined();
      expect(r.warnings, JSON.stringify(bad)).toEqual(['veml:planet:invalid-picture']);
    }
  });

  it('ignores a period that is not a number above 0, keeping the pictures', () => {
    for (const period of [0, -5, '60', NaN, Infinity, null]) {
      const r = readPlanetPictures({ cloudMap: { frames: ['a.png', 'b.png'], period } }, HOME);
      expect(r.warnings, String(period)).toEqual(['veml:planet:invalid-picture']);
      expect(r.pictures?.cloudMap, String(period)).toEqual({ frames: ['https://planet.example/worlds/p/a.png', 'https://planet.example/worlds/p/b.png'] });
    }
  });

  it('reads no more pictures of a sequence than its bound', () => {
    const frames = Array.from({ length: MAX_PICTURE_FRAMES + 40 }, (_, i) => `c/${i}.png`);
    const r = readPlanetPictures({ cloudMap: { frames, period: 10 } }, HOME);
    expect(MAX_PICTURE_FRAMES).toBe(64);
    expect(r.pictures?.cloudMap?.frames.length).toBe(64);
    expect(r.pictures?.cloudMap?.frames.at(-1)).toBe('https://planet.example/worlds/p/c/63.png');
  });

  it('is carried by the description, and a description without the fields is read as it was', () => {
    const plain = { format: 'planet/1', terrain: 'terrain/tileset.json', seaLevel: 2, styles: ['smooth'] };
    const before = readPlanetDescription(plain, HOME);
    expect(before.ok && 'pictures' in before.description).toBe(false);
    expect(before).toEqual({
      ok: true,
      description: { terrain: 'https://planet.example/worlds/p/terrain/tileset.json', styles: ['smooth'], sites: [], seaLevel: 2 },
      warnings: [],
    });
    const with_ = readPlanetDescription({ ...plain, nightLights: { src: 'n.png' }, cloudMap: { src: 'https://other.example/c.png' } }, HOME);
    expect(with_.ok && with_.description.pictures).toEqual({ nightLights: { src: 'https://planet.example/worlds/p/n.png' } });
    expect(with_.ok && with_.warnings).toEqual(['veml:planet:other-origin']);
  });
});

describe('where a place falls on a picture', () => {
  const at = (lat: number, lon: number) => pictureUv(geoDirection(lat, lon));
  const near = (a: [number, number], b: [number, number]) => {
    expect(a[0]).toBeCloseTo(b[0], 9);
    expect(a[1]).toBeCloseTo(b[1], 9);
  };

  it('puts the position 0,0 at its middle, east to the right and north at the top', () => {
    near(at(0, 0), [0.5, 0.5]);
    near(at(0, 90), [0.75, 0.5]);
    near(at(0, -90), [0.25, 0.5]);
    near(at(45, 0), [0.5, 0.25]);
    near(at(-45, 0), [0.5, 0.75]);
    expect(at(90, 0)[1]).toBeCloseTo(0, 9);
    expect(at(-90, 0)[1]).toBeCloseTo(1, 9);
  });

  it('is ((lon + 180) / 360, (90 − lat) / 180) for the profile’s own latitude and longitude, everywhere', () => {
    for (let lat = -85; lat <= 85; lat += 17) {
      for (let lon = -179; lon < 180; lon += 23) near(at(lat, lon), [(lon + 180) / 360, (90 - lat) / 180]);
    }
  });

  it('meets at its left and right edges, at longitude 180', () => {
    expect(at(0, 179.999)[0]).toBeGreaterThan(0.9999);
    expect(at(0, -179.999)[0]).toBeLessThan(0.0001);
  });

  it('does not depend on how far the place is from the centre', () => {
    const d = geoDirection(33, -71);
    near(pictureUv([d[0] * 6.4e6, d[1] * 6.4e6, d[2] * 6.4e6]), pictureUv(d));
  });

  // Measured, not assumed: a tileset laid out with longitude 0 on its own +x and 90 east on its +y (z up, the
  // convention published terrain of real bodies uses) lands in the planet's frame half a turn of longitude away.
  // A picture follows the frame, so over such a tileset it sits half a turn from the tileset's ground.
  it('measures a z-up tileset whose longitude 0 is its +x as half a turn of longitude from the frame’s', () => {
    const tilesetAt = (lat: number, lon: number): [number, number, number] => {
      const la = (lat * Math.PI) / 180, lo = (lon * Math.PI) / 180;
      return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
    };
    for (const [lat, lon] of [[0, 0], [0, 90], [30, -45], [-60, 120]] as const) {
      const [u, v] = pictureUv(tilesetToPlanet(tilesetAt(lat, lon)));
      const expected = ((lon + 180) / 360 + 0.5) % 1;
      expect(Math.abs(u - expected), `longitude ${lon}`).toBeLessThan(1e-9);
      expect(v).toBeCloseTo((90 - lat) / 180, 9);
    }
  });
});

describe('when the night lights show', () => {
  it('shows none of them with the sun on or above the horizon', () => {
    for (const up of [0, 1e-6, 0.01, 0.5, 1]) expect(nightShare(up), String(up)).toBe(0);
  });

  it('shows them whole with the sun 6 degrees down or more', () => {
    expect(NIGHT_FULL_SINE).toBeCloseTo(Math.sin((6 * Math.PI) / 180), 12);
    for (const up of [-NIGHT_FULL_SINE, -0.2, -1]) expect(nightShare(up), String(up)).toBe(1);
  });

  it('comes in smoothly between, more the lower the sun', () => {
    let last = 0;
    for (let i = 1; i < 20; i++) {
      const s = nightShare((-NIGHT_FULL_SINE * i) / 20);
      expect(s).toBeGreaterThan(last);
      expect(s).toBeLessThan(1);
      last = s;
    }
    expect(nightShare(-NIGHT_FULL_SINE / 2)).toBeCloseTo(0.5, 9);
  });

  it('writes the same sine for the shaders', () => {
    expect(Number(NIGHT_FULL_CONSTANT)).toBeCloseTo(NIGHT_FULL_SINE, 5);
  });
});

describe('the pictures of a sequence a time falls between', () => {
  it('shows the first at every whole multiple of the period', () => {
    for (const t of [0, 600, 1200, -600, 600 * 1e6]) expect(framesAt(t, 600, 4), String(t)).toEqual({ a: 0, b: 1, mix: 0 });
  });

  it('spaces them evenly over the period, passing from each to the next, and from the last back to the first', () => {
    expect(framesAt(150, 600, 4)).toEqual({ a: 1, b: 2, mix: 0 });
    expect(framesAt(225, 600, 4)).toEqual({ a: 1, b: 2, mix: 0.5 });
    const last = framesAt(562.5, 600, 4);
    expect(last.a).toBe(3);
    expect(last.b).toBe(0);
    expect(last.mix).toBeCloseTo(0.75, 9);
  });

  it('runs backward as time does, and stands still when time does', () => {
    // A quarter of a period before a whole multiple is three quarters of the way round.
    expect(framesAt(-150, 600, 4)).toEqual({ a: 3, b: 0, mix: 0 });
    expect(framesAt(-75, 600, 4).a).toBe(3);
    expect(framesAt(-75, 600, 4).mix).toBeCloseTo(0.5, 9);
    expect(framesAt(225, 600, 4)).toEqual(framesAt(225, 600, 4));
  });

  it('shows only the first without a period, with one picture, or at no time', () => {
    expect(framesAt(225, undefined, 4)).toEqual({ a: 0, b: 0, mix: 0 });
    expect(framesAt(225, 600, 1)).toEqual({ a: 0, b: 0, mix: 0 });
    expect(framesAt(NaN, 600, 4)).toEqual({ a: 0, b: 0, mix: 0 });
    expect(framesAt(225, 0, 4)).toEqual({ a: 0, b: 0, mix: 0 });
  });

  it('never names a picture the sequence does not have', () => {
    for (let i = 0; i < 2000; i++) {
      const t = (Math.sin(i * 12.9898) * 43758.5453) % 1e9;
      const f = framesAt(t, 86400, 7);
      expect(f.a >= 0 && f.a < 7 && f.b >= 0 && f.b < 7 && f.mix >= 0 && f.mix < 1, String(t)).toBe(true);
    }
  });
});

describe('a picture file’s own size', () => {
  it('is read from a PNG’s header and a JPEG’s frame', () => {
    expect(pictureSize(pngHeader(4096, 2048))).toEqual({ width: 4096, height: 2048 });
    expect(pictureSize(jpegHeader(1024, 512))).toEqual({ width: 1024, height: 512 });
  });

  it('is none for bytes that are neither, or cut short, or a page', () => {
    const text = (s: string) => new TextEncoder().encode(s);
    for (const bytes of [new Uint8Array(0), new Uint8Array(64), text('<html><script>alert(1)</script></html>'), text('GIF89a' + 'x'.repeat(40)), text('<svg xmlns="http://www.w3.org/2000/svg"/>'), pngHeader(8, 8).slice(0, 20), jpegHeader(8, 8).slice(0, 10)]) {
      expect(pictureSize(bytes)).toBeNull();
    }
    expect(pictureSize(pngHeader(0, 16))).toBeNull();
    // A segment whose length runs nowhere does not hang the reader.
    expect(pictureSize(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
  });
});

describe('the store a planet’s pictures are kept in', () => {
  type Held = { url: number; pixels: PicturePixels; released: boolean };
  const setup = (o: { files?: Record<string, Uint8Array | Response | Error>; heldBytes?: number; fileBytes?: number } = {}) => {
    const fetched: string[] = [];
    const decoded: [number, number][] = [];
    const warnings: [string, string][] = [];
    const uploaded: Held[] = [];
    const pending: Promise<unknown>[] = [];
    const store = createPictureStore<Held>({
      fetchImpl: async (url) => {
        fetched.push(url);
        const f = o.files?.[url];
        if (f instanceof Error) throw f;
        if (f instanceof Response) return f;
        return f ? new Response(f as BodyInit, { status: 200 }) : new Response(null, { status: 404 });
      },
      decode: async (_bytes, width, height) => {
        decoded.push([width, height]);
        return { width, height, data: new Uint8Array(width * height * 4) };
      },
      upload: (pixels) => {
        const h = { url: uploaded.length, pixels, released: false };
        uploaded.push(h);
        return h;
      },
      release: (h) => void (h.released = true),
      warn: (name, detail) => void warnings.push([name, detail]),
      track: (p) => {
        pending.push(p);
        return p;
      },
      ...(o.heldBytes !== undefined ? { heldBytes: o.heldBytes } : {}),
      ...(o.fileBytes !== undefined ? { fileBytes: o.fileBytes } : {}),
    });
    const settle = async () => {
      while (pending.length) await pending.shift();
    };
    return { store, fetched, decoded, warnings, uploaded, settle };
  };

  it('fetches a picture the first time it is wanted, by the fetch it is given, and holds it', async () => {
    const s = setup({ files: { 'https://p.example/a.png': pngHeader(8, 4) } });
    expect(s.store.want('https://p.example/a.png')).toBeUndefined();
    expect(s.fetched).toEqual(['https://p.example/a.png']);
    await s.settle();
    const held = s.store.want('https://p.example/a.png');
    expect(held?.pixels.width).toBe(8);
    expect(s.store.heldBytes()).toBe(8 * 4 * 4);
    // Held, it is not fetched again.
    s.store.want('https://p.example/a.png');
    expect(s.fetched.length).toBe(1);
    expect(s.warnings).toEqual([]);
  });

  it('fetches nothing that is not wanted', () => {
    const s = setup({ files: { 'https://p.example/a.png': pngHeader(8, 4) } });
    expect(s.store.held('https://p.example/a.png')).toBeUndefined();
    expect(s.store.failed('https://p.example/a.png')).toBe(false);
    expect(s.fetched).toEqual([]);
  });

  it('fetches one picture at a time', async () => {
    const s = setup({ files: { a: pngHeader(8, 4), b: pngHeader(8, 4) } });
    s.store.want('a');
    s.store.want('b');
    expect(s.fetched).toEqual(['a']);
    await s.settle();
    s.store.want('b');
    expect(s.fetched).toEqual(['a', 'b']);
  });

  it('leaves out a picture that cannot be fetched, with a warning, and does not ask again', async () => {
    const s = setup({ files: { thrown: new Error('offline') } });
    for (const url of ['missing', 'thrown']) {
      s.store.want(url);
      await s.settle();
      expect(s.store.failed(url), url).toBe(true);
      s.store.want(url);
    }
    expect(s.fetched).toEqual(['missing', 'thrown']);
    expect(s.warnings.map((w) => w[0])).toEqual(['veml:planet:picture-unavailable', 'veml:planet:picture-unavailable']);
    expect(s.uploaded).toEqual([]);
  });

  it('reads no file past its bound, whether the host says its length or not', async () => {
    const big = pngHeader(8, 4, 5000);
    const said = new Response(big as BodyInit, { status: 200, headers: { 'content-length': String(big.byteLength) } });
    const unsaid = new Response(new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < big.byteLength; i += 512) c.enqueue(big.slice(i, i + 512));
        c.close();
      },
    }), { status: 200 });
    const s = setup({ files: { said, unsaid, fits: pngHeader(8, 4, 100) }, fileBytes: 1024 });
    for (const url of ['said', 'unsaid', 'fits']) {
      s.store.want(url);
      await s.settle();
    }
    expect(s.store.failed('said')).toBe(true);
    expect(s.store.failed('unsaid')).toBe(true);
    expect(s.store.failed('fits')).toBe(false);
    expect(s.decoded.length).toBe(1);
    expect(MAX_PICTURE_FILE_BYTES).toBe(16 * 1024 * 1024);
  });

  it('reads none of a file whose host says it is past the bound', async () => {
    let pulled = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(c) {
          pulled++;
          c.enqueue(new Uint8Array(64));
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const s = setup({ files: { said: new Response(body, { status: 200, headers: { 'content-length': '999999' } }) }, fileBytes: 1024 });
    s.store.want('said');
    await s.settle();
    expect(s.store.failed('said')).toBe(true);
    expect(pulled).toBe(0);
    expect(cancelled).toBe(true);
  });

  it('decodes nothing that is not a PNG or a JPEG by its own bytes, whatever its name', async () => {
    const s = setup({ files: { 'page.png': new TextEncoder().encode('<html><body onload="alert(1)"></body></html>'), 'zeros.jpg': new Uint8Array(4096) } });
    for (const url of ['page.png', 'zeros.jpg']) {
      s.store.want(url);
      await s.settle();
      expect(s.store.failed(url)).toBe(true);
    }
    expect(s.decoded).toEqual([]);
  });

  it('decodes nothing whose header says more pixels than its bound: a small file is not a small picture', async () => {
    const s = setup({ files: { bomb: pngHeader(60000, 60000), edge: pngHeader(8192, 4096), over: pngHeader(8193, 4096) } });
    for (const url of ['bomb', 'edge', 'over']) {
      s.store.want(url);
      await s.settle();
    }
    expect(MAX_PICTURE_DECODE_PIXELS).toBe(8192 * 4096);
    expect(s.store.failed('bomb')).toBe(true);
    expect(s.store.failed('over')).toBe(true);
    expect(s.store.failed('edge')).toBe(false);
    expect(s.decoded.length).toBe(1);
  });

  it('draws a picture larger than its bound smaller, keeping its shape', async () => {
    const s = setup({ files: { wide: pngHeader(8192, 4096), tall: pngHeader(1000, 4000), small: pngHeader(300, 100) }, heldBytes: 1e12 });
    for (const url of ['wide', 'tall', 'small']) {
      s.store.want(url);
      await s.settle();
    }
    expect(s.decoded).toEqual([[MAX_PICTURE_WIDTH, MAX_PICTURE_HEIGHT], [512, 2048], [300, 100]]);
  });

  it('refuses pixels that are not the size asked for', async () => {
    const warnings: string[] = [];
    const store = createPictureStore<object>({
      fetchImpl: async () => new Response(pngHeader(8, 4) as BodyInit),
      decode: async () => ({ width: 9000, height: 9000, data: new Uint8Array(16) }),
      upload: () => ({}),
      release: () => {},
      warn: (n) => void warnings.push(n),
    });
    store.want('x');
    await new Promise((r) => setTimeout(r, 5));
    expect(store.failed('x')).toBe(true);
    expect(store.heldBytes()).toBe(0);
  });

  it('holds no more bytes than its bound, letting the least recently wanted go and never the two wanted last', async () => {
    const files = Object.fromEntries(['a', 'b', 'c', 'd'].map((n) => [n, pngHeader(16, 8)]));
    const one = 16 * 8 * 4;
    const s = setup({ files, heldBytes: 2 * one });
    for (const url of ['a', 'b']) {
      s.store.want(url);
      await s.settle();
    }
    expect(s.store.heldBytes()).toBe(2 * one);
    // `a` is wanted again, so `b` is the older when `c` arrives.
    s.store.want('a');
    s.store.want('c');
    await s.settle();
    expect(s.store.held('b')).toBeUndefined();
    expect(s.uploaded[1]!.released).toBe(true);
    expect(s.store.held('a')).toBeDefined();
    expect(s.store.held('c')).toBeDefined();
    expect(s.store.heldBytes()).toBe(2 * one);
    // A bound under two pictures still keeps two: the pair a sequence is drawn between.
    const tight = setup({ files, heldBytes: 1 });
    for (const url of ['a', 'b', 'c']) {
      tight.store.want(url);
      await tight.settle();
    }
    expect(tight.store.heldBytes()).toBe(2 * one);
    expect(tight.store.held('a')).toBeUndefined();
  });

  it('gives back everything it holds when the planet is left, and holds nothing that arrives after', async () => {
    const s = setup({ files: { a: pngHeader(8, 4), b: pngHeader(8, 4) } });
    s.store.want('a');
    await s.settle();
    s.store.want('b');
    s.store.dispose();
    await s.settle();
    expect(s.uploaded.length).toBe(1);
    expect(s.uploaded[0]!.released).toBe(true);
    expect(s.store.heldBytes()).toBe(0);
    expect(s.store.want('a')).toBeUndefined();
    expect(s.fetched).toEqual(['a', 'b']);
  });
});

describe('the pictures of a sequence drawn now', () => {
  const frames = ['f0', 'f1', 'f2', 'f3'];
  const storeOf = (held: string[], failed: string[] = []) => {
    const wanted: string[] = [];
    return {
      wanted,
      store: {
        want: (url: string) => (wanted.push(url), held.includes(url) ? url : undefined),
        held: (url: string) => (held.includes(url) ? url : undefined),
        failed: (url: string) => failed.includes(url),
        heldBytes: () => 0,
        dispose: () => {},
      },
    };
  };

  it('is the two the time falls between, where both are held', () => {
    const s = storeOf(frames);
    expect(sequenceNow(s.store, frames, 225, 600)).toEqual({ a: 'f1', b: 'f2', mix: 0.5 });
    expect(s.wanted).toEqual(['f1', 'f2']);
  });

  it('is the one of the two that is held, where only one is', () => {
    expect(sequenceNow(storeOf(['f1']).store, frames, 225, 600)).toEqual({ a: 'f1', b: 'f1', mix: 0 });
    expect(sequenceNow(storeOf(['f2']).store, frames, 225, 600)).toEqual({ a: 'f2', b: 'f2', mix: 0 });
  });

  it('is the nearest held picture round the sequence where neither is, asking only for the two it wants', () => {
    const s = storeOf(['f3']);
    expect(sequenceNow(s.store, frames, 0, 600)).toEqual({ a: 'f3', b: 'f3', mix: 0 });
    expect(s.wanted).toEqual(['f0', 'f1']);
  });

  it('is none while none is held', () => {
    expect(sequenceNow(storeOf([]).store, frames, 0, 600)).toBeNull();
  });

  it('asks once for a sequence of one', () => {
    const s = storeOf(['only']);
    expect(sequenceNow(s.store, ['only'], 12345, 600)).toEqual({ a: 'only', b: 'only', mix: 0 });
    expect(s.wanted).toEqual(['only']);
  });
});
