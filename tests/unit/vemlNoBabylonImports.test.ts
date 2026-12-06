// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit tier scope guard: src/veml/** is main-bundle core
// and must import NOTHING from @babylonjs — the parser knows nothing about
// scenes (one-way parse). Scans the REAL source files (the
// import-graph-scan pattern), not a mock.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { projectRoot } from '../helpers/fixtures';

const vemlDir = join(projectRoot, 'src', 'veml');

describe('src/veml import hygiene', () => {
  const files = readdirSync(vemlDir).filter((f) => f.endsWith('.ts'));

  it('contains the Story 2.2 + 7.1 + #47 veml modules (+ the NFR2 xmldom shim)', () => {
    expect(files.sort()).toEqual([
      // The client-hints profile's vocabulary and validator: VEML
      // data the parser reads, so it lives with the parser and imports nothing.
      'clientHintsVocabulary.ts',
      'documentModel.ts',
      // The fog profile's elements: read from the parsed document, with no
      // scene; the fog's drawing lives in scene/fog.
      'fogProfile.ts',
      'htmlDialect.ts',
      // Whether a document is an HTML world: kept apart from the dialect's
      // parser so it stays in the main bundle while the parser is split.
      'htmlRouting.ts',
      // §6.2 composition policy: sequencing over parsed documents, no scene.
      'includeComposer.ts',
      'loadWorld.ts',
      // §6.3 logical-name indirection: a map over parsed documents, no scene.
      'manifest.ts',
      'parse40.ts',
      'parser.ts',
      // The planet profile's elements and values: read from the parsed
      // document, with no scene; the planet's drawing lives in scene/planet.
      'planetProfile.ts',
      'planetValues.ts',
      // §7 selection: which synchronization declaration this
      // shell would use. It belongs here precisely BECAUSE of the rule this
      // file enforces - the decision is made against the parsed document and
      // knows nothing about scenes, transports or sockets.
      'syncSelection.ts',
      'uriResolve.ts',
      // Whether a load that failed was a web page: read from the report, no scene.
      'webPage.ts',
      'xmldomShim.ts',
    ]);
  });

  it.each(files)('%s imports nothing from @babylonjs', (file) => {
    const source = readFileSync(join(vemlDir, file), 'utf8');
    // Any import/require/dynamic-import specifier mentioning @babylonjs —
    // including bare side-effect imports (`import '@babylonjs/...'`), the
    // scene-augmentation pattern the bundle budget bans.
    expect(source).not.toMatch(
      /from\s+['"]@babylonjs|import\s*\(\s*['"]@babylonjs|require\s*\(\s*['"]@babylonjs|import\s+['"]@babylonjs/,
    );
  });

  it.each(files)('%s only imports within src/veml (relative, same directory)', (file) => {
    const source = readFileSync(join(vemlDir, file), 'utf8');
    const specifiers = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
    for (const spec of specifiers) {
      // The ONE sanctioned external: the framework-free 4.0
      // parser package. Its own dependency-guard test (packages/veml-parse)
      // proves the graph is engine/DOM-free, so admitting it here does not
      // weaken the main-bundle discipline this guard exists for.
      if (spec === '@fivesqd/veml-parse') continue;
      expect(spec, `${file} imports ${spec}`).toMatch(/^\.\//);
    }
  });
});
