// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Planet worlds through the session (`specs/veml/profiles/planet.md`,
 * Bodies; Sites), with the code-split planet system faked: an included
 * planet world reaches it with its document's URL and the entity that
 * carries it, whether or not the world around it is a planet; and a site's
 * document is built as an include, under the node the planet gives it,
 * and taken away again.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView, type WorldSession } from '../../src/scene/worldSession';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import { log } from '../../src/logging/runtimeLog';
import type { VemlPlanet } from '../../src/veml/documentModel';

const SOL_URL = 'https://worlds.example/sol/world.veml';
const PLANET_URL = 'https://worlds.example/planet/world.veml';

const veml = (body: string): string => `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata><title>t</title></metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="4"/><rotation x="0" y="0" z="0" w="1"/></entry-point>
    ${body}
  </environment>
</veml>`;

const planetVeml = (body = ''): string => `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" xmlns:planet="http://www.fivesqd.com/schemas/veml/4.0/profiles/planet" version="4.0">
  <metadata><title>p</title><profile>planet</profile></metadata>
  <environment>
    <planet:planet src="planet.json" radius="25000"/>
    ${body}
  </environment>
</veml>`;

const carrier = (tag: string, href: string, z = 0): string => `<container tag="${tag}" id="${tag}">
  <transform><position x="0" y="0" z="${z}"/></transform>
  <include href="${href}"/>
</container>`;

const CUBE = (tag: string): string => `<primitive tag="${tag}" shape="cube"><transform><position x="0" y="1" z="0"/></transform></primitive>`;

function routedFetch(routes: Record<string, string>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    // A fragment never reaches a server.
    const url = String(input).split('#')[0]!;
    for (const [suffix, body] of Object.entries(routes)) if (url.endsWith(suffix)) return new Response(body, { status: 200 });
    return new Response('not found', { status: 404, statusText: 'Not Found' });
  }) as unknown as typeof fetch;
}

const makeInput = (): LocomotionInputSource => ({ moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) });

interface Created {
  root?: { planet: VemlPlanet; url: string };
  worldNodes?: () => readonly TransformNode[];
  treeDocuments?: () => number;
  loadSite?: (href: string, integrity: string | undefined, parent: TransformNode) => Promise<{ dispose(): void } | undefined>;
}

/** A fake planet system; `seekingFor` is the planet an `on` link looks for, until it is added. */
function fakePlanets(seekingFor?: string) {
  const calls = { created: [] as Created[], added: [] as { planet: VemlPlanet; url: string; carrier: TransformNode | null; order?: readonly number[] | undefined; hints?: Readonly<Record<string, string>> | undefined }[], settled: 0, ticks: 0, attached: 0, order: [] as string[] };
  const system = {
    arrival: { feet: new Vector3(0, 0, 0), yaw: 0, pitch: 0 },
    attachController: () => void calls.attached++,
    walkableMeshes: () => [],
    waterAt: () => null,
    tick: () => void calls.ticks++,
    wheel: () => {},
    idle: async () => {},
    dispose: () => {},
    addPlanet: async (planet: VemlPlanet, url: string, c: TransformNode | null, _gravity?: number, order?: readonly number[], hints?: Readonly<Record<string, string>>) => {
      calls.added.push({ planet, url, carrier: c, order, hints });
      calls.order.push(`added ${url}`);
    },
    settled: () => {
      calls.settled++;
      calls.order.push('settled');
    },
    seeking: () => seekingFor !== undefined && !calls.added.some((a) => a.url === seekingFor),
    flySpeed: () => 5,
  };
  const loader = async () => ({
    createPlanetSystem: async (o: Created) => {
      calls.created.push(o);
      return system;
    },
  });
  return { calls, loader: loader as never };
}

function makeSession(planetLoader: never) {
  const engine = new NullEngine();
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
  const noWorld: ActiveView = { scene: noScene, camera, controller };
  return createWorldSession({ engine, input: makeInput(), noWorld, planetLoader });
}

async function settled(session: WorldSession, timeoutMs = 2000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!session.state().includes.settled) {
    if (Date.now() > until) throw new Error('includes never settled');
    await new Promise((r) => setTimeout(r, 5));
  }
  await new Promise((r) => setTimeout(r, 10));
}

const tags = (session: WorldSession): string[] => session.state().entities.map((e) => e.tag);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a world that includes a planet world', () => {
  it('hands the planet to the planet system, with its document’s URL and the entity that carries it, and the system drives the visitor', async () => {
    vi.stubGlobal('fetch', routedFetch({ 'sol/world.veml': veml(carrier('sol-planet', '../planet/world.veml', 90000)), 'planet/world.veml': planetVeml() }));
    const planets = fakePlanets();
    const session = makeSession(planets.loader);
    await session.loadWorld(SOL_URL);
    await settled(session);
    expect(planets.calls.created).toHaveLength(1);
    expect(planets.calls.created[0]!.root).toBeUndefined();
    expect(planets.calls.added).toHaveLength(1);
    expect(planets.calls.added[0]!.url).toBe(PLANET_URL);
    expect(planets.calls.added[0]!.planet.radius).toBe(25000);
    expect(planets.calls.added[0]!.carrier?.name).toBe('container:sol-planet');
    // The root world's own entities, which the system carries about the floating origin.
    expect(planets.calls.created[0]!.worldNodes!().map((n) => n.name)).toContain('container:sol-planet');
    expect(planets.calls.attached).toBe(1);
    expect(planets.calls.settled).toBeGreaterThanOrEqual(1);
    session.updatePlanet(16);
    expect(planets.calls.ticks).toBe(1);
  });

  it('loads the includes it defers while an `on` link looks for its planet, and settles only once they are in', async () => {
    const MOON_URL = 'https://worlds.example/moon/world.veml';
    // The moon's carrier stands far behind the visitor with a declared box: deferred until seen.
    const farMoon = `<container tag="far-moon" id="far-moon">
      <transform><position x="0" y="0" z="-300000"/></transform>
      <bounds center="0 0 0" size="20000 20000 20000"/>
      <include href="../moon/world.veml"/>
    </container>`;
    vi.stubGlobal('fetch', routedFetch({ 'sol/world.veml': veml(farMoon), 'moon/world.veml': planetVeml() }));
    const planets = fakePlanets(MOON_URL);
    const session = makeSession(planets.loader);
    await session.loadWorld(`${SOL_URL}#on=${encodeURIComponent(MOON_URL)}`);
    await settled(session);
    await session.deferredIdle();
    await new Promise((r) => setTimeout(r, 20));
    expect(planets.calls.added.map((a) => a.url)).toEqual([MOON_URL]);
    // No planet was missing: the system is told the world settled only after the moon came in.
    expect(planets.calls.order.indexOf('settled')).toBeGreaterThan(planets.calls.order.indexOf(`added ${MOON_URL}`));
  });

  it('settles a planet world only once the moon it defers is in, when an `on` link looks for that moon', async () => {
    const MOON_URL = 'https://worlds.example/moon/world.veml';
    const farMoon = `<container tag="far-moon" id="far-moon">
      <transform><position x="0" y="0" z="-300000"/></transform>
      <bounds center="0 0 0" size="20000 20000 20000"/>
      <include href="../moon/world.veml"/>
    </container>`;
    vi.stubGlobal('fetch', routedFetch({ 'planet/world.veml': planetVeml(farMoon), 'moon/world.veml': planetVeml() }));
    const planets = fakePlanets(MOON_URL);
    const session = makeSession(planets.loader);
    await session.loadWorld(`${PLANET_URL}#on=${encodeURIComponent(MOON_URL)}`);
    await settled(session);
    await session.deferredIdle();
    await new Promise((r) => setTimeout(r, 20));
    expect(planets.calls.added.map((a) => a.url)).toEqual([MOON_URL]);
    expect(planets.calls.order).toEqual([`added ${MOON_URL}`, 'settled']);
  });

  it('hands each planet to the system with where its include stands in the document, depth first', async () => {
    // The root's second include is a moon; its first is an annex, whose own first include is the same moon.
    vi.stubGlobal(
      'fetch',
      routedFetch({
        'sol/world.veml': veml(`${carrier('annex', '../annex/world.veml', 10)}${carrier('moon-a', '../moon/world.veml', 900000)}`),
        'annex/world.veml': veml(carrier('moon-b', '../moon/world.veml', -900000)),
        'moon/world.veml': planetVeml(),
      }),
    );
    const planets = fakePlanets();
    const session = makeSession(planets.loader);
    await session.loadWorld(SOL_URL);
    await settled(session);
    const byCarrier = new Map(planets.calls.added.map((a) => [a.carrier?.name, a.order]));
    expect(byCarrier.get('container:moon-a')).toEqual([1]);
    expect(byCarrier.get('container:moon-b')).toEqual([0, 0]);
  });

  it('leaves a deferred include waiting when no `on` link looks for a planet', async () => {
    const farMoon = `<container tag="far-moon" id="far-moon">
      <transform><position x="0" y="0" z="-300000"/></transform>
      <bounds center="0 0 0" size="20000 20000 20000"/>
      <include href="../moon/world.veml"/>
    </container>`;
    vi.stubGlobal('fetch', routedFetch({ 'sol/world.veml': veml(farMoon), 'moon/world.veml': planetVeml() }));
    const planets = fakePlanets();
    const session = makeSession(planets.loader);
    await session.loadWorld(SOL_URL);
    await settled(session);
    await session.deferredIdle();
    expect(planets.calls.added).toHaveLength(0);
  });

  it('hands the system an included planet world’s own hints, with the planet', async () => {
    const airlessMoon = `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" xmlns:planet="http://www.fivesqd.com/schemas/veml/4.0/profiles/planet" xmlns:hints="http://www.fivesqd.com/schemas/veml/4.0/profiles/client-hints" version="4.0">
  <metadata><title>m</title><profile>planet</profile><profile>client-hints</profile></metadata>
  <environment>
    <hints:hints><hints:planet air="none"/></hints:hints>
    <planet:planet src="planet.json" radius="5000"/>
  </environment>
</veml>`;
    vi.stubGlobal('fetch', routedFetch({ 'planet/world.veml': planetVeml(carrier('moon', '../moon/world.veml', 80000)), 'moon/world.veml': airlessMoon }));
    const planets = fakePlanets();
    const session = makeSession(planets.loader);
    await session.loadWorld(PLANET_URL);
    await settled(session);
    expect(planets.calls.added).toHaveLength(1);
    expect(planets.calls.added[0]!.hints?.['planet.air']).toBe('none');
  });

  it('starts the system with the root planet when the world is a planet, and hands it the moons it includes', async () => {
    vi.stubGlobal('fetch', routedFetch({ 'planet/world.veml': planetVeml(carrier('moon', '../moon/world.veml', 80000)), 'moon/world.veml': planetVeml() }));
    const planets = fakePlanets();
    const session = makeSession(planets.loader);
    await session.loadWorld(PLANET_URL);
    await settled(session);
    expect(planets.calls.created).toHaveLength(1);
    expect(planets.calls.created[0]!.root?.url).toBe(PLANET_URL);
    expect(planets.calls.added.map((a) => a.url)).toEqual(['https://worlds.example/moon/world.veml']);
    // The documents the world's includes hold count against the 64 loaded sites a world may hold: the moon's.
    expect(planets.calls.created[0]!.treeDocuments?.()).toBe(1);
  });

  it('never loads the planet system for a world with no planets', async () => {
    vi.stubGlobal('fetch', routedFetch({ 'sol/world.veml': veml(CUBE('rock')) }));
    const planets = fakePlanets();
    const session = makeSession(planets.loader);
    await session.loadWorld(SOL_URL);
    await settled(session);
    expect(planets.calls.created).toHaveLength(0);
  });
});

describe('a site’s document', () => {
  it('is built under the node the planet gives it, and taken away with its handle', async () => {
    vi.stubGlobal(
      'fetch',
      routedFetch({ 'planet/world.veml': planetVeml(), 'site/world.veml': veml(CUBE('tower')), 'site/planet.veml': planetVeml() }),
    );
    const warned: string[] = [];
    vi.spyOn(log, 'warn').mockImplementation((m: string) => void warned.push(m));
    const planets = fakePlanets();
    const session = makeSession(planets.loader);
    await session.loadWorld(PLANET_URL);
    await settled(session);
    const loadSite = planets.calls.created[0]!.loadSite!;
    const scene = session.active().scene;
    const at = new TransformNode('site-node', scene);
    const handle = await loadSite('https://worlds.example/site/world.veml', undefined, at);
    expect(handle).toBeDefined();
    expect(tags(session)).toContain('tower');
    const tower = scene.meshes.find((m) => m.name === 'cubemesh:tower')!;
    let n: { parent: unknown } | null = tower;
    while (n && n.parent && n !== (at as unknown)) n = n.parent as typeof n;
    expect(n).toBe(at);
    handle!.dispose();
    expect(tags(session)).not.toContain('tower');
    // A site holds no planet.
    expect(await loadSite('https://worlds.example/site/planet.veml', undefined, at)).toBeUndefined();
    expect(warned.some((w) => w.includes('veml:planet:planet-in-site'))).toBe(true);
  });

  it('brings the documents it includes with it, under its own node, and takes them away with it, holding no planet anywhere in its tree', async () => {
    vi.stubGlobal(
      'fetch',
      routedFetch({
        'planet/world.veml': planetVeml(),
        'site/world.veml': veml(`${CUBE('tower')}${carrier('annex', '../annex/world.veml', 10)}${carrier('moon-in-site', '../moon/world.veml', 20)}`),
        'annex/world.veml': veml(`${CUBE('annex-hall')}${carrier('shed', '../shed/world.veml', 5)}`),
        'shed/world.veml': veml(CUBE('shed-roof')),
        'moon/world.veml': planetVeml(CUBE('moon-rock')),
      }),
    );
    const warned: string[] = [];
    vi.spyOn(log, 'warn').mockImplementation((m: string) => void warned.push(m));
    const planets = fakePlanets();
    const session = makeSession(planets.loader);
    await session.loadWorld(PLANET_URL);
    await settled(session);
    const loadSite = planets.calls.created[0]!.loadSite!;
    const scene = session.active().scene;
    const at = new TransformNode('site-node', scene);
    const handle = await loadSite('https://worlds.example/site/world.veml', undefined, at);
    expect(handle).toBeDefined();
    // Its include, and that include's own, stand under the site's node.
    expect(tags(session)).toEqual(expect.arrayContaining(['tower', 'annex-hall', 'shed-roof']));
    for (const name of ['cubemesh:annex-hall', 'cubemesh:shed-roof']) {
      const mesh = scene.meshes.find((m) => m.name === name)!;
      expect(mesh.isDescendantOf(at)).toBe(true);
    }
    // A planet it includes is refused, and nothing of it stands; the planet system is handed no planet.
    expect(tags(session)).not.toContain('moon-rock');
    expect(warned.some((w) => w.includes('veml:planet:planet-in-site'))).toBe(true);
    expect(planets.calls.added).toHaveLength(0);
    handle!.dispose();
    expect(tags(session)).not.toContain('annex-hall');
    expect(tags(session)).not.toContain('shed-roof');
    // Loaded again, its includes come back with it.
    const again = await loadSite('https://worlds.example/site/world.veml', undefined, at);
    expect(tags(session)).toEqual(expect.arrayContaining(['tower', 'annex-hall', 'shed-roof']));
    again!.dispose();
  });
});
