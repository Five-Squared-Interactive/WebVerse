// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * `lod` through the session (VEML 4.0 §4.10), against the real parser,
 * registry and a NullEngine scene, with the camera moved by hand.
 *
 *  1  The level for the entry point is built on load and the others are
 *     not; walking out builds and shows the next level, hides the last, and
 *     only then fetches that level's assets.
 *  2  Standing just past a boundary, inside the band, does not switch.
 *  3  With no entry point to measure from, the first non-empty level renders.
 *  4  A level's instances are not instantiated, and an href definition not
 *     fetched, until that level is first active (issue test 5).
 *  5  An `on-load` on a level's entity fires when the level first builds.
 *  6  An empty level renders nothing; the lod's other children stay.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView, type WorldSession } from '../../src/scene/worldSession';
import type { LocomotionInputSource } from '../../src/input/desktopInput';

const ROOT_URL = 'https://worlds.example/hall/index.veml';
const PARTS = 'https://parts.example/p/';
const NS = 'http://www.fivesqd.com/schemas/veml/4.0';
const ENTRY = `<entry-point id="default"><position x="0" y="0" z="4"/><rotation x="0" y="0" z="0" w="1"/></entry-point>`;

const veml = (body: string, metadata = '', entry = ENTRY): string => `<veml xmlns="${NS}" version="4.0">
  <metadata><title>t</title>${metadata}</metadata>
  <environment>
    ${entry}
    <primitive tag="floor" shape="plane">
      <transform><position x="0" y="0" z="0"/><scale x="400" y="1" z="400"/></transform>
    </primitive>
    ${body}
  </environment>
</veml>`;

// The lod stands at z = -10; the entry point at z = 4, so 14 m away.
const HERO = `<lod tag="hero" id="hero">
  <transform><position x="0" y="0" z="-10"/></transform>
  <primitive tag="plinth" shape="cube"/>
  <level range="0"><primitive tag="hero-near" shape="sphere"/></level>
  <level range="50"><asset tag="hero-mid" src="hero-mid.glb"/></level>
  <level range="150"><primitive tag="hero-far" shape="cube" on-load="hero.far-ready"/></level>
  <level range="400"/>
</lod>`;

const LAMP_VEMLP = `<prototype xmlns="${NS}">
  <template><entity tag="lamp"><primitive tag="bulb" shape="sphere"/></entity></template>
</prototype>`;

function routedFetch(routes: Record<string, string>, seen: string[]): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    seen.push(url);
    for (const [suffix, body] of Object.entries(routes)) {
      if (url.endsWith(suffix)) return new Response(body, { status: 200 });
    }
    return new Response('not found', { status: 404, statusText: 'Not Found' });
  }) as unknown as typeof fetch;
}

function makeInput(): LocomotionInputSource {
  return { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
}

function makeSession(spawnOverride?: Vector3): WorldSession {
  const engine = new NullEngine();
  const noScene = new Scene(engine);
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), noScene);
  const controller = createFirstPersonController(noScene, camera, makeInput(), Vector3.Zero(), () => []);
  const noWorld: ActiveView = { scene: noScene, camera, controller };
  const sandboxLoader = vi.fn(async () => {
    throw new Error('no sandbox in this test');
  });
  return createWorldSession({ engine, input: makeInput(), noWorld, sandboxLoader, spawnOverride });
}

/** Put the camera `metres` from the hero lod, along +z, and let the session look. */
async function standAt(session: WorldSession, metres: number): Promise<void> {
  const camera = session.active().camera;
  camera.position.set(0, EYE_HEIGHT_M, -10 + metres);
  camera.computeWorldMatrix();
  session.updateLod();
  await session.lodIdle();
}

const lodState = (session: WorldSession, id = 'hero') => session.state().lods.find((l) => l.entityId === id);
const tags = (session: WorldSession): string[] => session.state().entities.map((e) => e.tag);
const levelNode = (session: WorldSession, i: number) =>
  session.active().scene.transformNodes.find((n) => n.name === `lod-level:hero:${i}`);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the entry level is built on load; walking out builds the next (test 1)', () => {
  it('builds level 0 at 14 m, then level 1 at 60 m and level 2 at 200 m, each on first need', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(HERO) }, seen));
    const session = makeSession();
    await session.loadWorld(ROOT_URL);

    expect(lodState(session)).toEqual({ entityId: 'hero', active: 0, built: [0] });
    expect(tags(session)).toEqual(expect.arrayContaining(['hero', 'plinth', 'hero-near']));
    expect(tags(session)).not.toContain('hero-mid');
    expect(tags(session)).not.toContain('hero-far');
    expect(seen.some((u) => u.endsWith('hero-mid.glb'))).toBe(false);

    await standAt(session, 60);
    expect(lodState(session)).toEqual({ entityId: 'hero', active: 1, built: [0, 1] });
    expect(seen.some((u) => u.endsWith('hall/hero-mid.glb'))).toBe(true);
    expect(tags(session)).toContain('hero-mid');
    expect(levelNode(session, 0)?.isEnabled()).toBe(false);
    expect(levelNode(session, 1)?.isEnabled()).toBe(true);

    await standAt(session, 200);
    expect(lodState(session)).toEqual({ entityId: 'hero', active: 2, built: [0, 1, 2] });
    expect(levelNode(session, 1)?.isEnabled()).toBe(false);
    expect(levelNode(session, 2)?.isEnabled()).toBe(true);

    // Walking back in reuses what was built; nothing is built twice.
    await standAt(session, 10);
    expect(lodState(session)).toEqual({ entityId: 'hero', active: 0, built: [0, 1, 2] });
    expect(tags(session).filter((t) => t === 'hero-near')).toHaveLength(1);
  });
});

describe('the band holds a viewer on a boundary (test 2)', () => {
  it('52 m from level 0 stays level 0; 56 m switches', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(HERO) }, seen));
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    await standAt(session, 52);
    expect(lodState(session)?.active).toBe(0);
    expect(seen.some((u) => u.endsWith('hero-mid.glb'))).toBe(false);
    await standAt(session, 56);
    expect(lodState(session)?.active).toBe(1);
  });
});

describe('no entry point to measure from (test 3)', () => {
  it('renders the first non-empty level', async () => {
    const seen: string[] = [];
    const body = `<lod tag="hero" id="hero">
      <level range="0"/>
      <level range="20"><primitive tag="shown" shape="cube"/></level>
      <level range="80"><primitive tag="later" shape="cube"/></level>
    </lod>`;
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(body, '', '') }, seen));
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    expect(lodState(session)).toEqual({ entityId: 'hero', active: 1, built: [1] });
    expect(tags(session)).toContain('shown');
    expect(tags(session)).not.toContain('later');
  });
});

describe('a level’s instances wait for the level (test 4, issue test 5)', () => {
  it('neither builds an inline instance nor fetches an href one until the level is active', async () => {
    const seen: string[] = [];
    const body = `<lod tag="hero" id="hero">
      <transform><position x="0" y="0" z="-10"/></transform>
      <level range="0"><primitive tag="near" shape="cube"/></level>
      <level range="50"><instance prototype="inline-lamp"/><instance prototype="lamp"/></level>
    </lod>`;
    const metadata = `<prototype name="inline-lamp"><template><entity tag="inline-lamp"><primitive tag="glow" shape="sphere"/></entity></template></prototype>
      <prototype name="lamp" href="${PARTS}lamp.vemlp"/>`;
    vi.stubGlobal(
      'fetch',
      routedFetch({ 'hall/index.veml': veml(body, metadata), 'p/lamp.vemlp': LAMP_VEMLP }, seen),
    );
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    await new Promise((r) => setTimeout(r, 30));
    expect(tags(session)).not.toContain('inline-lamp');
    expect(tags(session)).not.toContain('bulb');
    expect(seen.some((u) => u.endsWith('lamp.vemlp'))).toBe(false);

    await standAt(session, 60);
    expect(tags(session)).toEqual(expect.arrayContaining(['inline-lamp', 'glow', 'lamp', 'bulb']));
    expect(seen.filter((u) => u.endsWith('lamp.vemlp'))).toHaveLength(1);
    const bulb = session.active().scene.meshes.find((m) => m.name === 'spheremesh:bulb');
    expect(bulb?.parent?.parent?.name).toBe('lod-level:hero:1');
    expect(session.state().prototypes.entries).toEqual([
      expect.objectContaining({ name: 'lamp', status: 'composed', instances: 1 }),
    ]);
  });
});

describe('on-load on a level entity (test 5)', () => {
  it('fires once, after the level first builds', async () => {
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(HERO) }, []));
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    session.tickScripts(16);
    const fired = () => session.state().actionLog.map((a) => a.name);
    expect(fired()).not.toContain('hero.far-ready');

    await standAt(session, 200);
    session.tickScripts(16);
    expect(fired().filter((n) => n === 'hero.far-ready')).toHaveLength(1);

    await standAt(session, 10);
    await standAt(session, 200);
    session.tickScripts(16);
    expect(fired().filter((n) => n === 'hero.far-ready')).toHaveLength(1);
  });
});

describe('where the visitor will stand, in the spawn order (test 7)', () => {
  it('an authored entry point wins over the spawn= override, as it does for the camera', async () => {
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(HERO) }, []));
    const session = makeSession(new Vector3(0, 0, 200));
    await session.loadWorld(ROOT_URL);
    expect(session.state().spawn.source).toBe('spawn');
    expect(lodState(session)).toEqual({ entityId: 'hero', active: 0, built: [0] });
  });

  it('with no entry point, the spawn= override decides', async () => {
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(HERO, '', '') }, []));
    const session = makeSession(new Vector3(0, 0, 200));
    await session.loadWorld(ROOT_URL);
    expect(session.state().spawn.source).toBe('spawn-param');
    expect(lodState(session)).toEqual({ entityId: 'hero', active: 2, built: [2] });
  });
});

describe('an empty level renders nothing (test 6)', () => {
  it('past 400 m no level shows, and the plinth is still there', async () => {
    vi.stubGlobal('fetch', routedFetch({ 'hall/index.veml': veml(HERO) }, []));
    const session = makeSession();
    await session.loadWorld(ROOT_URL);
    await standAt(session, 500);
    expect(lodState(session)?.active).toBe(3);
    for (const i of [0, 1, 2, 3]) expect(levelNode(session, i)?.isEnabled() ?? false).toBe(i === 3);
    const plinth = session.active().scene.meshes.find((m) => m.name === 'cubemesh:plinth');
    expect(plinth?.isEnabled()).toBe(true);
  });
});
