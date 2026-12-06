// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Fidelity harness — WebGPU shell screenshot (see README.md).
// Real Chrome (`channel:'chrome'`) because the bundled Chromium cannot start
// WebGPU on Windows (missing dxil.dll → silent WebGL2 fallback), and the
// distinct-color verdict because property-level assertions have been green
// while the canvas was black.
const { chromium } = require('@playwright/test');
const { PNG } = require('pngjs');
const fs = require('fs');

const [, , appUrl, rawWorldUrl, outPath, poseArg] = process.argv;
if (!appUrl || !rawWorldUrl || !outPath) {
  console.error('usage: node shot.cjs <app-url> <world-url> <out.png> [x,y,z,yawRad[,pitchRad]]');
  console.error('  world-url: http(s) URL, or app-relative WITHOUT a leading');
  console.error('  slash (worlds/x/index.veml) — Git Bash rewrites /worlds/…');
  console.error('  into its install prefix (MSYS path conversion).');
  console.error('  pose: overrides the entry point via the dev-handle test');
  console.error('  surface (teleportFeet + setLook) — required for pitched');
  console.error('  poses, which no VEML entry-point can express.');
  process.exit(2);
}
let pose = null;
if (poseArg) {
  const n = poseArg.split(',').map(Number);
  if (n.length < 4 || n.some((v) => !Number.isFinite(v))) {
    console.error('bad pose — expected x,y,z,yawRad[,pitchRad]');
    process.exit(2);
  }
  pose = { x: n[0], y: n[1], z: n[2], yaw: n[3], pitch: n[4] ?? 0 };
}
const worldUrl = /^https?:/.test(rawWorldUrl)
  ? rawWorldUrl
  : `/${rawWorldUrl.replace(/^\/+/, '')}`;

(async () => {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-webgpu'],
  });
  const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
  await page.goto(appUrl);
  await page.waitForFunction(() => window.__webverse?.ready === true, null, { timeout: 30000 });
  // Fire-and-forget: loadWorld's returned navigation promise settles on the
  // world's own schedule; the loaded flag below is the wait contract.
  await page.evaluate((u) => {
    void window.__webverse.loadWorld(u);
  }, worldUrl);
  // Polled evaluate instead of waitForFunction: the rAF-polled predicate was
  // observed timing out on a world the same predicate (via evaluate) reported
  // loaded — poll the proven primitive.
  const deadline = Date.now() + 120000;
  let loaded = false;
  while (Date.now() < deadline && !loaded) {
    loaded = await page.evaluate(() => window.__webverse?.worldState?.loaded === true);
    if (!loaded) await page.waitForTimeout(500);
  }
  if (!loaded) {
    const st = await page.evaluate(() =>
      JSON.stringify({ ready: window.__webverse?.ready, ws: window.__webverse?.worldState }).slice(0, 300),
    );
    throw new Error(`world never reached worldState.loaded — ${st}`);
  }
  // Settle: streamed glb + async environment install (the install is logged,
  // not awaited by worldState.loaded).
  await page.waitForTimeout(8000);
  if (pose) {
    await page.evaluate(
      ([x, y, z, yaw, pitch]) => {
        window.__webverse.teleportFeet(x, y, z);
        window.__webverse.setLook(yaw, pitch);
      },
      [pose.x, pose.y, pose.z, pose.yaw, pose.pitch],
    );
    await page.waitForTimeout(800);
  }
  await page.screenshot({ path: outPath });
  const engine = await page.evaluate(() => window.__webverse.engineKind);
  const png = PNG.sync.read(fs.readFileSync(outPath));
  const colors = new Set();
  for (let i = 0; i < png.data.length; i += 4) {
    colors.add((png.data[i] << 16) | (png.data[i + 1] << 8) | png.data[i + 2]);
    if (colors.size > 5000) break;
  }
  const verdict = colors.size < 8 ? 'BLANK/BLACK' : 'RENDERS';
  console.log(JSON.stringify({ engine, distinctColors: colors.size, verdict }));
  await browser.close();
  process.exit(verdict === 'RENDERS' ? 0 : 1);
})().catch((e) => {
  console.error('FAIL', e.message);
  process.exit(2);
});
