// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The sample in tests/fixtures/planet-pictures is what it says: a planet
 * description naming night lights and a cloud map of four pictures, each a
 * picture the client would take, laid out the way the profile says, so the
 * marks drawn into the night lights land where the profile puts them.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { readPlanetDescription } from '../../src/scene/planet/planetDescription';
import { MAX_PICTURE_FILE_BYTES, MAX_PICTURE_HEIGHT, MAX_PICTURE_WIDTH, pictureSize, pictureUv } from '../../src/scene/planet/planetPictures';
import { geoDirection } from '../../src/scene/planet/planetFrame';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'planet-pictures');
const HOME = 'https://worlds.example/planet-pictures/planet.json';

/** The pixels of a PNG the sample's maker wrote: 8 bits a channel, red green blue, rows unfiltered. */
function pixelsOf(file: Buffer): { width: number; height: number; at(lat: number, lon: number): number[] } {
  const width = file.readUInt32BE(16), height = file.readUInt32BE(20);
  const parts: Buffer[] = [];
  for (let at = 8; at < file.length; ) {
    const length = file.readUInt32BE(at);
    if (file.toString('ascii', at + 4, at + 8) === 'IDAT') parts.push(file.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const rows = inflateSync(Buffer.concat(parts));
  return {
    width,
    height,
    at(lat, lon) {
      // Where the client's own rule puts the place on the picture.
      const [u, v] = pictureUv(geoDirection(lat, lon));
      const x = Math.min(width - 1, Math.floor(u * width)), y = Math.min(height - 1, Math.floor(v * height));
      const i = y * (1 + width * 3) + 1 + x * 3;
      return [rows[i]!, rows[i + 1]!, rows[i + 2]!];
    },
  };
}

describe('the planet pictures sample', () => {
  const read = readPlanetDescription(JSON.parse(readFileSync(join(dir, 'planet.json'), 'utf8')), HOME);
  const pictures = read.ok ? read.description.pictures : undefined;
  const fileOf = (url: string) => readFileSync(join(dir, url.slice('https://worlds.example/planet-pictures/'.length)));

  it('names night lights and a sequence of four cloud pictures, with no warning', () => {
    expect(read.ok && read.warnings).toEqual([]);
    expect(pictures?.nightLights?.src).toBe('https://worlds.example/planet-pictures/pictures/night.png');
    expect(pictures?.cloudMap?.frames.length).toBe(4);
    expect(pictures?.cloudMap?.period).toBe(21600);
    expect(read.ok && read.description.terrain).toBe('https://worlds.example/sun-clock/terrain/tileset.json');
  });

  it('has pictures the client takes: PNGs twice as wide as high, within every bound', () => {
    for (const url of [pictures!.nightLights!.src, ...pictures!.cloudMap!.frames]) {
      const file = fileOf(url);
      const size = pictureSize(new Uint8Array(file));
      expect(size, url).toEqual({ width: 256, height: 128 });
      expect(size!.width <= MAX_PICTURE_WIDTH && size!.height <= MAX_PICTURE_HEIGHT && file.length <= MAX_PICTURE_FILE_BYTES, url).toBe(true);
    }
  });

  it('has its night-light marks where the profile’s latitude and longitude put them', () => {
    const night = pixelsOf(fileOf(pictures!.nightLights!.src));
    // The cross where the visitor arrives, and the dot north of it.
    expect(night.at(0, 0)).toEqual([255, 255, 255]);
    expect(night.at(30, 0)).toEqual([255, 255, 255]);
    expect(night.at(-30, 0)).not.toEqual([255, 255, 255]);
    // The dotted line runs east of the cross along the equator, and not west.
    const blue = [77, 204, 255];
    expect(night.at(0, 45)).toEqual(blue);
    expect(night.at(0, 85)).toEqual(blue);
    expect(night.at(0, -45)).not.toEqual(blue);
    expect(night.at(0, -85)).not.toEqual(blue);
  });

  it('has cloud pictures that differ, each the one before moved east, and that come round', () => {
    const frames = pictures!.cloudMap!.frames.map((f) => pixelsOf(fileOf(f)));
    const row = (p: (typeof frames)[number], shift: number) => Array.from({ length: 36 }, (_, i) => p.at(10, -175 + i * 10 - shift)[0]!);
    expect(row(frames[1]!, 0)).not.toEqual(row(frames[0]!, 0));
    // A cloud at a longitude in one picture is 30 degrees east of there in the next, and back where it was after four.
    for (let f = 0; f < 4; f++) {
      const next = frames[(f + 1) % 4]!;
      const moved = row(next, 0).map((v, i) => Math.abs(v - row(frames[f]!, 30)[i]!));
      // To within a pixel's worth: 30 degrees is not a whole number of this picture's pixels.
      expect(Math.max(...moved), `picture ${f} to the next`).toBeLessThanOrEqual(16);
      const still = row(next, 0).map((v, i) => Math.abs(v - row(frames[f]!, 0)[i]!));
      expect(Math.max(...still), `picture ${f} is not the next`).toBeGreaterThan(60);
    }
  });

  it('has a script that parses, asks for the press through the client, and never saves on a page’s word alone', () => {
    const script = readFileSync(join(dir, 'world.js'), 'utf8');
    expect(() => new Function(script)).not.toThrow();
    expect(script).toContain('card.TakeNextPress().then(');
    // The one File.Save is inside the answer to TakeNextPress.
    expect(script.indexOf('File.Save(')).toBeGreaterThan(script.indexOf('card.TakeNextPress().then('));
    expect(script.split('File.Save(').length - 1).toBe(1);
    const card = readFileSync(join(dir, 'card.html'), 'utf8');
    // The card's page says one thing to the world: whether the pointer is over its button.
    expect(card.split('postMessage(').length - 1).toBe(1);
    expect(card).toContain('parent.postMessage(on ? { over: true, button: {');
    expect(card).toContain(": { over: false }, '*');");
  });
});
