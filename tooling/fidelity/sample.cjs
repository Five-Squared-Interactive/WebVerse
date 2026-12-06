// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Fidelity harness — region mean-RGB sampler (see README.md).
const { PNG } = require('pngjs');
const fs = require('fs');

const [, , pngPath, specPath, poseName] = process.argv;
if (!pngPath || !specPath || !poseName) {
  console.error('usage: node sample.cjs <png> <spec.json> <pose-name>');
  process.exit(2);
}

const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
const pose = spec.poses[poseName];
if (!pose) {
  console.error(`pose '${poseName}' not in ${specPath}`);
  process.exit(2);
}

const png = PNG.sync.read(fs.readFileSync(pngPath));
const region = ([x0, x1, y0, y1]) => {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * png.width + x) * 4;
      r += png.data[i];
      g += png.data[i + 1];
      b += png.data[i + 2];
      n++;
    }
  }
  return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
};

const out = {};
for (const [name, def] of Object.entries(pose.regions)) out[name] = region(def.rect);
console.log(JSON.stringify(out));
