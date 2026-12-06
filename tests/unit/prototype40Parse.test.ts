// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * `prototype`/`instance` on the 4.0 parse path (§6.4): an inline prototype
 * expands at parse time under the host entity; an href one is recorded for
 * the session to fetch after entry; the two deferral diagnostics are gone.
 */
import { describe, expect, it } from 'vitest';
import { parseWorld40Xml } from '../../src/veml/parse40';
import type { VemlEntity, VemlMeshEntity, VemlPrimitiveEntity } from '../../src/veml/documentModel';

const URL40 = 'https://worlds.example/site/hall/index.veml';
const NS = 'http://www.fivesqd.com/schemas/veml/4.0';

const world = (metadata: string, body: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<veml xmlns="${NS}" version="4.0">
  <metadata><title>Hall</title>${metadata}</metadata>
  <environment>${body}</environment>
</veml>`;

const LAMP = `<prototype name="lamp">
  <param name="glow" default="#fff4e0"/>
  <template>
    <entity tag="lamp">
      <transform><position x="0" y="1" z="0"/></transform>
      <primitive tag="bulb" shape="sphere" color="{glow}"/>
      <asset tag="base" src="parts/base.glb"/>
    </entity>
  </template>
</prototype>`;

function parsed(metadata: string, body: string) {
  const r = parseWorld40Xml(world(metadata, body), URL40);
  if (!r.ok) throw new Error(r.report.errors.map((e) => e.message).join('; '));
  return r;
}

const names = (r: ReturnType<typeof parsed>) => r.report.warnings.map((w) => w.name);

describe('inline prototypes expand at parse time (§6.4)', () => {
  it('two instances become two subtrees under their hosts, parameters substituted', () => {
    const r = parsed(
      LAMP,
      `<container tag="east"><primitive tag="own" shape="cube"/><instance prototype="lamp" glow="#ff4040"/></container>
       <container tag="west"><instance prototype="lamp"/></container>`,
    );
    const [east, west] = r.document.environment.entities;
    // Authored children first, then the expansion.
    expect(east?.children.map((c) => c.tag)).toEqual(['own', 'lamp']);
    const eastLamp = east!.children[1]!;
    expect(eastLamp.type).toBe('container');
    expect(eastLamp.transform?.kind).toBe('scaletransform');
    const eastBulb = eastLamp.children.find((c) => c.tag === 'bulb') as VemlPrimitiveEntity;
    expect(eastBulb.type).toBe('spheremesh');
    expect(eastBulb.color).toBe('#ff4040');
    const westBulb = west!.children[0]!.children.find((c) => c.tag === 'bulb') as VemlPrimitiveEntity;
    expect(westBulb.color).toBe('#fff4e0');
    expect(names(r)).not.toContain('veml:4.0-port:instance-deferred');
    expect(names(r)).not.toContain('veml:4.0-port:prototypes-deferred');
  });

  it('an expanded subtree carries no id, so every instantiation gets a fresh one', () => {
    const r = parsed(
      `<prototype name="p"><template><entity id="fixed" tag="x"><primitive id="y" shape="cube"/></entity></template></prototype>`,
      `<container tag="a"><instance prototype="p"/></container><container tag="b"><instance prototype="p"/></container>`,
    );
    const subtrees = r.document.environment.entities.map((e) => e.children[0]!);
    for (const s of subtrees) {
      expect(s.id).toBeUndefined();
      expect(s.children[0]?.id).toBeUndefined();
    }
    expect(names(r).filter((n) => n === 'veml:6.4:reserved-in-template').length).toBeGreaterThan(0);
  });

  it('a relative reference in an inline template resolves against the host document', () => {
    const r = parsed(LAMP, `<container tag="east"><instance prototype="lamp"/></container>`);
    const base = r.document.environment.entities[0]!.children[0]!.children.find((c) => c.tag === 'base') as VemlMeshEntity;
    expect(base.meshResources[0]?.resolved).toBe('https://worlds.example/site/hall/parts/base.glb');
  });

  it('declaring a name twice: the first wins, with a warning', () => {
    const r = parsed(
      `<prototype name="p"><template><primitive tag="first" shape="cube"/></template></prototype>
       <prototype name="p"><template><primitive tag="second" shape="cube"/></template></prototype>`,
      `<container tag="a"><instance prototype="p"/></container>`,
    );
    expect(r.document.environment.entities[0]!.children[0]!.tag).toBe('first');
    expect(names(r)).toContain('veml:6.4:duplicate-prototype');
  });

  it('an instance naming an undeclared prototype is omitted with a warning', () => {
    const r = parsed('', `<container tag="a"><instance prototype="ghost"/></container>`);
    expect(r.document.environment.entities[0]!.children).toEqual([]);
    expect(names(r)).toContain('veml:6.4:undeclared-prototype');
  });

  it('a declaration carrying both href and a template: the inline template wins, with a warning', () => {
    const r = parsed(
      `<prototype name="p" href="p.vemlp"><template><primitive tag="inline" shape="cube"/></template></prototype>`,
      `<container tag="a"><instance prototype="p"/></container>`,
    );
    const a = r.document.environment.entities[0]!;
    expect(a.children[0]!.tag).toBe('inline');
    expect(a.pendingInstances).toBeUndefined();
    expect(r.document.metadata.prototypes).toEqual([]);
    expect(names(r)).toContain('veml:6.4:both-href-and-template');
  });
});

describe('href prototypes are recorded for the session (§6.4 Fetching)', () => {
  it('the host keeps its pending instances; the metadata keeps the resolved declaration', () => {
    const r = parsed(
      `<prototype name="chair" href="../parts/chair.vemlp" integrity="sha256-abc"/>`,
      `<container tag="a"><instance prototype="chair" wood="#5a3a1b"/><instance prototype="chair"/></container>`,
    );
    const a: VemlEntity = r.document.environment.entities[0]!;
    expect(a.children).toEqual([]);
    expect(a.pendingInstances).toEqual([
      { prototype: 'chair', bindings: { wood: '#5a3a1b' } },
      { prototype: 'chair', bindings: {} },
    ]);
    expect(r.document.metadata.prototypes).toEqual([
      { name: 'chair', url: 'https://worlds.example/site/parts/chair.vemlp', integrity: 'sha256-abc' },
    ]);
  });
});
