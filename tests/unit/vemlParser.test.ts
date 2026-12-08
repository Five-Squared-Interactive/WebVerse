// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tier: parseVeml behavior through the public API on the
// REAL wire fixtures (tests/fixtures/) plus synthetic edge documents. jsdom supplies DOMParser; its
// fidelity for the xsi namespace + parsererror behavior was verified against
// browser semantics before this suite was written, and the e2e tier
// re-asserts the same parse reports in a real browser (veml-parse.spec.ts).
import { describe, expect, it } from 'vitest';
import { parseVeml, VEML_NAMESPACE_3_0, VEML_NAMESPACE_3_1 } from '../../src/veml/parser';
import type {
  VemlAudioEntity,
  VemlMeshEntity,
  VemlPrimitiveEntity,
  VemlScaleTransform,
  VemlSizeTransform,
} from '../../src/veml/documentModel';
import { FIXTURE_BASE_URL, readFixture } from '../helpers/fixtures';

function parseFixture(name: string) {
  return parseVeml(readFixture(name), FIXTURE_BASE_URL);
}

describe('VEML 3.1 sample world (veml31-example.veml — the real spec sample)', () => {
  const result = parseFixture('veml31-example.veml');

  it('parses ok as declaredVersion 3.1 with ZERO warnings (AC5: link/spawn are first-class)', () => {
    expect(result.ok).toBe(true);
    expect(result.report.declaredVersion).toBe('3.1');
    expect(result.report.errors).toEqual([]);
    expect(result.report.warnings).toEqual([]);
  });

  it('maps metadata and the three top-level entities', () => {
    if (!result.ok) throw new Error('expected ok');
    expect(result.document.metadata.title).toBe('VEML 3.1 Example');
    expect(result.document.environment.entities).toHaveLength(3);
    expect(result.document.environment.background).toEqual({
      kind: 'color',
      color: '#87ceebff',
    });
  });

  it('maps spawn to a first-class field with the authored 90-degree yaw quaternion', () => {
    if (!result.ok) throw new Error('expected ok');
    const spawn = result.document.environment.spawn;
    expect(spawn).toBeDefined();
    expect(spawn?.position).toEqual({ x: 0, y: 0, z: -5 });
    expect(spawn?.rotation.x).toBe(0);
    expect(spawn?.rotation.y).toBeCloseTo(0.7071068, 6);
    expect(spawn?.rotation.z).toBe(0);
    expect(spawn?.rotation.w).toBeCloseTo(0.7071068, 6);
  });

  it('maps link to a first-class field with href resolved against the document URL', () => {
    if (!result.ok) throw new Error('expected ok');
    const portal = result.document.environment.entities.find(
      (e) => e.tag === 'portal-to-gullfoss',
    );
    expect(portal?.link).toBeDefined();
    expect(portal?.link?.href).toBe('../Gullfoss/index.veml');
    expect(portal?.link?.resolvedHref).toBe(
      'https://worlds.example.com/Gullfoss/index.veml',
    );
    expect(portal?.link?.label).toBe('Gullfoss');
    // Entities without a link stay linkless.
    const floor = result.document.environment.entities.find((e) => e.tag === 'floor');
    expect(floor?.link).toBeUndefined();
  });

  it('dispatches entity and transform xsi:type (planemesh + scaletransform with authored scale)', () => {
    if (!result.ok) throw new Error('expected ok');
    const floor = result.document.environment.entities.find(
      (e) => e.tag === 'floor',
    ) as VemlPrimitiveEntity;
    expect(floor.type).toBe('planemesh');
    expect(floor.color).toBe('#3a5f3aff');
    const t = floor.transform as VemlScaleTransform;
    expect(t.kind).toBe('scaletransform');
    expect(t.scale).toEqual({ x: 20, y: 1, z: 20 });
  });
});

describe('script-only namespace-less world (gullfoss.veml — the dominant wire shape)', () => {
  const result = parseFixture('gullfoss.veml');

  it('parses ok as declaredVersion none with zero warnings', () => {
    expect(result.ok).toBe(true);
    expect(result.report.declaredVersion).toBe('none');
    expect(result.report.warnings).toEqual([]);
  });

  it('resolves every script path against the world document URL (AC3)', () => {
    if (!result.ok) throw new Error('expected ok');
    const scripts = result.document.metadata.scripts;
    expect(scripts).toHaveLength(4);
    expect(scripts[0]?.raw).toBe(
      '../Sample-Libraries/VOS-Synchronization/vossynchronization.js',
    );
    expect(scripts[0]?.resolved).toBe(
      'https://worlds.example.com/Sample-Libraries/VOS-Synchronization/vossynchronization.js',
    );
    expect(scripts[3]?.resolved).toBe(
      'https://worlds.example.com/demo/Scripts/index.js',
    );
  });

  it('parses inputevents and controlflags into the model', () => {
    if (!result.ok) throw new Error('expected ok');
    expect(result.document.metadata.inputEvents).toHaveLength(8);
    expect(result.document.metadata.inputEvents[0]).toEqual({
      input: 'move',
      event: 'MoveCharacter(?);',
    });
    const flags = result.document.metadata.controlFlags;
    expect(flags?.turnLocomotion).toBe('snap');
    expect(flags?.joystickMotion).toBe(true);
    expect(flags?.leftGrabMove).toBe(true);
    expect(flags?.rightGrabMove).toBe(false);
  });

  it('has an empty entity list and a white color background', () => {
    if (!result.ok) throw new Error('expected ok');
    expect(result.document.environment.entities).toEqual([]);
    expect(result.document.environment.background).toEqual({
      kind: 'color',
      color: 'white',
    });
  });
});

describe('namespace-less entities (undeclared xsi: prefix — the DOMParser landmine)', () => {
  const result = parseFixture('namespaceless-entities.veml');

  it('parses ok — xmlns:xsi is normalized in, mirroring Unity FullyNotateVEML', () => {
    expect(result.ok).toBe(true);
    expect(result.report.declaredVersion).toBe('none');
    expect(result.report.warnings).toEqual([]);
  });

  it('applies XSD defaults to attribute-less rotation (0,0,0,1) and scale (1,1,1) (AC1)', () => {
    if (!result.ok) throw new Error('expected ok');
    const root = result.document.environment.entities[0];
    const audio = root?.children.find((e) => e.tag === 'ambience');
    const t = audio?.transform as VemlScaleTransform;
    expect(t.scale).toEqual({ x: 1, y: 1, z: 1 }); // <scale></scale>
    const mesh = root?.children.find((e) => e.tag === 'statue');
    const mt = mesh?.transform as VemlSizeTransform;
    expect(mt.rotation).toEqual({ x: 0, y: 0, z: 0, w: 1 }); // <rotation></rotation>
    expect(mt.kind).toBe('sizetransform');
    expect(mt.size).toEqual({ x: 4, y: 2, z: 4 });
  });

  it('resolves mesh-resource/audio-file/panorama against the document URL, absolute passthrough, query preserved (AC3)', () => {
    if (!result.ok) throw new Error('expected ok');
    const root = result.document.environment.entities[0];
    const mesh = root?.children.find((e) => e.tag === 'statue') as VemlMeshEntity;
    expect(mesh.meshResources.map((r) => r.resolved)).toEqual([
      'https://worlds.example.com/demo/assets/statue.glb',
      'https://cdn.example.com/shared/statue-tex.bin', // absolute passthrough
    ]);
    const audio = root?.children.find((e) => e.tag === 'ambience') as VemlAudioEntity;
    expect(audio.audioFile?.resolved).toBe(
      'https://worlds.example.com/demo/audio/wind.ogg?v=2', // query preserved
    );
    const bg = result.document.environment.background;
    expect(bg?.kind === 'panorama' && bg.panorama.resolved).toBe(
      'https://worlds.example.com/demo/images/sky.png',
    );
  });

  it('applies audio element defaults from the XSD and keeps authored values', () => {
    if (!result.ok) throw new Error('expected ok');
    const audio = result.document.environment.entities[0]?.children.find(
      (e) => e.tag === 'ambience',
    ) as VemlAudioEntity;
    expect(audio.autoPlay).toBe(true); // authored
    expect(audio.volume).toBe(0.5); // authored
    expect(audio.priority).toBe(0); // XSD default (absent)
    expect(audio.pitch).toBe(0); // XSD default (absent)
    expect(audio.stereoPan).toBe(0); // XSD default (absent)
  });

  it('preserves nested hierarchy and entity identity attributes', () => {
    if (!result.ok) throw new Error('expected ok');
    const [root, pedestal] = result.document.environment.entities;
    expect(root?.type).toBe('container');
    expect(root?.children).toHaveLength(2);
    expect(
      root?.children.find((e) => e.tag === 'statue')?.id,
    ).toBe('6f1b6b3e-8f5f-4a44-9b56-6cf7160afdfb');
    expect(pedestal?.type).toBe('cubemesh');
    expect((pedestal as VemlPrimitiveEntity).color).toBe('gray');
  });
});

describe('unknown content within a supported namespace (AC4 — warn, never fail)', () => {
  const result = parseFixture('unknown-elements.veml');

  it('parses ok despite unknown element, attribute, and entity type', () => {
    expect(result.ok).toBe(true);
    expect(result.report.errors).toEqual([]);
  });

  it('emits a capability warning for each unknown, with names and paths', () => {
    const { warnings } = result.report;
    expect(warnings).toContainEqual({
      kind: 'unknown-element',
      name: 'weather-service',
      path: 'metadata',
    });
    expect(warnings).toContainEqual({
      kind: 'unknown-attribute',
      name: 'glow-radius',
      path: 'environment > entity[0]',
    });
    expect(warnings).toContainEqual({
      kind: 'unknown-entity-type',
      name: 'hologram',
      path: 'environment > entity[1]',
    });
  });

  it('still parses BOTH entities — the unknown type keeps base fields and is marked not-known', () => {
    if (!result.ok) throw new Error('expected ok');
    const entities = result.document.environment.entities;
    expect(entities).toHaveLength(2);
    expect(entities[0]?.type).toBe('spheremesh');
    const unknown = entities[1];
    expect(unknown?.type).toBe('hologram');
    expect(unknown?.tag).toBe('future-thing');
    // Two-step: the property must EXIST and be false (a single &&-chain
    // would also pass if the property were absent).
    expect(unknown && 'known' in unknown).toBe(true);
    expect(unknown && 'known' in unknown && unknown.known).toBe(false);
    expect((unknown?.transform as VemlScaleTransform).position).toEqual({
      x: 5,
      y: 0,
      z: 5,
    });
  });
});

describe('version acceptance and rejection (AC2)', () => {
  it('rejects an unsupported namespace, naming the found namespace AND both supported ones', () => {
    const result = parseFixture('wrong-namespace.veml');
    expect(result.ok).toBe(false);
    const error = result.report.errors[0];
    expect(error?.kind).toBe('unsupported-namespace');
    expect(error?.message).toContain('http://www.fivesqd.com/schemas/veml/9.9');
    expect(error?.message).toContain(VEML_NAMESPACE_3_0);
    expect(error?.message).toContain(VEML_NAMESPACE_3_1);
    expect(result.report.declaredVersion).toBeNull();
  });

  it('accepts the 3.0 namespace as declaredVersion 3.0', () => {
    const doc = `<veml xmlns="${VEML_NAMESPACE_3_0}"><metadata><title>t</title></metadata><environment><background><color>red</color></background></environment></veml>`;
    const result = parseVeml(doc, FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    expect(result.report.declaredVersion).toBe('3.0');
  });

  it('reports malformed XML as a load error (never throws)', () => {
    const result = parseFixture('malformed.veml');
    expect(result.ok).toBe(false);
    expect(result.report.errors[0]?.kind).toBe('malformed-xml');
    expect(result.report.errors[0]?.message).toContain(FIXTURE_BASE_URL);
  });

  it('rejects a non-veml XML root', () => {
    const result = parseVeml('<world><metadata/></world>', FIXTURE_BASE_URL);
    expect(result.ok).toBe(false);
    expect(result.report.errors[0]?.kind).toBe('not-veml');
    expect(result.report.errors[0]?.message).toContain('world');
  });
});

describe('root normalization edge cases (conformance A.3)', () => {
  it('accepts an uppercase <VEML> root (Unity FullyNotateVEML normalizes it)', () => {
    const doc =
      '<VEML><metadata><title>Upper</title></metadata><environment><background><color>red</color></background></environment></VEML>';
    const result = parseVeml(doc, FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    expect(result.ok && result.document.metadata.title).toBe('Upper');
  });

  it('accepts a namespace-less root CARRYING attributes (v4-lenient: Unity literal replace misses it) and warns on the unknown attribute', () => {
    const doc =
      '<veml unknown-thing="1"><metadata><title>Attrs</title></metadata><environment><background><color>red</color></background></environment></veml>';
    const result = parseVeml(doc, FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    expect(result.report.warnings).toContainEqual({
      kind: 'unknown-attribute',
      name: 'unknown-thing',
      path: 'veml',
    });
  });

  it('does not double-inject when xmlns:xsi is already declared', () => {
    const doc = `<veml xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><metadata><title>x</title></metadata><environment><background><color>red</color></background><entity xsi:type="cubemesh"><transform xsi:type="scaletransform"><position/><rotation/><scale/></transform><color>red</color></entity></environment></veml>`;
    const result = parseVeml(doc, FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    expect(result.ok && result.document.environment.entities[0]?.type).toBe('cubemesh');
  });

  it('parses <spawn/> alone as origin + identity (XSD optional children)', () => {
    const doc = `<veml xmlns="${VEML_NAMESPACE_3_1}"><metadata><title>s</title></metadata><environment><background><color>red</color></background><spawn/></environment></veml>`;
    const result = parseVeml(doc, FIXTURE_BASE_URL);
    expect(result.ok && result.document.environment.spawn).toEqual({
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
    });
  });

  it('warns unknown-transform-type on a transform missing xsi:type and keeps the entity', () => {
    const doc =
      '<veml><metadata><title>t</title></metadata><environment><background><color>red</color></background><entity xsi:type="cubemesh" tag="c"><transform><position/><rotation/><scale/></transform><color>red</color></entity></environment></veml>';
    const result = parseVeml(doc, FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    expect(result.report.warnings).toContainEqual({
      kind: 'unknown-transform-type',
      name: '(missing xsi:type)',
      path: 'environment > entity[0] > transform',
    });
    expect(result.ok && result.document.environment.entities[0]?.transform).toBeUndefined();
    expect(result.ok && result.document.environment.entities[0]?.tag).toBe('c');
  });

  it('parses a prototype-chain xsi:type ("constructor") as unknown, never throwing (review 2026-07-08)', () => {
    const doc =
      '<veml><metadata><title>t</title></metadata><environment><background><color>red</color></background><entity xsi:type="constructor" tag="evil"><transform xsi:type="scaletransform"><position/><rotation/><scale/></transform></entity></environment></veml>';
    const result = parseVeml(doc, FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    expect(result.report.warnings).toContainEqual({
      kind: 'unknown-entity-type',
      name: 'constructor',
      path: 'environment > entity[0]',
    });
    expect(result.ok && result.document.environment.entities[0]?.tag).toBe('evil');
  });

  it('treats a document-authored <parsererror> element as unknown content, not a parse failure (review 2026-07-08)', () => {
    const doc =
      '<veml><metadata><title>t</title></metadata><environment><background><color>red</color></background><parsererror>legit</parsererror></environment></veml>';
    const result = parseVeml(doc, FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    expect(result.report.warnings).toContainEqual({
      kind: 'unknown-element',
      name: 'parsererror',
      path: 'environment',
    });
  });

  it('reports pathological entity nesting as a load error instead of throwing (review 2026-07-08)', () => {
    const depth = 5000;
    const doc =
      '<veml><metadata><title>deep</title></metadata><environment><background><color>red</color></background>' +
      '<entity xsi:type="container">'.repeat(depth) +
      '</entity>'.repeat(depth) +
      '</environment></veml>';
    const result = parseVeml(doc, FIXTURE_BASE_URL); // must not throw
    if (!result.ok) {
      expect(result.report.errors[0]?.kind).toBe('malformed-xml');
    }
  });

  it('scans past ">" inside root-tag attribute values when injecting xmlns:xsi (review 2026-07-08)', () => {
    const doc =
      '<veml note="a>b" data-x="1"><metadata><title>gt</title></metadata><environment><background><color>red</color></background><entity xsi:type="cubemesh"><transform xsi:type="scaletransform"><position/><rotation/><scale/></transform><color>red</color></entity></environment></veml>';
    const result = parseVeml(doc, FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    expect(result.ok && result.document.environment.entities[0]?.type).toBe('cubemesh');
  });

  it('trims whitespace-padded xsi:type values (.NET XmlSerializer parity; review 2026-07-08)', () => {
    const doc =
      '<veml><metadata><title>t</title></metadata><environment><background><color>red</color></background><entity xsi:type=" cubemesh "><transform xsi:type="scaletransform"><position/><rotation/><scale/></transform><color>red</color></entity></environment></veml>';
    const result = parseVeml(doc, FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    expect(result.report.warnings).toEqual([]);
    expect(result.ok && result.document.environment.entities[0]?.type).toBe('cubemesh');
  });

  it('leaves an empty url attribute absent instead of resolving to the document itself (review 2026-07-08)', () => {
    const doc =
      '<veml><metadata><title>t</title></metadata><environment><background><color>red</color></background><entity xsi:type="html" url=""><transform xsi:type="scaletransform"><position/><rotation/><scale/></transform></entity></environment></veml>';
    const result = parseVeml(doc, FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    const html = result.ok ? result.document.environment.entities[0] : undefined;
    expect(html && 'url' in html && html.url).toBeUndefined();
  });

  it('missing XSD-required elements are lenient (A.7): no metadata title, no background', () => {
    const doc = '<veml><metadata></metadata><environment></environment></veml>';
    const result = parseVeml(doc, FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.metadata.title).toBeUndefined();
    expect(result.document.environment.background).toBeUndefined();
    expect(result.document.environment.entities).toEqual([]);
  });
});

// VEML 4.0 §5.2 locomotion hints, read AHEAD of the 4.0 parser retarget:
// gravity (m/s², positive magnitude) + jump-height (m, apex). Hints, never
// commands; invalid values warn and only THAT attribute is treated as
// absent — mirroring the conformance reference adapter's recovery.
describe('VEML 4.0 §5.2 locomotion hints', () => {
  const wrap = (inner: string) =>
    `<veml xmlns="${VEML_NAMESPACE_3_1}"><metadata><title>l</title></metadata><environment><background><color>red</color></background>${inner}</environment></veml>`;

  it('parses gravity + jump-height with zero warnings', () => {
    const result = parseVeml(wrap('<locomotion gravity="1.62" jump-height="2"/>'), FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.environment.locomotion).toEqual({ gravity: 1.62, jumpHeight: 2 });
    expect(result.report.warnings).toEqual([]);
  });

  it('a world without <locomotion> has NO locomotion field', () => {
    const result = parseVeml(wrap(''), FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.environment.locomotion).toBeUndefined();
  });

  it('an invalid value warns invalid-attribute-value and drops ONLY that attribute', () => {
    const result = parseVeml(wrap('<locomotion gravity="1.62" jump-height="-3"/>'), FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.environment.locomotion).toEqual({ gravity: 1.62 });
    expect(result.report.warnings).toEqual([
      {
        kind: 'invalid-attribute-value',
        name: 'jump-height="-3"',
        path: 'environment > locomotion',
      },
    ]);
  });

  it('an unknown attribute (e.g. the dropped walk-speed) warns unknown-attribute; element still parses', () => {
    const result = parseVeml(wrap('<locomotion walk-speed="4"/>'), FIXTURE_BASE_URL);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.report.warnings.map((w) => w.kind)).toContain('unknown-attribute');
    expect(result.document.environment.locomotion).toEqual({});
  });
});

// A 3.x document's own defaults are 3.0's: a visitor in VR does not walk by the stick, and the left hand has no
// ray, unless the document says so. 4.0's defaults are the other way, so what a 3.x document left unsaid is
// written into what is read from it, and it behaves as it always did.
describe('a 3.x document keeps 3.0 defaults for VR', () => {
  const doc = (metadata: string): string =>
    `<?xml version="1.0" encoding="utf-8"?><veml xmlns="http://www.fivesqd.com/schemas/veml/3.0"><metadata><title>t</title>${metadata}</metadata><environment></environment></veml>`;
  const flagsOf = (metadata: string) => {
    const r = parseVeml(doc(metadata), 'https://worlds.example/w/index.veml');
    if (!r.ok) throw new Error(JSON.stringify(r.report.errors));
    return r.document.metadata.controlFlags;
  };

  it('with no controlflags at all: no stick motion, no left ray', () => {
    expect(flagsOf('')).toMatchObject({ joystickMotion: false, leftVrPointer: 'none' });
  });

  it('with controlflags that leave them unsaid: the same', () => {
    expect(flagsOf('<controlflags><turn-locomotion>smooth</turn-locomotion></controlflags>')).toMatchObject({
      turnLocomotion: 'smooth',
      joystickMotion: false,
      leftVrPointer: 'none',
    });
  });

  it('what the document does say is kept', () => {
    expect(flagsOf('<controlflags><joystick-motion>true</joystick-motion><left-vr-pointer>teleport</left-vr-pointer></controlflags>')).toMatchObject({
      joystickMotion: true,
      leftVrPointer: 'teleport',
    });
  });
});
