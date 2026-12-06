// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The placements view loads after first paint, for the worlds that name a
// store. What it imports still shapes first paint: a module it shares with
// the entry is cut out of the entry into a file of its own, and the same
// bytes compress worse in more files. So the view and its parts take the
// engine as arguments from the session and import no engine module of
// their own, except the vector maths every chunk already shares.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = join(__dirname, '..', '..', 'src', 'scene', 'placements');
const ALLOWED = new Set(['@babylonjs/core/Maths/math.vector']);

/** Value imports (not `import type`) from the engine, per file. */
function engineImports(file: string): string[] {
  const text = readFileSync(join(dir, file), 'utf8');
  const out: string[] = [];
  for (const m of text.matchAll(/^import\s+(?!type\s)[\s\S]*?from\s+'(@babylonjs\/[^']+)'/gm)) out.push(m[1]!);
  return out;
}

describe('the placements view and first paint', () => {
  it('imports no engine module the entry would have to share, beyond the vector maths', () => {
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(0);
    const offending = files.flatMap((f) => engineImports(f).filter((s) => !ALLOWED.has(s)).map((s) => `${f}: ${s}`));
    expect(offending).toEqual([]);
  });
});
