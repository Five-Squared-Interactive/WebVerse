// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Writes the sample beside this file: a small planet with a picture of its night lights and a cloud map of four
// pictures, under a world clock a thousand times fast, and a card on the screen whose Save button saves a file.
// The planet's ground is the sun-clock sample's (../sun-clock/terrain). The files it writes are kept beside it;
// run it again only to change them: node tests/fixtures/planet-pictures/make.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const R = 25000;
const W = 256, H = 128;

// ---- a PNG writer: 8 bits a channel, red green blue ----
const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc = (buf) => {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
const chunk = (name, data) => {
  const body = Buffer.concat([Buffer.from(name, 'ascii'), data]);
  const out = Buffer.alloc(8 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc(body), 8 + data.length);
  return out;
};
/** `at(lat, lon)` gives a pixel's red, green and blue, 0 to 1, for the middle of each pixel. */
const png = (at) => {
  const rows = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    // The top row is the north pole, the left column longitude −180: the profile's own layout.
    const lat = 90 - ((y + 0.5) / H) * 180;
    for (let x = 0; x < W; x++) {
      const lon = ((x + 0.5) / W) * 360 - 180;
      const c = at(lat, lon);
      for (let k = 0; k < 3; k++) rows[y * (1 + W * 3) + 1 + x * 3 + k] = Math.max(0, Math.min(255, Math.round(c[k] * 255)));
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(W, 0);
  head.writeUInt32BE(H, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
};

mkdirSync(join(here, 'pictures'), { recursive: true });

// ---- the night lights: towns scattered by a fixed rule, and marks that show which way round the picture is ----
const hash = (a, b) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
writeFileSync(
  join(here, 'pictures', 'night.png'),
  png((lat, lon) => {
    // A cross where the visitor arrives (0,0), and a line of dots along the equator eastward from it, one every 10 degrees.
    const cross = (Math.abs(lat) < 1.5 && Math.abs(lon) < 8) || (Math.abs(lon) < 1.5 && Math.abs(lat) < 8);
    const east = Math.abs(lat) < 1.5 && lon > 8 && lon < 95 && Math.abs((lon % 10) - 5) < 1.5;
    // One bright dot north of the cross, at 30 north.
    const north = Math.abs(lat - 30) < 2 && Math.abs(lon) < 2;
    if (cross || north) return [1, 1, 1];
    if (east) return [0.3, 0.8, 1];
    const cell = hash(Math.floor(lat / 6), Math.floor(lon / 6));
    const town = cell > 0.72 && hash(Math.floor(lat / 1.5), Math.floor(lon / 1.5)) > 0.55;
    return town ? [1, 0.78, 0.42] : [0, 0, 0];
  }),
);

// ---- the cloud map: four pictures of three bands of cloud, each 30 degrees east of the one before, so four come round ----
const FRAMES = 4;
for (let f = 0; f < FRAMES; f++) {
  writeFileSync(
    join(here, 'pictures', `clouds-${f}.png`),
    png((lat, lon) => {
      const turn = ((lon - (f * 120) / FRAMES) * Math.PI) / 180;
      const band = 0.5 + 0.5 * Math.sin(3 * turn + Math.sin((lat * Math.PI) / 60) * 2);
      const fade = Math.cos((lat * Math.PI) / 180);
      const c = Math.max(0, band * fade - 0.35) / 0.65;
      return [c, c, c];
    }),
  );
}

writeFileSync(
  join(here, 'planet.json'),
  JSON.stringify(
    {
      format: 'planet/1',
      terrain: '../sun-clock/terrain/tileset.json',
      nightLights: { src: 'pictures/night.png' },
      // One round of the four pictures every six hours of the world's time: 21.6 seconds at a thousand times fast.
      cloudMap: { frames: Array.from({ length: FRAMES }, (_, f) => `pictures/clouds-${f}.png`), period: 21600 },
    },
    null,
    2,
  ) + '\n',
);

writeFileSync(
  join(here, 'world.veml'),
  `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0"
      xmlns:planet="http://www.fivesqd.com/schemas/veml/4.0/profiles/planet"
      xmlns:hints="http://www.fivesqd.com/schemas/veml/4.0/profiles/client-hints"
      version="4.0">
  <metadata>
    <title>Planet pictures sample</title>
    <script src="world.js"/>
    <profile>planet</profile>
    <profile>client-hints</profile>
    <capability>files</capability>
  </metadata>
  <environment>
    <background color="#000000ff"/>
    <planet:planet src="planet.json" radius="${R}" reach="${R}" spawn="0,0" day-length="1200" time="12"/>
    <hints:hints><hints:planet zoom="on" air="3000" clouds="0.5" cloud-altitude="1500" cloud-opacity="0.85"/></hints:hints>
    <html tag="card" url="card.html" screen="0.02 0.14 0.24 0.3" on-message="card.said"/>
  </environment>
</veml>
`,
);
