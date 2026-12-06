// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * `lod` on the 4.0 parse path (§4.10): the levels are kept, each with its
 * range and its own entities, instead of flattening to the nearest; the
 * non-level children of a `lod` stay ordinary children, rendered whatever
 * the distance; an inline instance in a level expands into that level; an
 * `href` instance in a level waits on the level.
 */
import { describe, expect, it } from 'vitest';
import { parseWorld40Xml } from '../../src/veml/parse40';

const URL40 = 'https://worlds.example/site/hall/index.veml';
const NS = 'http://www.fivesqd.com/schemas/veml/4.0';

const world = (metadata: string, body: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<veml xmlns="${NS}" version="4.0">
  <metadata><title>Hall</title>${metadata}</metadata>
  <environment>${body}</environment>
</veml>`;

function parsed(metadata: string, body: string) {
  const r = parseWorld40Xml(world(metadata, body), URL40);
  if (!r.ok) throw new Error(r.report.errors.map((e) => e.message).join('; '));
  return r;
}

const HERO = `<lod tag="hero" id="hero">
  <transform><position x="0" y="0" z="-10"/></transform>
  <primitive tag="plinth" shape="cube"/>
  <level range="0"><asset tag="hero-near" src="hero.glb"/></level>
  <level range="50"><asset tag="hero-mid" src="hero-mid.glb"/></level>
  <level range="150"><primitive tag="hero-far" shape="cube"/></level>
  <level range="400"/>
</lod>`;

describe('lod keeps its levels (§4.10)', () => {
  it('levels with ranges and their own entities; the non-level child stays a child', () => {
    const r = parsed('', HERO);
    const hero = r.document.environment.entities[0]!;
    expect(hero.type).toBe('container');
    expect(hero.children.map((c) => c.tag)).toEqual(['plinth']);
    expect(hero.lodLevels?.map((l) => l.range)).toEqual([0, 50, 150, 400]);
    expect(hero.lodLevels?.map((l) => l.entities.map((e) => e.tag))).toEqual([
      ['hero-near'],
      ['hero-mid'],
      ['hero-far'],
      [],
    ]);
    expect(r.report.warnings.map((w) => w.name)).not.toContain('veml:4.0-port:lod-flattened');
  });

  it('an inline instance in a level expands into that level; an href one waits on it', () => {
    const r = parsed(
      `<prototype name="lamp"><template><entity tag="lamp"><primitive tag="bulb" shape="sphere"/></entity></template></prototype>
       <prototype name="chair" href="chair.vemlp"/>`,
      `<lod tag="room">
         <level range="0"><instance prototype="lamp"/></level>
         <level range="30"><instance prototype="chair"/></level>
       </lod>`,
    );
    const room = r.document.environment.entities[0]!;
    expect(room.lodLevels?.[0]?.entities.map((e) => e.tag)).toEqual(['lamp']);
    expect(room.lodLevels?.[0]?.pendingInstances).toBeUndefined();
    expect(room.lodLevels?.[1]?.entities).toEqual([]);
    expect(room.lodLevels?.[1]?.pendingInstances).toEqual([{ prototype: 'chair', bindings: {} }]);
    expect(room.pendingInstances).toBeUndefined();
  });

  it('a lod with no levels is a container with none', () => {
    const r = parsed('', `<lod tag="bare"><primitive tag="inside" shape="cube"/></lod>`);
    const bare = r.document.environment.entities[0]!;
    expect(bare.type).toBe('container');
    expect(bare.children.map((c) => c.tag)).toEqual(['inside']);
    expect(bare.lodLevels ?? []).toEqual([]);
  });
});
