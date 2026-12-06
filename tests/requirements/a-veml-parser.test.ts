// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Requirements tier — VEML parser + document model, keyed to conformance
// clauses A.1–A.10 (the VEML 3.0/3.1 parsing behaviour and the VEML 3.1 XSD).
// FR1 (URL loading + URI resolution), FR2 (3.0/3.1 + clear
// unsupported-version error).
//
// Deliberate deviations from the previous runtime are EXPECTED behavior,
// asserted as such here, never failures:
//   A.2: pre-3.0 upgrade chain not ported (legacy docs -> 'none' + warnings).
//   A.3: an attribute-carrying namespace-less root is accepted, not rejected.
//   A.4: the error diagnostic names the found + supported namespaces.
//   A.8: unknown content warns rather than being dropped silently; the parse
//        result is identical.
//   A.9: WHATWG new URL(raw, docUrl) resolves references; no string concat.
//
// (Header uses // comments: Vite 8/rolldown terminates block comments on
// clause-id patterns. The environment pragma above contains no clause
// pattern.)
import { describe, expect, it } from 'vitest';
import {
  parseVeml,
  VEML_NAMESPACE_3_0,
  VEML_NAMESPACE_3_1,
} from '../../src/veml/parser';
import { hasVemlExtension, loadWorld } from '../../src/veml/loadWorld';
import { resolveWorldUri } from '../../src/veml/uriResolve';
import type {
  VemlMeshEntity,
  VemlScaleTransform,
} from '../../src/veml/documentModel';
import { FIXTURE_BASE_URL, readFixture } from '../helpers/fixtures';

const wrap = (body: string, xmlns = ''): string =>
  `<veml${xmlns}><metadata><title>t</title></metadata><environment><background><color>red</color></background>${body}</environment></veml>`;

describe('A.1 document detection (.veml pathname or <veml> root)', () => {
  it('A.1: pathname .veml detection is case-insensitive and ignores query/hash', () => {
    expect(hasVemlExtension('https://h.example/w/index.veml')).toBe(true);
    expect(hasVemlExtension('https://h.example/w/INDEX.VEML?level=3#top')).toBe(true);
    expect(hasVemlExtension('https://h.example/w/page.html')).toBe(false);
  });

  it('A.1: a non-.veml URL still loads when the document root is <veml>', async () => {
    const result = await loadWorld('https://h.example/world', () =>
      Promise.resolve(new Response(readFixture('gullfoss.veml'))),
    );
    expect(result.ok).toBe(true);
  });

  it('A.1: a non-veml root is rejected with a not-veml error', () => {
    const result = parseVeml('<html><body/></html>', FIXTURE_BASE_URL);
    expect(result.ok).toBe(false);
    expect(result.report.errors[0]?.kind).toBe('not-veml');
  });
});

describe('A.2 version acceptance = {3.0, 3.1, none}', () => {
  it('A.2: the 3.0 namespace is accepted and recorded', () => {
    const result = parseVeml(wrap('', ` xmlns="${VEML_NAMESPACE_3_0}"`), FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    expect(result.report.declaredVersion).toBe('3.0');
  });

  it('A.2: the 3.1 namespace is accepted and recorded (real sample world)', () => {
    const result = parseVeml(readFixture('veml31-example.veml'), FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    expect(result.report.declaredVersion).toBe('3.1');
  });

  it('A.2 deviation (register row A.2): a pre-3.0-style legacy element surfaces as an unknown-element warning under declaredVersion none, not a conversion', () => {
    const legacy = '<veml><metadata><title>old</title></metadata><environment><background><color>red</color></background><cubemeshentity tag="x"></cubemeshentity></environment></veml>';
    const result = parseVeml(legacy, FIXTURE_BASE_URL);
    expect(result.ok).toBe(true); // never a hard failure
    expect(result.report.declaredVersion).toBe('none');
    expect(result.report.warnings).toContainEqual({
      kind: 'unknown-element',
      name: 'cubemeshentity',
      path: 'environment',
    });
  });
});

describe('A.3 namespace-less documents are first-class (the dominant wire shape)', () => {
  it('A.3: a bare <veml> document with undeclared xsi: prefixes parses as declaredVersion none, warning-free', () => {
    const result = parseVeml(readFixture('namespaceless-entities.veml'), FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    expect(result.report.declaredVersion).toBe('none');
    expect(result.report.warnings).toEqual([]);
    if (!result.ok) return;
    expect(result.document.declaredVersion).toBe('none');
    expect(result.document.environment.entities).toHaveLength(2);
  });

  it('A.3: an uppercase <VEML> root is accepted (Unity case-normalizes)', () => {
    const result = parseVeml(
      '<VEML><metadata><title>U</title></metadata><environment><background><color>red</color></background></environment></VEML>',
      FIXTURE_BASE_URL,
    );
    expect(result.ok).toBe(true);
  });

  it('A.3 deviation (register row A.3): an attribute-carrying namespace-less root is accepted where Unity literal-replace fails', () => {
    const result = parseVeml(
      wrap('').replace('<veml>', '<veml extra="1">'),
      FIXTURE_BASE_URL,
    );
    expect(result.ok).toBe(true);
    expect(result.report.warnings).toContainEqual({
      kind: 'unknown-attribute',
      name: 'extra',
      path: 'veml',
    });
  });
});

describe('A.4 unsupported namespace produces a naming error (FR2)', () => {
  it('A.4 (+register row A.4): the error names the FOUND namespace and BOTH supported ones', () => {
    const result = parseVeml(readFixture('wrong-namespace.veml'), FIXTURE_BASE_URL);
    expect(result.ok).toBe(false);
    const error = result.report.errors[0];
    expect(error?.kind).toBe('unsupported-namespace');
    expect(error?.message).toContain('http://www.fivesqd.com/schemas/veml/9.9');
    expect(error?.message).toContain(VEML_NAMESPACE_3_0);
    expect(error?.message).toContain(VEML_NAMESPACE_3_1);
  });
});

describe('A.5 xsi:type dispatch (entities + transforms)', () => {
  it('A.5: entities dispatch on xsi:type — mesh payload fields parse', () => {
    const result = parseVeml(readFixture('namespaceless-entities.veml'), FIXTURE_BASE_URL);
    if (!result.ok) throw new Error('expected ok');
    const statue = result.document.environment.entities[0]?.children.find(
      (e) => e.tag === 'statue',
    ) as VemlMeshEntity;
    expect(statue.type).toBe('mesh');
    expect(statue.meshName).toBe('statue');
    expect(statue.meshResources).toHaveLength(2);
  });

  it('A.5: a prefixed xsi:type value matches on its local part', () => {
    const doc = wrap(
      `<entity xsi:type="vem:cubemesh" tag="p"><transform xsi:type="vem:scaletransform"><position/><rotation/><scale/></transform><color>red</color></entity>`,
      ` xmlns="${VEML_NAMESPACE_3_1}" xmlns:vem="${VEML_NAMESPACE_3_1}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"`,
    );
    const result = parseVeml(doc, FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    expect(result.report.warnings).toEqual([]);
    if (!result.ok) return;
    expect(result.document.environment.entities[0]?.type).toBe('cubemesh');
    expect(result.document.environment.entities[0]?.transform?.kind).toBe('scaletransform');
  });

  it('A.5: transforms dispatch across scaletransform and sizetransform', () => {
    const result = parseVeml(readFixture('namespaceless-entities.veml'), FIXTURE_BASE_URL);
    if (!result.ok) throw new Error('expected ok');
    const root = result.document.environment.entities[0];
    expect(root?.transform?.kind).toBe('scaletransform');
    expect(root?.children.find((e) => e.tag === 'statue')?.transform?.kind).toBe(
      'sizetransform',
    );
  });
});

describe('A.6 XSD attribute defaults applied at parse time', () => {
  it('A.6: absent rotation attributes default to the identity quaternion (0,0,0,1)', () => {
    const result = parseVeml(readFixture('namespaceless-entities.veml'), FIXTURE_BASE_URL);
    if (!result.ok) throw new Error('expected ok');
    const statue = result.document.environment.entities[0]?.children.find(
      (e) => e.tag === 'statue',
    );
    expect(statue?.transform && 'rotation' in statue.transform && statue.transform.rotation)
      .toEqual({ x: 0, y: 0, z: 0, w: 1 });
  });

  it('A.6: absent scale attributes default to (1,1,1)', () => {
    const result = parseVeml(readFixture('namespaceless-entities.veml'), FIXTURE_BASE_URL);
    if (!result.ok) throw new Error('expected ok');
    const ambience = result.document.environment.entities[0]?.children.find(
      (e) => e.tag === 'ambience',
    );
    expect((ambience?.transform as VemlScaleTransform).scale).toEqual({ x: 1, y: 1, z: 1 });
  });

  it('A.6: audio element defaults (auto-play/loop true, priority 0, volume 1) fill absent fields', () => {
    const doc = wrap(
      '<entity xsi:type="audio" tag="a"><transform xsi:type="scaletransform"><position/><rotation/><scale/></transform><audio-file>s.ogg</audio-file></entity>',
    );
    const result = parseVeml(doc, FIXTURE_BASE_URL);
    if (!result.ok) throw new Error('expected ok');
    expect(result.document.environment.entities[0]).toMatchObject({
      autoPlay: true,
      loop: true,
      priority: 0,
      volume: 1,
      pitch: 0,
      stereoPan: 0,
    });
  });
});

describe('A.7 minOccurs leniency (observed deserializer, not the XSD)', () => {
  it('A.7: missing title/background/entities never fail the load', () => {
    const result = parseVeml('<veml><metadata/><environment/></veml>', FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.metadata.title).toBeUndefined();
    expect(result.document.environment.background).toBeUndefined();
  });

  it('A.7: a transform missing its XSD-required xsi:type degrades to no-transform with a warning (the Docs/Examples corpus shape)', () => {
    const doc = wrap(
      '<entity xsi:type="cubemesh" tag="c"><transform><position/><rotation/><scale/></transform><color>red</color></entity>',
    );
    const result = parseVeml(doc, FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    expect(
      result.report.warnings.some((w) => w.kind === 'unknown-transform-type'),
    ).toBe(true);
    expect(result.ok && result.document.environment.entities[0]?.transform).toBeUndefined();
  });
});

describe('A.8 unknown content warns and continues (never a hard failure)', () => {
  it('A.8 (+register row A.8): unknown element, attribute, and entity type each warn with name + path; the world still loads', () => {
    const result = parseVeml(readFixture('unknown-elements.veml'), FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    expect(result.report.errors).toEqual([]);
    const kinds = result.report.warnings.map((w) => w.kind);
    expect(kinds).toContain('unknown-element');
    expect(kinds).toContain('unknown-attribute');
    expect(kinds).toContain('unknown-entity-type');
    for (const w of result.report.warnings) {
      expect(w.name.length).toBeGreaterThan(0);
      expect(w.path.length).toBeGreaterThan(0);
    }
  });
});

describe('A.9 URI resolution against the world document URL (FR1)', () => {
  it('A.9: script, mesh-resource, audio-file, and panorama resolve against the document URL', () => {
    const result = parseVeml(readFixture('namespaceless-entities.veml'), FIXTURE_BASE_URL);
    if (!result.ok) throw new Error('expected ok');
    expect(result.document.metadata.scripts[0]?.resolved).toBe(
      'https://worlds.example.com/demo/Scripts/index.js',
    );
    const bg = result.document.environment.background;
    expect(bg?.kind === 'panorama' && bg.panorama.resolved).toBe(
      'https://worlds.example.com/demo/images/sky.png',
    );
  });

  it('A.9: absolute URIs pass through unchanged (Unity IsWellFormedUriString parity)', () => {
    expect(resolveWorldUri('https://cdn.example.org/x.glb', FIXTURE_BASE_URL)).toBe(
      'https://cdn.example.org/x.glb',
    );
  });

  it('A.9 deviation (register row A.9): root-relative paths resolve to the ORIGIN root under WHATWG semantics', () => {
    expect(resolveWorldUri('/shared/a.glb', FIXTURE_BASE_URL)).toBe(
      'https://worlds.example.com/shared/a.glb',
    );
  });
});

describe('A.10 VEML 3.1 link/spawn are first-class and warning-free (AC5)', () => {
  const result = parseVeml(readFixture('veml31-example.veml'), FIXTURE_BASE_URL);

  it('A.10: the 3.1 sample world parses with ZERO warnings', () => {
    expect(result.ok).toBe(true);
    expect(result.report.warnings).toEqual([]);
  });

  it('A.10: link maps to a first-class field with label and A.9-resolved href', () => {
    if (!result.ok) throw new Error('expected ok');
    const portal = result.document.environment.entities.find(
      (e) => e.tag === 'portal-to-gullfoss',
    );
    expect(portal?.link).toEqual({
      href: '../Gullfoss/index.veml',
      resolvedHref: 'https://worlds.example.com/Gullfoss/index.veml',
      label: 'Gullfoss',
    });
  });

  it('A.10: spawn maps to a first-class environment field with position + rotation', () => {
    if (!result.ok) throw new Error('expected ok');
    expect(result.document.environment.spawn?.position).toEqual({ x: 0, y: 0, z: -5 });
    expect(result.document.environment.spawn?.rotation.w).toBeCloseTo(0.7071068, 6);
  });

  it('A.10: <spawn/> with absent children defaults to origin + identity (A.6)', () => {
    const doc = parseVeml(wrap('<spawn/>', ` xmlns="${VEML_NAMESPACE_3_1}"`), FIXTURE_BASE_URL);
    expect(doc.ok && doc.report.warnings).toEqual([]);
    expect(doc.ok && doc.document.environment.spawn).toEqual({
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
    });
  });
});
