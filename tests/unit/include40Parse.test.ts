// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The 4.0 parse keeps an entity's `include` (§6.2) instead of deferring it:
 * the reference is on the entity, resolved against the document, and the
 * document's subsidiary-reference order is kept for the eligibility rule.
 */
import { describe, expect, it } from 'vitest';
import { parseWorld40Xml } from '../../src/veml/parse40';

const URL40 = 'https://worlds.example/site/hall/index.veml';
const WORLD = `<?xml version="1.0" encoding="UTF-8"?>
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata><title>Hall</title></metadata>
  <environment>
    <primitive tag="floor" shape="plane"/>
    <container tag="annex" id="annex">
      <transform><position x="10" y="0" z="0"/></transform>
      <include href="../annex/annex.veml"/>
    </container>
    <container tag="garden">
      <include href="https://other.example/garden.veml"/>
    </container>
  </environment>
</veml>`;

describe('include on the 4.0 parse path (§6.2)', () => {
  it('keeps the reference on the entity, resolved against the document', () => {
    const r = parseWorld40Xml(WORLD, URL40);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const [, annex, garden] = r.document.environment.entities;
    expect(annex?.include).toEqual({
      raw: '../annex/annex.veml',
      resolved: 'https://worlds.example/site/annex/annex.veml',
    });
    expect(garden?.include).toEqual({
      raw: 'https://other.example/garden.veml',
      resolved: 'https://other.example/garden.veml',
    });
    expect(r.document.environment.entities[0]?.include).toBeUndefined();
  });

  it('records the document order of subsidiary references, resolved', () => {
    const r = parseWorld40Xml(WORLD, URL40);
    if (!r.ok) throw new Error('parse failed');
    expect(r.document.metadata.subsidiaryRefs).toEqual([
      'https://worlds.example/site/annex/annex.veml',
      'https://other.example/garden.veml',
    ]);
  });

  it('no longer reports include as deferred', () => {
    const r = parseWorld40Xml(WORLD, URL40);
    expect(r.report.warnings.map((w) => w.name)).not.toContain('veml:4.0-port:include-deferred');
  });
});
