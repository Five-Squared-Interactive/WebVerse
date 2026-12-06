// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * `bounds` (§4.8) and `include integrity` (§6.2) on the 4.0 parse path: a
 * declared box is kept on the entity with its defaults; one without a size
 * is disregarded with the parser's warning; an include's hash is kept.
 */
import { describe, expect, it } from 'vitest';
import { parseWorld40Xml } from '../../src/veml/parse40';

const URL40 = 'https://worlds.example/site/hall/index.veml';
const NS = 'http://www.fivesqd.com/schemas/veml/4.0';
const world = (body: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<veml xmlns="${NS}" version="4.0"><metadata><title>t</title></metadata><environment>${body}</environment></veml>`;

function parsed(body: string) {
  const r = parseWorld40Xml(world(body), URL40);
  if (!r.ok) throw new Error(r.report.errors.map((e) => e.message).join('; '));
  return r;
}

describe('bounds on an entity (§4.8)', () => {
  it('keeps centre and size; centre defaults to the origin', () => {
    const r = parsed(`<asset tag="statue" src="statue.glb"><bounds center="0 1 0" size="2 3 2"/></asset>
      <container tag="hall"><bounds size="40 10 40"/></container>`);
    const [statue, hall] = r.document.environment.entities;
    expect(statue?.bounds).toEqual({ center: { x: 0, y: 1, z: 0 }, size: { x: 2, y: 3, z: 2 } });
    expect(hall?.bounds).toEqual({ center: { x: 0, y: 0, z: 0 }, size: { x: 40, y: 10, z: 40 } });
  });

  it('a bounds without size is disregarded, with a warning, and the entity still loads', () => {
    const r = parsed(`<container tag="hall"><bounds center="1 1 1"/></container>`);
    expect(r.document.environment.entities[0]?.bounds).toBeUndefined();
    expect(r.document.environment.entities[0]?.tag).toBe('hall');
    expect(r.report.warnings.map((w) => w.name)).toContain('veml:4.8:no-size');
  });
});

describe('include integrity (§6.2)', () => {
  it('is kept on the include reference', () => {
    const r = parsed(`<container tag="annex"><include href="annex.veml" integrity="sha256-abc"/></container>`);
    expect(r.document.environment.entities[0]?.include).toEqual({
      raw: 'annex.veml',
      resolved: 'https://worlds.example/site/hall/annex.veml',
      integrity: 'sha256-abc',
    });
  });
});
