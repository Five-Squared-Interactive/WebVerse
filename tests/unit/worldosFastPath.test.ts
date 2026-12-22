// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What a world's scripts use to reach its store's plugins stays off the
 * fast path. The client that builds requests and hears notices is part of
 * the placements view, which loads only for a world that names a store;
 * the script-side bridge is part of the sandbox, which loads only for a
 * world with scripts. Nothing the first paint loads imports either.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClientHints } from '../../src/hints/clientHints';

const SRC = join(__dirname, '..', '..', 'src');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? sources(p) : /\.tsx?$/.test(name) ? [p] : [];
  });
}

/** The files that import a module by a value import (`import type` costs nothing). */
function importersOf(module: string): string[] {
  const pattern = new RegExp(`^import\\s+(?!type\\s)[^;]*?from\\s+'[^']*/${module}'`, 'm');
  const dynamic = new RegExp(`import\\('[^']*/${module}'\\)`);
  return sources(SRC)
    .filter((f) => pattern.test(readFileSync(f, 'utf8')) || dynamic.test(readFileSync(f, 'utf8')))
    .map((f) => f.slice(SRC.length + 1).replace(/\\/g, '/'));
}

describe('the plugins client and the fast path', () => {
  it('is imported by the placements view and by nothing else', () => {
    expect(importersOf('worldosClient')).toEqual(['scene/placements/placementsView.ts']);
  });

  it('the placements view is itself loaded on demand, for a world that names a store', () => {
    const session = readFileSync(join(SRC, 'scene', 'worldSession.ts'), 'utf8');
    expect(session).toMatch(/if \(hints\.get\('placements\.src'\)\) \{[\s\S]{0,400}import\('\.\/placements\/placementsView'\)/);
    expect(session).not.toMatch(/^import\s+(?!type\s)[^;]*placementsView'/m);
  });

  it('the session hands scripts the view’s client and holds no code of its own for it', () => {
    const session = readFileSync(join(SRC, 'scene', 'worldSession.ts'), 'utf8');
    expect(session).toContain('worldos: () => activeWorld?.placements?.worldos');
    expect(session.match(/worldos/gi)!.length).toBeLessThanOrEqual(4);
  });

  it('the script-side bridge lives in the sandbox, which the session loads on demand', () => {
    expect(readFileSync(join(SRC, 'sandbox', 'sandboxCore.ts'), 'utf8')).toContain("expose('__worldosRequest'");
    expect(readFileSync(join(SRC, 'sandbox', 'worldApiPrelude.ts'), 'utf8')).toContain('G.WorldServer = WorldServer');
    const session = readFileSync(join(SRC, 'scene', 'worldSession.ts'), 'utf8');
    expect(session).not.toMatch(/^import\s+(?!type\s)[^;]*sandboxCore'/m);
  });
});

describe('a script cannot point the world at another store', () => {
  it('ClientHints.Set of placements.src is refused, and the document’s value stands', () => {
    const hints = createClientHints({ world: { 'placements.src': 'placements.json' } });
    expect(hints.set('placements.src', 'https://elsewhere.example/placements.json')).toBe(false);
    expect(hints.get('placements.src')).toBe('placements.json');
  });
});
