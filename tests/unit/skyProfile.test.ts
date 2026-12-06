// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The `sky` profile in the 4.0 path (`specs/veml/profiles/sky.md`).
 *
 * A world declares `<profile>sky</profile>` and carries `sky:sky` in its
 * environment; the shell renders a procedural sky. The renderer already
 * exists (the code-split sky chunk) and is reached through the
 * `lite-procedural-sky` arm of `VemlBackground`, so this is a mapping, not a
 * new renderer.
 *
 * The precedent is `environmentMapRef` in the same file: read an
 * element the core parser calls unknown, gated on the profile declaration,
 * and remove the now-false `veml:2:unknown-element` warning on the consumed
 * path. The profile makes that a MUST NOT — *"a shell that implements this
 * profile MUST NOT emit `veml:2:unknown-element` for the elements it
 * implements"* — because a conformance suite should be able to tell a shell
 * with the profile from one without it by its diagnostics alone.
 */
import { describe, expect, it } from 'vitest';
import { parseWorld40Xml, sunDirectionOf } from '../../src/veml/parse40';

const URL = 'https://worlds.example/w/x/index.veml';

function world(body: string, profile = '<profile>sky</profile>'): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0"
      xmlns:sky="http://www.fivesqd.com/schemas/veml/4.0/profiles/sky" version="4.0">
  <metadata><title>Hillside</title>${profile}</metadata>
  <environment>${body}</environment>
</veml>`;
}

function parse(xml: string) {
  const r = parseWorld40Xml(xml, URL);
  if (!r.ok) throw new Error(r.report.errors.map((e) => e.message).join('; '));
  return r;
}

const FULL = `<sky:sky>
  <sky:atmosphere zenith="#102040ff" horizon="#88bbeeff" blend="0.8"/>
  <sky:ground enabled="true" color="#223322ff" height="0.1" fade="0.5"/>
  <sky:sun enabled="true" diameter="3" color="#ffddaaff" elevation="30" azimuth="90"/>
</sky:sky>`;

describe('a world that declares the sky profile', () => {
  it('renders a procedural sky rather than the flat background', () => {
    const bg = parse(world(`<background color="#87ceebff"/>${FULL}`)).document.environment.background;
    expect(bg?.kind).toBe('lite-procedural-sky');
  });

  it('carries the authored colors through to the renderer', () => {
    const bg = parse(world(FULL)).document.environment.background;
    if (bg?.kind !== 'lite-procedural-sky') throw new Error('not a sky');
    expect(bg.sky['daySkyColor']).toBe('#102040ff');
    expect(bg.sky['dayHorizonColor']).toBe('#88bbeeff');
    expect(bg.sky['horizonSkyBlend']).toBe(0.8);
    expect(bg.sky['groundColor']).toBe('#223322ff');
    expect(bg.sky['groundHeight']).toBe(0.1);
    expect(bg.sky['groundFadeAmount']).toBe(0.5);
    expect(bg.sky['sunDiameter']).toBe(3);
    expect(bg.sky['sunZenithColor']).toBe('#ffddaaff');
  });

  it('turns elevation and azimuth into a direction the renderer can use', () => {
    // §7 of the profile: the sun is self-contained, because 4.0 has no light
    // vocabulary for a tag to name. The chunk takes a direction vector.
    const bg = parse(world(FULL)).document.environment.background;
    if (bg?.kind !== 'lite-procedural-sky') throw new Error('not a sky');
    expect(bg.sky['sunEntityTag']).toBeUndefined();
    expect(bg.sky['sunElevation']).toBe(30);
    expect(bg.sky['sunAzimuth']).toBe(90);
    const dir = sunDirectionOf(bg.sky);
    // elevation 30° → y = sin 30° = 0.5, and the horizontal part is cos 30°.
    expect(dir.y).toBeCloseTo(0.5, 3);
    expect(Math.hypot(dir.x, dir.y, dir.z)).toBeCloseTo(1, 6);
  });

  it('is fully defaulted when the element is empty', () => {
    const bg = parse(world('<sky:sky/>')).document.environment.background;
    if (bg?.kind !== 'lite-procedural-sky') throw new Error('not a sky');
    // The profile's stated defaults, which are 3.0's, so a converted world
    // still looks like itself.
    expect(bg.sky['daySkyColor']).toBe('#08124100');
    expect(bg.sky['sunDiameter']).toBe(2);
  });
});

describe('what a sky must not cost', () => {
  it('does not warn about elements it just implemented', () => {
    // The profile makes this a MUST NOT. The core parser flags `sky:sky` and
    // every child as unknown before any profile logic runs, which is right
    // for a shell without the profile and a lie from one with it.
    const report = parse(world(FULL)).report;
    const unknown = report.warnings.filter((w) => w.name === 'veml:2:unknown-element');
    expect(unknown.map((w) => w.path)).toEqual([]);
  });

  it('still warns honestly about an element it did NOT implement', () => {
    const report = parse(world(`${FULL}<sky:weather rain="1"/>`)).report;
    const unknown = report.warnings.filter((w) => w.name === 'veml:2:unknown-element');
    expect(unknown.map((w) => w.path)).toContain('<weather>');
  });
});

describe('a world that does NOT declare the profile', () => {
  it('ignores the sky and keeps its background', () => {
    const r = parse(world(`<background color="#87ceebff"/>${FULL}`, ''));
    expect(r.document.environment.background?.kind).toBe('color');
  });

  it('still warns that it saw something it did not understand', () => {
    const r = parse(world(FULL, ''));
    const unknown = r.report.warnings.filter((w) => w.name === 'veml:2:unknown-element');
    expect(unknown.map((w) => w.path)).toContain('<sky>');
  });
});

describe('out of range clamps and warns, never refuses', () => {
  for (const [attr, value, key, clamped] of [
    ['blend', '9', 'horizonSkyBlend', 2],
    ['blend', '0', 'horizonSkyBlend', 0.1],
  ] as const) {
    it(`clamps atmosphere ${attr}="${value}"`, () => {
      const r = parse(world(`<sky:sky><sky:atmosphere ${attr}="${value}"/></sky:sky>`));
      const bg = r.document.environment.background;
      if (bg?.kind !== 'lite-procedural-sky') throw new Error('not a sky');
      expect(bg.sky[key]).toBe(clamped);
      expect(r.report.warnings.some((w) => w.name === 'veml:sky:out-of-range')).toBe(true);
    });
  }

  it('clamps the sun below the horizon rather than refusing it', () => {
    // elevation −90..90 is legal; below 0 is night and the disc hides.
    const r = parse(world('<sky:sky><sky:sun elevation="-200"/></sky:sky>'));
    const bg = r.document.environment.background;
    if (bg?.kind !== 'lite-procedural-sky') throw new Error('not a sky');
    expect(sunDirectionOf(bg.sky).y).toBeCloseTo(-1, 3);
  });

  it('ignores a value that is not a number at all, and says so', () => {
    const r = parse(world('<sky:sky><sky:sun diameter="wide"/></sky:sky>'));
    const bg = r.document.environment.background;
    if (bg?.kind !== 'lite-procedural-sky') throw new Error('not a sky');
    expect(bg.sky['sunDiameter']).toBe(2);
    expect(r.report.warnings.some((w) => w.name === 'veml:sky:out-of-range')).toBe(true);
  });
  it('declaring the profile is not reported as unimplemented — it IS implemented', () => {
    // The ingest declares <profile>sky</profile> whenever the procedural sky is
    // on, so every such Blender world used to carry a diagnostic saying the
    // profile was "not implemented — core behavior applies" while the sky
    // rendered anyway. A world author reading that would doubt a working world.
    const r = parse(world('<sky:sky/>'));
    const names = r.report.warnings.map((w) => w.name);
    expect(names).not.toContain('veml:4.0-port:profile-unsupported');
  });
});
