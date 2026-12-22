// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet baked from an image by the converter's planet bake, read by the
 * shell's own description reader and 3D Tiles reader: it is accepted with
 * no warning, and a pixel of the image is where the shell's frame puts its
 * latitude and longitude.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { bakePlanet } from '@fivesqd/ingest/planet';
import { afterAll, describe, expect, it } from 'vitest';
import { readPlanetDescription } from '../../src/scene/planet/planetDescription';
import { geoOf, geoPoint, planetToTileset, tilesetToPlanet, type Vec3 } from '../../src/scene/planet/planetFrame';
import { createTileTree } from '../../src/scene/planet/tiles3d';

const BASE = 'https://planet.example/sample/';
const RADIUS = 50_000;
const W = 32, H = 16;
/**
 * The red pixel, and the latitude and longitude of its middle in an image whose left edge is longitude −180. It lies
 * inside a tile, so no vertex round it is on an edge and held twice.
 */
const MARK = { x: 26, y: 5 };
const MARK_AT = { lat: 90 - ((MARK.y + 0.5) * 180) / H, lon: -180 + ((MARK.x + 0.5) * 360) / W };

const work = mkdtempSync(join(tmpdir(), 'planet-baked-tileset-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** An 8-bit RGB PNG, every row unfiltered. */
function png(width: number, height: number, rgb: (x: number, y: number) => [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    let c = ~0;
    for (const b of body) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    }
    const length = Buffer.alloc(4), crc = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    crc.writeUInt32BE(~c >>> 0);
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set(rgb(x, y), y * (width * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** A tile's vertices in the tileset's frame, each with how much redder than green or blue it is. */
function verticesOf(bytes: Uint8Array): { at: Vec3; red: number }[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)));
  const bin = 20 + jsonLength + 8;
  const node = json.nodes[json.scenes[json.scene].nodes[0]];
  const primitive = json.meshes[node.mesh].primitives[0];
  const start = (accessor: number): number => bin + (json.bufferViews[json.accessors[accessor].bufferView].byteOffset ?? 0);
  const [pos, col] = [start(primitive.attributes.POSITION), start(primitive.attributes.COLOR_0)];
  const t = node.translation as Vec3;
  const out: { at: Vec3; red: number }[] = [];
  for (let v = 0; v < json.accessors[primitive.attributes.POSITION].count; v++) {
    const g: Vec3 = [t[0] + view.getFloat32(pos + v * 12, true), t[1] + view.getFloat32(pos + v * 12 + 4, true), t[2] + view.getFloat32(pos + v * 12 + 8, true)];
    const [r, gr, b] = [view.getUint16(col + v * 8, true), view.getUint16(col + v * 8 + 2, true), view.getUint16(col + v * 8 + 4, true)];
    // 3D Tiles turns glTF's y-up content to its own z-up frame: glTF (x, y, z) is the tileset's (x, −z, y).
    out.push({ at: [g[0], -g[2], g[1]], red: (r - Math.max(gr, b)) / 65535 });
  }
  return out;
}

describe('a planet baked from an image, read by the shell', () => {
  const out = join(work, 'planet');
  const baked = (async () => {
    const color = join(work, 'color.png');
    writeFileSync(color, png(W, H, (x, y) => (x === MARK.x && y === MARK.y ? [255, 0, 0] : [70, 70, 70])));
    await bakePlanet({ out, radius: RADIUS, color, tileCells: 8 });
  })();
  const fileOf = (url: string): string => join(out, url.slice(BASE.length));

  it('has a description the shell accepts, naming terrain on its own origin', async () => {
    await baked;
    const read = readPlanetDescription(JSON.parse(readFileSync(join(out, 'planet.json'), 'utf8')), BASE + 'planet.json');
    expect(read).toMatchObject({ ok: true, warnings: [] });
    expect(read.ok && read.description.terrain).toBe(BASE + 'terrain/tileset.json');
  });

  it('is read without a warning, covers the planet from far away, and refines to its finest tiles from near the ground', async () => {
    await baked;
    const tree = createTileTree({ url: BASE + 'terrain/tileset.json', fetchJson: async (url) => JSON.parse(readFileSync(fileOf(url), 'utf8')) });
    const ready = new Set<string>();
    const settle = async (position: Vec3) => {
      const camera = { position, screenHeight: 1000, fovY: Math.PI / 3 };
      for (let i = 0; i < 12; i++) {
        const s = tree.select(camera, { maxScreenError: 16, ready: (u) => ready.has(u) });
        for (const u of s.request) ready.add(u);
        await tree.idle();
      }
      return tree.select(camera, { maxScreenError: 16, ready: (u) => ready.has(u) });
    };
    const far = await settle(planetToTileset(geoPoint(RADIUS, MARK_AT.lat, MARK_AT.lon, RADIUS * 200)));
    expect(far.ready).toBe(true);
    // The whole planet as its two coarsest tiles: a half each.
    expect(far.show.length).toBe(2);
    const near = await settle(planetToTileset(geoPoint(RADIUS, MARK_AT.lat, MARK_AT.lon, 500)));
    expect(near.ready).toBe(true);
    expect(near.show.length).toBeGreaterThan(2);
    expect(tree.warnings()).toEqual([]);

    // The reddest ground drawn from there is the marked pixel, where the shell's frame puts its latitude and longitude.
    const sum: Vec3 = [0, 0, 0];
    let weight = 0;
    for (const url of near.show) {
      for (const v of verticesOf(readFileSync(fileOf(url)))) {
        if (v.red <= 0) continue;
        const p = tilesetToPlanet(v.at);
        for (let k = 0; k < 3; k++) sum[k] = sum[k]! + v.red * p[k]!;
        weight += v.red;
      }
    }
    expect(weight).toBeGreaterThan(0.5);
    const found = geoOf(sum, RADIUS);
    expect(Math.abs(found.lat - MARK_AT.lat)).toBeLessThan(1);
    expect(Math.abs(found.lon - MARK_AT.lon)).toBeLessThan(1);
  });

  it('is not written with longitude 0 on the tileset’s +x, which the shell would show half a turn round', () => {
    // A tileset that put (lat, lon) at (cos lat · cos lon, cos lat · sin lon, sin lat) × radius, read by the shell's frame.
    const rad = Math.PI / 180;
    const written = (lat: number, lon: number): Vec3 => [RADIUS * Math.cos(lat * rad) * Math.cos(lon * rad), RADIUS * Math.cos(lat * rad) * Math.sin(lon * rad), RADIUS * Math.sin(lat * rad)];
    const shown = geoOf(tilesetToPlanet(written(MARK_AT.lat, MARK_AT.lon)), RADIUS);
    expect(shown.lat).toBeCloseTo(MARK_AT.lat, 6);
    expect(Math.abs(shown.lon - MARK_AT.lon)).toBeCloseTo(180, 6);
  });
});
