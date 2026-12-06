// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  bootFirstPaintPaths,
  extractMainBundlePaths,
  gzippedSize,
  isWithinBudget,
  loadBudget,
} from '../../tooling/check-bundle-budget.mjs';

describe('bundle-budget gate (NFR2)', () => {
  it('extracts script src and modulepreload href JS paths from index.html', () => {
    const html = `
      <head>
        <link rel="modulepreload" crossorigin href="./assets/vendor-abc123.js">
        <link rel="stylesheet" href="./assets/index-abc.css">
      </head>
      <body>
        <script type="module" crossorigin src="./assets/index-def456.js"></script>
      </body>`;
    expect(extractMainBundlePaths(html).sort()).toEqual([
      'assets/index-def456.js',
      'assets/vendor-abc123.js',
    ]);
  });

  it('does not count dynamically imported chunks (absent from index.html)', () => {
    expect(extractMainBundlePaths('<script type="module" src="./assets/main-1.js"></script>')).toEqual([
      'assets/main-1.js',
    ]);
  });

  it('budget decision is a hard lte comparison in KB', () => {
    expect(isWithinBudget(150 * 1024, 150)).toBe(true);
    expect(isWithinBudget(150 * 1024 + 1, 150)).toBe(false);
  });

  it('gzips deterministically at max level', () => {
    const buf = Buffer.from('a'.repeat(10_000));
    expect(gzippedSize(buf)).toBeLessThan(200);
  });

  it('rejects a malformed budget file', () => {
    expect(() => loadBudget('{}')).toThrow(/mainBundleGzipKB/);
    expect(() => loadBudget('{"mainBundleGzipKB": -1}')).toThrow(/mainBundleGzipKB/);
    expect(loadBudget('{"mainBundleGzipKB": 150}').mainBundleGzipKB).toBe(150);
  });
});

// The published-world boot (webverse-boot.js) is the page a visitor's link
// opens, so it has its own budget alongside dist/index.html. Its first paint is the entry plus its STATIC import
// closure; dynamic import() chunks load later and are not first paint.
describe('bootFirstPaintPaths (#430)', () => {
  const files: Record<string, string> = {
    'webverse-boot.js': 'import{a}from"./boot-assets/a.js";import"./boot-assets/b.js";const x=()=>import("./boot-assets/lazy.js");',
    'boot-assets/a.js': 'import{c}from"./c.js";export const a=1;',
    'boot-assets/b.js': 'export const b=2;',
    'boot-assets/c.js': 'export const c=3;',
    'boot-assets/lazy.js': 'import{a}from"./a.js";',
  };
  const read = (p: string): string | undefined => files[p];

  it('follows static imports, relative to each file, and skips dynamic import()', () => {
    expect(bootFirstPaintPaths(read).sort()).toEqual(
      ['webverse-boot.js', 'boot-assets/a.js', 'boot-assets/b.js', 'boot-assets/c.js'].sort(),
    );
  });

  it('no entry, no paths', () => {
    expect(bootFirstPaintPaths(() => undefined)).toEqual([]);
  });

  it('the budget file carries a positive boot limit', () => {
    const budget = JSON.parse(readFileSync(join(__dirname, '..', '..', 'tooling', 'bundle-budget.json'), 'utf8')) as {
      bootBundleGzipKB?: number;
    };
    expect(budget.bootBundleGzipKB).toBeGreaterThan(0);
  });
});
