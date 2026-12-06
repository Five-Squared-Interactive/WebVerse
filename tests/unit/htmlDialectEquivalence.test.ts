// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tier: the CORE correctness proof for the HTML dialect.
// The SAME world authored in XML (.veml) and in the veml-* HTML dialect parses
// to DEEP-EQUAL VemlDocuments — so both build identical scenes. Both parsers
// get the SAME worldDocUrl so resolved refs / resolvedHref match exactly.
import { describe, expect, it } from 'vitest';
import { parseVeml } from '../../src/veml/parser';
import { parseVemlHtml } from '../../src/veml/htmlDialect';
import { FIXTURE_BASE_URL, readFixture } from '../helpers/fixtures';

describe('XML .veml and its veml-* HTML dialect twin (G.5)', () => {
  const xml = parseVeml(readFixture('equivalence.veml'), FIXTURE_BASE_URL);
  const html = parseVemlHtml(readFixture('equivalence.html'), FIXTURE_BASE_URL);

  it('both parse successfully', () => {
    expect(xml.ok).toBe(true);
    expect(html.ok).toBe(true);
  });

  it('produces DEEP-EQUAL VemlDocuments', () => {
    if (!xml.ok || !html.ok) throw new Error('both fixtures must parse');
    expect(html.document).toEqual(xml.document);
  });

  it('resolves the link + resource refs to the identical absolute URLs', () => {
    if (!xml.ok || !html.ok) throw new Error('both fixtures must parse');
    const portalXml = xml.document.environment.entities.find((e) => e.tag === 'portal')!;
    const portalHtml = html.document.environment.entities.find((e) => e.tag === 'portal')!;
    expect(portalHtml.link).toEqual(portalXml.link);
    expect(portalHtml.link?.resolvedHref).toBe(
      new URL('portal-b.veml', FIXTURE_BASE_URL).href,
    );
    // The XSD default was applied on BOTH sides (not merely both-omitted): the
    // floor's rotation defaulted to the identity quaternion.
    const floorHtml = html.document.environment.entities.find((e) => e.tag === 'floor')!;
    expect(floorHtml.transform).toMatchObject({ rotation: { x: 0, y: 0, z: 0, w: 1 } });
  });
});

// Every dialect ADDITION keeps the same discipline — an XML twin and
// its veml-* dialect twin parse to DEEP-EQUAL VemlDocuments.
describe('friendly aliases: XML twin deep-equal (G.10)', () => {
  it('veml-cube/-sphere/-cone deep-equal the canonical xsi:type world', () => {
    const xml = parseVeml(readFixture('alias-equivalence.veml'), FIXTURE_BASE_URL);
    const html = parseVemlHtml(readFixture('alias-equivalence.html'), FIXTURE_BASE_URL);
    expect(xml.ok && html.ok).toBe(true);
    if (!xml.ok || !html.ok) return;
    expect(html.document).toEqual(xml.document);
    expect(html.document.environment.entities.map((e) => e.type)).toEqual([
      'cubemesh', 'spheremesh', 'conemesh',
    ]);
  });
});

describe('veml-sky: XML twin deep-equal (G.11)', () => {
  it('<veml-sky> deep-equals <background><lite-procedural-sky> (shared SKY_ATTRS)', () => {
    const xml = parseVeml(readFixture('sky-equivalence.veml'), FIXTURE_BASE_URL);
    const html = parseVemlHtml(readFixture('sky-equivalence.html'), FIXTURE_BASE_URL);
    expect(xml.ok && html.ok).toBe(true);
    if (!xml.ok || !html.ok) return;
    expect(html.document).toEqual(xml.document);
    // A defaulted attr took the SAME XSD default on both sides (not both-omitted).
    const bg = html.document.environment.background;
    if (bg?.kind !== 'lite-procedural-sky') throw new Error('expected sky');
    expect(bg.sky.moonDiameter).toBe(2);
    expect(bg.sky.sunDiameter).toBe(3);
  });
});
