// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Planets in planets (`specs/veml/profiles/planet.md`, Bodies; Held by a
 * planet; Arrival): a world that includes planet worlds, a planet that
 * carries a moon. Each is drawn where the entity that includes it puts it;
 * the smallest hold sphere around the visitor holds them, and its planet's
 * motion carries them; an `on` link lands them on a planet deeper in the
 * world. The planets' own drawing is faked here: this is the system that
 * places them and passes the visitor between them.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Vector3, Matrix } from '@babylonjs/core/Maths/math.vector';
import { anchorTransform, arrivalOf, type AnchorTransform, type PlanetViewOptions } from '../../src/scene/planet/planetView';
import { brokenHolds, createPlanetSystem, DEFAULT_FLY_SCALE, flySpeedOf, heldBy, linkOf, sameDocument } from '../../src/scene/planet/planetSystem';
import { FLY_SPEED_MPS } from '../../src/controller/firstPersonController';
import type { VemlPlanet } from '../../src/veml/documentModel';
import type { Vec3 } from '../../src/scene/planet/planetFrame';

const close = (a: readonly number[], b: readonly number[], tol = 1e-3) => {
  for (let i = 0; i < 3; i++) expect(Math.abs(a[i]! - b[i]!), `component ${i} of ${JSON.stringify(a)} vs ${JSON.stringify(b)}`).toBeLessThan(tol);
};

const ROOT_URL = 'https://worlds.example/planet/world.veml';
const MOON_URL = 'https://worlds.example/moon/world.veml';
const planetOf = (radius: number, reach = radius, name = 'p'): VemlPlanet => ({
  src: { raw: `${name}.json`, resolved: `https://worlds.example/${name}.json` },
  radius,
  reach,
  spawn: [0, 0],
  entries: [],
  sites: [],
});

describe('hold spheres', () => {
  const planet = { centre: [0, 0, 0] as Vec3, radius: 25000, reach: 25000 };
  const moon = { centre: [0, 0, 80000] as Vec3, radius: 5000, reach: 5000 };

  it('holds the visitor by the smallest hold sphere around them, and by none outside them all', () => {
    const wide = { ...planet, reach: 100000 };
    expect(heldBy([wide, moon], [0, 0, 76000])).toBe(1);
    expect(heldBy([wide, moon], [0, 0, 60000])).toBe(0);
    expect(heldBy([planet, moon], [0, 0, 60000])).toBe(-1);
    expect(heldBy([planet, moon], [0, 0, 30000])).toBe(0);
    // A planet that breaks the nesting holds no one.
    expect(heldBy([planet, moon], [0, 0, 76000], new Set([1]))).toBe(-1);
  });

  it('lets hold spheres nest or stand apart, and breaks the later one that meets another, or reaches into a planet', () => {
    expect(brokenHolds([planet, moon])).toEqual(new Set());
    expect(brokenHolds([{ ...planet, reach: 100000 }, moon])).toEqual(new Set());
    // Half in the planet's hold sphere.
    expect(brokenHolds([planet, { ...moon, centre: [0, 0, 55000] }])).toEqual(new Set([1]));
    // Inside its hold sphere, but reaching into the planet itself.
    expect(brokenHolds([planet, { ...moon, centre: [0, 0, 30000] }])).toEqual(new Set([1]));
  });
});

describe('links to a planet', () => {
  it('reads `on` from a fragment, decoded, and leaves the rest for the planet', () => {
    expect(linkOf(`on=${encodeURIComponent(MOON_URL)}&at=10,20&look=90,5`)).toEqual({ on: MOON_URL, rest: 'at=10,20&look=90,5', warnings: [] });
    expect(linkOf('at=10,20')).toEqual({ rest: 'at=10,20', warnings: [] });
    expect(linkOf('harbour')).toEqual({ rest: 'harbour', warnings: [] });
    // A repeated name keeps its first value.
    expect(linkOf(`on=${encodeURIComponent(MOON_URL)}&on=x&at=1,2`).on).toBe(MOON_URL);
    // A malformed escape is an invalid `on`: warned, and the link names no planet.
    expect(linkOf('on=%E0%A4%A&at=1,2')).toEqual({ rest: 'at=1,2', warnings: ['veml:planet:unknown-fragment'] });
  });

  it('names a planet by its document’s own absolute URL, without fragments, and nothing else', () => {
    expect(sameDocument(MOON_URL, MOON_URL)).toBe(true);
    expect(sameDocument(`${MOON_URL}#at=1,2`, MOON_URL)).toBe(true);
    expect(sameDocument('https://WORLDS.example/moon/world.veml', MOON_URL)).toBe(true);
    expect(sameDocument('moon/world.veml', MOON_URL)).toBe(false);
    expect(sameDocument('ftp://worlds.example/moon/world.veml', 'ftp://worlds.example/moon/world.veml')).toBe(false);
    expect(sameDocument('https://worlds.example/moon/other.veml', MOON_URL)).toBe(false);
  });
});

describe('flying between planets', () => {
  it('flies as fast as the world asks for each metre of height, never slower than the shell’s fly speed', () => {
    expect(flySpeedOf(2, 1)).toBe(FLY_SPEED_MPS);
    expect(flySpeedOf(1000, 1)).toBe(1000);
    expect(flySpeedOf(1000, 0.5)).toBe(500);
  });
});

// ---- the system, with the planets' own drawing faked ----------------------------

interface Fake {
  opts: PlanetViewOptions;
  anchor: AnchorTransform;
  held: boolean[];
  arrived: { at: [number, number]; look: [number, number]; alt?: number }[];
  shown: boolean;
  height: number;
  backlog: number;
  /** Whether it sets the scene's sun from its own day, as last asked. */
  sunFromAfar?: boolean;
  /** The system's sky it was last given to draw by, or null for its own. */
  systemSky?: unknown;
  /** The world’s sun it was last given, in its own frame, with the turn from its frame to the world’s; null for none; absent if never told. */
  worldSun?: { sun: Vec3; toWorld: [Vec3, Vec3, Vec3] } | null;
  /** How much smaller, and about which scene point, the planet was last drawn: none at its own size. */
  near?: { scale: number; about: Vec3 };
}

const setup = async (o: { air?: string; fragment?: string; root?: boolean; rootGravity?: number; spaceGravity?: number; moonAt?: Vec3; planetReach?: number; hints?: Record<string, string>; treeDocuments?: () => number; worldSun?: () => Vec3 | null; worldClock?: () => { timeS: number; rate: number } | null } = {}) => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('c', new Vector3(0, 0, 0), scene);
  const fakes = new Map<VemlPlanet, Fake>();
  const warnings: string[] = [];
  const places: string[] = [];
  const planet = planetOf(25000, o.planetReach ?? 25000, 'planet');
  const moon = planetOf(5000, 5000, 'moon');
  const moonNode = new TransformNode('moonCarrier', scene);
  moonNode.position.set(...(o.moonAt ?? [0, 0, 80000]));
  const createView = async (opts: PlanetViewOptions) => {
    const at = opts.body ? [0, 0] : arrivalOf(opts.planet, opts.fragment).at;
    const f: Fake = { opts, anchor: anchorTransform(opts.planet.radius, at[0]!, at[1]!, 0), held: [], arrived: [], shown: true, height: 10, backlog: 0 };
    fakes.set(opts.planet, f);
    return {
      arrival: { feet: new Vector3(0, 0, 0), yaw: 0, pitch: 0 },
      attachController() {},
      walkableMeshes: () => [],
      terrainBacklogS: () => f.backlog,
      waterAt: () => null,
      tick() {},
      wheel() {},
      idle: async () => {},
      dispose() {},
      anchorNow: () => f.anchor,
      setAnchor(a: AnchorTransform, near?: { scale: number; about: Vec3 }) {
        f.anchor = a;
        if (near) f.near = near;
        else delete f.near;
      },
      setHeld(on: boolean) {
        f.held.push(on);
      },
      arriveAt(at: [number, number], look: [number, number], alt?: number) {
        f.arrived.push(alt === undefined ? { at, look } : { at, look, alt });
        f.anchor = anchorTransform(opts.planet.radius, at[0], at[1], 0);
      },
      setShown(on: boolean) {
        f.shown = on;
      },
      setSunFromAfar(on: boolean) {
        f.sunFromAfar = on;
      },
      // Its own sky: a sun and stars named for the planet, so a test can tell whose a view was given.
      skyNow: () => ({ sun: new Vector3(opts.planet.radius, 0, 0), stars: { toStars: Matrix.Identity(), timeS: 0, starDensity: 1, starSeed: opts.planet.radius } }),
      setSystemSky(sky: unknown) {
        f.systemSky = sky;
      },
      setWorldSun(sun: { sun: Vec3; toWorld: [Vec3, Vec3, Vec3] } | null) {
        f.worldSun = sun;
      },
      height: () => f.height,
    };
  };
  const system = await createPlanetSystem({
    scene,
    camera,
    fragment: o.fragment ?? '',
    ...(o.root === false ? {} : { root: { planet, url: ROOT_URL, ...(o.rootGravity !== undefined ? { gravity: o.rootGravity } : {}) } }),
    ...(o.spaceGravity !== undefined ? { spaceGravity: o.spaceGravity } : {}),
    ...(o.air !== undefined ? { atmosphere: { load: async () => ({}) as never, air: o.air } } : {}),
    worldUrl: o.root === false ? 'https://worlds.example/sol/world.veml' : ROOT_URL,
    fetchImpl: async () => new Response(null, { status: 404 }),
    loadGlb: async () => {
      throw new Error('no tiles here');
    },
    warn: (name) => warnings.push(name),
    hint: (n) => o.hints?.[n] ?? null,
    onPlace: (f) => places.push(f),
    worldNodes: () => [moonNode],
    createView: createView as never,
    fade: (go) => go(),
    ...(o.treeDocuments ? { treeDocuments: o.treeDocuments } : {}),
    ...(o.worldSun ? { worldSun: o.worldSun } : {}),
    ...(o.worldClock ? { worldClock: o.worldClock } : {}),
  });
  const c = {
    feet: new Vector3(0, 0, 0),
    yaw: 0,
    pitch: 0,
    fly: false,
    teleports: 0,
    feetPosition: () => c.feet.clone(),
    teleportFeet(p: Vector3) {
      c.feet = p.clone();
      c.teleports++;
    },
    setOrientation(y: number, p: number) {
      c.yaw = y;
      c.pitch = p;
    },
    setFlyMode(on: boolean) {
      c.fly = on;
    },
    isFlyMode: () => c.fly,
    setExternalPositionControl() {},
    applyExternalCamera() {},
  };
  system.attachController(c);
  /** The visitor's feet (and eyes) at a scene point. */
  const putAt = (p: Vec3) => {
    c.feet = new Vector3(...p);
    camera.position.set(...p);
    camera.computeWorldMatrix();
  };
  return { engine, scene, camera, system, fakes, planet, moon, moonNode, c, putAt, warnings, places };
};

/** A scene direction a controller faces at yaw and pitch (positive pitch looks down). */
const facing = (yaw: number, pitch: number): Vec3 => [Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
/** A scene direction in a planet's frame through an anchor. */
const dirOf = (a: AnchorTransform, d: Vec3): Vec3 => {
  const o = a.unapply([0, 0, 0]);
  const p = a.unapply(d);
  return [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
};

describe('a planet carrying a moon', () => {
  it('draws the moon where the entity that includes it puts it, about the floating origin, and carries the planet world’s entities with it', async () => {
    const s = await setup();
    await s.system.addPlanet(s.moon, MOON_URL, s.moonNode);
    s.system.tick(16);
    const root = s.fakes.get(s.planet)!;
    const moon = s.fakes.get(s.moon)!;
    expect(moon.opts.body).toBe(true);
    close(moon.anchor.apply([0, 0, 0]), root.anchor.apply([0, 0, 80000]));
    close(moon.anchor.apply([0, 5000, 0]), root.anchor.apply([0, 5000, 80000]));
    // The carrying entity is the planet world's: it stands in the planet's frame, through the floating origin.
    expect(s.moonNode.parent).not.toBeNull();
    s.moonNode.computeWorldMatrix(true);
    close(s.moonNode.getAbsolutePosition().asArray(), root.anchor.apply([0, 0, 80000]));
    // That node's own axes are the world's: it is what a script's places are told through, and the entity's own
    // position under it is still where the world put it.
    expect(s.system.worldFrame()).toBe(s.moonNode.parent);
    expect(s.system.worldFrame().name).toBe('planet-world');
    close(s.moonNode.position.asArray(), [0, 0, 80000]);
    s.engine.dispose();
  });

  it('turns the moon with its entity, and draws it at its own size whatever the entity’s scale, with a warning', async () => {
    const s = await setup();
    s.moonNode.rotation.y = Math.PI / 2;
    s.moonNode.scaling.setAll(2);
    await s.system.addPlanet(s.moon, MOON_URL, s.moonNode);
    s.system.tick(16);
    const root = s.fakes.get(s.planet)!;
    const moon = s.fakes.get(s.moon)!;
    // A quarter turn about +y takes the moon's +x to the planet's −z.
    close(moon.anchor.apply([5000, 0, 0]), root.anchor.apply([0, 0, 75000]));
    expect(s.warnings).toContain('veml:planet:scaled');
    s.engine.dispose();
  });

  it('draws a moon beyond the camera’s reach smaller and nearer, about the eye, so it looks the same and lies inside the far plane', async () => {
    const s = await setup();
    await s.system.addPlanet(s.moon, MOON_URL, s.moonNode);
    s.putAt([0, 2, 0]);
    s.camera.maxZ = 30000;
    s.system.tick(16);
    const moon = s.fakes.get(s.moon)!;
    expect(moon.near).toBeDefined();
    const { scale, about } = moon.near!;
    close(about, [0, 2, 0]);
    // Its far side, drawn, lies inside the far plane, which nothing stretched.
    const c = moon.anchor.apply([0, 0, 0]);
    const far = Math.hypot(c[0] - about[0], c[1] - about[1], c[2] - about[2]) + 5000;
    expect(scale).toBeGreaterThan(0);
    expect(scale * far).toBeLessThanOrEqual(30000);
    expect(s.camera.maxZ).toBe(30000);
    // Near enough for the far plane, at its own size.
    s.camera.maxZ = 1e6;
    s.system.tick(16);
    expect(moon.near).toBeUndefined();
    s.engine.dispose();
  });

  it('passes a visitor who flies into the moon’s hold sphere to the moon, where they are, facing the same way', async () => {
    const s = await setup();
    await s.system.addPlanet(s.moon, MOON_URL, s.moonNode);
    s.system.tick(16);
    const root = s.fakes.get(s.planet)!;
    const moon = s.fakes.get(s.moon)!;
    // A kilometre over the moon's near side.
    s.putAt(root.anchor.apply([0, 0, 74000]));
    s.c.yaw = 0.3;
    s.c.pitch = 0.2;
    const lookingAt = dirOf(root.anchor, facing(0.3, 0.2));
    s.system.tick(16);
    expect(moon.held.at(-1)).toBe(true);
    expect(root.held.at(-1)).toBe(false);
    // On the moon's up, over its centre: a kilometre up the scene's +y.
    close(moon.anchor.unapply(s.c.feet.asArray() as Vec3), [0, 0, -6000]);
    close(s.c.feet.asArray(), [0, 1000, 0]);
    const now = dirOf(moon.anchor, facing(s.c.yaw, s.c.pitch));
    close(now, lookingAt, 1e-6);
    s.engine.dispose();
  });

  it('carries a visitor the moon holds as the moon moves, and moves the rest of the world about them', async () => {
    const s = await setup();
    await s.system.addPlanet(s.moon, MOON_URL, s.moonNode);
    s.system.tick(16);
    const root = s.fakes.get(s.planet)!;
    const moon = s.fakes.get(s.moon)!;
    s.putAt(root.anchor.apply([0, 0, 74000]));
    s.system.tick(16);
    const feet = s.c.feet.asArray() as Vec3;
    const before = moon.anchor.apply([0, 0, 0]);
    s.moonNode.position.x += 1000;
    s.system.tick(16);
    // The moon stays put about the visitor, who stays on it.
    close(moon.anchor.apply([0, 0, 0]), before);
    close(moon.anchor.unapply(feet), [0, 0, -6000]);
    // The planet, which did not move, is drawn a kilometre the other way.
    close(root.anchor.apply([1000, 0, 80000]), moon.anchor.apply([0, 0, 0]));
    s.engine.dispose();
  });

  it('pulls the visitor at the gravity of the planet that holds them, the shell’s own where it gives none, and not at all between them', async () => {
    const s = await setup({ rootGravity: 9.81 });
    await s.system.addPlanet(s.moon, MOON_URL, s.moonNode, 1.62);
    s.system.tick(16);
    const root = s.fakes.get(s.planet)!;
    expect(s.system.gravity()).toBe(9.81);
    // On the moon.
    s.putAt(root.anchor.apply([0, 0, 74000]));
    s.system.tick(16);
    expect(s.system.gravity()).toBe(1.62);
    // Out between them: no planet holds the visitor, and the root world is a planet world.
    const moon = s.fakes.get(s.moon)!;
    s.putAt(moon.anchor.apply([0, 0, -20000]));
    s.system.tick(16);
    expect(s.system.gravity()).toBe(0);
    s.engine.dispose();

    // A moon that gives no gravity of its own pulls at the shell's, never the root world's.
    const t = await setup({ rootGravity: 3 });
    await t.system.addPlanet(t.moon, MOON_URL, t.moonNode);
    t.system.tick(16);
    t.putAt(t.fakes.get(t.planet)!.anchor.apply([0, 0, 74000]));
    t.system.tick(16);
    expect(t.system.gravity()).toBe(9.81);
    t.engine.dispose();
  });

  it('pulls a visitor in the space of a world that is not a planet at that world’s own gravity, if it gives one', async () => {
    const s = await setup({ root: false, spaceGravity: 4 });
    s.system.tick(16);
    expect(s.system.gravity()).toBe(4);
    const t = await setup({ root: false });
    t.system.tick(16);
    expect(t.system.gravity()).toBe(0);
    s.engine.dispose();
    t.engine.dispose();
  });

  it('gives the whole system one sky, its largest planet\u2019s: its sun and stars to every other planet, held or not, and its sun in space', async () => {
    const s = await setup();
    await s.system.addPlanet(s.moon, MOON_URL, s.moonNode);
    s.system.tick(16);
    const root = s.fakes.get(s.planet)!;
    const moon = s.fakes.get(s.moon)!;
    const theirs = (f: Fake) => (f.systemSky as { stars: { starSeed: number } } | null | undefined)?.stars.starSeed;
    // On the planet: it holds the visitor and draws its own sky; the moon is given the planet's.
    expect(root.systemSky ?? null).toBeNull();
    expect(theirs(moon)).toBe(25000);
    expect(root.sunFromAfar).toBe(false);
    expect(moon.sunFromAfar).toBe(false);
    // Out between them, nearer the moon: still the planet's sky, and the planet sets the sun in space.
    s.putAt(root.anchor.apply([0, 0, 68000]));
    s.system.tick(16);
    expect(root.held.at(-1)).toBe(false);
    expect(root.sunFromAfar).toBe(true);
    expect(moon.sunFromAfar).toBe(false);
    expect(theirs(moon)).toBe(25000);
    // On the moon: it holds the visitor and is still given the planet's sky, the one sun of the system (which it draws
    // by unless it declares its own day: planetViewNesting.test.ts); the planet draws its own, and nobody sets the sun
    // from afar.
    s.putAt(root.anchor.apply([0, 0, 74000]));
    s.system.tick(16);
    expect(moon.held.at(-1)).toBe(true);
    // A tick more, so the sky is handed out while the moon holds.
    s.system.tick(16);
    expect(theirs(moon)).toBe(25000);
    expect(root.systemSky ?? null).toBeNull();
    expect(root.sunFromAfar).toBe(false);
    expect(moon.sunFromAfar).toBe(false);
    s.engine.dispose();
  });

  it('holds a visitor outside every hold sphere by none: they fly, and nothing jumps', async () => {
    const s = await setup();
    await s.system.addPlanet(s.moon, MOON_URL, s.moonNode);
    s.system.tick(16);
    const root = s.fakes.get(s.planet)!;
    s.putAt(root.anchor.apply([0, 0, 60000]));
    const teleports = s.c.teleports;
    s.system.tick(16);
    expect(root.held.at(-1)).toBe(false);
    expect(s.c.fly).toBe(true);
    expect(s.c.teleports).toBe(teleports);
    s.engine.dispose();
  });

  it('neither draws nor holds anyone on a moon whose hold sphere meets the planet’s, with a warning', async () => {
    const s = await setup({ moonAt: [0, 0, 55000] });
    await s.system.addPlanet(s.moon, MOON_URL, s.moonNode);
    s.system.tick(16);
    const root = s.fakes.get(s.planet)!;
    const moon = s.fakes.get(s.moon)!;
    expect(moon.shown).toBe(false);
    expect(s.warnings).toContain('veml:planet:body-overlaps');
    s.putAt(root.anchor.apply([0, 0, 59500]));
    s.system.tick(16);
    expect(moon.held).not.toContain(true);
    s.engine.dispose();
  });

  it('says where the visitor is with `on` while a planet other than the root world holds them', async () => {
    const s = await setup();
    await s.system.addPlanet(s.moon, MOON_URL, s.moonNode);
    s.system.tick(16);
    const root = s.fakes.get(s.planet)!;
    const moon = s.fakes.get(s.moon)!;
    root.opts.onPlace?.('at=1,2&look=3,4');
    s.putAt(root.anchor.apply([0, 0, 74000]));
    s.system.tick(16);
    moon.opts.onPlace?.('at=5,6&look=7,8');
    expect(s.places).toEqual(['at=1,2&look=3,4', `on=${encodeURIComponent(MOON_URL)}&at=5,6&look=7,8`]);
    s.engine.dispose();
  });

  it('paces a dive so each halving of the height takes a second and a half unless the world asks otherwise: orbit to treetop in about 15 s', async () => {
    // At one height a second, a dive halved its height every 0.7 s, faster than the terrain under it could come.
    expect(Math.LN2 / DEFAULT_FLY_SCALE).toBeCloseTo(1.5, 6);
    const s = await setup();
    const root = s.fakes.get(s.planet)!;
    root.height = 1000;
    s.system.tick(16);
    expect(s.system.flySpeed()).toBeCloseTo(1000 * DEFAULT_FLY_SCALE, 6);
    s.engine.dispose();
  });

  it('eases off while more than a second of the terrain in view is still to come, and lets go once it is not, never below the shell’s own speed', async () => {
    const s = await setup();
    const root = s.fakes.get(s.planet)!;
    root.height = 10000;
    const full = 10000 * DEFAULT_FLY_SCALE;
    s.system.tick(16);
    expect(s.system.flySpeed()).toBeCloseTo(full, 3);
    // A second of terrain still to come is taken in its stride: braking on how many tiles were wanted held a dive at
    // half its pace however fast they came.
    root.backlog = 1;
    for (let i = 0; i < 60; i++) s.system.tick(16);
    expect(s.system.flySpeed()).toBeCloseTo(full, 3);
    // Far more: slower, not at once but over a moment.
    root.backlog = 5;
    s.system.tick(16);
    const first = s.system.flySpeed();
    expect(first).toBeLessThan(full);
    expect(first).toBeGreaterThan(full * 0.8);
    for (let i = 0; i < 120; i++) s.system.tick(16);
    expect(s.system.flySpeed()).toBeLessThan(full * 0.4);
    expect(s.system.flySpeed()).toBeGreaterThanOrEqual(FLY_SPEED_MPS);
    // All in: back to the full pace.
    root.backlog = 0;
    for (let i = 0; i < 240; i++) s.system.tick(16);
    expect(s.system.flySpeed()).toBeCloseTo(full, 0);
    // Low down, never under the shell's own speed whatever is wanted.
    root.height = 2;
    root.backlog = 50;
    for (let i = 0; i < 120; i++) s.system.tick(16);
    expect(s.system.flySpeed()).toBe(FLY_SPEED_MPS);
    s.engine.dispose();
  });

  it('flies faster the higher the visitor is over the ground, as the world asks', async () => {
    const s = await setup({ hints: { 'planet.fly-speed': '0.5' } });
    const root = s.fakes.get(s.planet)!;
    root.height = 1000;
    s.system.tick(16);
    expect(s.system.flySpeed()).toBe(500);
    root.height = 2;
    expect(s.system.flySpeed()).toBe(FLY_SPEED_MPS);
    s.engine.dispose();
  });
});

describe('a planet’s own hints', () => {
  it('draw that planet: what it declares of `hints:planet`, and the root world’s for the rest and for every other hint', async () => {
    const s = await setup({ hints: { 'planet.air': '9000', 'planet.clouds': '0.4', 'chat.enabled': 'true' } });
    await s.system.addPlanet(s.moon, MOON_URL, s.moonNode, undefined, undefined, { 'planet.air': 'none', 'chat.enabled': 'false' });
    const moon = s.fakes.get(s.moon)!.opts.hint!;
    const root = s.fakes.get(s.planet)!.opts.hint!;
    expect(moon('planet.air')).toBe('none');
    expect(root('planet.air')).toBe('9000');
    // What it leaves out is the root world's.
    expect(moon('planet.clouds')).toBe('0.4');
    // Hints that are not about the planet are not its to set.
    expect(moon('chat.enabled')).toBe('true');
    s.engine.dispose();
  });

  it('give it its own air: a moon that declares none is airless in a system whose planet has air', async () => {
    const s = await setup({ air: '9000' });
    await s.system.addPlanet(s.moon, MOON_URL, s.moonNode, undefined, undefined, { 'planet.air': 'none' });
    expect(s.fakes.get(s.moon)!.opts.atmosphere?.air).toBe('none');
    expect(s.fakes.get(s.planet)!.opts.atmosphere?.air).toBe('9000');
    s.engine.dispose();
  });

  it('are the root world’s throughout for a planet that declares none', async () => {
    const s = await setup({ hints: { 'planet.air': '9000' } });
    await s.system.addPlanet(s.moon, MOON_URL, s.moonNode);
    expect(s.fakes.get(s.moon)!.opts.hint!('planet.air')).toBe('9000');
    s.engine.dispose();
  });
});

describe('the sites of a world’s planets', () => {
  it('share one budget of 64 across every planet, less the documents the world’s includes already hold', async () => {
    const s = await setup({ treeDocuments: () => 60 });
    await s.system.addPlanet(s.moon, MOON_URL, s.moonNode);
    const budget = s.fakes.get(s.planet)!.opts.siteBudget;
    expect(budget).toBeDefined();
    expect(s.fakes.get(s.moon)!.opts.siteBudget).toBe(budget);
    expect(budget!.allowance({}, [1, 2, 3, 4, 5, 6], 64)).toBe(4);
    s.engine.dispose();
  });
});

describe('an `on` link', () => {
  it('lands the visitor at the altitude the link gives, on the planet it names', async () => {
    const s = await setup({ fragment: `on=${encodeURIComponent(MOON_URL)}&at=10,20,3000` });
    await s.system.addPlanet(s.moon, MOON_URL, s.moonNode, undefined, [0]);
    s.system.settled();
    s.system.tick(16);
    expect(s.fakes.get(s.moon)!.arrived).toEqual([{ at: [10, 20], look: [0, 0], alt: 3000 }]);
    s.engine.dispose();
  });

  it('lands the visitor on the moon it names once the moon arrives, where the link says', async () => {
    const s = await setup({ fragment: `on=${encodeURIComponent(MOON_URL)}&at=10,20&look=90,5` });
    const root = s.fakes.get(s.planet)!;
    // The planet the world opens on arrives as it would without the link.
    expect(root.opts.fragment).toBe('');
    // Looking for the moon, which the world's deferred includes may hold.
    expect(s.system.seeking()).toBe(true);
    await s.system.addPlanet(s.moon, MOON_URL, s.moonNode, undefined, [0]);
    s.system.tick(16);
    const moon = s.fakes.get(s.moon)!;
    // Found, but an include earlier in the document may yet bring the same moon: still looking until the world settles.
    expect(moon.arrived).toEqual([]);
    expect(s.system.seeking()).toBe(true);
    s.system.settled();
    expect(s.system.seeking()).toBe(false);
    s.system.tick(16);
    expect(moon.arrived).toEqual([{ at: [10, 20], look: [90, 5] }]);
    expect(moon.held.at(-1)).toBe(true);
    expect(root.held.at(-1)).toBe(false);
    expect(s.warnings).not.toContain('veml:planet:unknown-fragment');
    s.engine.dispose();
  });

  it('lands on the copy of the planet that comes first in the document, whichever arrives first', async () => {
    const s = await setup({ fragment: `on=${encodeURIComponent(MOON_URL)}&at=10,20` });
    // The same moon's document, included twice: by a carrier later in the document, which arrives first,
    // and by one inside the first include, which arrives later.
    const later = planetOf(5000, 5000, 'moon-later');
    const laterNode = new TransformNode('laterCarrier', s.scene);
    laterNode.position.set(0, 0, -80000);
    await s.system.addPlanet(later, MOON_URL, laterNode, undefined, [1]);
    await s.system.addPlanet(s.moon, MOON_URL, s.moonNode, undefined, [0, 2]);
    s.system.settled();
    s.system.tick(16);
    expect(s.fakes.get(s.moon)!.arrived).toEqual([{ at: [10, 20], look: [0, 0] }]);
    expect(s.fakes.get(later)!.arrived).toEqual([]);
    expect(s.fakes.get(s.moon)!.held.at(-1)).toBe(true);
    s.engine.dispose();
  });

  it('lands on the root planet itself when it names the root world', async () => {
    const s = await setup({ fragment: `on=${encodeURIComponent(ROOT_URL)}&at=10,20` });
    expect(s.fakes.get(s.planet)!.opts.fragment).toBe('at=10,20');
    // Found at once: nothing deferred needs to load for it.
    expect(s.system.seeking()).toBe(false);
    s.engine.dispose();
  });

  it('warns, and leaves the visitor where they are, when no planet in the world is the one it names', async () => {
    const s = await setup({ fragment: `on=${encodeURIComponent('https://elsewhere.example/w.veml')}&at=10,20` });
    await s.system.addPlanet(s.moon, MOON_URL, s.moonNode);
    s.system.tick(16);
    expect(s.warnings).not.toContain('veml:planet:unknown-fragment');
    s.system.settled();
    expect(s.warnings).toContain('veml:planet:unknown-fragment');
    expect(s.fakes.get(s.moon)!.arrived).toEqual([]);
    s.engine.dispose();
  });

  it('warns at once about an `on` that is not an absolute URL, and the visitor arrives as the planet says', async () => {
    const s = await setup({ fragment: 'on=moon%2Fworld.veml&at=10,20' });
    expect(s.warnings).toContain('veml:planet:unknown-fragment');
    expect(s.fakes.get(s.planet)!.opts.fragment).toBe('');
    s.engine.dispose();
  });
});

describe('a world that includes planets', () => {
  it('holds the visitor by none in its space, and by a planet once they come near it', async () => {
    const s = await setup({ root: false });
    // Here the carrier holds the planet a hundred kilometres off along +z.
    s.moonNode.position.set(0, 0, 100000);
    const planet = planetOf(25000, 25000, 'solo');
    await s.system.addPlanet(planet, 'https://worlds.example/solo/world.veml', s.moonNode);
    s.putAt([0, 0, 0]);
    s.system.tick(16);
    const p = s.fakes.get(planet)!;
    expect(p.opts.body).toBe(true);
    expect(p.held).not.toContain(true);
    close(p.anchor.apply([0, 0, 0]), [0, 0, 100000]);
    // A kilometre over its near side.
    s.putAt([0, 0, 74000]);
    s.system.tick(16);
    expect(p.held.at(-1)).toBe(true);
    close(s.c.feet.asArray(), [0, 1000, 0]);
    close(p.anchor.unapply(s.c.feet.asArray() as Vec3), [0, 0, -26000]);
    s.engine.dispose();
  });
});

describe('a world’s sun and clock, across its planets', () => {
  it('tells every planet the world’s sun in that planet’s own frame, however the world has turned what includes it', async () => {
    let sun: Vec3 | null = [0, 0, 1];
    const s = await setup({ worldSun: () => sun });
    // The moon's carrier is turned a quarter about +y: the moon's +x points along the world's −z.
    s.moonNode.rotation.y = Math.PI / 2;
    await s.system.addPlanet(s.moon, MOON_URL, s.moonNode);
    s.system.tick(16);
    const root = s.fakes.get(s.planet)!;
    const moon = s.fakes.get(s.moon)!;
    // The root planet's frame is the world's.
    close(root.worldSun!.sun, [0, 0, 1], 1e-9);
    close(root.worldSun!.toWorld[0], [1, 0, 0], 1e-9);
    // In the moon's frame the world's +z is its −x; and its frame goes back to the world's by the same turn.
    close(moon.worldSun!.sun, [-1, 0, 0], 1e-9);
    const back = moon.worldSun!.toWorld.map((row) => row[0] * moon.worldSun!.sun[0] + row[1] * moon.worldSun!.sun[1] + row[2] * moon.worldSun!.sun[2]);
    close(back, [0, 0, 1], 1e-9);
    // The world turns the moon on: the sun in the moon's frame follows in the same frame.
    s.moonNode.rotation.y = Math.PI;
    s.system.tick(16);
    close(moon.worldSun!.sun, [0, 0, -1], 1e-9);
    // A sun set anew is told anew.
    sun = [0, 1, 0];
    s.system.tick(16);
    close(root.worldSun!.sun, [0, 1, 0], 1e-9);
    close(moon.worldSun!.sun, [0, 1, 0], 1e-9);
    // And the world with no sun of its own again says so to each.
    sun = null;
    s.system.tick(16);
    expect(root.worldSun).toBeNull();
    expect(moon.worldSun).toBeNull();
    s.engine.dispose();
  });

  it('tells the held planet the world’s sun in its own frame wherever the visitor has walked on it', async () => {
    const s = await setup({ worldSun: () => [1, 0, 0] });
    s.system.tick(16);
    const root = s.fakes.get(s.planet)!;
    close(root.worldSun!.sun, [1, 0, 0], 1e-9);
    // The planet's view moves its anchor as the visitor goes: the world's sun in the planet's frame does not change.
    root.anchor = anchorTransform(25000, 40, -70, 0);
    s.system.tick(16);
    close(root.worldSun!.sun, [1, 0, 0], 1e-9);
    s.engine.dispose();
  });

  it('gives no planet a world sun in a world that sets none, and leaves the system’s sky as it was', async () => {
    const s = await setup();
    await s.system.addPlanet(s.moon, MOON_URL, s.moonNode);
    s.system.tick(16);
    const root = s.fakes.get(s.planet)!;
    const moon = s.fakes.get(s.moon)!;
    expect(root.worldSun ?? null).toBeNull();
    expect(moon.worldSun ?? null).toBeNull();
    expect((moon.systemSky as { stars: { starSeed: number } }).stars.starSeed).toBe(25000);
    expect(root.systemSky ?? null).toBeNull();
    s.engine.dispose();
  });

  it('hands each planet’s view the world’s clock to read', async () => {
    const clock = { timeS: 86_400, rate: 1000 };
    const s = await setup({ worldClock: () => clock });
    await s.system.addPlanet(s.moon, MOON_URL, s.moonNode);
    for (const p of [s.planet, s.moon]) expect(s.fakes.get(p)!.opts.worldClock?.()).toBe(clock);
    s.engine.dispose();
  });
});
