// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// The fog profile as the client reads it (specs/veml/profiles/fog.md): the
// world's fog:fog, and fog:volume on entities and in environment.
import { describe, expect, it } from 'vitest';
import { parseWorld40Xml } from '../../src/veml/parse40';
import type { VemlEntity } from '../../src/veml/documentModel';

const NS = 'http://www.fivesqd.com/schemas/veml/4.0';
const FOG = 'http://www.fivesqd.com/schemas/veml/4.0/profiles/fog';

function parse(body: string, declared = true) {
  const r = parseWorld40Xml(
    `<veml xmlns="${NS}" xmlns:fog="${FOG}" version="4.0"><metadata><title>t</title>${declared ? '<profile>fog</profile>' : ''}</metadata><environment>${body}</environment></veml>`,
    'https://host/world.veml',
  );
  if (!r.ok) throw new Error('fixture parse failed');
  const ids = r.report.warnings.map((w) => w.name);
  return { doc: r.document, ids };
}

const byTag = (entities: readonly VemlEntity[], tag: string): VemlEntity | undefined => {
  for (const e of entities) {
    if (e.tag === tag) return e;
    const found = byTag(e.children, tag);
    if (found) return found;
  }
  return undefined;
};

describe('fog:fog, the world\'s fog', () => {
  it('reads every attribute, in the profile\'s units', () => {
    const { doc, ids } = parse(`<fog:fog amount="0.4" height="3" floor="-2" color="#c9ced6ff" patchiness="0.5" haze="1"/>`);
    expect(ids).not.toContain('veml:2:unknown-element');
    const fog = doc.environment.fog!;
    expect(fog.amount).toBe(0.4);
    expect(fog.height).toBe(3);
    expect(fog.floor).toBe(-2);
    expect(fog.patchiness).toBe(0.5);
    expect(fog.haze).toBe(1);
    expect(fog.color.r).toBeCloseTo(0xc9 / 255, 5);
  });

  it('an attribute left out is the profile\'s default; height none is even fog', () => {
    const { doc } = parse(`<fog:fog/>`);
    expect(doc.environment.fog).toMatchObject({ amount: 0, height: null, floor: 0, patchiness: 0, haze: 0 });
    expect(doc.environment.fog!.color.r).toBeCloseTo(0xd1 / 255, 5);
    expect(parse(`<fog:fog height="none"/>`).doc.environment.fog!.height).toBeNull();
  });

  it('an out-of-range number is clamped, with one warning per attribute', () => {
    const { doc, ids } = parse(`<fog:fog amount="3" height="0.1" haze="9" patchiness="-1"/>`);
    expect(doc.environment.fog).toMatchObject({ amount: 1, height: 0.5, haze: 4, patchiness: 0 });
    expect(ids.filter((i) => i === 'veml:fog:out-of-range')).toHaveLength(4);
  });

  it('a second fog:fog is ignored with a warning; the first is the world\'s', () => {
    const { doc, ids } = parse(`<fog:fog amount="0.2"/><fog:fog amount="0.9"/>`);
    expect(doc.environment.fog!.amount).toBe(0.2);
    expect(ids).toContain('veml:fog:duplicate');
  });
});

describe('fog:volume, on an entity or in environment', () => {
  it('an entity carries its volumes, at any depth, and environment its own', () => {
    const { doc, ids } = parse(`
      <entity tag="street-lamp">
        <entity tag="lamp-light">
          <fog:volume shape="cone" density="0.15" color="#ffe2a8ff" falloff="0.5" glow="0.6"/>
        </entity>
      </entity>
      <entity tag="tram"><fog:volume shape="cylinder" glow="0.8"/><fog:volume shape="sphere"/></entity>
      <fog:volume density="0.2"/>`);
    expect(ids).not.toContain('veml:2:unknown-element');
    const light = byTag(doc.environment.entities, 'lamp-light')!;
    expect(light.fogVolumes).toHaveLength(1);
    expect(light.fogVolumes![0]).toMatchObject({ shape: 'cone', density: 0.15, falloff: 0.5, glow: 0.6 });
    expect(light.fogVolumes![0]!.color.g).toBeCloseTo(0xe2 / 255, 5);
    expect(byTag(doc.environment.entities, 'tram')!.fogVolumes!.map((v) => v.shape)).toEqual(['cylinder', 'sphere']);
    expect(byTag(doc.environment.entities, 'street-lamp')!.fogVolumes).toBeUndefined();
    expect(doc.environment.fogVolumes).toHaveLength(1);
    expect(doc.environment.fogVolumes![0]!.density).toBe(0.2);
  });

  it('a volume left bare is the profile\'s defaults', () => {
    const { doc } = parse(`<entity tag="e"><fog:volume/></entity>`);
    expect(byTag(doc.environment.entities, 'e')!.fogVolumes![0]).toMatchObject({ shape: 'box', density: 0.5, falloff: 0.3, glow: 0 });
  });

  it('a shape outside the four is a box, with a warning', () => {
    const { doc, ids } = parse(`<entity tag="e"><fog:volume shape="torus"/></entity>`);
    expect(byTag(doc.environment.entities, 'e')!.fogVolumes![0]!.shape).toBe('box');
    expect(ids).toContain('veml:fog:shape');
  });
});

describe('a world that does not declare the profile', () => {
  it('keeps every fog element unknown, with its warning, and reads none of them', () => {
    const { doc, ids } = parse(`<fog:fog amount="0.5"/><entity tag="e"><fog:volume/></entity>`, false);
    expect(doc.environment.fog).toBeUndefined();
    expect(byTag(doc.environment.entities, 'e')!.fogVolumes).toBeUndefined();
    expect(ids.filter((i) => i === 'veml:2:unknown-element')).toHaveLength(2);
  });
});
