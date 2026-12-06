// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Sites: worlds on a planet's surface (`specs/veml/profiles/planet.md`,
 * Sites). A site stands upright at its latitude, longitude and altitude,
 * turned by its heading; a shell loads those whose bounds reach within its
 * load distance, holds no more than a bound at once (at least 16), and lets
 * the farthest go first.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { createSiteBudget, createSites, siteAskOf, sitePlacement, sitesToHold, SITE_DEFAULTS } from '../../src/scene/planet/planetSites';
import { geoPoint, headingDirection, localFrame, type Vec3 } from '../../src/scene/planet/planetFrame';
import type { VemlPlanetSite } from '../../src/veml/documentModel';

const R = 25000;
const close = (a: readonly number[], b: readonly number[], tol = 1e-6) => {
  for (let i = 0; i < 3; i++) expect(Math.abs(a[i]! - b[i]!), `component ${i}`).toBeLessThan(tol);
};
const neg = (v: Vec3): Vec3 => [-v[0], -v[1], -v[2]];

const site = (lat: number, lon: number, alt = 0, heading = 0, radius = 100, name = 'a'): VemlPlanetSite => ({
  href: { raw: `${name}.veml`, resolved: `https://sites.example/${name}.veml` },
  at: [lat, lon, alt],
  heading,
  radius,
});

describe('where a site stands', () => {
  it('puts its origin at its position, its +y up and its −z north at heading 0: the local frame', () => {
    const p = sitePlacement(R, site(12.5, -30, 12));
    close(p.position, geoPoint(R, 12.5, -30, 12));
    const f = localFrame(12.5, -30);
    close(p.axes[1], f.up);
    close(neg(p.axes[2]), f.north);
    close(neg(p.axes[0]), f.east);
  });

  it('turns it clockwise by its heading, seen from above: its −z faces the heading', () => {
    const p = sitePlacement(R, site(40, 100, 0, 90));
    close(neg(p.axes[2]), headingDirection(40, 100, 90));
    close(p.axes[1], localFrame(40, 100).up);
    // Its −x faces a quarter turn further round, so the frame stays the planet's handedness.
    close(neg(p.axes[0]), headingDirection(40, 100, 180));
  });
});

describe('which sites are held', () => {
  const centres = [0, 500, 1500, 3000].map((d) => ({ centre: [d, 0, 0] as Vec3, radius: 100 }));
  const ask = { distance: 1000, limit: 16 };

  it('loads only the sites whose bounds reach within the load distance, nearest first', () => {
    expect(sitesToHold(centres, [0, 0, 0], new Set(), ask)).toEqual({ load: [0, 1], unload: [] });
    // Bounds count: a site 1050 m off with 100 m of bounds reaches within 1000 m.
    expect(sitesToHold([{ centre: [1050, 0, 0], radius: 100 }], [0, 0, 0], new Set(), ask).load).toEqual([0]);
  });

  it('lets a site go once it is well past the load distance, not as soon as it crosses it', () => {
    // At 1150 m (1050 m to its bounds), a loaded site stays; at 1500 m it goes.
    expect(sitesToHold([{ centre: [1150, 0, 0], radius: 100 }], [0, 0, 0], new Set([0]), ask)).toEqual({ load: [], unload: [] });
    expect(sitesToHold([{ centre: [1500, 0, 0], radius: 100 }], [0, 0, 0], new Set([0]), ask)).toEqual({ load: [], unload: [0] });
  });

  it('holds no more than the bound, letting the farthest go first', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ centre: [i * 10, 0, 0] as Vec3, radius: 1 }));
    const loaded = new Set(Array.from({ length: 20 }, (_, i) => i));
    const out = sitesToHold(many, [0, 0, 0], loaded, ask);
    expect(out.load).toEqual([]);
    expect(out.unload).toEqual([19, 18, 17, 16]);
  });

  it('takes the world’s load distance and bound, never holding fewer than 16 or more than 64', () => {
    const hints = (h: Record<string, string>) => (n: string) => h[n] ?? null;
    expect(siteAskOf(hints({}))).toEqual(SITE_DEFAULTS);
    expect(siteAskOf(hints({ 'planet.site-distance': '5000', 'planet.site-limit': '40' }))).toEqual({ distance: 5000, limit: 40 });
    expect(siteAskOf(hints({ 'planet.site-distance': 'auto', 'planet.site-limit': '3' }))).toEqual({ distance: SITE_DEFAULTS.distance, limit: 16 });
    expect(siteAskOf(hints({ 'planet.site-distance': '-1', 'planet.site-limit': 'x' }))).toEqual(SITE_DEFAULTS);
    // Past the tree-wide cap of 64 loaded sites, whatever reaches the loader.
    expect(siteAskOf(hints({ 'planet.site-limit': '1000' })).limit).toBe(64);
    const many = Array.from({ length: 100 }, (_, i) => ({ centre: [i, 0, 0] as Vec3, radius: 1 }));
    expect(sitesToHold(many, [0, 0, 0], new Set(), { distance: 1000, limit: 1000 }).load).toHaveLength(64);
  });
});

describe('sites in a scene', () => {
  const setup = () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const root = new TransformNode('planet', scene);
    const loads: { site: VemlPlanetSite; parent: TransformNode; gone: boolean }[] = [];
    const sites = createSites({
      scene,
      root,
      radius: R,
      sites: [site(10, 20, 0, 45, 100, 'near'), site(-40, 120, 0, 0, 100, 'far')],
      load: async (s, parent) => {
        const rec = { site: s, parent, gone: false };
        loads.push(rec);
        return { dispose: () => void (rec.gone = true) };
      },
      ask: () => SITE_DEFAULTS,
      warn: () => {},
    });
    return { engine, scene, root, loads, sites };
  };

  it('loads the near site under a node of the planet’s, standing upright where it says', async () => {
    const { engine, root, loads, sites } = setup();
    sites.tick(geoPoint(R, 10, 20, 50));
    await sites.idle();
    expect(loads.map((l) => l.site.href.raw)).toEqual(['near.veml']);
    const parent = loads[0]!.parent;
    expect(parent.parent).toBe(root);
    parent.computeWorldMatrix(true);
    const place = sitePlacement(R, loads[0]!.site);
    close(parent.getAbsolutePosition().asArray(), place.position, 1e-3);
    // The site's own +y and −z, in the planet's frame (the root here sits at the planet's centre, unturned).
    const up = Vector3.TransformNormal(new Vector3(0, 1, 0), parent.getWorldMatrix()).asArray();
    const ahead = Vector3.TransformNormal(new Vector3(0, 0, -1), parent.getWorldMatrix()).asArray();
    close(up, place.axes[1], 1e-6);
    close(ahead, neg(place.axes[2]), 1e-6);
    sites.dispose();
    engine.dispose();
  });

  it('lets the site go when the viewer is far, and its node with it', async () => {
    const { engine, loads, sites } = setup();
    sites.tick(geoPoint(R, 10, 20, 50));
    await sites.idle();
    const parent = loads[0]!.parent;
    sites.tick(geoPoint(R, -40, 120, 50));
    await sites.idle();
    expect(loads[0]!.gone).toBe(true);
    expect(parent.isDisposed()).toBe(true);
    expect(loads.map((l) => l.site.href.raw)).toEqual(['near.veml', 'far.veml']);
    expect(sites.loaded()).toEqual([1]);
    sites.dispose();
    expect(loads[1]!.gone).toBe(true);
    engine.dispose();
  });

  it('lets go of a site that arrives after the viewer has left it', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const root = new TransformNode('planet', scene);
    let release!: () => void;
    let gone = false;
    const sites = createSites({
      scene,
      root,
      radius: R,
      sites: [site(10, 20)],
      load: async () => {
        await new Promise<void>((r) => (release = r));
        return { dispose: () => void (gone = true) };
      },
      ask: () => SITE_DEFAULTS,
      warn: () => {},
    });
    sites.tick(geoPoint(R, 10, 20, 50));
    sites.tick(geoPoint(R, -40, 120, 50));
    release();
    await sites.idle();
    expect(gone).toBe(true);
    expect(sites.loaded()).toEqual([]);
    engine.dispose();
  });
});

describe('the world’s budget of loaded sites', () => {
  it('gives each planet its share of the 64, the nearest sites across every planet first, less what the world’s includes already hold', () => {
    const budget = createSiteBudget(() => 0);
    const a = {}, b = {};
    const near = Array.from({ length: 50 }, (_, i) => i * 10);
    const far = Array.from({ length: 50 }, (_, i) => 5 + i * 20);
    const fromA = budget.allowance(a, near, 64);
    const fromB = budget.allowance(b, far, 64);
    // Both have asked once: the first ask saw only its own wants.
    const nowA = budget.allowance(a, near, 64);
    expect(nowA + fromB).toBeLessThanOrEqual(64);
    // The 64 nearest of the hundred: A's 0..490 step 10 against B's 5..985 step 20.
    const all = [...near, ...far].sort((x, y) => x - y).slice(0, 64);
    expect(nowA).toBe(all.filter((d) => d % 10 === 0).length);
    expect(budget.allowance(b, far, 64)).toBe(all.filter((d) => d % 10 === 5).length);
    expect(fromA).toBe(50);
    // The world asks for fewer, or its includes already hold some of the 64.
    expect(budget.allowance(a, near, 20) + budget.allowance(b, far, 20)).toBeLessThanOrEqual(20);
    const busy = createSiteBudget(() => 60);
    expect(busy.allowance(a, near, 64)).toBe(4);
    // A planet that lets its sites go gives its share back.
    budget.release(a);
    expect(budget.allowance(b, far, 64)).toBe(50);
  });

  it('never holds more than 64 sites across two planets, and the nearer ones win', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const budget = createSiteBudget(() => 0);
    // Fifty sites on each planet, all within reach, a step of 0.0002° apart: the first planet's from 0.0001° off the eye, the
    // second's from 0.0006°, so the second's i-th lies between the first's (i+2)-th and (i+3)-th.
    const make = (from: number, name: string) =>
      Array.from({ length: 50 }, (_, i) => site(from + i * 0.0002, 20, 0, 0, 1, `${name}${i}`));
    const planets = ['a', 'b'].map((name, k) => {
      const loaded = new Set<string>();
      const sites = createSites({
        scene,
        root: new TransformNode(name, scene),
        radius: R,
        sites: make(k === 0 ? 0.0001 : 0.0006, name),
        load: async (s) => {
          loaded.add(s.href.raw);
          return { dispose: () => void loaded.delete(s.href.raw) };
        },
        // The world asks for as many as it may hold.
        ask: () => ({ ...SITE_DEFAULTS, limit: 64 }),
        budget,
        warn: () => {},
      });
      return { sites, loaded };
    });
    // Both planets stand at the same place here, so a site's distance from the eye is its offset.
    const eye = geoPoint(R, 0, 20, 0);
    for (let round = 0; round < 3; round++) for (const p of planets) {
      p.sites.tick(eye);
      await p.sites.idle();
    }
    const total = planets[0]!.loaded.size + planets[1]!.loaded.size;
    expect(total).toBe(64);
    // The 64 nearest of the hundred: the first planet's 0..32 and the second's 0..30.
    const indices = (p: { loaded: Set<string> }) => [...p.loaded].map((h) => Number(h.slice(1, -5))).sort((x, y) => x - y);
    expect(indices(planets[0]!)).toEqual(Array.from({ length: 33 }, (_, i) => i));
    expect(indices(planets[1]!)).toEqual(Array.from({ length: 31 }, (_, i) => i));
    for (const p of planets) p.sites.dispose();
    engine.dispose();
  });
});
