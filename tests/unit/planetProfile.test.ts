// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The `planet` profile in the 4.0 path (`specs/veml/profiles/planet.md`):
 * `planet:planet`, `planet:entry` and `planet:site` read into the shell's
 * document, each failure a named warning and never fatal.
 */
import { describe, expect, it } from 'vitest';
import { parseWorld40Xml } from '../../src/veml/parse40';

const URL = 'https://worlds.example/test-planet/world.veml';

function world(body: string, profile = '<profile>planet</profile>'): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0"
      xmlns:planet="http://www.fivesqd.com/schemas/veml/4.0/profiles/planet" version="4.0">
  <metadata><title>Test planet</title>${profile}</metadata>
  <environment><background color="#8cb8e8ff"/>${body}</environment>
</veml>`;
}

function parse(xml: string) {
  const r = parseWorld40Xml(xml, URL);
  if (!r.ok) throw new Error(r.report.errors.map((e) => e.message).join('; '));
  return r;
}

const names = (r: ReturnType<typeof parse>) => r.report.warnings.map((w) => w.name);
const PLANET = '<planet:planet src="planet.json" radius="25000"/>';

describe('planet:planet', () => {
  it('names its description, resolved against the document, its radius, and the defaults for reach and spawn', () => {
    const p = parse(world(PLANET)).document.environment.planet!;
    expect(p.src).toEqual({ raw: 'planet.json', resolved: 'https://worlds.example/test-planet/planet.json' });
    expect(p.radius).toBe(25000);
    expect(p.reach).toBe(25000);
    expect(p.spawn).toEqual([0, 0]);
  });

  it('reads reach and spawn when given', () => {
    const p = parse(world('<planet:planet src="planet.json" radius="25000" reach="30000" spawn="12.5,-30"/>')).document.environment.planet!;
    expect(p.reach).toBe(30000);
    expect(p.spawn).toEqual([12.5, -30]);
  });

  it('reports none of its elements as unknown, nor the profile as unsupported', () => {
    const r = parse(world(PLANET + '<planet:entry id="harbour" at="12.48,-30.1"/>'));
    expect(names(r)).not.toContain('veml:2:unknown-element');
    expect(names(r)).not.toContain('veml:4.0-port:profile-unsupported');
  });

  it('gives no planet, with a warning, for a missing src or an invalid radius, never failing the world', () => {
    for (const el of ['<planet:planet radius="25000"/>', '<planet:planet src="p.json" radius="-1"/>', '<planet:planet src="p.json" radius="1e4"/>', '<planet:planet src="p.json"/>']) {
      const r = parse(world(el));
      expect(r.document.environment.planet, el).toBeUndefined();
      expect(names(r), el).toContain('veml:planet:invalid');
    }
  });

  it('takes the default for an invalid reach or spawn, with a warning', () => {
    const r = parse(world('<planet:planet src="p.json" radius="25000" reach="far" spawn="95,0"/>'));
    expect(r.document.environment.planet!.reach).toBe(25000);
    expect(r.document.environment.planet!.spawn).toEqual([0, 0]);
    expect(names(r).filter((n) => n === 'veml:planet:invalid')).toHaveLength(2);
  });

  it('reads the planet’s day: its length, the hour at the epoch, the sun’s latitude and the tide’s period', () => {
    const p = parse(world('<planet:planet src="p.json" radius="25000" day-length="86400" time="6.5" sun-latitude="-23.4" tide-period="600"/>')).document.environment.planet!;
    expect(p).toMatchObject({ dayLength: 86400, time: 6.5, sunLatitude: -23.4, tidePeriod: 600 });
    // A still sun is a day too.
    expect(parse(world('<planet:planet src="p.json" radius="25000" day-length="0"/>')).document.environment.planet!.dayLength).toBe(0);
    // Nothing said, nothing declared: the defaults are the day's to apply (scene/planet/sun.ts).
    const bare = parse(world(PLANET)).document.environment.planet!;
    for (const k of ['dayLength', 'time', 'sunLatitude', 'tidePeriod'] as const) expect(bare[k], k).toBeUndefined();
  });

  it('takes the default for an invalid day, hour, latitude or tide period, each with a warning', () => {
    const r = parse(world('<planet:planet src="p.json" radius="25000" day-length="-1" time="24" sun-latitude="100" tide-period="0"/>'));
    const p = r.document.environment.planet!;
    for (const k of ['dayLength', 'time', 'sunLatitude', 'tidePeriod'] as const) expect(p[k], k).toBeUndefined();
    expect(names(r).filter((n) => n === 'veml:planet:invalid')).toHaveLength(4);
    const words = parse(world('<planet:planet src="p.json" radius="25000" day-length="long" time="-1" sun-latitude="north" tide-period="-5"/>'));
    expect(names(words).filter((n) => n === 'veml:planet:invalid')).toHaveLength(4);
    // The bounds themselves are in range.
    const edges = parse(world('<planet:planet src="p.json" radius="25000" day-length="10" time="0" sun-latitude="-90"/>'));
    expect(edges.document.environment.planet).toMatchObject({ dayLength: 10, time: 0, sunLatitude: -90 });
    expect(names(edges)).not.toContain('veml:planet:invalid');
  });

  it('honours one planet and warns about the rest', () => {
    const r = parse(world('<planet:planet src="a.json" radius="1"/><planet:planet src="b.json" radius="2"/>'));
    expect(r.document.environment.planet!.src.raw).toBe('a.json');
    expect(names(r)).toContain('veml:planet:duplicate');
  });
});

describe('geographic positions', () => {
  it('take decimal numbers only: no exponent, infinity or NaN; latitude in range, longitude wrapped', () => {
    const at = (v: string) => parse(world(PLANET + `<planet:entry id="e" at="${v}"/>`)).document.environment.planet!.entries;
    expect(at('10,20')[0]!.at).toEqual([10, 20]);
    expect(at('-0.5,190')[0]!.at).toEqual([-0.5, -170]);
    expect(at('0,-180')[0]!.at).toEqual([0, 180]);
    for (const bad of ['1e1,0', 'INF,0', 'NaN,0', '91,0', '10', '10,20,30,40', '10, 20']) expect(at(bad), bad).toEqual([]);
  });
});

describe('planet:entry', () => {
  it('names an arrival on the ground by latitude and longitude, facing a heading and pitch', () => {
    const p = parse(world(PLANET + '<planet:entry id="harbour" at="12.48,-30.1" look="270,-10"/>')).document.environment.planet!;
    expect(p.entries).toEqual([{ id: 'harbour', at: [12.48, -30.1], look: [270, -10] }]);
  });

  it('keeps the first of two entries with one id, and drops an invalid one, each with a warning', () => {
    const r = parse(world(PLANET + '<planet:entry id="a" at="1,2"/><planet:entry id="a" at="3,4"/><planet:entry id="b" at="nowhere"/>'));
    expect(r.document.environment.planet!.entries).toEqual([{ id: 'a', at: [1, 2], look: [0, 0] }]);
    expect(names(r)).toContain('veml:planet:duplicate-entry');
    expect(names(r)).toContain('veml:planet:invalid-entry');
  });
});

describe('planet:site', () => {
  it('places an included world by geographic position, heading and radius, resolved against the document', () => {
    const p = parse(world(PLANET + '<planet:site href="../harbour/world.veml" at="12.481,-30.102,12.5" heading="90" radius="150"/>')).document.environment.planet!;
    expect(p.sites).toEqual([
      { href: { raw: '../harbour/world.veml', resolved: 'https://worlds.example/harbour/world.veml' }, at: [12.481, -30.102, 12.5], heading: 90, radius: 150 },
    ]);
  });

  it('omits a site with no href, an invalid at, or no radius, with a warning', () => {
    const r = parse(world(PLANET + '<planet:site at="1,2" radius="5"/><planet:site href="a.veml" at="x" radius="5"/><planet:site href="a.veml" at="1,2"/>'));
    expect(r.document.environment.planet!.sites).toEqual([]);
    expect(names(r).filter((n) => n === 'veml:planet:invalid-site')).toHaveLength(3);
  });
});

describe('a document that is not a planet', () => {
  it('ignores planet:entry and planet:site without planet:planet, with a warning', () => {
    const r = parse(world('<planet:entry id="a" at="1,2"/><planet:site href="a.veml" at="1,2" radius="5"/>'));
    expect(r.document.environment.planet).toBeUndefined();
    expect(names(r)).toContain('veml:planet:not-a-planet');
  });

  it('ignores the profile’s elements when it is not declared, keeping the unknown-element warning', () => {
    const r = parse(world(PLANET, ''));
    expect(r.document.environment.planet).toBeUndefined();
    expect(names(r)).toContain('veml:2:unknown-element');
  });
});
