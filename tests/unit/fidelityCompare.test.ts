// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The fidelity gate's spec fields. A corpus spec pins the shell's own values
 * at a tight tolerance (the Blender-free regression gate) and, separately,
 * records the measured band between the shell and the Eevee golden, which
 * the exposure and tone-mapping work owns. One tolerance cannot serve both,
 * so a region may carry `goldenTolerance` (used only against a golden) and
 * `goldenSkip` (a region never compared against a golden, by standing
 * decision). Driven through the real script on tiny generated frames.
 */
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

const here = dirname(fileURLToPath(import.meta.url));
const compare = resolve(here, '../../tooling/fidelity/compare.cjs');

function solid(path: string, rgb: [number, number, number]): void {
  const png = new PNG({ width: 8, height: 8 });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = rgb[0];
    png.data[i + 1] = rgb[1];
    png.data[i + 2] = rgb[2];
    png.data[i + 3] = 255;
  }
  writeFileSync(path, PNG.sync.write(png));
}

function run(spec: unknown, shell: string, golden?: string): { code: number; out: string } {
  const dir = mkdtempSync(join(tmpdir(), 'fidelity-compare-'));
  const specPath = join(dir, 'spec.json');
  writeFileSync(specPath, JSON.stringify(spec));
  try {
    const out = execFileSync(process.execPath, [compare, specPath, 'pose', shell, ...(golden ? [golden] : [])], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    return { code: 0, out };
  } catch (err) {
    const e = err as { status: number; stdout: string };
    return { code: e.status, out: String(e.stdout) };
  }
}

const dir = mkdtempSync(join(tmpdir(), 'fidelity-frames-'));
const shellPng = join(dir, 'shell.png');
const goldenPng = join(dir, 'golden.png');
solid(shellPng, [200, 100, 100]);
solid(goldenPng, [200, 140, 100]); // 40 off in green: inside a measured band, outside the pinned tolerance

const spec = (region: Record<string, unknown>): unknown => ({
  tolerance: 12,
  poses: { pose: { regions: { r: { rect: [0, 8, 0, 8], pinned: [200, 100, 100], ...region } } } },
});

describe('the fidelity gate reads a region´s golden band separately from its pinned tolerance', () => {
  it('pinned mode holds the shell to the tight tolerance, golden mode to the measured band', () => {
    const s = spec({ goldenTolerance: 40 });
    expect(run(s, shellPng).code).toBe(0);
    const g = run(s, shellPng, goldenPng);
    expect(g.code, g.out).toBe(0);
    expect(g.out).toMatch(/tol=40/);
  });

  it('without a goldenTolerance the golden comparison uses the tolerance, as before', () => {
    const g = run(spec({}), shellPng, goldenPng);
    expect(g.code).toBe(1);
    expect(g.out).toMatch(/BREACH/);
  });

  it('a goldenSkip region is skipped against a golden and still gated against its pin', () => {
    const s = spec({ goldenSkip: true });
    const g = run(s, shellPng, goldenPng);
    expect(g.code, g.out).toBe(0);
    expect(g.out).toMatch(/SKIP\s+r/);
    const far = join(dir, 'far.png');
    solid(far, [100, 100, 100]);
    expect(run(s, far).code).toBe(1);
  });
});
