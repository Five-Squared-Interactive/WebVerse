// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Two world parsers are code-split out of the app's main bundle, each loaded
// the first time a world needs it: the HTML dialect's (a typical world is
// XML) and the legacy VEML 3.x parser (a typical world is 4.0). The routing
// that picks a parser stays always loaded. The self-boot page, whose worlds
// are usually inline HTML, keeps the dialect in its first paint so it never
// waits on an extra fetch.
//
// The main bundle is what the entry reaches through static imports (Rollup
// puts each dynamically imported module in a chunk of its own), so the test
// walks the source's static import graph from each entry.
import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { loadWorld, parseInlineWorldDocument } from '../../src/veml/loadWorld';
import { parseVemlHtml } from '../../src/veml/htmlDialect';
import { parseVeml as parseVemlLegacy } from '../../src/veml/parser';
import { parseWorld40Xml, parseWorldText } from '../../src/veml/parse40';
import { readFixture } from '../helpers/fixtures';

const SRC = join(process.cwd(), 'src');

/** Every source file the entry reaches through static imports. */
function staticGraph(entry: string): Set<string> {
  const seen = new Set<string>();
  const walk = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    // `import x from`, `export { x } from`, `import './x'`; never `import type`
    // or `export type`, which leave nothing in the bundle, nor `import()`.
    const re = /^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s*)?['"](\.{1,2}\/[^'"]+)['"]/gm;
    for (const m of text.matchAll(re)) {
      const target = resolveTs(dirname(file), m[1]!);
      if (target) walk(target);
    }
  };
  walk(resolve(SRC, entry));
  return seen;
}

function resolveTs(dir: string, spec: string): string | undefined {
  const base = resolve(dir, spec);
  for (const f of [base, `${base}.ts`, join(base, 'index.ts')]) {
    if (existsSync(f) && f.endsWith('.ts')) return f;
  }
  return undefined;
}

const HTML_DIALECT = resolve(SRC, 'veml/htmlDialect.ts');
const LEGACY_PARSER = resolve(SRC, 'veml/parser.ts');
const PARSE40 = resolve(SRC, 'veml/parse40.ts');

describe('the HTML dialect and the legacy parser are split out of the main bundle', () => {
  it('the app entry reaches the 4.0 parser statically, and neither split parser', () => {
    const graph = staticGraph('main.ts');
    // The walk is real: it reaches the front-end a typical world uses.
    expect(graph.has(PARSE40)).toBe(true);
    expect(graph.has(HTML_DIALECT)).toBe(false);
    expect(graph.has(LEGACY_PARSER)).toBe(false);
  });

  it('the self-boot entry keeps the HTML dialect in its first paint', () => {
    expect(staticGraph('boot/selfBoot.ts').has(HTML_DIALECT)).toBe(true);
  });
});

const WORLD_HTML =
  '<html><head><title>Split</title></head><body><veml-world>' +
  '<veml-metadata><veml-title>Split</veml-title></veml-metadata>' +
  '<veml-cube tag="c" position="1 2 3"></veml-cube>' +
  '<veml-sphere tag="s" scale="2 2 2"></veml-sphere>' +
  '</veml-world></body></html>';

function serve(body: string, url: string, contentType: string): typeof fetch {
  return () =>
    Promise.resolve(
      Object.defineProperty(new Response(body, { status: 200, headers: { 'content-type': contentType } }), 'url', {
        value: url,
      }),
    );
}

describe('an HTML world parses the same through the split', () => {
  it('a fetched .html world', async () => {
    const url = 'https://worlds.example.com/split/world.html';
    const loaded = await loadWorld(url, serve(WORLD_HTML, url, 'text/html'));
    expect(loaded.ok).toBe(true);
    expect(loaded).toEqual(parseVemlHtml(WORLD_HTML, url));
  });

  it('an extensionless URL served as text/html', async () => {
    const url = 'https://worlds.example.com/split/world';
    const loaded = await loadWorld(url, serve(WORLD_HTML, url, 'text/html; charset=utf-8'));
    expect(loaded.ok).toBe(true);
    expect(loaded).toEqual(parseVemlHtml(WORLD_HTML, url));
  });

  it('the self-boot inline world: a promise of the same parse', async () => {
    const url = 'https://worlds.example.com/split/index.html';
    const pending = parseInlineWorldDocument(WORLD_HTML, url);
    expect(pending).toBeInstanceOf(Promise);
    expect(await pending).toEqual(parseVemlHtml(WORLD_HTML, url));
  });
});

describe('a 3.x world parses the same through the split', () => {
  const WORLD_URL = 'https://worlds.example.com/split/index.veml';

  for (const fixture of ['veml31-example.veml', 'entity-scene.veml']) {
    it(`${fixture}, routed by parseWorldText and fetched by loadWorld`, async () => {
      const text = readFixture(fixture);
      const direct = parseVemlLegacy(text, WORLD_URL);
      expect(direct.ok).toBe(true);
      const routed = parseWorldText(text, WORLD_URL);
      expect(routed).toBeInstanceOf(Promise);
      expect(await routed).toEqual(direct);
      expect(await loadWorld(WORLD_URL, serve(text, WORLD_URL, 'application/xml'))).toEqual(direct);
    });
  }

  it('a 3.x failure keeps its report: a foreign namespace', async () => {
    const text = '<veml xmlns="https://example.com/not-veml"><metadata/></veml>';
    const direct = parseVemlLegacy(text, WORLD_URL);
    expect(direct.ok).toBe(false);
    expect(await parseWorldText(text, WORLD_URL)).toEqual(direct);
  });

  it('a 4.0 world is unchanged', async () => {
    const text = readFixture('veml40-example.veml');
    expect(await parseWorldText(text, WORLD_URL)).toEqual(parseWorld40Xml(text, WORLD_URL));
  });
});

describe('a split parser that cannot be fetched is a failed load, never a throw', () => {
  for (const [name, module, url, body, type] of [
    ['the HTML dialect', '../../src/veml/htmlDialect', 'https://worlds.example.com/split/world.html', WORLD_HTML, 'text/html'],
    ['the legacy parser', '../../src/veml/parser', 'https://worlds.example.com/split/index.veml', readFixture('veml31-example.veml'), 'application/xml'],
  ] as const) {
    it(name, async () => {
      vi.resetModules();
      vi.doMock(module, () => {
        throw new Error('Failed to fetch dynamically imported module');
      });
      try {
        const fresh = await import('../../src/veml/loadWorld');
        const result = await fresh.loadWorld(url, serve(body, url, type));
        expect(result.ok).toBe(false);
        expect(result.report.errors[0]).toMatchObject({ kind: 'fetch', phase: 'network', url });
        expect(result.report.errors[0]!.message).toMatch(/^Could not load the viewer's .* reader/);
      } finally {
        vi.doUnmock(module);
        vi.resetModules();
      }
    });
  }
});
