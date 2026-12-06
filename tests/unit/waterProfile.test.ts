// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The `water` profile in the 4.0 path (`specs/veml/profiles/water.md`): a
 * document that declares `<profile>water</profile>` and places `water:body`
 * and `water:blocker` in its environment yields water declarations, not
 * entities. The same pattern as the sky profile: read what the core parser
 * calls unknown, gated on the declaration, and withdraw the now-false
 * `veml:2:unknown-element` warnings for the elements this shell implements.
 */
import { describe, expect, it } from 'vitest';
import { parseWorld40Xml } from '../../src/veml/parse40';

const URL = 'https://worlds.example/w/lake/index.veml';

function world(body: string, profile = '<profile>water</profile>'): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0"
      xmlns:water="http://www.fivesqd.com/schemas/veml/4.0/profiles/water" version="4.0">
  <metadata><title>Lakeside</title>${profile}</metadata>
  <environment>${body}</environment>
</veml>`;
}

function parse(xml: string) {
  const r = parseWorld40Xml(xml, URL);
  if (!r.ok) throw new Error(r.report.errors.map((e) => e.message).join('; '));
  return r;
}

const BODY = `<water:body color="#2a6f97ff" deep-color="#0b2a3aff" clarity="6" waves="0.2">
  <transform><position x="0" y="-0.5" z="-20"/><scale x="200" y="4" z="120"/></transform>
</water:body>`;
const BLOCKER = `<water:blocker>
  <transform><position x="10" y="-0.5" z="-15"/><rotation x="0" y="0.7071068" z="0" w="0.7071068"/><scale x="8" y="4" z="6"/></transform>
</water:blocker>`;

describe('a world that declares the water profile', () => {
  it('yields a body with its four attributes and its box, and a blocker with its rotation', () => {
    const water = parse(world(BODY + BLOCKER)).document.environment.water;
    expect(water).toBeDefined();
    expect(water!.bodies).toHaveLength(1);
    expect(water!.blockers).toHaveLength(1);
    const body = water!.bodies[0]!;
    expect(body.position).toEqual({ x: 0, y: -0.5, z: -20 });
    expect(body.extent).toEqual({ x: 200, y: 4, z: 120 });
    expect(body.clarity).toBe(6);
    expect(body.waves).toBe(0.2);
    expect(body.color.r).toBeCloseTo(0x2a / 255, 5);
    expect(body.color.g).toBeCloseTo(0x6f / 255, 5);
    expect(body.color.b).toBeCloseTo(0x97 / 255, 5);
    expect(body.color.a).toBe(1);
    expect(body.deepColor.r).toBeCloseTo(0x0b / 255, 5);
    const blocker = water!.blockers[0]!;
    expect(blocker.position).toEqual({ x: 10, y: -0.5, z: -15 });
    expect(blocker.extent).toEqual({ x: 8, y: 4, z: 6 });
    expect(blocker.rotation.y).toBeCloseTo(0.7071068, 6);
    expect(blocker.rotation.w).toBeCloseTo(0.7071068, 6);
  });

  it('is not an entity: nothing is registered for a body or a blocker', () => {
    const doc = parse(world(BODY + BLOCKER)).document;
    expect(doc.environment.entities).toHaveLength(0);
  });

  it('fills the defaults for a bare body: 1 x 1 m at the origin, the profile colours, clarity 4, waves 0.1', () => {
    const body = parse(world('<water:body/>')).document.environment.water!.bodies[0]!;
    expect(body.position).toEqual({ x: 0, y: 0, z: 0 });
    expect(body.extent).toEqual({ x: 1, y: 1, z: 1 });
    expect(body.clarity).toBe(4);
    expect(body.waves).toBe(0.1);
    expect(body.color.r).toBeCloseTo(0x2a / 255, 5);
    expect(body.deepColor.b).toBeCloseTo(0x3a / 255, 5);
  });

  it('clamps an out-of-range number with one veml:water:out-of-range warning each', () => {
    const r = parse(world('<water:body clarity="-1" waves="3"/>'));
    const body = r.document.environment.water!.bodies[0]!;
    expect(body.clarity).toBe(0);
    expect(body.waves).toBe(1);
    const warnings = r.report.warnings.filter((w) => w.name === 'veml:water:out-of-range');
    expect(warnings).toHaveLength(2);
    expect(warnings.map((w) => w.path).join(' ')).toMatch(/clarity/);
    expect(warnings.map((w) => w.path).join(' ')).toMatch(/waves/);
  });

  it('ignores a rotated body’s rotation with veml:water:rotated', () => {
    const r = parse(
      world(`<water:body><transform><rotation x="0" y="0.7071068" z="0" w="0.7071068"/></transform></water:body>`),
    );
    expect(r.document.environment.water!.bodies).toHaveLength(1);
    expect(r.report.warnings.some((w) => w.name === 'veml:water:rotated')).toBe(true);
  });

  it('drops a body with an invalid transform, with veml:water:invalid', () => {
    const r = parse(world(`<water:body><transform><position x="abc" y="0" z="0"/></transform></water:body>`));
    expect(r.document.environment.water?.bodies ?? []).toHaveLength(0);
    expect(r.report.warnings.some((w) => w.name === 'veml:water:invalid')).toBe(true);
  });

  it('never emits veml:2:unknown-element for the elements it implements, and does not call the profile unsupported', () => {
    const r = parse(world(BODY + BLOCKER));
    const unknown = r.report.warnings.filter((w) => w.name === 'veml:2:unknown-element');
    expect(unknown).toHaveLength(0);
    expect(r.report.warnings.some((w) => w.name === 'veml:4.0-port:profile-unsupported')).toBe(false);
  });
});

describe('a world without the water profile', () => {
  it('keeps the core warning: a body is an unknown element and no water is declared', () => {
    const r = parse(world(BODY, ''));
    expect(r.document.environment.water).toBeUndefined();
    expect(r.report.warnings.some((w) => w.name === 'veml:2:unknown-element' && w.path === '<body>')).toBe(true);
  });
});
