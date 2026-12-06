// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Fidelity harness — region comparison gate (see README.md).
// With a golden PNG: shell-vs-golden per region. Without one: shell-vs-the
// PINNED values recorded in the spec (a pure regression gate, no Blender).
// Exit 1 on any breach — an environment change can no longer silently move a
// verified region (the B1 window-reflection regression class).
const { PNG } = require('pngjs');
const fs = require('fs');

const [, , specPath, poseName, shellPath, goldenPath] = process.argv;
if (!specPath || !poseName || !shellPath) {
  console.error('usage: node compare.cjs <spec.json> <pose-name> <shell.png> [golden.png]');
  process.exit(2);
}

const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
const pose = spec.poses[poseName];
if (!pose) {
  console.error(`pose '${poseName}' not in ${specPath}`);
  process.exit(2);
}

const mean = (png, [x0, x1, y0, y1]) => {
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

const shell = PNG.sync.read(fs.readFileSync(shellPath));
const golden = goldenPath ? PNG.sync.read(fs.readFileSync(goldenPath)) : null;
const defaultTolerance = spec.tolerance ?? 12;

let failed = false;
for (const [name, def] of Object.entries(pose.regions)) {
  const got = mean(shell, def.rect);
  // A region may be excluded from the golden comparison by standing decision
  // (pane regions: Eevee's viewport panes reflect the room) while its pin
  // still gates it.
  if (golden && def.goldenSkip) {
    console.log(`SKIP  ${name}: not compared against a golden (goldenSkip)`);
    continue;
  }
  const want = golden ? mean(golden, def.rect) : def.pinned;
  if (!want) {
    console.log(`SKIP  ${name}: no golden and no pinned values`);
    continue;
  }
  // Two claims, two tolerances: the pin is the shell's own last verified
  // value (tight), the golden band is the measured residual against Eevee
  // that the exposure and tone-mapping work owns (recorded per region).
  const tol = (golden ? def.goldenTolerance : undefined) ?? def.tolerance ?? defaultTolerance;
  const delta = Math.max(...got.map((v, i) => Math.abs(v - want[i])));
  const ok = delta <= tol;
  if (!ok) failed = true;
  console.log(
    `${ok ? 'OK   ' : 'BREACH'} ${name}: shell=[${got}] ${golden ? 'golden' : 'pinned'}=[${want}] maxΔ=${delta} tol=${tol}`,
  );
}
process.exit(failed ? 1 : 0);
