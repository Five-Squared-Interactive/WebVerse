// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Bundle-budget gate: the built MAIN bundle — every JS file
 * statically referenced by dist/index.html (script tags + modulepreload) —
 * must gzip to <= the limit in tooling/bundle-budget.json. Dynamically
 * imported (code-split) chunks are excluded by construction: they are not
 * referenced from index.html.
 *
 * Exits non-zero when over budget. Run via `npm run check:budget` after
 * `npm run build`.
 */
import { readFileSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The published-world boot's first paint: `webverse-boot.js` and its
 * STATIC import closure (`from"./x.js"`, `import"./x.js"`), each path
 * relative to the importing file. Dynamic `import()` chunks load later and
 * are not first paint. `read(path)` returns a file's text, or undefined.
 */
export function bootFirstPaintPaths(read, entry = 'webverse-boot.js') {
  const seen = new Set();
  const walk = (rel) => {
    if (seen.has(rel)) return;
    const src = read(rel);
    if (src === undefined) return;
    seen.add(rel);
    const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/') + 1) : '';
    const staticOnly = src.replace(/import\(\s*["'][^"']*["']\s*\)/g, '');
    for (const m of staticOnly.matchAll(/(?:from|import)\s*["']\.\/([^"']+\.js)["']/g)) {
      walk(normalize(dir + m[1]));
    }
  };
  const normalize = (p) => {
    const out = [];
    for (const part of p.split('/')) {
      if (part === '..') out.pop();
      else if (part !== '.' && part !== '') out.push(part);
    }
    return out.join('/');
  };
  walk(entry);
  return [...seen];
}

/** Extract main-bundle JS paths (relative) from index.html contents. */
export function extractMainBundlePaths(indexHtml) {
  const paths = new Set();
  // <script ... src="..."> and <link rel="modulepreload" href="...">
  const re = /<(?:script[^>]*\ssrc|link[^>]*\shref)="([^"]+\.js)"/g;
  let m;
  while ((m = re.exec(indexHtml)) !== null) {
    paths.add(m[1].replace(/^\.\//, ''));
  }
  return [...paths];
}

/** Gzip-size a buffer at max compression (what a static host would serve). */
export function gzippedSize(buffer) {
  return gzipSync(buffer, { level: 9 }).length;
}

/** Pure budget decision. */
export function isWithinBudget(totalGzipBytes, limitKB) {
  return totalGzipBytes <= limitKB * 1024;
}

export function loadBudget(budgetJson) {
  const budget = JSON.parse(budgetJson);
  if (typeof budget.mainBundleGzipKB !== 'number' || budget.mainBundleGzipKB <= 0) {
    throw new Error('bundle-budget.json must define a positive numeric mainBundleGzipKB');
  }
  return budget;
}

function main() {
  const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const distDir = join(projectRoot, 'dist');
  const indexPath = join(distDir, 'index.html');
  const budgetPath = join(projectRoot, 'tooling', 'bundle-budget.json');

  if (!existsSync(indexPath)) {
    console.error(`[budget] ${indexPath} not found — run \`npm run build\` first.`);
    process.exit(2);
  }

  const budget = loadBudget(readFileSync(budgetPath, 'utf8'));
  const paths = extractMainBundlePaths(readFileSync(indexPath, 'utf8'));

  if (paths.length === 0) {
    console.error('[budget] no JS files referenced from dist/index.html — build looks broken.');
    process.exit(2);
  }

  let total = 0;
  for (const p of paths) {
    const size = gzippedSize(readFileSync(join(distDir, p)));
    total += size;
    console.log(`[budget]   ${p}: ${(size / 1024).toFixed(1)} KB gzip`);
  }

  const totalKB = total / 1024;

  // The published-world boot: the page a world's link opens. Measured
  // the same way (gzip per file), against its own limit.
  if (typeof budget.bootBundleGzipKB === 'number' && existsSync(join(distDir, 'webverse-boot.js'))) {
    const bootPaths = bootFirstPaintPaths((p) => {
      const f = join(distDir, p);
      return existsSync(f) ? readFileSync(f, 'utf8') : undefined;
    });
    let boot = 0;
    for (const p of bootPaths) boot += gzippedSize(readFileSync(join(distDir, p)));
    const bootKB = boot / 1024;
    console.log(
      `[budget] published-world boot first paint: ${bootKB.toFixed(1)} KB gzip across ${bootPaths.length} files (limit ${budget.bootBundleGzipKB} KB)`,
    );
    if (!isWithinBudget(boot, budget.bootBundleGzipKB)) {
      console.error(
        `[budget] FAIL: the published-world boot is ${(bootKB - budget.bootBundleGzipKB).toFixed(1)} KB over its ${budget.bootBundleGzipKB} KB budget (two seconds to walkable).`,
      );
      process.exit(1);
    }
  }
  console.log(
    `[budget] main bundle total: ${totalKB.toFixed(1)} KB gzip (limit ${budget.mainBundleGzipKB} KB)`,
  );

  if (!isWithinBudget(total, budget.mainBundleGzipKB)) {
    // Say what to DO, not only what the number was. Whoever hits
    // this is usually someone whose feature is fine and who has just
    // inherited a ceiling earlier changes walked up to. The number alone
    // invites the cheapest wrong answer - nudging the limit inside
    // whichever PR happens to trip first, which is how a budget stops
    // meaning anything.
    const overBy = (totalKB - budget.mainBundleGzipKB).toFixed(1);
    console.error(
      `[budget] FAIL: main bundle is ${totalKB.toFixed(1)} KB gzip, ` +
        `${overBy} KB over the ${budget.mainBundleGzipKB} KB budget (NFR2).`,
    );
    console.error('[budget] What to do, in order of preference:');
    console.error(
      '[budget]   1. Code-split it. The policy is that subsystems a TYPICAL world does not',
    );
    console.error(
      '[budget]      use are split; see the "note" field in tooling/bundle-budget.json.',
    );
    console.error(
      '[budget]   2. Take a named reclaim. That same note lists candidates already measured,',
    );
    console.error(
      '[budget]      with their sizes and the conditions under which the ceiling drops again.',
    );
    console.error(
      '[budget]   3. Raise the ceiling ONLY as a deliberate decision, in the PR that needs it,',
    );
    console.error(
      '[budget]      recording in its body and in bundle-budget.json what the new headroom is for.',
    );
    process.exit(1);
  }
  console.log('[budget] OK');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
