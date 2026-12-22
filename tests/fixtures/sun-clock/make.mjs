// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Writes the sample planet world beside this file: a small planet whose script sets the world's sun, runs the
// world's clock a thousand times fast, and takes one of two boxes in and out of the sun's light. The files it
// writes are kept beside it; run it again only to change them: node tests/fixtures/sun-clock/make.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const R = 25000;

// ---- the planet's one terrain tile: a sphere, banded so its turning shows ----
const LON = 64, LAT = 32;
const positions = [], normals = [], colors = [], indices = [];
for (let j = 0; j <= LAT; j++) {
  const lat = (j / LAT - 0.5) * Math.PI;
  for (let i = 0; i <= LON; i++) {
    const lon = (i / LON) * 2 * Math.PI;
    // The planet frame's direction of (lat, lon); a glTF position (x, y, z) lands at (-x, y, z) in that frame.
    const d = [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)];
    positions.push(-d[0] * R, d[1] * R, d[2] * R);
    normals.push(-d[0], d[1], d[2]);
    const check = (Math.floor(i / 4) + Math.floor(j / 4)) % 2;
    colors.push(...(check ? [92, 133, 77, 255] : [128, 112, 77, 255]));
  }
}
for (let j = 0; j < LAT; j++) {
  for (let i = 0; i < LON; i++) {
    const a = j * (LON + 1) + i, b = a + 1, c = a + LON + 1, e = c + 1;
    // Mirrored in x, so wound the other way to face outward.
    indices.push(a, b, c, b, e, c);
  }
}
const f32 = (a) => Buffer.from(new Float32Array(a).buffer);
const parts = [f32(positions), f32(normals), Buffer.from(new Uint8Array(colors)), Buffer.from(new Uint16Array(indices).buffer)];
const offsets = [];
let at = 0;
for (const p of parts) {
  offsets.push(at);
  at += p.length;
}
const count = positions.length / 3;
const gltf = {
  asset: { version: '2.0' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0 }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3, material: 0 }] }],
  materials: [{ name: 'ground', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 } }],
  buffers: [{ byteLength: at }],
  bufferViews: parts.map((p, i) => ({ buffer: 0, byteOffset: offsets[i], byteLength: p.length, target: i === 3 ? 34963 : 34962 })),
  accessors: [
    { bufferView: 0, componentType: 5126, count, type: 'VEC3', min: [-R, -R, -R], max: [R, R, R] },
    { bufferView: 1, componentType: 5126, count, type: 'VEC3' },
    { bufferView: 2, componentType: 5121, normalized: true, count, type: 'VEC4' },
    { bufferView: 3, componentType: 5123, count: indices.length, type: 'SCALAR' },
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
mkdirSync(join(here, 'terrain'), { recursive: true });
writeFileSync(join(here, 'terrain', 'sphere.glb'), Buffer.concat([header, chunk(0x4e4f534a, json), chunk(0x004e4942, bin)]));
writeFileSync(
  join(here, 'terrain', 'tileset.json'),
  JSON.stringify({ asset: { version: '1.1' }, geometricError: 0, root: { boundingVolume: { sphere: [0, 0, 0, R] }, geometricError: 0, refine: 'REPLACE', content: { uri: 'sphere.glb' } } }, null, 2),
);
writeFileSync(join(here, 'planet.json'), JSON.stringify({ format: 'planet/1', terrain: 'terrain/tileset.json' }, null, 2));

// ---- the world: the visitor arrives at latitude 0, longitude 0, which is the planet frame's +x ----
// The planet declares a twenty-minute day of its own; the world's sun replaces it once the script runs.
writeFileSync(
  join(here, 'world.veml'),
  `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0"
      xmlns:planet="http://www.fivesqd.com/schemas/veml/4.0/profiles/planet"
      xmlns:hints="http://www.fivesqd.com/schemas/veml/4.0/profiles/client-hints"
      version="4.0">
  <metadata>
    <title>Sun, clock and sunlight sample</title>
    <script src="world.js"/>
    <profile>planet</profile>
    <profile>client-hints</profile>
  </metadata>
  <environment>
    <background color="#000000ff"/>
    <planet:planet src="planet.json" radius="${R}" reach="${R}" spawn="0,0" day-length="1200" time="12"/>
    <hints:hints><hints:planet air="9000" clouds="0.4"/></hints:hints>
    <primitive id="lit" tag="lit" shape="cube" color="#e0e0e0ff">
      <transform><position x="${R + 2}" y="8" z="-2"/><scale x="1.5" y="1.5" z="1.5"/></transform>
    </primitive>
    <primitive id="dimmed" tag="dimmed" shape="cube" color="#e0e0e0ff">
      <transform><position x="${R + 2}" y="8" z="2"/><scale x="1.5" y="1.5" z="1.5"/></transform>
    </primitive>
  </environment>
</veml>
`,
);

writeFileSync(
  join(here, 'world.js'),
  `// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The world's own "physics": this script alone decides where the sun is, what time it is,
// and how lit the second box is. The shell only draws what it is told.

// The world's clock: the real date now, running a thousand times fast. The clouds race with it.
var RATE = 1000;
Time.SetWorldClock(Date.now() / 1000, RATE);

// A day of the world's time, in seconds: at a thousand times fast it passes in 86.4 seconds.
var DAY = 86400;
var dimmed = Entity.Get('dimmed');
var logged = -1;

Time.OnFrame(function () {
  var clock = Time.GetWorldClock();
  // The sun circles the planet's axis (+y) once a day, a little north of the equator. Noon at the
  // arrival point (the planet frame's +x) is when the angle is 0.
  var angle = 2 * Math.PI * ((clock.time % DAY) / DAY - 0.5);
  Environment.SetSun(new Vector3(Math.cos(angle), 0.2, Math.sin(angle)));

  // The second box passes through shade every twelve seconds of the visitor's time: lit, partly lit, dark.
  var phase = (Date.now() / 1000) % 12;
  var share = phase < 4 ? 1 : phase < 6 ? 1 - (phase - 4) / 2 : phase < 10 ? 0 : (phase - 10) / 2;
  if (dimmed) dimmed.SetSunlight(share);

  var second = Math.floor(Date.now() / 1000);
  if (second !== logged && second % 5 === 0) {
    logged = second;
    var sun = Environment.GetSun();
    Logging.Log('world time ' + new Date(clock.time * 1000).toISOString() + ' x' + clock.rate +
      ' | sun ' + sun.x.toFixed(2) + ',' + sun.y.toFixed(2) + ',' + sun.z.toFixed(2) +
      ' | dimmed box sunlight ' + (dimmed ? dimmed.GetSunlight().toFixed(2) : 'n/a'));
  }
});
`,
);
console.log('wrote world.veml, world.js, planet.json and terrain/ in', here);
