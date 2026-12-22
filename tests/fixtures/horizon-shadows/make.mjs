// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The sample planet for horizon data: an airless ball 100 km in radius with one ridge, 150 m high and 3 km long,
// and its sun held still two degrees over the ridge's horizon, in the west. The ridge's shadow lies about 2.5 km
// to its east, cast from further off than the shell draws any shadow of its own.
//
// Nothing it makes is kept in the repository. Write the world beside this file, then serve it:
//   node tests/fixtures/horizon-shadows/make.mjs
//   node tooling/static-server.mjs --port 4191 --overlay tests/fixtures      (in apps/webverse, after a build)
//   http://localhost:4191/index.html#world-url=http%3A%2F%2Flocalhost%3A4191%2Fhorizon-shadows%2Fworld.veml
// The baker is TypeScript read as it stands, so this needs a Node that runs it (22.18 or later).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bakeHorizon, horizonAttributes } from '../../../../../packages/ingest/src/planet/horizon.ts';

const R = 100_000;
const DEG = Math.PI / 180;
const DIRECTIONS = 16;
const HIGHEST = 160;
/** The hour at longitude 0 that puts the sun 88° of longitude to its west: two degrees up at the ridge. */
const TIME = 12 + 88 / 15;

const bump = (d, s) => Math.exp(-(d * d) / (2 * s * s));
/** The direction of a place `east` and `north` metres from latitude 0, longitude 0, where the ridge is. */
const up = (east, north) => {
  const lat = north / R, lon = east / R;
  return [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)];
};
const eastNorth = (d) => [R * Math.atan2(d[2], d[0]), R * Math.asin(d[1])];
/** The ground: level, but for the ridge running north and south through longitude 0. */
const altitude = (d) => {
  const [x, y] = eastNorth(d);
  if (Math.abs(x) > 3000 || Math.abs(y) > 6000) return 0;
  return 150 * bump(x, 180) * (Math.abs(y) < 1500 ? 1 : bump(Math.abs(y) - 1500, 300));
};
/** Whether a straight line from just over the ground toward the sun meets ground: what the baked data stands in for. */
const shadowed = (d, toSun) => {
  const r0 = R + altitude(d) + 0.05;
  for (let t = 1; t < 2 * R; ) {
    const q = [d[0] * r0 + toSun[0] * t, d[1] * r0 + toSun[1] * t, d[2] * r0 + toSun[2] * t];
    const r = Math.hypot(q[0], q[1], q[2]);
    if (r - R > HIGHEST && q[0] * toSun[0] + q[1] * toSun[1] + q[2] * toSun[2] > 0) return false;
    const clear = r - R - altitude([q[0] / r, q[1] / r, q[2] / r]);
    if (clear < 0) return true;
    t += Math.max(1, clear / 2);
  }
  return true;
};

export const SAMPLE = { radius: R, time: TIME, up, eastNorth, altitude, shadowed };

/** Angles from -180° to 180° (or -90° to 90°): `step` apart, and `fine` apart within `near` of 0. */
const lines = (limit, step, near, fine) => {
  const out = new Set();
  for (let a = -limit; a <= limit + 1e-9; a += step) out.add(Math.round(a * 1e6) / 1e6);
  for (let a = -near; a <= near + 1e-9; a += fine) out.add(Math.round(a * 1e6) / 1e6);
  return [...out].sort((a, b) => a - b);
};

/** The sample's files, by their path beside this one. */
export function buildSample() {
  // One tile for the whole ball: a lattice of latitude and longitude, 6° apart, and 0.04° (70 m) apart about the ridge.
  const lons = lines(180, 6, 2.2, 0.04);
  const lats = lines(90, 6, 1.6, 0.04);
  const count = lons.length * lats.length;
  const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3), colors = new Uint8Array(count * 4);
  const points = new Float64Array(count * 4);
  let i = 0;
  for (const lat of lats) {
    for (const lon of lons) {
      const d = [Math.cos(lat * DEG) * Math.cos(lon * DEG), Math.sin(lat * DEG), Math.cos(lat * DEG) * Math.sin(lon * DEG)];
      const a = altitude(d);
      // The planet frame's direction of (lat, lon); a glTF position (x, y, z) lands at (-x, y, z) in that frame.
      positions.set([-d[0] * (R + a), d[1] * (R + a), d[2] * (R + a)], i * 3);
      // The ground's slope across the ridge, for the light on its flanks.
      const [x, y] = eastNorth(d);
      const slope = (altitude(up(x + 5, y)) - altitude(up(x - 5, y))) / 10;
      const east = [-Math.sin(lon * DEG), 0, Math.cos(lon * DEG)];
      const n = [d[0] - east[0] * slope, d[1], d[2] - east[2] * slope];
      const len = Math.hypot(n[0], n[1], n[2]);
      normals.set([-n[0] / len, n[1] / len, n[2] / len], i * 3);
      colors.set([176, 172, 164, 255], i * 4);
      points.set([d[0], d[1], d[2], a], i * 4);
      i++;
    }
  }
  const indices = new Uint32Array((lons.length - 1) * (lats.length - 1) * 6);
  let at = 0;
  for (let j = 0; j < lats.length - 1; j++) {
    for (let k = 0; k < lons.length - 1; k++) {
      const a = j * lons.length + k, b = a + 1, c = a + lons.length, e = c + 1;
      // Mirrored in x, so wound the other way to face outward.
      indices.set([a, b, c, b, e, c], at);
      at += 6;
    }
  }
  const horizon = horizonAttributes(bakeHorizon({ radius: R, highest: HIGHEST, altitude }, points, { directions: DIRECTIONS, step: 20 }), DIRECTIONS);

  const bytes = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
  const parts = [bytes(positions), bytes(normals), bytes(colors), bytes(indices), ...horizon.map((h) => bytes(h.data))];
  const offsets = [];
  let length = 0;
  for (const p of parts) {
    offsets.push(length);
    length += p.length;
  }
  const gltf = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2, ...Object.fromEntries(horizon.map((h, k) => [h.name, 4 + k])) }, indices: 3, material: 0 }] }],
    materials: [{ name: 'ground', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 } }],
    buffers: [{ byteLength: length }],
    bufferViews: parts.map((p, k) => ({ buffer: 0, byteOffset: offsets[k], byteLength: p.length, target: k === 3 ? 34963 : 34962 })),
    accessors: [
      { bufferView: 0, componentType: 5126, count, type: 'VEC3', min: [-R - HIGHEST, -R - HIGHEST, -R - HIGHEST], max: [R + HIGHEST, R + HIGHEST, R + HIGHEST] },
      { bufferView: 1, componentType: 5126, count, type: 'VEC3' },
      { bufferView: 2, componentType: 5121, normalized: true, count, type: 'VEC4' },
      { bufferView: 3, componentType: 5125, count: indices.length, type: 'SCALAR' },
      ...horizon.map((_, k) => ({ bufferView: 4 + k, componentType: 5123, normalized: true, count, type: 'VEC4' })),
    ],
  };
  let json = Buffer.from(JSON.stringify(gltf));
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const bin = Buffer.concat(parts);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);
  const chunk = (type, data) => {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(data.length, 0);
    h.writeUInt32LE(type, 4);
    return Buffer.concat([h, data]);
  };
  const glb = Buffer.concat([header, chunk(0x4e4f534a, json), chunk(0x004e4942, bin)]);

  return {
    'terrain/tile.glb': new Uint8Array(glb.buffer, glb.byteOffset, glb.byteLength),
    'terrain/tileset.json': JSON.stringify(
      { asset: { version: '1.1' }, geometricError: 0, root: { boundingVolume: { sphere: [0, 0, 0, R + HIGHEST] }, geometricError: 0, refine: 'REPLACE', content: { uri: 'tile.glb' } } },
      null,
      2,
    ),
    'planet.json': JSON.stringify({ format: 'planet/1', terrain: 'terrain/tileset.json', horizon: { directions: DIRECTIONS } }, null, 2),
    // The visitor arrives a kilometre and a half west of the ridge, in the light, facing it and the shadow beyond.
    'world.veml': `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0"
      xmlns:planet="http://www.fivesqd.com/schemas/veml/4.0/profiles/planet"
      xmlns:hints="http://www.fivesqd.com/schemas/veml/4.0/profiles/client-hints"
      version="4.0">
  <metadata>
    <title>Long shadows sample</title>
    <profile>planet</profile>
    <profile>client-hints</profile>
  </metadata>
  <environment>
    <background color="#000000ff"/>
    <planet:planet src="planet.json" radius="${R}" reach="${R}" spawn="0,-0.86" day-length="0" time="${TIME.toFixed(6)}"/>
    <planet:entry id="default" at="0,-0.86" look="90,-5"/>
    <planet:entry id="above" at="0.4,1" look="250,-40"/>
    <hints:hints><hints:planet air="none" zoom="on"/></hints:hints>
  </environment>
</veml>
`,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const [path, body] of Object.entries(buildSample())) {
    mkdirSync(dirname(join(here, path)), { recursive: true });
    writeFileSync(join(here, path), body);
    console.log(`${path}: ${body.length} bytes`);
  }
}
