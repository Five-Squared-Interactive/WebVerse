// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The planet profile's frames (`specs/veml/profiles/planet.md`, The frame;
 * Terrain): geographic positions, the local frame and headings, and the 3D
 * Tiles conversion, checked against the formulas as the spec writes them.
 */
import { describe, expect, it } from 'vitest';
import { geoOf, geoPoint, headingDirection, localFrame, planetToTileset, tilesetToPlanet, type Vec3 } from '../../src/scene/planet/planetFrame';

const R = 25000;
const close = (a: Vec3, b: Vec3, tol = 1e-9) => {
  for (let i = 0; i < 3; i++) expect(Math.abs(a[i]! - b[i]!), `component ${i}`).toBeLessThan(tol);
};
const rad = (d: number) => (d * Math.PI) / 180;
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

describe('a geographic position', () => {
  it('is d × (radius + alt), d = (cos lat cos lon, sin lat, cos lat sin lon), with +y the north pole', () => {
    const [lat, lon, alt] = [12.48, -30.1, 13];
    const d: Vec3 = [Math.cos(rad(lat)) * Math.cos(rad(lon)), Math.sin(rad(lat)), Math.cos(rad(lat)) * Math.sin(rad(lon))];
    close(geoPoint(R, lat, lon, alt), [d[0] * (R + alt), d[1] * (R + alt), d[2] * (R + alt)], 1e-6);
    close(geoPoint(R, 90, 0, 0), [0, R, 0], 1e-6);
  });

  it('is read back from a point: latitude, longitude in (−180, 180], and altitude over the radius', () => {
    for (const [lat, lon, alt] of [[12.48, -30.1, 13], [-60, 179, 400], [0, 180, -20]] as const) {
      const g = geoOf(geoPoint(R, lat, lon, alt), R);
      expect(g.lat).toBeCloseTo(lat, 9);
      expect(g.lon).toBeCloseTo(lon, 9);
      expect(g.alt).toBeCloseTo(alt, 6);
    }
  });
});

describe('the local frame', () => {
  it('has up away from the centre, north where latitude grows, and east where longitude grows', () => {
    const [lat, lon] = [40, 100];
    const f = localFrame(lat, lon);
    close(f.up, geoPoint(1, lat, lon, 0));
    const step = 1e-6;
    const n = geoPoint(1, lat + step, lon, 0), e = geoPoint(1, lat, lon + step, 0), p = geoPoint(1, lat, lon, 0);
    expect(dot(f.north, [n[0] - p[0], n[1] - p[1], n[2] - p[2]])).toBeGreaterThan(0);
    expect(dot(f.east, [e[0] - p[0], e[1] - p[1], e[2] - p[2]])).toBeGreaterThan(0);
    for (const v of [f.up, f.north, f.east]) expect(Math.hypot(...v)).toBeCloseTo(1, 12);
    expect(dot(f.up, f.north)).toBeCloseTo(0, 12);
    expect(dot(f.up, f.east)).toBeCloseTo(0, 12);
  });

  it('has the sky profile’s compass: its axes are x west, y up and z south, the same handedness as the planet frame', () => {
    const f = localFrame(-20, 45);
    close(f.x, [-f.east[0], -f.east[1], -f.east[2]]);
    close(f.z, [-f.north[0], -f.north[1], -f.north[2]]);
    close(f.y, f.up);
    // The frame (x, y, z) keeps the orientation of the planet frame's own axes.
    expect(dot(cross(f.x, f.y), f.z)).toBeCloseTo(1, 12);
  });

  it('turns a heading clockwise from north, seen from above: 90 is east', () => {
    const f = localFrame(10, 10);
    close(headingDirection(10, 10, 0), f.north, 1e-12);
    close(headingDirection(10, 10, 90), f.east, 1e-12);
    close(headingDirection(10, 10, 180), [-f.north[0], -f.north[1], -f.north[2]], 1e-12);
  });
});

describe('the 3D Tiles frame', () => {
  it('turns a tileset point (x, y, z) into the planet frame’s (−x, z, −y), and back', () => {
    close(tilesetToPlanet([1, 2, 3]), [-1, 3, -2]);
    close(planetToTileset(tilesetToPlanet([4, -5, 6])), [4, -5, 6]);
    // The planet's north pole is the tileset's +z.
    close(planetToTileset([0, 1, 0]), [0, 0, 1]);
  });
});
